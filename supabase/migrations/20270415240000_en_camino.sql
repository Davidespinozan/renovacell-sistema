-- EN CAMINO PARA VENTAS (15 dic 2026, David): «cuando se va a vender algo que no hay en inventario pero ya se capturó una
-- compra a proveedor (con o sin factura) y vienen en camino, los vendedores necesitan ver cuántas vienen para no
-- sobrevender». Por producto: lo que falta por recibir de compras pendientes/parciales, lo ya vendido sobre pedido que
-- sigue esperando mercancía, y lo libre = en camino − ya vendido. Solo cantidades (sin costos ni proveedor para Ventas).
create or replace function public.en_camino_productos()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
    ), vendidas as (
      select (x ->> 'product_id')::uuid as product_id, sum((x ->> 'faltan')::int)::int as vendidas
        from public.orders o, jsonb_array_elements(coalesce(o.shipping_meta -> 'sobre_pedido', '[]'::jsonb)) x
       where o.status in ('draft', 'pending_payment', 'paid', 'picking')
       group by 1
    )
    select jsonb_agg(jsonb_build_object('product_id', coalesce(c.product_id, v.product_id),
             'en_camino', coalesce(c.en_camino, 0), 'vendidas', coalesce(v.vendidas, 0),
             'libres', greatest(coalesce(c.en_camino, 0) - coalesce(v.vendidas, 0), 0), 'desde', c.desde))
      from camino c full join vendidas v on v.product_id = c.product_id
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.en_camino_productos() from public, anon;
grant execute on function public.en_camino_productos() to authenticated;
