-- CORREGIR UNA GUÍA EQUIVOCADA ANTES DE DARLE SALIDA (8 dic 2026, Alberto: «no me deja editar la guía, me equivoqué»).
-- anular_guia exigía pedido «shipped»; desde el 7 dic la guía se guarda sin dar salida y el pedido queda «packed», así que
-- la anulación (y con ella registrar la correcta) quedaba bloqueada. Único cambio: acepta también 'packed'.
-- Rollback: volver a aplicar anular_guia con «if o.status <> 'shipped'».
CREATE OR REPLACE FUNCTION public.anular_guia(p_op_id uuid, p_order uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- PAQ-B · Anula la guía de paquetería de un pedido que AÚN NO sale del local y lo deja listo para generar otra.
-- La paquetería no ofrece anular por API: una guía sin usar simplemente no se entrega. Aquí se deja constancia y se
-- libera el pedido. No toca inventario ni dinero (el pedido ya estaba surtido y, en su caso, cobrado).
declare
  v_rol text := public.auth_role(); v_uid uuid := auth.uid();
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_req jsonb; v_prev jsonb; v_res jsonb; o record; s public.shipments; v_estado text;
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if v_rol is null or v_rol not in ('admin', 'warehouse') then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o Empaque anulan una guía';
  end if;
  v_req := jsonb_build_object('order', p_order, 'motivo', v_motivo);
  v_prev := public._w1_op_begin(p_op_id, 'anulacion_guia', v_req);
  if v_prev is not null then return v_prev; end if;
  if v_motivo is null or length(v_motivo) < 3 or length(v_motivo) > 200 then
    raise exception 'MOTIVO_REQUERIDO: indica por qué se anula la guía (3 a 200 caracteres)';
  end if;

  select id, status, external_ref into o from public.orders where id = p_order for update;   -- una anulación a la vez por pedido
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  -- 8 dic 2026: desde el 7 dic guardar la guía ya NO da salida (el pedido sigue «packed» con su guía). Alberto se equivocó
  -- de número y no había cómo corregirla: también se anula la guía de un pedido empacado que aún no sale.
  if o.status not in ('shipped', 'packed') then
    raise exception 'PEDIDO_NO_ENVIADO: solo se anula la guía de un pedido empacado o enviado (este está %)', o.status;
  end if;
  select * into s from public.shipments where order_id = p_order and paquete = 0 and tracking_number is not null for update;
  if not found then raise exception 'SIN_GUIA: ese pedido no tiene una guía de paquetería'; end if;
  if s.driver_id is not null then raise exception 'ENVIO_CON_CHOFER: ese envío lo lleva un chofer propio; no es una guía de paquetería'; end if;
  if s.status in ('delivered', 'cancelado') then raise exception 'ENVIO_CERRADO: ese envío ya está %', s.status; end if;
  if nullif(btrim(coalesce(s.pickup_confirmation, '')), '') is not null then
    raise exception 'RECOLECCION_AGENDADA: cancela primero la recolección agendada con la paquetería';
  end if;
  -- El paquete debe seguir en el local: si la paquetería ya reporta cualquier movimiento, lo que procede es una devolución.
  select t.estado into v_estado from public.shipment_tracking t where t.shipment_id = s.id;
  if v_estado is not null and v_estado <> 'sin_eventos' then
    raise exception 'PAQUETE_EN_PAQUETERIA: la paquetería ya reporta movimiento (%); no se anula la guía, registra una devolución', v_estado;
  end if;
  if exists (select 1 from public.shipping_attempts a where a.order_id = p_order and a.paquete = 0 and a.status in ('pending', 'unknown_requires_reconciliation')) then
    raise exception 'GUIA_EN_PROCESO: hay una guía en creación o en estado desconocido para este pedido; no se anula hasta resolverla';
  end if;

  update public.shipping_attempts
     set status = 'voided_manual', voided_by = v_uid, voided_at = now(),
         void_reference = left('Anulada en el sistema: ' || v_motivo, 240), updated_at = now()
   where order_id = p_order and paquete = 0 and status = 'succeeded';

  -- El envío queda como constancia: cancelado, con su número en `provider_meta.anulada` y SIN número activo (así el
  -- pedido admite una guía nueva y nada vuelve a tratar la anulada como vigente).
  update public.shipments
     set status = 'cancelado', tracking_number = null,
         provider_meta = coalesce(provider_meta, '{}'::jsonb) || jsonb_build_object('anulada',
           jsonb_build_object('tracking', s.tracking_number, 'motivo', v_motivo, 'por', v_uid, 'at', now()))
   where id = s.id;

  -- El pedido vuelve a "empacado" (transición que solo hace el servidor) y pierde los datos de la guía anulada.
  perform set_config('app.trusted', 'on', true);
  update public.orders
     set status = 'packed',
         shipping_meta = coalesce(shipping_meta, '{}'::jsonb) - 'carrier' - 'tracking' - 'label_url' - 'method'
   where id = p_order;
  -- El aviso "tu pedido va en camino" con el número anulado, si aún no salió, ya no debe salir.
  update public.comm_outbox
     set status = 'fallido', last_error = left('GUIA_ANULADA: la guía ' || s.tracking_number || ' de este aviso se anuló, no reenviar', 300)
   where order_id = p_order and plantilla = 'pedido_enviado' and status = 'pendiente';
  perform set_config('app.trusted', v_trusted, true);

  begin
    perform public.log_audit('Guía anulada', coalesce(o.external_ref, p_order::text), 'guía ' || s.tracking_number || ' · ' || v_motivo, 'Logística');
  exception when others then null;   -- la bitácora de aplicación nunca bloquea la operación
  end;

  v_res := jsonb_build_object('status', 'applied', 'order_id', p_order, 'guia_anulada', s.tracking_number, 'order_status', 'packed');
  return public._w1_op_finish(p_op_id, 'anulacion_guia', v_req, v_res);
end;
$function$;
