-- ============================================================================
-- SOBRE PEDIDO EN EL CARRITO (28 nov 2026, dueño: «¿le avisa al comprador que pide un producto agotado?»).
-- cc_carrito_proyeccion agrega por renglón 'faltan' (piezas que no están en almacén y llegan después) y 'hay'. Antes, si
-- había 3 y pedían 10, el renglón decía «Disponible». Solo cambia la función (lectura); ninguna tabla.
-- Rollback: volver a la definición de 20270408010000_sobre_pedido_chat.sql / anterior de cc_carrito_proyeccion.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.cc_carrito_proyeccion(p_cart uuid, p_lector uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_vq jsonb := public._qty_volumen_carrito(p_cart); c record; ctx jsonb; aud text; it record; items jsonb := '[]'::jsonb; pr jsonb; disp jsonb; total numeric := 0; completo boolean := true; n int := 0; q int := 0; visible boolean; precio jsonb; v_hay int; v_sp boolean;
begin
  select * into c from public.cc_carts where id = p_cart;
  if not found then return null; end if;
  ctx := public.cc_ia_contexto_actor(p_lector);
  aud := ctx ->> 'audiencia';
  for it in select i.product_id, i.quantity, p.name, p.odoo_reference, p.image_url, p.active, p.sellable, p.show_landing, p.show_portal
              from public.cc_cart_items i join public.products p on p.id = i.product_id where i.cart_id = p_cart order by i.created_at loop
    n := n + 1; q := q + it.quantity;
    visible := it.active and (case when aud = 'public' then it.show_landing else (it.show_portal or it.show_landing) end);
    if (ctx ->> 'puede_precio')::boolean then
      pr := public._cc_precio_vol(p_lector, it.product_id, it.quantity, (v_vq ->> it.product_id::text)::int);
      if (pr ->> 'autorizado')::boolean then
        precio := jsonb_build_object('estado', 'autorizado', 'unitario', (pr ->> 'precio_unitario')::numeric, 'subtotal', (pr ->> 'total')::numeric, 'por_volumen', (pr ->> 'por_volumen')::boolean, 'moneda', 'MXN');
        total := total + (pr ->> 'total')::numeric;
      else
        precio := jsonb_build_object('estado', 'sin_precio', 'motivo', pr ->> 'motivo'); completo := false;
      end if;
    else
      precio := jsonb_build_object('estado', 'requiere_verificacion'); completo := false;
    end if;
    if (ctx ->> 'puede_stock')::boolean then
      disp := public.cc_ia_disponibilidad(p_lector, it.product_id);
    else
      disp := jsonb_build_object('estado', 'requiere_verificacion');
    end if;
    -- SOBRE PEDIDO (28 nov 2026): cuántas piezas de este renglón no están en almacén (llegan después). Solo para quien ve existencias.
    v_hay := null;
    if (ctx ->> 'puede_stock')::boolean and coalesce(disp ->> 'estado', '') in ('disponible', 'sobre_pedido') then
      select p.sobre_pedido into v_sp from public.products p where p.id = it.product_id;
      if coalesce(v_sp, false) then
        select coalesce(sum(s.disponible), 0)::int into v_hay from public.v_stock_disponible s where s.product_id = it.product_id and not s.caducado;
      end if;
    end if;
    items := items || jsonb_build_object('product_id', it.product_id, 'nombre', it.name, 'presentacion', it.odoo_reference, 'imagen_url', it.image_url, 'cantidad', it.quantity,
                                         'faltan', case when v_hay is not null and it.quantity > greatest(v_hay, 0) then it.quantity - greatest(v_hay, 0) else 0 end,
                                         'hay', case when v_hay is not null then greatest(v_hay, 0) end,
                                         'vendible', it.active and it.sellable, 'visible', visible,
                                         'disponibilidad', case when not (it.active and it.sellable) then 'no_vendible' else coalesce(disp ->> 'estado', disp ->> 'motivo', 'desconocida') end,
                                         'precio', precio);
  end loop;
  return jsonb_build_object('cart_id', c.id, 'estado', c.estado, 'rev', c.rev, 'dueno', case when c.profile_id is not null then 'profile' else 'visitor' end,
    'audiencia', aud, 'puede_precio', (ctx ->> 'puede_precio')::boolean, 'conversation_id', c.conversation_id,
    'items', items, 'n_items', n, 'cantidad_total', q,
    'total', case when n = 0 then jsonb_build_object('estado', 'vacio') when not (ctx ->> 'puede_precio')::boolean then jsonb_build_object('estado', 'requiere_verificacion')
                  when completo then jsonb_build_object('estado', 'completo', 'monto', round(total, 2), 'moneda', 'MXN') else jsonb_build_object('estado', 'parcial', 'moneda', 'MXN') end,
    'oferta_asesor', jsonb_build_object('estado', c.oferta_estado, 'siguiente_at', c.oferta_siguiente_at),
    'handoff', jsonb_build_object('estado', c.handoff_estado, 'at', c.handoff_at),
    'last_activity_at', c.last_activity_at);
end;
$function$;
