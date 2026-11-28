-- ============================================================================
-- QUÉ ES UNA VENTA (28 nov 2026, REGLA DEL DUEÑO): «lo no vendido es una cotización; un pedido vendido pero no pagado es
-- eso, un pedido que espera su pago para salir a almacén; si se cancela, se quita de la venta». Las ventas del servidor
-- (_kpi_ventas → kpi_ventas del Tablero, y _ventas_cliente_producto → quién compró qué) cuentan todo pedido salvo
-- cancelados y borradores. Las comisiones (app) siguen contando solo lo pagado o liberado. Solo funciones.
-- Rollback: volver a excluir 'pending_payment' en ambas.
-- ============================================================================

CREATE OR REPLACE FUNCTION public._kpi_ventas(p_desde date, p_hasta date)
 RETURNS TABLE(order_id uuid, total numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id, coalesce(o.total, 0)
    from public.orders o
   where o.status is not null
     and o.status not in ('cancelled', 'draft')
     and (p_desde is null or o.created_at >= public._kpi_inicio(p_desde))
     and (p_hasta is null or o.created_at <  public._kpi_inicio(p_hasta + 1))
$function$;

CREATE OR REPLACE FUNCTION public._ventas_cliente_producto()
 RETURNS TABLE(product_id uuid, customer_id uuid, order_id uuid, qty integer, created_at timestamp with time zone, folio text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select oi.product_id, coalesce(o.customer_id, (select cu.id from public.customers cu where cu.profile_id = o.doctor_id order by cu.created_at limit 1)),
         o.id, oi.qty, o.created_at, o.external_ref
    from public.orders o join public.order_items oi on oi.order_id = o.id
   where o.status not in ('cancelled', 'draft') and oi.unit_price is not null and oi.product_id is not null
$function$;
