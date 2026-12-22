-- CATÁLOGO · CAMBIAR FOTO (21 dic 2026, Alberto: «las fotos no se guardan, ya había cambiado varias y todas desaparecieron»).
-- Alberto (Almacén) cambia las fotos desde la cuadrícula del catálogo, pero `products` solo lo escribe Dirección (RLS
-- products_write_admin): el UPDATE pasaba sin error y sin tocar ningún renglón, la pantalla decía «Foto guardada» y al
-- recargar no había nada. Ahora la foto se cambia con este comando, permitido a Dirección y Almacén, y SOLO toca image_url.
create or replace function public.producto_cambiar_foto(p_product_id uuid, p_url text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rol text := public.auth_role(); v_antes text; v_nombre text; v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if v_rol not in ('admin', 'warehouse') then raise exception 'FORBIDDEN: solo Dirección o Almacén cambian la foto del producto'; end if;
  if v_url is not null and v_url !~ '^https://' then raise exception 'FOTO_INVALIDA: la foto debe ser una imagen subida al sistema'; end if;
  select image_url, name into v_antes, v_nombre from public.products where id = p_product_id for update;
  if not found then raise exception 'NOT_FOUND: no se encontró el producto'; end if;
  update public.products set image_url = v_url where id = p_product_id;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
  values (auth.uid(), 'Foto del producto cambiada', 'product', p_product_id::text,
          jsonb_build_object('producto', v_nombre, 'antes', v_antes, 'ahora', v_url));
  return jsonb_build_object('ok', true, 'image_url', v_url);
end $$;
revoke all on function public.producto_cambiar_foto(uuid, text) from public, anon;
grant execute on function public.producto_cambiar_foto(uuid, text) to authenticated;

-- Recupera las fotos que Alberto subió el 21 dic y no quedaron (la última que subió para cada producto).
do $$
declare base text := 'https://amurlvlvfohwucvxfdot.supabase.co/storage/v1/object/public/media/catalog/';
  r record;
begin
  for r in select * from (values
    ('REL-011', 'c292d124-31b6-4a20-953d-5e29ecf97017.png'),   -- Rejuran PN
    ('REL-010', '3e424f83-4b5d-4c04-a2a1-98bedf3988ee.png'),   -- Liporase
    ('NEW-012', '419bc123-e665-4306-84d1-cd974fc268bf.png'),   -- RADIESSE-LIDO
    ('NEW-011', 'ebbe9fe1-dd33-42e8-83ca-09e991edb656.png'),   -- RADIESSE 1.5CC CLASICO
    ('XEL-001', 'ef15f566-6601-45ca-a6df-ed1d1f75a453.png'),   -- Xelaju AH Deep 1 ml
    ('XEL-002', '37e9e671-81ab-4d56-8fa6-e9432e57f8df.png'),   -- Xelaju AH Fine 1 ml
    ('XEL-004', '90204434-153a-42fc-b0eb-0e522da5fbb8.png')    -- Xelaju AH Volume 1 ml
  ) as t(sku, archivo) loop
    if exists (select 1 from storage.objects where bucket_id = 'media' and name = 'catalog/' || r.archivo) then
      update public.products set image_url = base || r.archivo where sku = r.sku;
    end if;
  end loop;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
  values (null, 'Fotos del catálogo recuperadas', 'product', 'catalogo',
          jsonb_build_object('motivo', 'las subió Alberto (Almacén) y no se guardaron por permisos', 'productos', 7));
end $$;
