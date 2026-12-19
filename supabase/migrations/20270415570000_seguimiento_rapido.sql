-- SEGUIMIENTO DE VENTAS RÁPIDO (18 dic 2026). ventas_equipo y seguimiento_ventas tardaban 6 a 8 s con 452 pedidos (límite 8 s):
-- por cada pedido se recorría TODA la bitácora para saber cuándo se empacó, salió y se entregó. Con estos índices se va directo.
-- El índice repite la condición exacta de _ventas_equipo_seguimiento; si cambian esos estados, hay que cambiarlo también.
create index if not exists idx_audit_estado_pedido on public.audit_logs (resource_id, created_at)
  where resource_type = 'orders' and payload ->> 'status' in ('packed', 'shipped', 'delivered');
create index if not exists idx_shipments_pedido_reciente on public.shipments (order_id, created_at desc);
analyze public.audit_logs;
analyze public.shipments;
