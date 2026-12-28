-- ============================================================================
-- LO QUE YA SE VENDIÓ NO ESTÁ DISPONIBLE (28 dic 2026, nota vieja de David: «piezas ya capturadas en venta siguen
-- apareciendo como disponibles a pesar de ya estar capturadas, solo porque no se les ha dado salida de almacén»).
--
-- Adentro ya estaba resuelto desde el 16 de diciembre: al levantar un pedido, en Caja y en las dos pantallas de
-- Existencias el número que se ve ya es existencia MENOS lo vendido que no ha salido. Lo que seguía diciendo de más es
-- lo que ve el CLIENTE: el catálogo del portal del doctor y la IA del chat leían la existencia física.
--
-- Medido en producción hoy: 17 productos con piezas apartadas, 401 piezas en total. NABOTA 200 UI tenía 157 en almacén
-- con 122 ya vendidas sin salir —35 libres de verdad— y al doctor se le enseñaban 157. Podía pedir 100.
--
-- Qué cambia: una sola cuenta compartida, `_libre_producto` = (físico no caducado − custodia) − lo vendido que aún no
-- sale, y la usan la vista del portal y las tres funciones con las que la IA le contesta al cliente. No cambia ninguna
-- pantalla interna: Almacén sigue viendo lo físico donde debe verlo (lee `lots`), y el surtido también.
-- NO BLOQUEA NADA (regla del dueño del 22 dic): lo que no alcanza cae en sobre pedido con su fecha de llegada, como
-- hasta ahora; lo único que cambia es que el número que se enseña es el real.
-- ============================================================================

-- Lo que de verdad se puede prometer. SECURITY DEFINER porque un doctor no ve los pedidos de los demás y aun así su
-- catálogo tiene que descontarlos. Nunca devuelve negativo.
create or replace function public._libre_producto(p_product uuid) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(
    coalesce((select sum(greatest(l.quantity - public.custody_held(l.id), 0))::int
                from public.lots l
               where l.product_id = p_product and not public.lote_caducado(l.expiry_date)), 0)
    - public._apartado_producto(p_product), 0)::int;
$$;
revoke all on function public._libre_producto(uuid) from public;
grant execute on function public._libre_producto(uuid) to authenticated, anon;

-- El portal del doctor (catálogo e inicio) lee esta vista, y SOLO el portal la lee. Sigue devolviendo las mismas dos
-- columnas: no se le enseña al doctor cuánto hay guardado ni cuánto se vendió, nada más lo que puede pedir.
create or replace view public.product_stock as
with fisico as (
  select l.product_id, coalesce(sum(greatest(l.quantity - public.custody_held(l.id), 0)), 0)::int as libre
    from public.lots l
   where l.product_id is not null and not public.lote_caducado(l.expiry_date)
   group by l.product_id
), apartado as (
  select i.product_id, sum(i.qty)::int as piezas
    from public.order_items i join public.orders o on o.id = i.order_id
   where i.product_id is not null and o.status in ('pending_payment', 'paid', 'picking')
   group by i.product_id
)
select f.product_id,
       greatest(f.libre - coalesce(a.piezas, 0), 0)::int as available
  from fisico f left join apartado a on a.product_id = f.product_id
 where public.auth_role() <> 'doctor' or public.is_verified();

-- La IA, cuando le preguntan si hay: misma cuenta.
create or replace function public.cc_ia_disponibilidad(p_profile uuid, p_product uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ctx jsonb; prod record; v_disp int;
begin
  ctx := public.cc_ia_contexto_actor(p_profile);
  if not (ctx ->> 'puede_stock')::boolean then return jsonb_build_object('autorizado', false, 'motivo', 'AVAILABILITY_REQUIRES_VERIFICATION'); end if;
  select p.id, p.name, p.sellable, p.sobre_pedido into prod from public.products p where p.id = p_product and p.active and (p.show_portal or p.show_landing);
  if prod.id is null then return jsonb_build_object('autorizado', false, 'motivo', 'PRODUCTO_NO_DISPONIBLE'); end if;
  -- LO VENDIDO NO SE PROMETE DOS VECES (28 dic 2026): antes esto leía la existencia física, así que la IA ofrecía
  -- piezas que ya tenían dueño y solo esperaban salir de almacén.
  v_disp := public._libre_producto(p_product);
  return jsonb_build_object('autorizado', true, 'product_id', prod.id, 'nombre', prod.name,
    'estado', case when not prod.sellable then 'no_vendible' when v_disp > 0 then 'disponible' when prod.sobre_pedido then 'sobre_pedido' else 'no_disponible' end)
    || case when prod.sellable and v_disp <= 0 and prod.sobre_pedido
            then jsonb_build_object('nota', 'Sin existencia en este momento; se puede vender sobre pedido: se envía cuando llegue la mercancía y se factura al surtirse.')
            else '{}'::jsonb end;
end $$;

-- Y las otras dos por donde la IA habla de existencia, por parche de texto para no perder lo que llevan encima.
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'cc_ia_producto_estado';
  if v_src is null then raise exception 'FALTA cc_ia_producto_estado'; end if;
  if position('_libre_producto' in v_src) = 0 then
    v_new := replace(v_src,
      'coalesce((select sum(s.disponible) from public.v_stock_disponible s where s.product_id = x.id and not s.caducado), 0) > 0',
      'public._libre_producto(x.id) > 0');
    if v_new = v_src then raise exception 'no se pudo parchar cc_ia_producto_estado'; end if;
    execute v_new;
  end if;

  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'cc_carrito_proyeccion';
  if v_src is null then raise exception 'FALTA cc_carrito_proyeccion'; end if;
  if position('_libre_producto' in v_src) = 0 then
    v_new := replace(v_src,
      'select coalesce(sum(s.disponible), 0)::int into v_hay from public.v_stock_disponible s where s.product_id = it.product_id and not s.caducado;',
      'v_hay := public._libre_producto(it.product_id);   -- 28 dic: lo vendido que no ha salido ya tiene dueño');
    if v_new = v_src then raise exception 'no se pudo parchar cc_carrito_proyeccion'; end if;
    execute v_new;
  end if;
end $$;
