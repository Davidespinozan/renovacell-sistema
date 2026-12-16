-- FACTURA EN CADA PEDIDO DEL PORTAL (16 dic 2026, David · fase 2): en qué va la factura de cada pedido del doctor.
-- Mismos insumos que «autofactura/ver» (último documento fiscal de ingreso, invoice_meta y si ya entró en la global) +
-- si el último intento de timbrado FALLÓ (para decirle al doctor que revise sus datos). Solo sus pedidos; solo lectura.
create or replace function public.mis_facturas_por_pedido()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'order_id', o.id, 'venta', o.created_at, 'status', o.status, 'invoice_requested', coalesce(o.invoice_requested, false),
      'fiscal_status', d.status, 'ultimo_fallido', (f.status = 'fallido'),
      'timbrada', coalesce(o.invoice_meta ->> 'status', '') in ('timbrada', 'emitida'),
      'folio', nullif(concat_ws('-', t.serie, t.folio), ''), 'doc_id', t.id, 'es_parte', (t.parte is not null),
      'en_global', coalesce(public._pedido_en_global(o.id), false))), '[]'::jsonb)
    into v
    from orders o
    left join lateral (select fd.status from fiscal_documents fd where fd.order_id = o.id and fd.kind = 'ingreso'
                        and fd.status in ('pendiente', 'en_proceso', 'timbrado', 'incierto') order by fd.created_at desc limit 1) d on true
    left join lateral (select fd.status from fiscal_documents fd where fd.order_id = o.id and fd.kind = 'ingreso'
                        order by fd.created_at desc limit 1) f on true
    left join lateral (select fd.id, fd.serie, fd.folio, fd.parte from fiscal_documents fd where fd.order_id = o.id and fd.kind = 'ingreso'
                        and fd.status = 'timbrado' order by fd.created_at desc limit 1) t on true
   where o.status <> 'draft'
     and (o.doctor_id = v_uid or exists (select 1 from customers c where c.id = o.customer_id and c.profile_id = v_uid));
  return v;
end $$;
revoke all on function public.mis_facturas_por_pedido() from public, anon;
grant execute on function public.mis_facturas_por_pedido() to authenticated;
