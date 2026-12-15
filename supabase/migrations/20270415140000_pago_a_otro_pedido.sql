-- ============================================================================
-- PAGO A OTRO PEDIDO (15 dic 2026, David). En Revisión económica casi todos los casos eran pedidos pagados que se
-- cancelaron y se volvieron a capturar con folio nuevo; el pago se registró en los dos y el mismo dinero quedaba dos
-- veces. Nadie podía saberlo desde la pantalla ni cerrarlo bien.
--   · revision_destinos(p_order): los pedidos vivos del MISMO cliente alrededor de la fecha del cancelado, con su
--     total, lo cobrado, lo que debe y sus cobros (forma, monto, fecha), y si coincide el monto. Es lo que Dirección
--     necesita para decidir sin adivinar.
--   · pasar_pago_a_pedido(op, desde, hacia, modo, motivo): el libro sigue siendo de solo agregar.
--       modo 'pasar'     → el pedido nuevo debe ese dinero: reversa de cada cobro del cancelado y el mismo cobro
--                          (forma, cuenta, fecha de pago) en el pedido nuevo. No se registra dinero nuevo.
--       modo 'duplicado' → el pedido nuevo ya tiene registrado ese pago: reversa de los cobros del cancelado (era el
--                          mismo dinero contado dos veces). El pedido nuevo no cambia.
--     Solo cobros enteros (no se parten). Mismo cliente. Motivo obligatorio. Quién: Dirección/Facturación o quien
--     puede cobrar los dos pedidos (_venta_puede_cobrar).
--   · pagos_por_aplicar(p_order): dinero de pedidos cancelados del mismo cliente que aún no se devolvió ni se pasó;
--     el pedido nuevo lo ofrece («Usar el pago de S…») en lugar de registrar el cobro otra vez.
-- ============================================================================

alter table public.money_operations drop constraint if exists money_operations_kind_check;
alter table public.money_operations add constraint money_operations_kind_check check (kind = any (array[
  'reporte_pago','revision_pago','cobro','reembolso_autorizado','reembolso_pagado','credito_autorizado','credito_revocado',
  'reversa_asiento','corte_caja','anulacion_corte','venta_pos','correccion_forma_cobro','pago_a_otro_pedido']));

-- Mismo cliente: el mismo customer_id, o (sin cliente) el mismo doctor.
create or replace function public._mismo_cliente(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = public as
$$
  select exists (select 1 from public.orders x, public.orders y
                  where x.id = a and y.id = b
                    and ((x.customer_id is not null and x.customer_id = y.customer_id)
                         or (x.customer_id is null and y.customer_id is null and x.doctor_id is not null and x.doctor_id = y.doctor_id)))
$$;
revoke all on function public._mismo_cliente(uuid, uuid) from public, anon, authenticated;

-- Cobros del pedido que siguen vivos (entrada, sin reversa, no son devoluciones).
create or replace function public._cobros_vivos(p_order uuid) returns setof public.payment_entries
  language sql stable security definer set search_path = public as
$$
  select e.* from public.payment_entries e
   where e.order_id = p_order and e.direction = 'in' and e.reversal_of is null and e.refund_id is null
     and not exists (select 1 from public.payment_entries r where r.reversal_of = e.id)
   order by e.created_at
$$;
revoke all on function public._cobros_vivos(uuid) from public, anon, authenticated;

create or replace function public.revision_destinos(p_order uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
declare o public.orders; m public.v_order_money; v_libre numeric;
begin
  if not public._venta_puede_cobrar(p_order) then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  select * into m from public.v_order_money where order_id = p_order;
  v_libre := greatest(coalesce(m.cobrado_neto, 0) - coalesce(m.reembolso_pendiente, 0), 0);
  return jsonb_build_object(
    'dinero', v_libre,
    'cobros', coalesce((select jsonb_agg(jsonb_build_object('metodo', e.method, 'monto', e.amount, 'fecha', e.value_date) order by e.created_at) from public._cobros_vivos(p_order) e), '[]'),
    'pedidos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'order_id', d.id, 'folio', d.external_ref, 'fecha', d.created_at, 'estado', d.status, 'total', d.total,
               'cobrado', dm.cobrado_neto, 'debe', greatest(dm.saldo, 0),
               'coincide', abs(coalesce(d.total, 0) - v_libre) < 0.01 or abs(coalesce(dm.cobrado_neto, 0) - v_libre) < 0.01,
               'cobros', coalesce((select jsonb_agg(jsonb_build_object('metodo', e.method, 'monto', e.amount, 'fecha', e.value_date) order by e.created_at) from public._cobros_vivos(d.id) e), '[]'))
             order by (abs(coalesce(d.total, 0) - v_libre) < 0.01) desc, abs(extract(epoch from d.created_at - o.created_at)))
        from public.orders d join public.v_order_money dm on dm.order_id = d.id
       where d.id <> o.id and d.status <> 'cancelled' and public._mismo_cliente(o.id, d.id)
         and d.created_at between o.created_at - interval '15 days' and o.created_at + interval '30 days'), '[]'));
end;
$$;
revoke all on function public.revision_destinos(uuid) from public, anon;
grant execute on function public.revision_destinos(uuid) to authenticated;

create or replace function public.pasar_pago_a_pedido(p_op_id uuid, p_desde uuid, p_hacia uuid, p_modo text, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = public
as $function$
declare
  v_req jsonb; v_prev jsonb; a public.orders; b public.orders; ma public.v_order_money; mb public.v_order_money;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), ''); e public.payment_entries;
  v_libre numeric; v_mover numeric := 0; v_cupo numeric; v_n int := 0; v_nota text;
begin
  v_req := jsonb_build_object('desde', p_desde, 'hacia', p_hacia, 'modo', p_modo, 'motivo', v_motivo);
  v_prev := public._w2_op_begin(p_op_id, 'pago_a_otro_pedido', v_req);
  if v_prev is not null then return v_prev; end if;

  if p_modo not in ('pasar', 'duplicado') then raise exception 'MODO_INVALIDO'; end if;
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo «se recapturó con folio nuevo»';
  end if;
  if p_desde = p_hacia then raise exception 'MISMO_PEDIDO: elige otro pedido'; end if;
  if not (public._venta_puede_cobrar(p_desde) and public._venta_puede_cobrar(p_hacia)) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o quien cobra los dos pedidos' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.orders where id = p_desde for update;
  select * into b from public.orders where id = p_hacia for update;
  if a.id is null or b.id is null then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if a.status <> 'cancelled' then raise exception 'NO_CANCELADO: el pago solo se pasa desde un pedido cancelado'; end if;
  if b.status = 'cancelled' then raise exception 'DESTINO_CANCELADO: el pedido nuevo está cancelado'; end if;
  if not public._mismo_cliente(a.id, b.id) then raise exception 'OTRO_CLIENTE: los dos pedidos deben ser del mismo cliente'; end if;

  select * into ma from public.v_order_money where order_id = a.id;
  select * into mb from public.v_order_money where order_id = b.id;
  v_libre := greatest(coalesce(ma.cobrado_neto, 0) - coalesce(ma.reembolso_pendiente, 0), 0);
  if v_libre <= 0 then raise exception 'SIN_DINERO: el pedido cancelado ya no tiene dinero por aplicar'; end if;

  v_cupo := case when p_modo = 'pasar' then greatest(coalesce(mb.saldo, 0), 0) else greatest(coalesce(mb.cobrado_neto, 0), 0) end;
  v_cupo := least(v_cupo, v_libre);
  if v_cupo <= 0 then
    raise exception '%', case when p_modo = 'pasar' then 'DESTINO_PAGADO: ese pedido ya está pagado; si es el mismo dinero, usa «Es el mismo pago»'
                              else 'DESTINO_SIN_COBRO: ese pedido no tiene el pago registrado; usa «Pasar el pago»' end;
  end if;

  for e in select * from public._cobros_vivos(a.id) loop
    exit when v_mover + e.amount > v_cupo + 0.001;
    v_nota := case when p_modo = 'pasar' then 'Pasa al pedido ' || coalesce(b.external_ref, '') || ': ' || v_motivo
                   else 'Duplicado: el mismo pago está registrado en ' || coalesce(b.external_ref, '') || ': ' || v_motivo end;
    perform public._w2_asiento(case when v_n = 0 then p_op_id else gen_random_uuid() end, a.id, 'out', e.method, e.amount, public.hoy_local(),
              null, null, null, e.bank_account_id, null, e.id, left(v_nota, 400));
    if p_modo = 'pasar' then
      perform public._w2_asiento(gen_random_uuid(), b.id, 'in', e.method, e.amount, e.value_date, null, null,
                case when e.method in ('tarjeta', 'stripe') then null else e.external_ref end,
                e.bank_account_id, concat_ws(';', nullif(e.evidence_ref, ''), 'viene_de=' || e.id),
                null, left('Viene del pedido cancelado ' || coalesce(a.external_ref, '') || ': ' || v_motivo, 400));
    end if;
    v_mover := v_mover + e.amount; v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'NO_CABE: ningún cobro completo del cancelado cabe en ese pedido (debe o tiene registrado menos); revísalo con Dirección';
  end if;

  perform public._w2_recalc_payment_status(a.id);
  perform public._w2_recalc_payment_status(b.id);
  begin
    perform public.log_audit(case when p_modo = 'pasar' then 'Pago pasado a otro pedido' else 'Pago duplicado corregido' end,
      'order:' || a.id, jsonb_build_object('desde', a.external_ref, 'hacia', b.external_ref, 'monto', v_mover, 'motivo', v_motivo)::text, 'Dinero');
  exception when others then null;
  end;
  return public._w2_op_finish(p_op_id, 'pago_a_otro_pedido', v_req,
    jsonb_build_object('status', 'applied', 'modo', p_modo, 'monto', v_mover, 'cobros', v_n,
                       'queda', v_libre - v_mover, 'desde', a.external_ref, 'hacia', b.external_ref));
end;
$function$;
revoke all on function public.pasar_pago_a_pedido(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.pasar_pago_a_pedido(uuid, uuid, uuid, text, text) to authenticated;

-- Para el pedido nuevo: dinero de cancelados del mismo cliente que todavía no se devolvió ni se pasó.
create or replace function public.pagos_por_aplicar(p_order uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
begin
  if not public._venta_puede_cobrar(p_order) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('order_id', c.id, 'folio', c.external_ref, 'fecha', c.created_at,
             'dinero', greatest(m.cobrado_neto - m.reembolso_pendiente, 0)) order by c.created_at desc)
      from public.orders c join public.v_order_money m on m.order_id = c.id
     where c.status = 'cancelled' and c.id <> p_order and public._mismo_cliente(p_order, c.id)
       and m.cobrado_neto - m.reembolso_pendiente > 0.009
       and exists (select 1 from public._cobros_vivos(c.id))), '[]'::jsonb);
end;
$$;
revoke all on function public.pagos_por_aplicar(uuid) from public, anon;
grant execute on function public.pagos_por_aplicar(uuid) to authenticated;
