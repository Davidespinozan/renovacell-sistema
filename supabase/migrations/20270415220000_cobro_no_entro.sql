-- «ESE COBRO NO ENTRÓ» (15 dic 2026, David: que Alejandra lo resuelva en Revisión económica).
-- Pedido CANCELADO con un cobro registrado que en realidad nunca entró (p. ej. S431619: tarjeta $11,700 que no pasó;
-- el cliente pagó todo por transferencia en el pedido recapturado). Se reversan sus cobros vivos: el dinero queda en
-- $0 y no se registra devolución porque no salió nada. Dirección/Facturación o el vendedor del pedido.
create or replace function public.cobro_no_entro(p_op_id uuid, p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_req jsonb; v_prev jsonb; o public.orders; e public.payment_entries; m public.v_order_money;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), ''); v_n int := 0; v_total numeric := 0;
begin
  v_req := jsonb_build_object('order', p_order, 'motivo', v_motivo);
  v_prev := public._w2_op_begin(p_op_id, 'reversa_asiento', v_req);
  if v_prev is not null then return v_prev; end if;

  if not public._venta_puede_cobrar(p_order) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o el vendedor del pedido' using errcode = 'insufficient_privilege';
  end if;
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo «la tarjeta no pasó; pagó por transferencia en otro pedido»';
  end if;
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if o.status <> 'cancelled' then raise exception 'NO_CANCELADO: esto solo se usa en un pedido cancelado'; end if;
  select * into m from public.v_order_money where order_id = p_order;
  if coalesce(m.reembolso_pendiente, 0) > 0.009 then
    raise exception 'DEVOLUCION_PENDIENTE: este pedido tiene una devolución autorizada; primero anúlala con «No había que devolver»';
  end if;
  if exists (select 1 from public._cobros_vivos(p_order) x
              where x.method = 'stripe' or exists (select 1 from public.card_payment_attempts a where a.cs_payment_id is not null and a.cs_payment_id = x.external_ref)) then
    raise exception 'COBRO_EN_LINEA: un cobro lo registró el banco (pago en línea): sí entró; revísalo con Dirección';
  end if;

  for e in select * from public._cobros_vivos(p_order) loop
    perform public._w2_asiento(case when v_n = 0 then p_op_id else gen_random_uuid() end, p_order, 'out', e.method, e.amount,
              public.hoy_local(), null, null, null, e.bank_account_id, null, e.id, left('No entró: ' || v_motivo, 400));
    v_n := v_n + 1; v_total := v_total + e.amount;
  end loop;
  if v_n = 0 then raise exception 'SIN_COBROS: este pedido no tiene cobros registrados'; end if;
  perform public._w2_recalc_payment_status(p_order);
  begin
    perform public.log_audit('Cobro que no entró', coalesce(o.external_ref, p_order::text),
      jsonb_build_object('monto', v_total, 'cobros', v_n, 'motivo', v_motivo)::text, 'Dinero');
  exception when others then null;
  end;
  return public._w2_op_finish(p_op_id, 'reversa_asiento', v_req,
    jsonb_build_object('status', 'applied', 'monto', v_total, 'cobros', v_n, 'folio', o.external_ref));
end;
$function$;

revoke all on function public.cobro_no_entro(uuid, uuid, text) from public, anon;
grant execute on function public.cobro_no_entro(uuid, uuid, text) to authenticated;
