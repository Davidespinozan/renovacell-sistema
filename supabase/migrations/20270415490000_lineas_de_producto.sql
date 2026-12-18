-- LÍNEAS DE PRODUCTO EDITABLES (18 dic 2026, Toño: «en el catálogo de productos en las líneas vienen Home Care y
-- Professional; me gustaría poder editar las líneas y agregar para hacer mis reacomodos»).
-- products.line ya es texto libre (prof / cosm); ahora la lista de líneas vive en una tabla nueva y Dirección la
-- administra: renombrar, agregar, ordenar, quitar (solo si ya no tiene productos) y mover productos o una categoría
-- completa a otra línea. Tabla NUEVA (no se altera ninguna existente).
create table if not exists public.product_lines (
  clave text primary key check (clave ~ '^[a-z0-9_]{1,40}$'),
  nombre text not null check (length(btrim(nombre)) between 2 and 60),
  orden int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.product_lines (clave, nombre, orden) values ('prof', 'Professional', 1), ('cosm', 'Home Care', 2)
on conflict (clave) do nothing;
alter table public.product_lines enable row level security;
-- Todos leen (el catálogo del doctor y la landing las muestran); nadie escribe directo: solo por las funciones.
create policy product_lines_leer on public.product_lines for select to anon, authenticated using (true);
grant select on public.product_lines to anon, authenticated;

create or replace function public._linea_exige_admin() returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección administra las líneas' using errcode = 'insufficient_privilege'; end if;
end $$;

-- Crea (p_clave null) o renombra una línea. Devuelve la clave.
create or replace function public.linea_guardar(p_clave text, p_nombre text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_nombre text := btrim(coalesce(p_nombre, '')); v_clave text; v_base text; n int := 1;
begin
  perform public._linea_exige_admin();
  if length(v_nombre) < 2 or length(v_nombre) > 60 then raise exception 'LINEA_INVALIDA: el nombre va de 2 a 60 letras' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.product_lines where lower(nombre) = lower(v_nombre) and clave is distinct from p_clave) then
    raise exception 'LINEA_REPETIDA: ya hay una línea con ese nombre' using errcode = 'unique_violation'; end if;
  if p_clave is not null then
    update public.product_lines set nombre = v_nombre, updated_at = now() where clave = p_clave;
    if not found then raise exception 'LINEA_NO_EXISTE: esa línea ya no existe' using errcode = 'no_data_found'; end if;
    return p_clave;
  end if;
  v_base := left(nullif(regexp_replace(lower(translate(v_nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]+', '_', 'g'), '_'), 32);
  v_base := coalesce(nullif(btrim(v_base, '_'), ''), 'linea');
  v_clave := v_base;
  while exists (select 1 from public.product_lines where clave = v_clave) loop n := n + 1; v_clave := v_base || '_' || n; end loop;
  insert into public.product_lines (clave, nombre, orden) values (v_clave, v_nombre, coalesce((select max(orden) from public.product_lines), 0) + 1);
  return v_clave;
end $$;

-- Orden en que se muestran (lista completa de claves, de arriba hacia abajo).
create or replace function public.linea_ordenar(p_claves text[]) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public._linea_exige_admin();
  update public.product_lines l set orden = x.i, updated_at = now()
    from unnest(p_claves) with ordinality as x(clave, i) where l.clave = x.clave;
end $$;

-- Quita una línea vacía (nunca la última).
create or replace function public.linea_borrar(p_clave text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_n int;
begin
  perform public._linea_exige_admin();
  select count(*) into v_n from public.products where line = p_clave;
  if v_n > 0 then raise exception 'LINEA_CON_PRODUCTOS: esa línea todavía tiene % productos; muévelos a otra antes de quitarla', v_n using errcode = 'check_violation'; end if;
  if (select count(*) from public.product_lines) <= 1 then raise exception 'LINEA_UNICA: debe quedar al menos una línea' using errcode = 'check_violation'; end if;
  delete from public.product_lines where clave = p_clave;
end $$;

-- Mueve productos a una línea: los indicados (p_ids) o todos los de una categoría (p_categoria). Devuelve cuántos.
create or replace function public.productos_mover_linea(p_linea text, p_ids uuid[] default null, p_categoria text default null) returns int
language plpgsql security definer set search_path to 'public' as $$
declare v_n int;
begin
  perform public._linea_exige_admin();
  if not exists (select 1 from public.product_lines where clave = p_linea) then raise exception 'LINEA_NO_EXISTE: esa línea ya no existe' using errcode = 'no_data_found'; end if;
  if p_ids is null and nullif(btrim(coalesce(p_categoria, '')), '') is null then raise exception 'MOVER_SIN_PRODUCTOS: indica productos o una categoría' using errcode = 'check_violation'; end if;
  update public.products set line = p_linea
   where line is distinct from p_linea
     and ((p_ids is not null and id = any(p_ids)) or (p_categoria is not null and lower(btrim(category)) = lower(btrim(p_categoria))));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public._linea_exige_admin() from public, anon;
revoke all on function public.linea_guardar(text, text) from public, anon;
revoke all on function public.linea_ordenar(text[]) from public, anon;
revoke all on function public.linea_borrar(text) from public, anon;
revoke all on function public.productos_mover_linea(text, uuid[], text) from public, anon;
grant execute on function public.linea_guardar(text, text) to authenticated;
grant execute on function public.linea_ordenar(text[]) to authenticated;
grant execute on function public.linea_borrar(text) to authenticated;
grant execute on function public.productos_mover_linea(text, uuid[], text) to authenticated;
