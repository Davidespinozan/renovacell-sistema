-- AVISO «INCIDENCIA EN LA PAQUETERÍA» AL VENDEDOR (8 dic 2026). El rastreo automático (cron cada 15 min: DHL por API y
-- Estafeta por su página pública) guarda el estado de cada guía en shipment_tracking. Cuando la paquetería reporta una
-- incidencia (devuelto, ausente, domicilio cerrado, dirección incorrecta, dañado…), al vendedor del pedido le llega un aviso
-- en la campana con push; si el pedido no tiene vendedor, le llega a Almacén. Una vez por guía y por motivo.
-- Un aviso nunca tumba el rastreo.
-- Rollback: drop trigger trg_aviso_incidencia_paqueteria on public.shipment_tracking; drop function public._aviso_incidencia_paqueteria();
create or replace function public._aviso_incidencia_paqueteria() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_order public.orders; v_carrier text; v_seller uuid; v_cliente text;
begin
  if new.estado is distinct from 'incidencia' then return new; end if;
  if tg_op = 'UPDATE' and old.estado = 'incidencia' and old.descripcion is not distinct from new.descripcion then return new; end if;
  select o.* into v_order from public.shipments s join public.orders o on o.id = s.order_id where s.id = new.shipment_id;
  if not found then return new; end if;
  select coalesce(nullif(btrim(s.carrier), ''), initcap(s.provider), 'Paquetería') into v_carrier from public.shipments s where s.id = new.shipment_id;
  v_seller := nullif(v_order.shipping_meta ->> 'seller_profile_id', '')::uuid;
  select c.full_name into v_cliente from public.customers c where c.id = v_order.customer_id;
  perform public._cc_notificar('envio_incidencia', null,
    case when v_seller is not null then array[v_seller] end,
    case when v_seller is null then array['warehouse'] end,
    format('⚠️ %s reporta un problema con %s%s: %s', v_carrier, coalesce(v_order.external_ref, 'un pedido'),
      coalesce(' · ' || nullif(btrim(v_cliente), ''), ''), coalesce(nullif(btrim(new.descripcion), ''), 'incidencia')),
    null, 'envio_incidencia:' || new.shipment_id::text || ':' || md5(coalesce(new.descripcion, '')));
  return new;
exception when others then
  raise warning 'aviso de incidencia de paquetería no emitido: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public._aviso_incidencia_paqueteria() from public, anon, authenticated;

drop trigger if exists trg_aviso_incidencia_paqueteria on public.shipment_tracking;
create trigger trg_aviso_incidencia_paqueteria after insert or update of estado, descripcion on public.shipment_tracking
  for each row execute function public._aviso_incidencia_paqueteria();
