-- LÍNEA DE TIEMPO DEL PEDIDO PARA EL DOCTOR (16 dic 2026, David · fase 3): cada paso con su fecha, desde datos reales:
-- pedido hecho, avisos de transferencia (y si se rechazaron), pagos y devoluciones, factura timbrada, guía, salida a
-- entrega, recogido o entregado, cancelado. Solo de un pedido suyo; solo lectura.
create or replace function public.mi_pedido_linea_tiempo(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o record; v jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if not public._doctor_ve_pedido(p_order) then raise exception 'NO_ES_TU_PEDIDO' using errcode = 'insufficient_privilege'; end if;
  select id, created_at, status, shipping_meta into o from orders where id = p_order;
  with ev(fecha, tipo, texto) as (
    select o.created_at, 'creado', 'Hiciste el pedido'
    union all
    select pc.declared_at, 'aviso_pago', 'Avisaste una transferencia por $' || to_char(pc.amount_declared, 'FM999,999,990.00')
      from payment_claims pc where pc.order_id = p_order
    union all
    select pc.resolved_at, 'pago_rechazado', 'No pudimos confirmar tu transferencia' || coalesce(': ' || nullif(btrim(pc.reject_reason), ''), '')
      from payment_claims pc where pc.order_id = p_order and pc.status = 'rechazado' and pc.resolved_at is not null
    union all
    select pe.created_at, case when pe.direction = 'out' then 'devolucion' else 'pago' end,
           case when pe.direction = 'out' then 'Te devolvimos $' else 'Pago recibido: $' end || to_char(pe.amount, 'FM999,999,990.00')
           || case pe.method when 'tarjeta' then ' con tarjeta' when 'transferencia' then ' por transferencia' when 'efectivo' then ' en efectivo' else '' end
      from payment_entries pe where pe.order_id = p_order and pe.reversal_of is null
       and not exists (select 1 from payment_entries r where r.reversal_of = pe.id)
    union all
    select coalesce(fd.provider_stamped_at, fd.updated_at), 'factura', 'Factura ' || coalesce(nullif(concat_ws('-', fd.serie, fd.folio), ''), '') || ' timbrada'
      from fiscal_documents fd where fd.order_id = p_order and fd.status in ('timbrado', 'cancelado')
    union all
    select s.created_at, 'guia', 'Guía ' || coalesce(s.carrier || ' ', '') || s.tracking_number
      from shipments s where s.order_id = p_order and nullif(btrim(coalesce(s.tracking_number, '')), '') is not null
    union all
    select s.dispatched_at, 'salio', 'Salió a entrega' from shipments s where s.order_id = p_order and s.dispatched_at is not null
    union all
    select s.delivered_at, 'entregado', 'Entregado' || coalesce(' · recibió ' || nullif(btrim(s.received_by), ''), '')
      from shipments s where s.order_id = p_order and s.delivered_at is not null
    union all
    select (o.shipping_meta ->> 'recogido_at')::timestamptz, 'recogido', 'Lo recogiste en sucursal'
     where (o.shipping_meta ->> 'recogido_at') ~ '^\d{4}-'
    union all
    select co.created_at, 'cancelado', 'Pedido cancelado' from comm_outbox co where co.order_id = p_order and co.plantilla = 'pedido_cancelado'
  )
  select coalesce(jsonb_agg(jsonb_build_object('fecha', fecha, 'tipo', tipo, 'texto', texto) order by fecha), '[]'::jsonb)
    into v from ev where fecha is not null;
  if o.status = 'cancelled' and not (v @> '[{"tipo":"cancelado"}]') then
    v := v || jsonb_build_array(jsonb_build_object('fecha', null, 'tipo', 'cancelado', 'texto', 'Pedido cancelado'));
  end if;
  return v;
end $$;
revoke all on function public.mi_pedido_linea_tiempo(uuid) from public, anon;
grant execute on function public.mi_pedido_linea_tiempo(uuid) to authenticated;
