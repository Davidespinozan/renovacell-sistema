-- FACTURA DE PROVEEDOR EN OTRA MONEDA y compras pagadas sin registro de pago (18 dic 2026, Claudia).
--  1) REVIVA s.r.o. factura en euros (8,200) y el sistema lo tomaba como pesos: la deuda salía mal y el pago proponía
--     $8,200.00. La factura guarda ahora su moneda; su valor en pesos es lo que de verdad se pagó o, si aún no se paga,
--     el costo en pesos con el que se registró la compra.
--  2) Una compra marcada «pagada» antes de que existiera la captura del pago no tiene renglón en pagos_proveedor, y
--     Proveedores la mostraba como deuda (TJPHARMA, Comercializadora Farmacéutica de Chiapas). Pagada es pagada.
set lock_timeout = '4s';
alter table public.compras add column if not exists moneda text not null default 'MXN';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ck_compras_moneda') then
    alter table public.compras add constraint ck_compras_moneda check (moneda in ('MXN', 'EUR', 'USD'));
  end if;
end $$;

-- Valor en PESOS de una factura de proveedor.
create or replace function public._compra_total_mxn(p_compra uuid)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select case when c.moneda = 'MXN' then c.total
              else coalesce((select sum(pp.monto) from public.pagos_proveedor pp join public.replenishments r on r.id = pp.replenishment_id where r.compra_id = c.id),
                            (select sum(round(r.qty * r.unit_cost, 2)) from public.replenishments r where r.compra_id = c.id)) end
    from public.compras c where c.id = p_compra;
$$;

-- Lo pagado de un renglón: sus pagos; si está marcado pagado sin registro, lo que le toca de la factura.
create or replace function public._reposicion_pagado(p_id uuid)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.pagos_proveedor pp where pp.replenishment_id = r.id)
      then (select sum(pp.monto) from public.pagos_proveedor pp where pp.replenishment_id = r.id)
    when r.paid and r.compra_id is null then round(r.qty * r.unit_cost, 2)
    when r.paid then coalesce(round(public._compra_total_mxn(r.compra_id) * (r.qty * r.unit_cost)
                   / nullif((select sum(x.qty * x.unit_cost) from public.replenishments x where x.compra_id = r.compra_id), 0), 2), round(r.qty * r.unit_cost, 2))
    else 0 end
    from public.replenishments r where r.id = p_id;
$$;
revoke all on function public._compra_total_mxn(uuid), public._reposicion_pagado(uuid) from public, anon, authenticated;

drop function if exists public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric);
CREATE OR REPLACE FUNCTION public.compra_registrar_pago_factura(p_compra uuid, p_forma text, p_cuenta uuid, p_fecha date, p_referencia text, p_banco_proveedor text, p_notas text, p_monto numeric DEFAULT NULL::numeric, p_moneda text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.compras; v_cta public.company_bank_accounts; v_cta_txt text; v_monto numeric; v_base numeric; v_acum numeric := 0; v_parte numeric;
  v_ref text := nullif(btrim(coalesce(p_referencia, '')), ''); v_bp text := nullif(btrim(coalesce(p_banco_proveedor, '')), ''); v_notas text := nullif(btrim(coalesce(p_notas, '')), '');
  v_hoy date := (now() at time zone 'America/Mazatlan')::date; r record; v_n int; v_i int := 0; v_moneda text;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación registran el pago a proveedores'; end if;
  select * into c from public.compras where id = p_compra for update;
  if not found then raise exception 'COMPRA_INEXISTENTE: esa compra no existe'; end if;
  perform 1 from public.replenishments where compra_id = p_compra for update;
  if exists (select 1 from public.replenishments where compra_id = p_compra and paid) then
    raise exception 'COMPRA_YA_PAGADA: esta factura ya tiene renglones pagados; revisa sus pagos antes de registrar otro';
  end if;
  select count(*), sum(round(qty * unit_cost, 2)) into v_n, v_base from public.replenishments where compra_id = p_compra and kind = 'compra';
  if coalesce(v_n, 0) = 0 or coalesce(v_base, 0) <= 0 then raise exception 'PAGO_INVALIDO: la compra no tiene importe que pagar'; end if;
  if p_forma is null or p_forma not in ('transferencia', 'efectivo', 'tarjeta', 'cheque', 'otro') then raise exception 'PAGO_INVALIDO: elige cómo se pagó'; end if;
  if p_fecha is null or p_fecha > v_hoy or p_fecha < v_hoy - 400 then raise exception 'PAGO_INVALIDO: la fecha del pago no puede ser futura ni de hace más de un año'; end if;
  if p_forma in ('transferencia', 'tarjeta', 'cheque') and p_cuenta is null then raise exception 'PAGO_INVALIDO: elige de qué cuenta de la empresa salió el pago'; end if;
  if p_cuenta is not null then
    select * into v_cta from public.company_bank_accounts where id = p_cuenta;
    if not found then raise exception 'PAGO_INVALIDO: esa cuenta bancaria no existe'; end if;
    v_cta_txt := v_cta.bank_name || ' · ' || right(coalesce(nullif(v_cta.clabe, ''), v_cta.account_number, ''), 4);
  end if;
  if p_forma in ('transferencia', 'cheque') and v_ref is null then raise exception 'PAGO_INVALIDO: escribe la referencia o folio del movimiento (o el número de cheque)'; end if;
  if length(coalesce(v_ref, '')) > 120 or length(coalesce(v_bp, '')) > 120 or length(coalesce(v_notas, '')) > 500 then raise exception 'PAGO_INVALIDO: algún dato es demasiado largo'; end if;

  -- FACTURA EN OTRA MONEDA (18 dic 2026): el total impreso está en euros o dólares; lo que se registra son los PESOS que
  -- salieron del banco, así que aquí el monto es obligatorio y nunca se toma el total de la factura.
  v_moneda := upper(coalesce(nullif(btrim(p_moneda), ''), c.moneda));
  if v_moneda not in ('MXN', 'EUR', 'USD') then raise exception 'PAGO_INVALIDO: la moneda de la factura debe ser pesos, euros o dólares'; end if;
  if v_moneda <> 'MXN' and p_monto is null then raise exception 'PAGO_INVALIDO: escribe cuántos pesos salieron del banco'; end if;
  v_monto := round(coalesce(p_monto, c.total, v_base), 2);
  if v_monto <= 0 or v_monto > 99999999 then raise exception 'PAGO_INVALIDO: el monto pagado no es válido'; end if;

  if v_moneda <> c.moneda then update public.compras set moneda = v_moneda where id = p_compra; end if;

  -- Reparto proporcional a centavos; el último renglón absorbe el redondeo.
  for r in select id, round(qty * unit_cost, 2) imp from public.replenishments where compra_id = p_compra and kind = 'compra' order by created_at, id loop
    v_i := v_i + 1;
    v_parte := case when v_i = v_n then v_monto - v_acum else round(v_monto * r.imp / v_base, 2) end;
    v_acum := v_acum + v_parte;
    insert into public.pagos_proveedor (replenishment_id, monto, forma, cuenta_id, cuenta_texto, banco_proveedor, referencia, fecha, notas)
    values (r.id, v_parte, p_forma, p_cuenta, v_cta_txt, v_bp, v_ref, p_fecha, coalesce(v_notas || ' · ', '') || 'Pago de la factura ' || coalesce(c.factura_folio, c.proveedor));
    update public.replenishments set paid = true where id = r.id;
  end loop;

  perform public.log_audit('Pago a proveedor (factura)', coalesce(c.factura_folio, c.proveedor),
    jsonb_build_object('compra', p_compra, 'proveedor', c.proveedor, 'monto', v_monto, 'subtotal', v_base, 'total_factura', c.total, 'moneda', v_moneda, 'renglones', v_n,
                       'forma', p_forma, 'cuenta', v_cta_txt, 'referencia', v_ref, 'fecha', p_fecha)::text, null);
  return jsonb_build_object('compra', p_compra, 'monto', v_monto, 'renglones', v_n);
end;
$function$;
revoke all on function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric, text) from public, anon;
grant execute on function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric, text) to authenticated;

CREATE OR REPLACE FUNCTION public.proveedores_lista()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(x order by x.comprado desc, x.nombre) from (
    select p.id, p.rfc, p.nombre, p.contacto, p.telefono, p.correo, p.banco, p.clabe, p.dias_credito, p.notas, p.activo,
      (select count(*) from public.compras c where c.proveedor_id = p.id) + (select count(*) from public.replenishments r where r.proveedor_id = p.id and r.compra_id is null) compras,
      coalesce((select sum(public._compra_total_mxn(c.id)) from public.compras c where c.proveedor_id = p.id), 0)
        + coalesce((select sum(r.qty * r.unit_cost) from public.replenishments r where r.proveedor_id = p.id and r.compra_id is null), 0) comprado,
      coalesce((select sum(public._reposicion_pagado(r.id)) from public.replenishments r where r.proveedor_id = p.id), 0) pagado,
      greatest((select max(c.created_at) from public.compras c where c.proveedor_id = p.id), (select max(r.created_at) from public.replenishments r where r.proveedor_id = p.id)) ultima,
      (select jsonb_agg(jsonb_build_object('producto', z.product_name, 'costo', z.unit_cost, 'fecha', z.created_at) order by z.created_at desc)
         from (select distinct on (r.product_id) r.product_name, r.unit_cost, r.created_at from public.replenishments r where r.proveedor_id = p.id order by r.product_id, r.created_at desc) z) productos
    from public.proveedores p) x), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.compras_historial()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.auth_role() not in ('admin', 'billing', 'warehouse') then
    raise exception 'NO_AUTORIZADO: no puedes ver las facturas de proveedores' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(f order by f.fecha desc nulls last, f.creada desc)
    from (
      select c.id, c.proveedor, c.proveedor_rfc as rfc, c.factura_folio as folio, c.factura_uuid as uuid,
             c.factura_fecha as fecha, c.subtotal, c.total, c.moneda, public._compra_total_mxn(c.id) as total_mxn, c.origen, c.archivo_path as archivo, c.notas, coalesce(c.documentos, '[]'::jsonb) as documentos,
             c.created_at as creada,
             (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = c.created_by) as registro,
             coalesce((select jsonb_agg(jsonb_build_object('producto', r.product_name, 'pedido', r.qty, 'llego', coalesce(r.received_qty, 0), 'estado', r.status) order by r.created_at)
                         from public.replenishments r where r.compra_id = c.id), '[]'::jsonb) as productos,
             case
               when not exists (select 1 from public.replenishments r where r.compra_id = c.id) then 'sin_renglones'
               when not exists (select 1 from public.replenishments r where r.compra_id = c.id and r.status in ('pendiente', 'parcial')) then 'recibida'
               when exists (select 1 from public.replenishments r where r.compra_id = c.id and coalesce(r.received_qty, 0) > 0) then 'parcial'
               else 'por_recibir'
             end as recepcion,
             coalesce((select sum(public._reposicion_pagado(r.id)) from public.replenishments r where r.compra_id = c.id), 0) as pagado
      from public.compras c
    ) f
  ), '[]'::jsonb);
end;
$function$;
reset lock_timeout;
notify pgrst, 'reload schema';
