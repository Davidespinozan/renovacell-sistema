-- ============================================================================
-- CAMPANA LIMPIA (1 dic 2026, Alberto: la campana llena de «Pedido … surtido · por empacar» de hace días). Ese aviso se
-- borra solo cuando el pedido pasa a enviado/entregado/cancelado (dentro de _comm_tr_orders, que ya corre al cambiar el
-- estado; no se crean disparadores nuevos sobre orders). Además, limpieza única de los que ya no aplican.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._comm_tr_orders()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_reenvio int;
begin
  if tg_op = 'INSERT' then
    -- Solo el pedido que queda esperando pago. La venta de mostrador nace pagada y
    -- entregada: su comprobante es el recibo, no un correo de "recibimos tu pedido".
    if new.status = 'pending_payment' then
      perform public._comm_encolar('pedido_recibido:' || new.id, 'pedido_recibido', new.id,
        jsonb_build_object('total', new.total));
    end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    -- CAMPANA LIMPIA (1 dic 2026, Alberto): el aviso «Pedido X surtido · por empacar» se quita solo cuando el pedido ya salió,
    -- se entregó o se canceló. Nunca tumba el cambio de estado.
    if new.status in ('shipped', 'delivered', 'cancelled') then
      begin
        delete from public.notifications where body = format('Pedido %s surtido · por empacar', new.external_ref) and roles @> array['warehouse'];
      exception when others then raise warning 'CAMPANA: no se limpió el aviso de % (%)', new.external_ref, sqlerrm;
      end;
    end if;
    if new.status = 'shipped' then
      -- PAQ-B · si a este pedido se le anuló una guía antes, este es OTRO hecho (sale con otra guía): lleva su propia
      -- llave para que el cliente reciba el aviso con el número de rastreo vigente. Sin anulaciones, la llave de siempre.
      select count(*) into v_reenvio from public.shipments s where s.order_id = new.id and s.status = 'cancelado' and s.provider_meta ? 'anulada';
      perform public._comm_encolar('pedido_enviado:' || new.id || case when v_reenvio > 0 then ':r' || v_reenvio else '' end, 'pedido_enviado', new.id,
        jsonb_build_object(
          'paqueteria', new.shipping_meta ->> 'carrier',
          'rastreo',    new.shipping_meta ->> 'tracking',
          'metodo',     new.shipping_meta ->> 'method'));
    elsif new.status = 'delivered' and old.status = 'shipped' then
      perform public._comm_encolar('pedido_entregado:' || new.id, 'pedido_entregado', new.id, '{}'::jsonb);
    elsif new.status = 'cancelled' then
      perform public._comm_encolar('pedido_cancelado:' || new.id, 'pedido_cancelado', new.id, '{}'::jsonb);
    end if;
  end if;
  return new;
end;
$function$;

delete from public.notifications n
 where n.body like 'Pedido % surtido · por empacar' and n.roles @> array['warehouse']
   and exists (select 1 from public.orders o where o.external_ref = substring(n.body from 'Pedido (\S+) surtido')
                and o.status in ('shipped', 'delivered', 'cancelled'));
