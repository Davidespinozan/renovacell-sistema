-- ============================================================================
-- HISTORIAL DE FACTURAS DE PROVEEDORES (2 dic 2026, Alberto: «que el sistema me muestre el historial de las facturas
-- entrantes»). Hasta hoy cada factura solo se veía partida en renglones de producto.
--   · compras_historial(): una fila por factura (proveedor, RFC, folio, fecha, subtotal, total, productos, cuánto
--     llegó y cuánto se ha pagado). Lo ven Dirección, Facturación y Almacén (Almacén ya ve compras y costos).
--   · Almacén también puede ABRIR el archivo de la factura (bucket privado «compras», solo lectura).
-- Solo función y política de lectura. Rollback: drop function compras_historial(); política compras_archivos_leer
-- de vuelta a ('admin','billing').
-- ============================================================================
create or replace function public.compras_historial()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if public.auth_role() not in ('admin', 'billing', 'warehouse') then
    raise exception 'NO_AUTORIZADO: no puedes ver las facturas de proveedores' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(f order by f.fecha desc nulls last, f.creada desc)
    from (
      select c.id, c.proveedor, c.proveedor_rfc as rfc, c.factura_folio as folio, c.factura_uuid as uuid,
             c.factura_fecha as fecha, c.subtotal, c.total, c.origen, c.archivo_path as archivo, c.notas,
             c.created_at as creada,
             (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = c.created_by) as registro,
             coalesce((select jsonb_agg(jsonb_build_object('producto', r.product_name, 'pedido', r.qty, 'llego', coalesce(r.received_qty, 0), 'estado', r.status) order by r.created_at)
                         from public.replenishments r where r.compra_id = c.id), '[]'::jsonb) as productos,
             case
               when not exists (select 1 from public.replenishments r where r.compra_id = c.id) then 'sin_renglones'
               when not exists (select 1 from public.replenishments r where r.compra_id = c.id and r.status in ('pendiente', 'parcial')) then 'recibida'
               when exists (select 1 from public.replenishments r where r.compra_id = c.id and coalesce(r.received_qty, 0) > 0) then 'parcial'
               else 'por_recibir'
             end as recepcion,
             coalesce((select sum(pp.monto) from public.pagos_proveedor pp join public.replenishments r on r.id = pp.replenishment_id where r.compra_id = c.id), 0) as pagado
      from public.compras c
    ) f
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.compras_historial() from public, anon;
grant execute on function public.compras_historial() to authenticated;

drop policy if exists compras_archivos_leer on storage.objects;
create policy compras_archivos_leer on storage.objects for select to authenticated
  using (bucket_id = 'compras' and public.auth_role() in ('admin', 'billing', 'warehouse'));
