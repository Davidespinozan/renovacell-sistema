-- ALMACÉN EDITA EL CATÁLOGO Y EL SITIO WEB (21 dic 2026, David: «sí, Alberto puede editar el sitio web y el catálogo»).
-- Hasta hoy `products`, las líneas, los «otros nombres» y `landing_content` solo los escribía Dirección; Alberto
-- (Almacén) veía las pantallas sin poder guardar. Ahora Almacén crea, edita, oculta y acomoda productos, sus líneas y
-- otros nombres, y edita el sitio web. Se quedan solo en Dirección: el PRECIO (lo que se cobra; se cambia en Precios)
-- y el COSTO (product_costs, sin cambio: Dirección y Facturación).

create policy products_select_almacen on public.products for select to authenticated using (public.auth_role() = 'warehouse');
create policy products_write_almacen on public.products for all to authenticated
  using (public.auth_role() = 'warehouse') with check (public.auth_role() = 'warehouse');

-- El precio no lo toca Almacén: al crear queda sin precio (Dirección lo pone) y al editar no cambia.
create or replace function public._products_precio_solo_direccion() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.auth_role() = 'warehouse' then
    if tg_op = 'INSERT' and new.price is not null then
      raise exception 'PRECIO_SOLO_DIRECCION: el precio del producto lo pone Dirección en Precios';
    elsif tg_op = 'UPDATE' and new.price is distinct from old.price then
      raise exception 'PRECIO_SOLO_DIRECCION: el precio del producto lo cambia Dirección en Precios';
    end if;
  end if;
  return new;
end $$;
create trigger products_precio_solo_direccion before insert or update on public.products
  for each row execute function public._products_precio_solo_direccion();

create policy landing_content_write_almacen on public.landing_content for all to authenticated
  using (public.auth_role() = 'warehouse') with check (public.auth_role() = 'warehouse');

-- Líneas del catálogo (crear, renombrar, ordenar, borrar, mover productos).
create or replace function public._linea_exige_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if public.auth_role() not in ('admin', 'warehouse') then
    raise exception 'NO_AUTORIZADO: solo Dirección y Almacén administran las líneas' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- «Otros nombres» del producto: sin tocar _cc_exige_admin (lo usan muchas funciones), solo estas tres.
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;
select pg_temp._parchar(f::regprocedure, 'perform public._cc_exige_admin();',
  $n$if public.auth_role() <> 'warehouse' then perform public._cc_exige_admin(); end if;$n$)
  from unnest(array['public.cc_alias_de_producto(uuid)', 'public.cc_alias_guardar(uuid,text,text)', 'public.cc_alias_retirar(uuid)']) f;
drop function pg_temp._parchar(regprocedure, text, text);
