-- AVISOS DEL PEDIDO AL DOCTOR (16 dic 2026, David · fase 3 del portal): campana del portal + celular (si activó avisos).
-- Mismos hechos que ya le llegan por correo (comm_outbox): pago recibido, transferencia no confirmada, en camino / listo para
-- recoger, entregado, reembolso; y factura lista (al timbrarse). Sin WhatsApp (Toño, 4 dic: no saturar al cliente).
-- La cancelación ya le avisa en la campana desde el flujo de cancelación (no se duplica aquí).
-- kind 'doc_*': aviso_push_carga deja pasar a doctores SOLO con esos avisos (los del equipo siguen sin llegarles).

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

create or replace function public._doc_aviso_comm_tr()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_folio text; v_body text; v_es_doc boolean; v_monto text;
begin
  if new.profile_id is null or new.order_id is null then return new; end if;
  select (p.role_id = 'doctor') into v_es_doc from public.profiles p where p.id = new.profile_id;
  if not coalesce(v_es_doc, false) then return new; end if;
  select coalesce(o.external_ref, '') into v_folio from public.orders o where o.id = new.order_id;
  v_monto := case when (new.payload ->> 'monto') ~ '^[0-9.]+$' then ' de $' || to_char((new.payload ->> 'monto')::numeric, 'FM999,999,990.00') else '' end;
  v_body := case new.plantilla
    when 'pago_recibido' then 'Recibimos tu pago' || v_monto || ' del pedido ' || v_folio || '.'
    when 'pago_rechazado' then 'No pudimos confirmar tu pago del pedido ' || v_folio || '. Revisa el motivo en Mis pedidos.'
    when 'pedido_enviado' then case when new.payload ->> 'metodo' = 'recoge' then 'Tu pedido ' || v_folio || ' está listo para recoger.' else 'Tu pedido ' || v_folio || ' va en camino.' end
    when 'pedido_entregado' then 'Tu pedido ' || v_folio || ' fue entregado.'
    when 'reembolso_realizado' then 'Te devolvimos' || v_monto || ' del pedido ' || v_folio || '.'
  end;
  if v_body is null then return new; end if;
  perform public._cc_notificar('doc_' || new.plantilla, null, array[new.profile_id], null, v_body, 'pedidosdr', 'doc:' || new.event_key);
  return new;
exception when others then return new;   -- un aviso nunca tumba el correo
end $$;
drop trigger if exists trg_doc_aviso_comm on public.comm_outbox;
create trigger trg_doc_aviso_comm after insert on public.comm_outbox for each row execute function public._doc_aviso_comm_tr();

create or replace function public._doc_aviso_factura_tr()
returns trigger language plpgsql security definer set search_path = public as $$
declare o record; v_doc uuid; v_folio text;
begin
  if new.status <> 'timbrado' or (tg_op = 'UPDATE' and old.status = 'timbrado') or new.order_id is null then return new; end if;
  select id, external_ref, doctor_id, customer_id into o from public.orders where id = new.order_id;
  v_doc := o.doctor_id;
  if v_doc is null then select c.profile_id into v_doc from public.customers c where c.id = o.customer_id; end if;
  if v_doc is null or not exists (select 1 from public.profiles p where p.id = v_doc and p.role_id = 'doctor') then return new; end if;
  v_folio := nullif(concat_ws('-', new.serie, new.folio), '');
  perform public._cc_notificar('doc_factura_lista', null, array[v_doc], null,
    'Tu factura ' || coalesce(v_folio || ' ', '') || 'del pedido ' || coalesce(o.external_ref, '') || ' está lista. Descárgala en Mis pedidos.',
    'pedidosdr', 'doc:factura:' || new.id::text);
  return new;
exception when others then return new;
end $$;
drop trigger if exists trg_doc_aviso_factura on public.fiscal_documents;
create trigger trg_doc_aviso_factura after insert or update of status on public.fiscal_documents for each row execute function public._doc_aviso_factura_tr();
