-- FACTURA DE SOBRE PEDIDO CUANDO YA LLEGÓ (28 dic 2026, Claudia, S374801 de René Larios: «cuando no ha salido un pedido
-- porque el cliente lo pagó pero lo quiere para mandar después, la factura debe ser independiente»). La regla del dueño
-- (26 nov) sigue: lo vendido sobre pedido no se factura MIENTRAS la mercancía no ha llegado. Pero la marca de sobre pedido
-- solo se quitaba al surtir, así que un pedido pagado que el cliente pidió guardar quedaba sin poder facturarse aunque la
-- mercancía ya estuviera en almacén. Ahora espera solo si a algún producto marcado le falta existencia física vigente.
create or replace function public._pedido_esperando_mercancia(p_order uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce((
    select o.status in ('pending_payment', 'paid') and exists (
             select 1 from jsonb_array_elements(coalesce(o.shipping_meta -> 'sobre_pedido', '[]'::jsonb)) s
              where coalesce((select sum(l.quantity) from public.lots l
                               where l.product_id = (s ->> 'product_id')::uuid and l.quantity > 0
                                 and (l.expiry_date is null or l.expiry_date >= current_date)), 0)
                    < greatest(coalesce((s ->> 'faltan')::numeric, 1), 1))
      from public.orders o where o.id = p_order), false);
$function$;
grant execute on function public._pedido_esperando_mercancia(uuid) to authenticated, service_role;
revoke all on function public._pedido_esperando_mercancia(uuid) from public, anon;
