-- HORARIOS (4 dic 2026, Alberto: «les puse que eran entrega en sucursal y siempre se fueron a los horarios y afecta al
-- horario… aunque el vendedor pusiera otro, al final el que manda es por donde se entregó»). Un pedido que se entrega
-- en sucursal (Almacén lo marca «Listo para recoger» → shipping_meta.method = 'recoge', o su entrega cambia a recoger)
-- suelta su horario de chofer: sale de la agenda y el horario queda libre para otro pedido.
-- Solo función + corrección de datos de reservas (sin ALTER).
create or replace function public._entrega_horarios_liberar_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.status = 'cancelled' and old.status is distinct from new.status then
    update public.entrega_horarios set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Pedido cancelado'
     where order_id = new.id and estado = 'reservado';
  elsif (coalesce(new.shipping_meta ->> 'method', '') = 'recoge' and coalesce(old.shipping_meta ->> 'method', '') is distinct from 'recoge')
     or (coalesce(new.shipping_meta -> 'entrega' ->> 'tipo', '') in ('recoge', 'mostrador')
         and coalesce(old.shipping_meta -> 'entrega' ->> 'tipo', '') not in ('recoge', 'mostrador')) then
    update public.entrega_horarios set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Se entrega en sucursal'
     where order_id = new.id and estado = 'reservado';
  end if;
  return new;
end;
$function$;

-- Los que ya se entregaron o se marcaron para recoger en sucursal y seguían ocupando horario.
update public.entrega_horarios h set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Se entrega en sucursal'
  from public.orders o
 where o.id = h.order_id and h.estado = 'reservado'
   and (o.shipping_meta ->> 'method' = 'recoge' or o.shipping_meta -> 'entrega' ->> 'tipo' in ('recoge', 'mostrador'));
