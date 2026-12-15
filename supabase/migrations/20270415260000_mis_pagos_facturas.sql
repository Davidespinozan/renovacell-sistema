-- MIS PAGOS Y FACTURAS (15 dic 2026, David): el doctor ve en su portal sus pagos uno por uno y sus facturas.
-- Solo lectura. Alcance = los mismos pedidos que ya ve (orders_select_scoped): doctor_id = él, o pedidos de su ficha de
-- cliente (customers.profile_id = él). payment_entries y fiscal_documents siguen cerrados por RLS; esto solo expone
-- columnas seguras de lo suyo.
--  · Pagos: cobros vigentes (los corregidos o anulados no salen: ni el original ni su reverso) y devoluciones.
--  · Facturas: CFDI timbrados (completos o por partes), con su estado de cancelación.

create or replace function public._doctor_ve_pedido(p_order uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from orders o
     where o.id = p_order
       and (o.doctor_id = auth.uid()
            or exists (select 1 from customers c where c.id = o.customer_id and c.profile_id = auth.uid()))
  )
$$;
revoke all on function public._doctor_ve_pedido(uuid) from public, anon;
grant execute on function public._doctor_ve_pedido(uuid) to authenticated, service_role;

create or replace function public.mis_pagos_y_facturas()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'NO_AUTENTICADO'; end if;
  with mios as (
    select o.id, o.external_ref, o.invoice_meta
      from orders o
     where o.doctor_id = v_uid
        or exists (select 1 from customers c where c.id = o.customer_id and c.profile_id = v_uid)
  ),
  pagos as (
    select pe.id, pe.order_id, m.external_ref as pedido, pe.direction, pe.method, pe.amount, pe.created_at, pe.value_date,
           case when pe.method = 'tarjeta' and cpa.cs_approval_code is not null then cpa.cs_approval_code end as autorizacion,
           (cpa.id is not null) as en_linea
      from payment_entries pe
      join mios m on m.id = pe.order_id
      left join card_payment_attempts cpa on cpa.entry_id = pe.id
     where pe.reversal_of is null
       and not exists (select 1 from payment_entries r where r.reversal_of = pe.id)
  ),
  facturas as (
    select fd.id, fd.order_id, m.external_ref as pedido, fd.serie, fd.folio, fd.uuid, fd.total,
           coalesce(fd.provider_stamped_at, fd.created_at) as fecha, (fd.parte is not null) as es_parte,
           coalesce(
             case when fd.parte is not null then m.invoice_meta -> 'cancel_partes' -> ('p' || (fd.parte ->> 'n')) ->> 'status'
                  else m.invoice_meta -> 'cancel' ->> 'status' end, '') as cancel_status
      from fiscal_documents fd
      join mios m on m.id = fd.order_id
     where fd.status in ('timbrado', 'cancelado')
  )
  select jsonb_build_object(
    'pagos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'order_id', p.order_id, 'pedido', p.pedido,
        'tipo', case when p.direction = 'out' then 'devolucion' else 'pago' end,
        'forma', p.method, 'importe', p.amount, 'fecha', p.created_at,
        'autorizacion', p.autorizacion, 'en_linea', p.en_linea) order by p.created_at desc) from pagos p), '[]'::jsonb),
    'facturas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'order_id', f.order_id, 'pedido', f.pedido,
        'folio', nullif(concat_ws('-', f.serie, f.folio), ''), 'uuid', f.uuid, 'total', f.total, 'fecha', f.fecha,
        'es_parte', f.es_parte,
        'estado', case when f.cancel_status ilike 'cancel%' or f.cancel_status ilike 'acept%' then 'cancelada'
                       when f.cancel_status <> '' then 'cancelacion_en_proceso' else 'vigente' end) order by f.fecha desc) from facturas f), '[]'::jsonb)
  ) into v;
  return v;
end $$;
revoke all on function public.mis_pagos_y_facturas() from public, anon;
grant execute on function public.mis_pagos_y_facturas() to authenticated;
