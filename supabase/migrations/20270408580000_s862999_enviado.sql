-- DESTRABE ÚNICO (3 dic 2026, Alberto): al guardar la guía manual de T1 (DHL 2887085143) del pedido S862999 el sistema se
-- trabó entre los dos pasos: la guía SÍ quedó registrada (envío en camino) pero el pedido se quedó «Preparado». Al
-- reintentar, la base rechazaba la guía repetida. Aquí se completa el segundo paso tal cual lo hace la pantalla
-- (markShipped): estado «enviado» + paquetería y guía en shipping_meta. Solo si sigue empacado.
-- La migración no trae sesión de usuario: se marca como operación interna de confianza solo en esta transacción.
select set_config('app.trusted', 'on', true);
update public.orders o
   set status = 'shipped',
       shipping_meta = coalesce(o.shipping_meta, '{}'::jsonb)
         || jsonb_build_object('method', 'paqueteria', 'carrier', 'DHL (T1)', 'tracking', '2887085143')
 where o.external_ref = 'S862999'
   and o.status = 'packed'
   and exists (select 1 from public.shipments s where s.order_id = o.id and s.tracking_number = '2887085143' and s.status = 'in_transit');
select set_config('app.trusted', '', true);
