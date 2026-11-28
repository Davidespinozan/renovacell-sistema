-- ============================================================================
-- PAGAR LA FACTURA COMPLETA DEL PROVEEDOR, CON IVA Y CENTAVOS (28 nov 2026, Claudia: «al registrar y cuadrar no da los
-- decimales … cuando se ingresen los bancos y se apliquen los pagos no van a cuadrar; al pago se paga precio neto»).
-- Hasta hoy el pago se registraba por RENGLÓN y por el costo SIN IVA (qty × costo): una factura de 13 renglones pedía 13
-- pagos que sumaban el subtotal, mientras en el banco sale UNA transferencia por el total con IVA. Ahora:
--   `compra_registrar_pago_factura(compra, forma, cuenta, fecha, referencia, banco_proveedor, notas, monto)` registra UN
--   pago por la factura completa. El monto es lo que de verdad salió del banco (por defecto, el TOTAL de la factura con
--   IVA; si la compra no trae total, la suma de renglones). Se reparte entre los renglones en proporción a su importe,
--   a centavos, y el último renglón absorbe el redondeo: la suma de lo registrado es EXACTAMENTE el monto pagado.
--   Todos los renglones quedan «pagados». Misma autoridad y mismas reglas que el pago por renglón (Dirección/Facturación,
--   cuenta y referencia según la forma, fecha no futura). Un solo rastro en bitácora con el total.
-- Solo crea una función. Rollback: drop function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric);
-- ============================================================================
do $pre$ begin
  if to_regprocedure('public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric)') is not null then raise exception 'PAGO-FACTURA: ya aplicada'; end if;
  if to_regclass('public.pagos_proveedor') is null or to_regclass('public.compras') is null then raise exception 'PAGO-FACTURA: faltan tablas previas'; end if;
end $pre$;

create function public.compra_registrar_pago_factura(p_compra uuid, p_forma text, p_cuenta uuid, p_fecha date, p_referencia text, p_banco_proveedor text, p_notas text, p_monto numeric default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare c public.compras; v_cta public.company_bank_accounts; v_cta_txt text; v_monto numeric; v_base numeric; v_acum numeric := 0; v_parte numeric;
  v_ref text := nullif(btrim(coalesce(p_referencia, '')), ''); v_bp text := nullif(btrim(coalesce(p_banco_proveedor, '')), ''); v_notas text := nullif(btrim(coalesce(p_notas, '')), '');
  v_hoy date := (now() at time zone 'America/Mazatlan')::date; r record; v_n int; v_i int := 0;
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

  v_monto := round(coalesce(p_monto, c.total, v_base), 2);
  if v_monto <= 0 or v_monto > 99999999 then raise exception 'PAGO_INVALIDO: el monto pagado no es válido'; end if;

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
    jsonb_build_object('compra', p_compra, 'proveedor', c.proveedor, 'monto', v_monto, 'subtotal', v_base, 'total_factura', c.total, 'renglones', v_n,
                       'forma', p_forma, 'cuenta', v_cta_txt, 'referencia', v_ref, 'fecha', p_fecha)::text, null);
  return jsonb_build_object('compra', p_compra, 'monto', v_monto, 'renglones', v_n);
end;
$function$;

revoke all on function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric) from public, anon;
grant execute on function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric) to authenticated, service_role;
comment on function public.compra_registrar_pago_factura(uuid, text, uuid, date, text, text, text, numeric) is 'Un pago por la factura completa del proveedor (total con IVA por defecto), repartido a centavos entre sus renglones; todos quedan pagados.';
