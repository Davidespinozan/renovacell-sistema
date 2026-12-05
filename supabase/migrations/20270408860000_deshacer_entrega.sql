-- DESHACER ENTREGA (5 dic 2026, Alberto: «si un pedido ya se entregó, ¿se puede hacer devolución? le piqué a uno por error
-- y sale como que se entregó, pero no»). S580724 era entrega con chofer y se marcó «Listo para recoger» → «Entregado en
-- sucursal» por error. «Entregado» era un estado final sin regreso. Este comando lo regresa a «Preparado · listo para
-- salir» (packed), como si nunca hubiera salido:
--   · solo Almacén o Dirección, con motivo escrito; solo entregas de los últimos 7 días;
--   · NO si ya se registró un cobro desde que salió (el dinero lo corrige Dirección primero);
--   · el producto no se mueve: sigue descontado del inventario (está preparado);
--   · la forma de salida (method/carrier/tracking) vuelve a la que tenía antes de salir; se borra «quién lo recogió»;
--   · las asignaciones de envío de ese viaje se cancelan (se vuelve a asignar desde «Pedidos listos»).
-- Los correos/WhatsApp que ya le llegaron al cliente no se pueden retirar.

-- 1) El estado «entregado» sigue siendo final, salvo este comando.
create or replace function public.orders_estado_terminal()
 returns trigger
 language plpgsql
as $function$
BEGIN
  IF current_setting('renovacell.purge', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    -- DESHACER ENTREGA: único regreso permitido desde «entregado», y solo a «preparado», por deshacer_entrega().
    IF OLD.status = 'delivered' AND NEW.status = 'packed' AND current_setting('renovacell.deshacer_entrega', true) = 'on' THEN
      RETURN NEW;
    END IF;
    IF OLD.status IN ('cancelled', 'fulfilled')
       OR (OLD.status = 'delivered' AND NEW.status NOT IN ('delivered', 'fulfilled')) THEN
      RAISE EXCEPTION 'ESTADO_TERMINAL: un pedido % no puede cambiar de estado (intento % → %).', OLD.status, OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END; $function$;

-- 2) El comando.
create or replace function public.deshacer_entrega(p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public.auth_role();
  v_ord record;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_entregado timestamptz; v_salio timestamptz; v_cobros int; v_prev jsonb; v_meta jsonb; v_k text; v_quien text; v_envios int := 0;
begin
  if not (v_rol = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: solo Almacén o Dirección deshacen una entrega';
  end if;
  if length(v_motivo) < 3 then
    raise exception 'MOTIVO_REQUERIDO: escribe por qué deshaces la entrega';
  end if;

  select id, status, external_ref, shipping_meta into v_ord from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if v_ord.status <> 'delivered' then
    raise exception 'NO_ENTREGADO: el pedido no está marcado como entregado (está %)', v_ord.status;
  end if;

  -- Cuándo salió y cuándo se entregó (bitácora de pedidos: orders_audit_trigger).
  select max(created_at) into v_entregado from public.audit_logs
   where resource_type = 'orders' and resource_id = p_order::text and payload ->> 'status' = 'delivered';
  select max(created_at) into v_salio from public.audit_logs
   where resource_type = 'orders' and resource_id = p_order::text and payload ->> 'status' = 'shipped';
  if v_entregado is not null and v_entregado < now() - interval '7 days' then
    raise exception 'ENTREGA_ANTIGUA: solo se deshace una entrega de los últimos 7 días; para algo más viejo usa una devolución';
  end if;

  select count(*) into v_cobros from public.payment_entries
   where order_id = p_order and direction = 'in' and created_at >= coalesce(v_salio, v_entregado, now());
  if v_cobros > 0 then
    raise exception 'COBRO_AL_ENTREGAR: ya se registró un cobro desde que salió; pide a Dirección que corrija el cobro antes de deshacer la entrega';
  end if;

  -- Forma de salida como estaba ANTES de salir (último estado «packed» en la bitácora).
  select payload -> 'shipping_meta' into v_prev from public.audit_logs
   where resource_type = 'orders' and resource_id = p_order::text and payload ->> 'status' = 'packed'
     and (v_salio is null or created_at <= v_salio)
   order by created_at desc limit 1;
  v_meta := coalesce(v_ord.shipping_meta, '{}'::jsonb) - 'recogio' - 'recogido_at';
  foreach v_k in array array['method','carrier','tracking'] loop
    if v_prev is not null and v_prev ? v_k then v_meta := jsonb_set(v_meta, array[v_k], v_prev -> v_k);
    else v_meta := v_meta - v_k; end if;
  end loop;

  perform public._w1_trusted(true);
  perform set_config('renovacell.deshacer_entrega', 'on', true);
  update public.orders set status = 'packed', shipping_meta = v_meta where id = p_order;
  perform set_config('renovacell.deshacer_entrega', '', true);
  -- Envíos de ese viaje: cancelados (se vuelve a asignar desde «Pedidos listos»).
  update public.shipments set status = 'cancelado' where order_id = p_order and coalesce(status, '') <> 'cancelado';
  get diagnostics v_envios = row_count;
  perform public._w1_trusted(false);

  select coalesce(nullif(btrim(full_name), ''), case v_rol when 'admin' then 'Dirección' else 'Almacén' end)
    into v_quien from public.profiles where id = v_uid;
  v_quien := coalesce(v_quien, case v_rol when 'admin' then 'Dirección' else 'Almacén' end);
  begin
    perform public.log_audit('Entrega deshecha', coalesce(v_ord.external_ref, p_order::text), 'Motivo: ' || v_motivo, v_quien);
    perform public._cc_notificar('entrega_deshecha', null, null, array['admin','warehouse'],
      v_quien || ' deshizo la entrega del pedido ' || coalesce(v_ord.external_ref, '') || ': vuelve a «Pedidos listos». Motivo: «' || left(v_motivo, 160) || '»',
      'cola', 'entrega_deshecha:' || p_order::text || ':' || extract(epoch from now())::bigint::text);
  exception when others then raise warning 'DESHACER: aviso/bitácora fallaron para % (%)', v_ord.external_ref, sqlerrm;
  end;

  return jsonb_build_object('order_id', p_order, 'folio', v_ord.external_ref, 'status', 'packed', 'envios_cancelados', v_envios);
end;
$function$;

revoke all on function public.deshacer_entrega(uuid, text) from public, anon;
grant execute on function public.deshacer_entrega(uuid, text) to authenticated;
