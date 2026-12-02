-- ============================================================================
-- COBRO DEL CHOFER CON CUENTA Y MEDIO (2 dic 2026): «Cobré con terminal BanBajío» / «Cobré con Clip» / transferencia
-- guardan a qué cuenta cae (terminal → BanBajío; Clip y transferencia → cuenta principal) y el medio en la evidencia.
-- Solo función. Rollback: definición previa de prod (5 argumentos).
-- ============================================================================
drop function if exists public.registrar_cobro_entrega(uuid, uuid, text, numeric, text);
CREATE OR REPLACE FUNCTION public.registrar_cobro_entrega(p_op_id uuid, p_shipment uuid, p_metodo text, p_monto numeric, p_referencia text DEFAULT NULL::text, p_canal text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s record; o record; m record; v_req jsonb; v_prev jsonb; v_entry uuid; v_estado text; v_chofer text; v_ref text; v_canal text; v_cuenta uuid;
begin
  if public.auth_role() <> 'driver' then raise exception 'NO_AUTORIZADO: solo el chofer registra el cobro al entregar' using errcode = 'insufficient_privilege'; end if;
  select sh.id, sh.order_id, sh.driver_id, sh.status into s from public.shipments sh where sh.id = p_shipment;
  if not found or s.driver_id is distinct from auth.uid() then raise exception 'NO_AUTORIZADO: esa entrega no es tuya' using errcode = 'insufficient_privilege'; end if;
  if s.status = 'cancelado' then raise exception 'ENTREGA_CANCELADA: esa entrega se canceló' using errcode = 'check_violation'; end if;
  if p_metodo is null or p_metodo not in ('efectivo', 'transferencia', 'tarjeta') then raise exception 'METODO_INVALIDO: efectivo, terminal o transferencia' using errcode = 'check_violation'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'MONTO_INVALIDO: escribe cuánto cobraste' using errcode = 'check_violation'; end if;
  -- CHOFER CON CUENTA Y MEDIO (2 dic 2026): con qué terminal cobró (BanBajío o Clip) y a qué cuenta cae.
  v_canal := case p_metodo when 'efectivo' then 'caja' when 'transferencia' then 'transferencia'
                           else case when p_canal = 'clip' then 'clip' else 'terminal' end end;
  if v_canal = 'terminal' then
    select id into v_cuenta from public.company_bank_accounts where active and bank_name ilike '%baj%o%' order by display_order limit 1;
  elsif v_canal in ('clip', 'transferencia') then
    select id into v_cuenta from public.company_bank_accounts where active order by is_default desc, display_order limit 1;
  end if;
  v_req := jsonb_build_object('shipment', p_shipment, 'metodo', p_metodo, 'monto', p_monto, 'referencia', p_referencia, 'canal', v_canal);
  v_prev := public._w2_op_begin(p_op_id, 'cobro', v_req);
  if v_prev is not null then return v_prev; end if;
  select * into o from public.orders where id = s.order_id for update;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: ese pedido está cancelado; no cobres' using errcode = 'check_violation'; end if;
  select * into m from public.v_order_money where order_id = s.order_id;
  if coalesce(m.saldo, 0) <= 0 then raise exception 'YA_PAGADO: ese pedido ya está pagado; no cobres' using errcode = 'check_violation'; end if;
  if p_monto > m.saldo + 0.009 then raise exception 'MONTO_MAYOR: el saldo es de % ; no cobres de más', to_char(m.saldo, 'FM$999,999,990.00') using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_chofer from public.profiles where id = auth.uid();
  v_ref := left('Cobro al entregar · ' || coalesce(v_chofer, 'chofer') || coalesce(' · ' || nullif(btrim(p_referencia), ''), ''), 200);
  v_entry := public._w2_asiento(p_op_id, s.order_id, 'in', p_metodo, round(p_monto, 2), public.hoy_local(), null, null, null, v_cuenta, 'canal=' || v_canal, null, v_ref);   -- BLOQUE1: leyenda en notas
  v_estado := public._w2_recalc_payment_status(s.order_id);
  select * into m from public.v_order_money where order_id = s.order_id;
  return public._w2_op_finish(p_op_id, 'cobro', v_req,
    jsonb_build_object('status', 'applied', 'entry_id', v_entry, 'order_id', s.order_id, 'payment_status', v_estado, 'cobrado_neto', m.cobrado_neto, 'saldo', m.saldo));
end;
$function$;

revoke all on function public.registrar_cobro_entrega(uuid, uuid, text, numeric, text, text) from public, anon;
grant execute on function public.registrar_cobro_entrega(uuid, uuid, text, numeric, text, text) to authenticated;
