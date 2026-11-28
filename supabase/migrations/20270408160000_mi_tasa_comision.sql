-- ============================================================================
-- MI TASA DE COMISIÓN (28 nov 2026, dueño: Inicio de Ventas con «tu comisión estimada»). La tabla sales_targets es solo
-- de Dirección (RLS); cada vendedor necesita leer SU tasa y, si es jefe de ventas, la suya de jefe. Nada más: ni metas
-- ni tasas de otros. Solo lectura. Rollback: drop function public.mi_tasa_comision();
-- ============================================================================
do $pre$ begin
  if to_regprocedure('public.mi_tasa_comision()') is not null then raise exception 'MI-TASA: ya aplicada'; end if;
end $pre$;

create function public.mi_tasa_comision()
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select case when auth.uid() is null then null else jsonb_build_object(
    'email', p.email,
    'tasa', (select t.commission_rate from public.sales_targets t where lower(t.seller) = lower(p.email)),
    'meta', (select t.target from public.sales_targets t where lower(t.seller) = lower(p.email)),
    'tasa_jefe', (select t.commission_rate from public.sales_targets t where lower(t.seller) = '__jefe__:' || lower(p.email)))
  end
  from public.profiles p where p.id = auth.uid();
$function$;

revoke all on function public.mi_tasa_comision() from public, anon;
grant execute on function public.mi_tasa_comision() to authenticated, service_role;
comment on function public.mi_tasa_comision() is 'La tasa de comisión de quien pregunta (y su % de jefe de ventas, si lo es). Solo lectura.';
