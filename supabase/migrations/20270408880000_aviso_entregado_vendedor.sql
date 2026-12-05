-- AVISO «PEDIDO ENTREGADO» AL VENDEDOR (5 dic 2026, David: «a los vendedores no les avisa cuando su paquete está
-- entregado»). Al pasar un pedido a delivered —chofer, recoger en sucursal, paquetería/rastreo automático o a mano— le
-- llega a su vendedor (shipping_meta.seller_profile_id) un aviso en la campana con push (mismo camino que «pedido nuevo»).
-- event_key por pedido: si se deshace y se vuelve a entregar, no se repite. Un aviso nunca tumba la entrega.
-- Rollback: drop trigger trg_aviso_entregado_vendedor on public.orders; drop function public._aviso_entregado_vendedor();
create or replace function public._aviso_entregado_vendedor() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_seller uuid; v_cliente text;
begin
  v_seller := nullif(new.shipping_meta ->> 'seller_profile_id', '')::uuid;
  if v_seller is null then return new; end if;
  select c.full_name into v_cliente from public.customers c where c.id = new.customer_id;
  perform public._cc_notificar('pedido_entregado', null, array[v_seller], null,
    format('Entregado: %s%s', coalesce(new.external_ref, 'pedido sin folio'), coalesce(' · ' || nullif(btrim(v_cliente), ''), '')),
    null, 'pedido_entregado_vendedor:' || new.id::text);
  return new;
exception when others then
  raise warning 'aviso de pedido entregado no emitido: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public._aviso_entregado_vendedor() from public, anon, authenticated;

drop trigger if exists trg_aviso_entregado_vendedor on public.orders;
create trigger trg_aviso_entregado_vendedor after update of status on public.orders
  for each row when (new.status = 'delivered' and old.status is distinct from 'delivered')
  execute function public._aviso_entregado_vendedor();

-- Push al teléfono (mismo trigger de la campana, con «pedido_entregado» en la lista) y su título.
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
  v_perfiles := coalesce(n.user_ids, '{}') || coalesce((select array_agg(p.id) from public.profiles p where p.active and p.role_id = any (coalesce(n.roles, '{}'))), '{}');
  if coalesce(array_length(v_perfiles, 1), 0) = 0 then return null; end if;
  return jsonb_build_object('perfiles', to_jsonb(v_perfiles), 'kind', n.kind, 'body', n.body, 'conversation_id', n.conversation_id,
    'title', case n.kind when 'handoff_asignado' then '🔔 Cliente esperando' when 'retoma' then '🔔 Tu cliente volvió a escribir'
                         when 'cliente_escribe' then '💬 Tu cliente está escribiendo' when 'handoff_escalado' then '⚠️ Cliente sin atender'
                         when 'handoff_sin_vendedor' then '⚠️ Solicitud sin vendedor' when 'handoff_aviso' then '⏰ Cliente esperando'
                         when 'senal_compra' then '🛒 Señal de compra' when 'verificacion_wa' then '🪪 Verificar a un cliente'
                         when 'link_pago' then '💳 Te piden link de pago' when 'error_app' then '⚠️ Error en la app'
                         when 'envio_chofer' then '🚚 Cambio de entrega' when 'envio_regreso' then '📦 Pedido regresó al almacén'
                         when 'efectivo_chofer' then '💵 Efectivo recibido' when 'pedido_entregado' then '✅ Pedido entregado' when 'difusion' then '📣 Renovacell' else 'Renovacell' end);
end;
$function$;

drop trigger if exists cc_aviso_push on public.notifications;
create trigger cc_aviso_push after insert on public.notifications for each row
  when (new.kind = any (array['handoff_asignado', 'handoff_aviso', 'handoff_escalado', 'handoff_sin_vendedor', 'retoma', 'cliente_escribe',
    'senal_compra', 'verificacion_wa', 'link_pago', 'error_app', 'envio_chofer', 'envio_regreso', 'efectivo_chofer', 'difusion', 'pedido_entregado']))
  execute function public._cc_aviso_push_tr();
