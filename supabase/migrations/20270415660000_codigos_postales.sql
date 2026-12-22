-- CÓDIGOS POSTALES (21 dic 2026, Claudia: «cuando se da de alta un nuevo domicilio, al poner el C.P. el sistema debe
-- poner por default el estado y la ciudad; si lo pone una, es más margen de error»).
-- Catálogo Nacional de Códigos Postales de Correos de México (uso interno; no se publica ni se expone completo: solo
-- se consulta un CP a la vez con sesión iniciada). Los datos se cargan aparte (scripts/cargar_codigos_postales.py),
-- no van en la migración.
create table if not exists public.codigos_postales (
  cp text not null check (cp ~ '^[0-9]{5}$'),
  colonia text not null,
  tipo text,
  municipio text,
  estado text not null,
  ciudad text,
  zona text
);
create index if not exists codigos_postales_cp on public.codigos_postales (cp);
alter table public.codigos_postales enable row level security;   -- sin políticas: solo por cp_buscar
revoke all on public.codigos_postales from anon, authenticated;

create or replace function public.cp_buscar(p_cp text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'cp', p_cp,
    'estado', min(estado),
    'municipio', min(municipio),
    'ciudad', coalesce(nullif(min(ciudad), ''), min(municipio)),
    'colonias', jsonb_agg(distinct colonia order by colonia)) end
  from public.codigos_postales
  where cp = btrim(coalesce(p_cp, '')) and btrim(coalesce(p_cp, '')) ~ '^[0-9]{5}$' and auth.uid() is not null
$$;
revoke all on function public.cp_buscar(text) from public, anon;
grant execute on function public.cp_buscar(text) to authenticated;
