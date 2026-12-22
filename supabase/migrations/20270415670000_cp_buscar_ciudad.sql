-- cp_buscar: la ciudad es el municipio («Culiacán», «Tapachula»), no el nombre oficial largo; en la CDMX, «Ciudad de México».
create or replace function public.cp_buscar(p_cp text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'cp', p_cp,
    'estado', min(estado),
    'municipio', min(municipio),
    'ciudad', case when min(estado) = 'Ciudad de México' then 'Ciudad de México' else min(municipio) end,
    'colonias', jsonb_agg(distinct colonia order by colonia)) end
  from public.codigos_postales
  where cp = btrim(coalesce(p_cp, '')) and btrim(coalesce(p_cp, '')) ~ '^[0-9]{5}$' and auth.uid() is not null
$$;
revoke all on function public.cp_buscar(text) from public, anon;
grant execute on function public.cp_buscar(text) to authenticated;
