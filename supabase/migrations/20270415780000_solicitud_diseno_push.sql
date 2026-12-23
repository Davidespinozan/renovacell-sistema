-- AVISO DE DISEÑO AL CELULAR / COMPUTADORA (23 dic 2026, Alberto: «no me notifica cuando hay una [solicitud de diseño],
-- que me notifique y que marque así como los mensajes»).
-- La solicitud de recurso se avisa en la campana como aviso general (screen 'dis_solicitudes', sin roles ni personas):
-- quien pide no puede saber quién tiene Diseño (no lee los perfiles ajenos). Por eso aviso_push_carga no encontraba a
-- nadie y el push nunca salía. Ahora ese aviso le llega por push a quien tiene la capacidad 'diseno' (menos a quien pidió).
-- Igual a la versión de 20270415300000_avisos_pedido_doctor + esa audiencia + el título «🎨 Solicitud de diseño».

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
   where p.active and (p.role_id <> 'doctor' or coalesce(n.kind, '') like 'doc\_%')   -- doctores: solo avisos de SUS pedidos (16 dic 2026)
     and (p.id = any (coalesce(n.user_ids, '{}')) or p.role_id = any (coalesce(n.roles, '{}'))
          -- SOLICITUD DE DISEÑO (23 dic 2026): aviso general de Diseño → a quien tiene la capacidad, no a quien pidió.
          or (n.screen = 'dis_solicitudes' and n.user_ids is null and n.roles is null and p.role_id <> 'doctor'
              and coalesce(p.meta -> 'capabilities', '[]'::jsonb) ? 'diseno' and p.id is distinct from n.created_by));
  if coalesce(array_length(v_perfiles, 1), 0) = 0 then return null; end if;
  return jsonb_build_object('perfiles', to_jsonb(v_perfiles), 'kind', n.kind, 'body', n.body, 'conversation_id', n.conversation_id,
    'urgente', coalesce(n.kind, '') in ('handoff_asignado', 'handoff_aviso', 'handoff_escalado', 'handoff_sin_vendedor', 'retoma', 'cliente_escribe',
                                        'senal_compra', 'verificacion_wa', 'link_pago', 'error_app', 'envio_chofer', 'envio_regreso', 'efectivo_chofer'),
    'title', case when n.screen = 'dis_solicitudes' then '🎨 Solicitud de diseño' else
               case n.kind when 'handoff_asignado' then '🔔 Cliente esperando' when 'retoma' then '🔔 Tu cliente volvió a escribir'
                         when 'cliente_escribe' then '💬 Tu cliente está escribiendo' when 'handoff_escalado' then '⚠️ Cliente sin atender'
                         when 'handoff_sin_vendedor' then '⚠️ Solicitud sin vendedor' when 'handoff_aviso' then '⏰ Cliente esperando'
                         when 'senal_compra' then '🛒 Señal de compra' when 'verificacion_wa' then '🪪 Verificar a un cliente'
                         when 'link_pago' then '💳 Te piden link de pago' when 'error_app' then '⚠️ Error en la app'
                         when 'envio_chofer' then '🚚 Cambio de entrega' when 'envio_regreso' then '📦 Pedido regresó al almacén'
                         when 'efectivo_chofer' then '💵 Efectivo recibido' when 'pedido_entregado' then '✅ Pedido entregado' when 'difusion' then '📣 Renovacell'
                         when 'pedido_nuevo' then '🧾 Pedido nuevo' when 'entrega_cambiada' then '🚚 Cambio de entrega' when 'compra_por_recibir' then '📦 Factura por recibir'
                         when 'pedido_cancelado' then '❌ Pedido cancelado' else 'Renovacell' end end);
end;
$function$;
