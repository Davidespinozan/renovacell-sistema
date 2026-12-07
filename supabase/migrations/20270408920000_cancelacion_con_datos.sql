-- ============================================================================
-- 7 dic 2026 · Toño: «cuando me mandan aprobar una cancelación no me aparece de quién es o por qué».
-- La solicitud guarda el NOMBRE de quien la pidió y el aviso dice quién, de qué cliente, cuánto y si ya estaba pagado.
-- Rollback: definición anterior de solicitar_cancelacion (20261215120000) y drop column solicitante_nombre.
-- ============================================================================
alter table public.order_cancel_requests add column if not exists solicitante_nombre text;
update public.order_cancel_requests r set solicitante_nombre = p.full_name
  from public.profiles p where p.id = r.requested_by and r.solicitante_nombre is null;

create or replace function public.solicitar_cancelacion(p_order uuid, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_role text := public.auth_role(); v_uid uuid := auth.uid(); o record; r public.order_cancel_requests;
        v_motivo text := btrim(coalesce(p_reason, '')); v_quien text; v_cliente text;
begin
  if v_uid is null or v_role not in ('pos', 'warehouse', 'packing', 'billing') then
    raise exception 'NO_AUTORIZADO: Dirección cancela directo; los demás solicitan' using errcode = 'insufficient_privilege';
  end if;
  if not public._cancel_req_ve_pedido(p_order) then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO: explica por qué se cancela' using errcode = 'check_violation'; end if;
  select id, external_ref, status, total, payment_status, shipping_meta, customer_id into o from public.orders where id = p_order for update;
  if o.status in ('shipped', 'delivered', 'fulfilled') then raise exception 'USAR_DEVOLUCION: el pedido ya salió; registra una devolución' using errcode = 'check_violation'; end if;
  if o.status not in ('draft', 'pending_payment', 'paid', 'picking', 'packed') then raise exception 'ESTADO_INVALIDO: %', o.status using errcode = 'check_violation'; end if;
  select * into r from public.order_cancel_requests where order_id = p_order and status = 'pendiente';
  if found then return jsonb_build_object('id', r.id, 'status', 'pendiente', 'idempotente', true); end if;
  select full_name into v_quien from public.profiles where id = v_uid;
  v_cliente := coalesce(nullif(btrim(o.shipping_meta -> 'customer' ->> 'name'), ''), (select c.full_name from public.customers c where c.id = o.customer_id), 'cliente');
  insert into public.order_cancel_requests (order_id, requested_by, requester_role, reason, solicitante_nombre)
    values (p_order, v_uid, v_role, left(v_motivo, 500), v_quien) returning * into r;
  perform public._cc_notificar('cancelacion_solicitada', null, null, array['admin'],
    coalesce(v_quien, 'Alguien del equipo') || ' pide cancelar ' || coalesce(o.external_ref, 'un pedido') || ' de ' || v_cliente
      || ' ($' || to_char(coalesce(o.total, 0), 'FM999,999,990') || case when o.payment_status = 'paid' then ', ya pagado' when o.payment_status = 'parcial' then ', con abono' else '' end
      || '): ' || left(v_motivo, 140), 'av_ventas', 'cancel_req:' || r.id::text);
  return jsonb_build_object('id', r.id, 'status', 'pendiente', 'idempotente', false);
end;
$function$;
alter function public.solicitar_cancelacion(uuid, text) owner to postgres;
