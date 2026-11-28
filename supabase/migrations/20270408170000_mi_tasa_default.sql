-- ============================================================================
-- VENDEDOR NUEVO = 1.5 % (28 nov 2026, dueño: «un nuevo vendedor entraría con el 1.5 igual que Alejandra, y Roberto
-- igual el .5 de ese vendedor nuevo»). mi_tasa_comision cae a la fila `__default__` cuando el vendedor no tiene la suya.
-- Solo reemplaza una función de lectura. Rollback: la definición de 20270408160000.
-- ============================================================================
create or replace function public.mi_tasa_comision()
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select case when auth.uid() is null then null else jsonb_build_object(
    'email', p.email,
    'tasa', coalesce((select t.commission_rate from public.sales_targets t where lower(t.seller) = lower(p.email)),
                     (select t.commission_rate from public.sales_targets t where t.seller = '__default__')),
    'meta', (select t.target from public.sales_targets t where lower(t.seller) = lower(p.email)),
    'tasa_jefe', (select t.commission_rate from public.sales_targets t where lower(t.seller) = '__jefe__:' || lower(p.email)))
  end
  from public.profiles p where p.id = auth.uid();
$function$;
