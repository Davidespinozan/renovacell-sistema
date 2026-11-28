-- NIVELES DE INVENTARIO TAMBIÉN POR ALMACÉN (28 nov 2026, dueño: «Almacén debería poder modificar el inventario mínimo e
-- ideal también»). Solo cambia el permiso de la función: Dirección o Almacén. Sigue quedando en la bitácora quién y qué.
-- Rollback: volver a exigir auth_role() = 'admin'.
CREATE OR REPLACE FUNCTION public.stock_nivel_guardar(p_product uuid, p_minimo integer, p_ideal integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_nombre text; v_antes jsonb;
begin
  if auth.uid() is null or coalesce(public.auth_role(), '') not in ('admin', 'warehouse') then raise exception 'NO_AUTORIZADO: solo Dirección o Almacén ajustan los niveles de inventario'; end if;
  select name into v_nombre from public.products where id = p_product;
  if v_nombre is null then raise exception 'PRODUCTO_INEXISTENTE'; end if;
  select jsonb_build_object('minimo', metadata ->> 'stock_min', 'ideal', metadata ->> 'stock_ideal') into v_antes from public.product_costs where product_id = p_product;

  if p_minimo is null and p_ideal is null then
    -- Sin valores: el producto regresa al nivel general. El costo y el proveedor no se tocan.
    update public.product_costs set metadata = (coalesce(metadata, '{}'::jsonb) - 'stock_min' - 'stock_ideal'), updated_at = now() where product_id = p_product;
  else
    if p_minimo is null or p_ideal is null then raise exception 'NIVEL_INVALIDO: escribe los dos valores, el mínimo y el ideal'; end if;
    if p_minimo < 0 or p_ideal < 1 or p_ideal > 1000000 then raise exception 'NIVEL_INVALIDO: el mínimo no puede ser negativo y el ideal debe ser de 1 a 1,000,000'; end if;
    if p_ideal < p_minimo then raise exception 'NIVEL_INVALIDO: el ideal no puede ser menor que el mínimo'; end if;
    insert into public.product_costs (product_id, metadata) values (p_product, jsonb_build_object('stock_min', p_minimo, 'stock_ideal', p_ideal))
    on conflict (product_id) do update
      set metadata = coalesce(public.product_costs.metadata, '{}'::jsonb) || jsonb_build_object('stock_min', p_minimo, 'stock_ideal', p_ideal), updated_at = now();
  end if;

  perform public.log_audit('Niveles de inventario', v_nombre,
    jsonb_build_object('antes', coalesce(v_antes, '{}'::jsonb), 'ahora', jsonb_build_object('minimo', p_minimo, 'ideal', p_ideal))::text, null);
  return jsonb_build_object('product_id', p_product, 'minimo', p_minimo, 'ideal', p_ideal);
end;
$function$;
