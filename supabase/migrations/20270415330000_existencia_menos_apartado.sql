-- ============================================================================
-- EXISTENCIA MENOS LO YA VENDIDO (16 dic 2026, Toño: «Roberto generó una venta de un producto que ya no había porque antes
-- había generado otra venta de ese mismo producto, pero salía disponible porque aún no salía de Almacén»).
-- Lo que ve el vendedor como disponible era el lote físico; un pedido no descuenta inventario hasta que Almacén lo prepara.
-- Ahora lo DISPONIBLE = existencia (lotes vigentes, sin custodia) − APARTADO (piezas de pedidos vivos que aún no se
-- preparan: pending_payment, paid, picking). Con eso:
--   · _apartado_producto(producto, excluir): cuánto está vendido y por salir.
--   · apartados_productos(): por producto existencia / apartado / disponible (para Levantar pedido, Caja y Existencias).
--   · _sobre_pedido_marcar: lo que falta de un pedido nuevo se calcula contra lo DISPONIBLE (no contra el lote).
--   · en_camino_productos: «ya vendidas» = lo apartado que la existencia no alcanza a cubrir.
-- Solo funciones; no toca tablas.
-- ============================================================================
create or replace function public._apartado_producto(p_product uuid, p_excluir uuid default null)
returns integer language sql stable security definer set search_path = public as $function$
  select coalesce(sum(i.qty), 0)::integer
    from public.order_items i join public.orders o on o.id = i.order_id
   where i.product_id = p_product and o.status in ('pending_payment', 'paid', 'picking')
     and (p_excluir is null or o.id <> p_excluir);
$function$;
revoke all on function public._apartado_producto(uuid, uuid) from public, anon, authenticated;

create or replace function public.apartados_productos()
returns jsonb language plpgsql stable security definer set search_path = public as $function$
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing', 'pos', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    with ap as (
      select i.product_id, sum(i.qty)::integer as apartado
        from public.order_items i join public.orders o on o.id = i.order_id
       where i.product_id is not null and o.status in ('pending_payment', 'paid', 'picking')
       group by i.product_id
    )
    select jsonb_agg(jsonb_build_object('product_id', ap.product_id, 'apartado', ap.apartado,
             'existencia', public._existencia_producto(ap.product_id),
             'disponible', greatest(public._existencia_producto(ap.product_id) - ap.apartado, 0)))
      from ap
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.apartados_productos() from public, anon;
grant execute on function public.apartados_productos() to authenticated;

create or replace function public._sobre_pedido_marcar(p_order uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'faltan', x.qty - x.hay)), '[]'::jsonb) into v
    from (select i.product_id, sum(i.qty)::integer qty,
                 greatest(public._existencia_producto(i.product_id) - public._apartado_producto(i.product_id, p_order), 0) hay
            from public.order_items i where i.order_id = p_order and i.product_id is not null group by i.product_id) x
   where x.qty > x.hay;
  if jsonb_array_length(v) > 0 then
    perform set_config('app.trusted', 'on', true);
    update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('sobre_pedido', v) where id = p_order;
    perform set_config('app.trusted', '', true);
  end if;
  return v;
end;
$function$;

create or replace function public.en_camino_productos()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing', 'pos', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    with camino as (
      select r.product_id, sum(greatest(r.qty - coalesce(r.received_qty, 0), 0))::int as en_camino, min(r.created_at)::date as desde
        from public.replenishments r
       where r.status in ('pendiente', 'parcial') and r.product_id is not null
       group by r.product_id
      having sum(greatest(r.qty - coalesce(r.received_qty, 0), 0)) > 0
    ), ap as (
      select i.product_id, sum(i.qty)::int as apartado
        from public.order_items i join public.orders o on o.id = i.order_id
       where i.product_id is not null and o.status in ('pending_payment', 'paid', 'picking')
       group by i.product_id
    ), vendidas as (
      -- 16 dic 2026: lo vendido que la existencia no cubre (antes: la foto «sobre_pedido» del día de la venta).
      select ap.product_id, greatest(ap.apartado - public._existencia_producto(ap.product_id), 0)::int as vendidas
        from ap
    )
    select jsonb_agg(jsonb_build_object('product_id', coalesce(c.product_id, v.product_id),
             'en_camino', coalesce(c.en_camino, 0), 'vendidas', coalesce(v.vendidas, 0),
             'libres', greatest(coalesce(c.en_camino, 0) - coalesce(v.vendidas, 0), 0), 'desde', c.desde))
      from camino c full join (select * from vendidas where vendidas > 0) v on v.product_id = c.product_id
  ), '[]'::jsonb);
end;
$function$;
