-- Conocimiento de producto (15 dic 2026, David): la lista mezclaba 72 productos con sus 121 presentaciones y decía
-- «0 aprobadas» a presentaciones que en realidad heredan la ficha del padre (fichas por familia, 20270225120000), y
-- marcaba «con varias presentaciones» a cualquier producto sin padre aunque no tuviera ninguna.
-- cc_cobertura ahora entrega `padre` (id del producto padre) y es_padre = tiene presentaciones activas.
drop function if exists public.cc_cobertura();
create function public.cc_cobertura() returns table (
  product_id uuid, nombre text, familia text, categoria text, es_padre boolean, aprobadas text[], borradores text[], faltantes_t0 text[], faltantes_t1 text[], padre uuid
) language sql stable security definer set search_path = public as
$$
  select p.id, p.name, p.family, p.category,
         exists (select 1 from public.products c where c.parent_product_id = p.id and c.active),
         coalesce((select array_agg(k.seccion order by k.seccion) from public.cc_product_knowledge k where k.product_id = p.id and k.estado = 'approved'), '{}'),
         coalesce((select array_agg(k.seccion order by k.seccion) from public.cc_product_knowledge k where k.product_id = p.id and k.estado = 'draft'), '{}'),
         (select array_agg(s order by s) from unnest(array['resumen','presentacion','diferenciadores','caracteristicas','uso_comercial']) s
           where not exists (select 1 from public.cc_product_knowledge k where k.product_id = p.id and k.seccion = s and k.estado = 'approved')),
         (select array_agg(s order by s) from unnest(array['composicion','tecnologia','certificaciones','ficha_tecnica']) s
           where not exists (select 1 from public.cc_product_knowledge k where k.product_id = p.id and k.seccion = s and k.estado = 'approved')),
         p.parent_product_id
    from public.products p
   where (public._cc_es_admin() or public._cc_es_service()) and p.active
   order by p.category nulls last, p.family nulls last, p.name
$$;
revoke all on function public.cc_cobertura() from public, anon;
grant execute on function public.cc_cobertura() to authenticated, service_role;
