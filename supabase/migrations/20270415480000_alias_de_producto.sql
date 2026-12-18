-- OTROS NOMBRES DE UN PRODUCTO (18 dic 2026, Toño: «la toxina botulínica tipo A está facturada con su nombre genérico; su
-- nombre comercial es Linurase; cuando los médicos preguntan por Linurase la IA dice que no está en el catálogo»).
-- cc_product_aliases ya existía (la IA la usa en cc_buscar_productos) pero no había cómo verla desde el sistema:
-- esta lectura (solo Dirección) alimenta «Otros nombres» en la ficha del producto. Solo funciones.
create or replace function public.cc_alias_de_producto(p_product uuid)
returns table (id uuid, alias text, tipo text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public._cc_exige_admin();
  return query select a.id, a.alias, a.tipo, a.created_at from public.cc_product_aliases a
    where a.product_id = p_product and a.activo order by a.created_at;
end $$;
revoke all on function public.cc_alias_de_producto(uuid) from public, anon;
grant execute on function public.cc_alias_de_producto(uuid) to authenticated;
