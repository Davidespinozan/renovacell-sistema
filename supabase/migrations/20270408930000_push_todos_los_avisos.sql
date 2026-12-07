-- PUSH DE TODOS LOS AVISOS DEL EQUIPO (7 dic 2026, Alberto, Blanca y Alejandra: «no me llegan las notificaciones en la
-- compu»). Solo una lista de avisos comerciales salía al dispositivo; los de operación (entrega cambiada, sin ubicación,
-- compra por recibir, regreso a preparar, pedido nuevo, cancelaciones…) se quedaban en la campana. Ahora sale al
-- dispositivo todo aviso del equipo, menos los del chat (screen 'chat': esos ya tienen su push por mensaje).
--   · aviso_push_carga: destinatarios solo del equipo (nunca doctores) y «urgente» solo para la lista comercial de antes
--     (los demás son avisos normales: se quitan solos y no vibran fuerte).
--   · cc_aviso_push: dispara con cualquier aviso que no sea del chat.
-- Rollback: 20270408880000 (trigger con la lista y aviso_push_carga sin «urgente»).
CREATE OR REPLACE FUNCTION public.aviso_push_carga(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n public.notifications; v_perfiles uuid[];
begin
  if not public._cc_es_service() then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into n from public.notifications where id = p_id;
  if not found then return null; end if;
  select array_agg(p.id) into v_perfiles from public.profiles p
   where p.active and p.role_id <> 'doctor'
     and (p.id = any (coalesce(n.user_ids, '{}')) or p.role_id = any (coalesce(n.roles, '{}')));
  if coalesce(array_length(v_perfiles, 1), 0) = 0 then return null; end if;
  return jsonb_build_object('perfiles', to_jsonb(v_perfiles), 'kind', n.kind, 'body', n.body, 'conversation_id', n.conversation_id,
    'urgente', coalesce(n.kind, '') in ('handoff_asignado', 'handoff_aviso', 'handoff_escalado', 'handoff_sin_vendedor', 'retoma', 'cliente_escribe',
                                        'senal_compra', 'verificacion_wa', 'link_pago', 'error_app', 'envio_chofer', 'envio_regreso', 'efectivo_chofer'),
    'title', case n.kind when 'handoff_asignado' then '🔔 Cliente esperando' when 'retoma' then '🔔 Tu cliente volvió a escribir'
                         when 'cliente_escribe' then '💬 Tu cliente está escribiendo' when 'handoff_escalado' then '⚠️ Cliente sin atender'
                         when 'handoff_sin_vendedor' then '⚠️ Solicitud sin vendedor' when 'handoff_aviso' then '⏰ Cliente esperando'
                         when 'senal_compra' then '🛒 Señal de compra' when 'verificacion_wa' then '🪪 Verificar a un cliente'
                         when 'link_pago' then '💳 Te piden link de pago' when 'error_app' then '⚠️ Error en la app'
                         when 'envio_chofer' then '🚚 Cambio de entrega' when 'envio_regreso' then '📦 Pedido regresó al almacén'
                         when 'efectivo_chofer' then '💵 Efectivo recibido' when 'pedido_entregado' then '✅ Pedido entregado' when 'difusion' then '📣 Renovacell'
                         when 'pedido_nuevo' then '🧾 Pedido nuevo' when 'entrega_cambiada' then '🚚 Cambio de entrega' when 'compra_por_recibir' then '📦 Factura por recibir'
                         when 'pedido_cancelado' then '❌ Pedido cancelado' else 'Renovacell' end);
end;
$function$;

drop trigger if exists cc_aviso_push on public.notifications;
create trigger cc_aviso_push after insert on public.notifications for each row
  when (new.screen is distinct from 'chat')
  execute function public._cc_aviso_push_tr();
