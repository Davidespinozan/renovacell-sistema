-- REGRESAR A PREPARAR · arreglo (4 dic 2026): el regreso fallaba con «op_id null» en inventory_movements; cada movimiento
-- del kardex necesita su operación registrada (inventory_operations, kind 'ajuste'). Solo funciones.

create or replace function public.regresar_a_preparar(p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public.auth_role();
  v_ord record; r record;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_ref text; v_nuevo text; v_piezas int := 0; v_attempt text; v_quien text; v_op uuid := gen_random_uuid();
begin
  if not (v_rol = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: solo Almacén o Dirección regresan un pedido a preparar';
  end if;
  if length(v_motivo) < 3 then
    raise exception 'MOTIVO_REQUERIDO: escribe por qué lo regresas';
  end if;

  select id, status, payment_status, external_ref into v_ord from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if v_ord.status <> 'packed' then
    raise exception 'PEDIDO_NO_EMPACADO: solo se regresa un pedido preparado que no ha salido (está %)', v_ord.status;
  end if;
  if exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'PEDIDO_CANCELADO: el pedido está cancelado';
  end if;

  select status into v_attempt from public.shipping_attempts
   where order_id = p_order and status in ('pending','succeeded','unknown_requires_reconciliation') limit 1;
  if found then
    raise exception 'GUIA_ACTIVA: el pedido ya tiene guía de paquetería; primero hay que anularla';
  end if;
  if exists (select 1 from public.shipments s
              where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado'
                and (s.dispatched_at is not null or s.status in ('despachado','in_transit','out_for_delivery','delivered','incident')
                     or nullif(btrim(coalesce(s.tracking_number, '')), '') is not null)) then
    raise exception 'YA_SALIO: el pedido ya salió o ya tiene guía; no se puede regresar a preparar';
  end if;

  v_ref := 'Regreso a preparar ' || coalesce(v_ord.external_ref, p_order::text) || ': ' || left(v_motivo, 200);

  -- lotes en orden determinista (mismo orden que surtir_pedido: evita deadlocks)
  perform 1 from public.lots where id in (select m.lot_id from public.inventory_movements m where m.order_id = p_order)
   order by id for update;

  for r in
    select m.lot_id, m.order_item_id, sum(-m.change)::int as neto
      from public.inventory_movements m
     where m.order_id = p_order
       and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
     group by m.lot_id, m.order_item_id
    having sum(-m.change) > 0
     order by m.lot_id
  loop
    update public.lots set quantity = quantity + r.neto where id = r.lot_id;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id)
    values (r.lot_id, r.neto, 'ajuste', v_ref, v_uid, v_op, p_order, r.order_item_id);
    v_piezas := v_piezas + r.neto;
  end loop;

  -- asignación a chofer que todavía no sale: se cancela (se vuelve a asignar al empacar de nuevo)
  update public.shipments set status = 'cancelado'
   where order_id = p_order and dispatched_at is null and coalesce(status, '') not in ('cancelado','despachado','in_transit','out_for_delivery','delivered','incident');

  v_nuevo := case when v_ord.payment_status = 'paid' then 'paid' else 'pending_payment' end;
  perform public._w1_trusted(true);
  update public.orders set status = v_nuevo where id = p_order;
  perform public._w1_trusted(false);
  update public.order_items set lot_id = null where order_id = p_order;

  begin
    delete from public.notifications
     where body = format('Pedido %s surtido · por empacar', v_ord.external_ref) and roles @> array['warehouse'];
  exception when others then raise warning 'REGRESO: no se limpió el aviso de % (%)', v_ord.external_ref, sqlerrm;
  end;

  select coalesce(nullif(btrim(full_name), ''), case v_rol when 'admin' then 'Dirección' else 'Almacén' end)
    into v_quien from public.profiles where id = v_uid;
  v_quien := coalesce(v_quien, case v_rol when 'admin' then 'Dirección' else 'Almacén' end);
  begin
    perform public.log_audit('Regresado a preparar', coalesce(v_ord.external_ref, p_order::text), 'Motivo: ' || v_motivo, v_quien);
    perform public._cc_notificar('regreso_preparar', null, null, array['admin','warehouse'],
      v_quien || ' regresó el pedido ' || coalesce(v_ord.external_ref, '') || ' a «Por preparar». Motivo: «' || left(v_motivo, 160) || '»',
      'surtido', 'regreso_preparar:' || p_order::text || ':' || extract(epoch from now())::bigint::text);
  exception when others then raise warning 'REGRESO: aviso/bitácora fallaron para % (%)', v_ord.external_ref, sqlerrm;
  end;

  -- cada movimiento del kardex pertenece a una operación registrada (op_id NOT NULL + FK diferida)
  perform public._w1_op_finish(v_op, 'ajuste', jsonb_build_object('order', p_order, 'regreso_a_preparar', true, 'motivo', v_motivo),
    jsonb_build_object('status', 'applied', 'order_id', p_order, 'order_status', v_nuevo, 'piezas', v_piezas));
  return jsonb_build_object('order_id', p_order, 'folio', v_ord.external_ref, 'status', v_nuevo, 'piezas', v_piezas);
end;
$function$;

revoke all on function public.regresar_a_preparar(uuid, text) from public, anon;
grant execute on function public.regresar_a_preparar(uuid, text) to authenticated;
