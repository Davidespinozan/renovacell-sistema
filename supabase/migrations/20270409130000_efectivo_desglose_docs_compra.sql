-- ============================================================================
-- 8 dic 2026 · Claudia
--  A) EFECTIVO DEL CHOFER DESGLOSADO: cada cobro con folio, cliente y monto — lo ve el chofer (mi_efectivo_chofer)
--     y Dirección/Facturación al recibirlo (efectivo_choferes.detalle). Mismo cálculo; solo se agregan campos.
--  B) VARIOS DOCUMENTOS POR COMPRA (proveedor internacional: aduana, pedimento…): compras.documentos jsonb
--     [{path, nombre, at, por}] + compra_agregar_documento(); compras_historial los devuelve.
-- Rollback: alter table compras drop column documentos; drop function compra_agregar_documento(uuid,text,text);
--           recrear las 3 funciones sin los campos nuevos.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.mi_efectivo_chofer()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_desde timestamptz; v_ult public.cash_closings;
begin
  if public.auth_role() <> 'driver' then raise exception 'NO_AUTORIZADO: solo el chofer' using errcode = 'insufficient_privilege'; end if;
  v_desde := public._w2_corte_desde(public.hoy_local(), 'cajero', v_uid);
  v_ult := public._w2_corte_cola('cajero', v_uid);
  return jsonb_build_object(
    'pendiente', public._w2_efectivo_tramo(v_desde, clock_timestamp(), 'cajero', v_uid),
    'desde', v_desde,
    'ultima_entrega', case when v_ult.id is not null and v_ult.voids_closing_id is null then jsonb_build_object('at', v_ult.corte_hasta, 'contado', v_ult.contado) end,
    'cobros', coalesce((select jsonb_agg(jsonb_build_object('folio', coalesce(o.external_ref, ''), 'cliente', coalesce((select nullif(btrim(cu.full_name), '') from public.customers cu where cu.id = o.customer_id), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = o.doctor_id), ''), 'monto', e.amount, 'at', e.created_at) order by e.created_at)
                          from public.payment_entries e left join public.orders o on o.id = e.order_id
                         where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = v_uid
                           and e.created_at > v_desde), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.efectivo_choferes()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.auth_role() = any (array['admin','billing'])) then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'nombre') from (
      select jsonb_build_object('driver_id', p.id, 'nombre', coalesce(nullif(btrim(p.full_name), ''), p.email),
               'pendiente', public._w2_efectivo_tramo(d.desde, clock_timestamp(), 'cajero', p.id),
               'cobros', (select count(*) from public.payment_entries e where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = p.id and e.created_at > d.desde),
               'desde', d.desde,
               'detalle', coalesce((select jsonb_agg(jsonb_build_object('folio', coalesce(o.external_ref, ''), 'cliente', coalesce((select nullif(btrim(cu.full_name), '') from public.customers cu where cu.id = o.customer_id), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = o.doctor_id), ''), 'monto', e.amount, 'at', e.created_at) order by e.created_at)
                                      from public.payment_entries e left join public.orders o on o.id = e.order_id
                                     where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = p.id and e.created_at > d.desde), '[]'::jsonb)) as x
        from public.profiles p
        cross join lateral (select public._w2_corte_desde(public.hoy_local(), 'cajero', p.id) as desde) d
       where p.role_id = 'driver' and p.active and not coalesce(p.interna, false)) s), '[]'::jsonb);
end;
$function$;

alter table public.compras add column if not exists documentos jsonb not null default '[]'::jsonb;

create or replace function public.compra_agregar_documento(p_compra uuid, p_path text, p_nombre text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_docs jsonb; v_nombre text := nullif(btrim(coalesce(p_nombre, '')), '');
begin
  if public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  if v_nombre is null then raise exception 'NOMBRE_REQUERIDO: escribe qué documento es' using errcode = 'check_violation'; end if;
  if p_path is null or not exists (select 1 from storage.objects o where o.bucket_id = 'compras' and o.name = p_path) then
    raise exception 'ARCHIVO_INVALIDO: el archivo no se subió bien' using errcode = 'check_violation'; end if;
  update public.compras set documentos = coalesce(documentos, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
           'path', p_path, 'nombre', left(v_nombre, 80), 'at', now(), 'por', auth.uid()))
   where id = p_compra returning documentos into v_docs;
  if v_docs is null then raise exception 'COMPRA_INEXISTENTE' using errcode = 'check_violation'; end if;
  return v_docs;
end;
$function$;
revoke all on function public.compra_agregar_documento(uuid, text, text) from public, anon;
grant execute on function public.compra_agregar_documento(uuid, text, text) to authenticated, service_role;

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
             c.factura_fecha as fecha, c.subtotal, c.total, c.origen, c.archivo_path as archivo, c.notas, coalesce(c.documentos, '[]'::jsonb) as documentos,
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
             coalesce((select sum(pp.monto) from public.pagos_proveedor pp join public.replenishments r on r.id = pp.replenishment_id where r.compra_id = c.id), 0) as pagado
      from public.compras c
    ) f
  ), '[]'::jsonb);
end;
$function$;
