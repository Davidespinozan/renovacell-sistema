-- ============================================================================
-- MEDIO MAYOREO DEL PEDIDO ARRASTRA A LOS DE 5 (2 dic 2026, dueño vía Roberto: «en 10 Nabota aplica el medio mayoreo; si el
-- cliente incluye un Stoplip, a esa pieza le aplica su medio mayoreo de 5 piezas, $1,530»). Regla 3 en _qty_volumen: si los
-- productos con medio en 10 ya juntaron 10, los productos con medio menor a 10 (y que juntan) cuentan como su umbral de medio.
-- Los de 5 NO suman para llegar a 10 y nunca dan mayoreo. Solo la función. Rollback: versión anterior (sin la regla 3).
-- ============================================================================
CREATE OR REPLACE FUNCTION public._qty_volumen(p_lines jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with l as (
    select (x ->> 'product_id')::uuid pid, sum((x ->> 'qty')::int) q
      from jsonb_array_elements(case when jsonb_typeof(p_lines) = 'array' then p_lines else '[]'::jsonb end) x
     where nullif(x ->> 'product_id', '') is not null and (x ->> 'qty') ~ '^[0-9]+$'
     group by 1),
  t as (
    select l.pid, l.q,
           (select max(v.min_quantity) from public.product_volume_prices v where v.product_id = l.pid and v.active) t_max,
           (select min(v.min_quantity) from public.product_volume_prices v where v.product_id = l.pid and v.active and v.nivel = 'medio') t_medio,
           (select min(v.min_quantity) from public.product_volume_prices v where v.product_id = l.pid and v.active and v.nivel = 'mayoreo') t_mayoreo,
           coalesce((select bool_and(v.junta) from public.product_volume_prices v where v.product_id = l.pid and v.active and v.nivel = 'medio'), true) t_junta,   -- ULT-MEDIA
           coalesce(pr.junta_mayoreo, true) jm,                                                     -- MAYOREO-50 · agujas y metabólicos no
           case when pr.unit ilike 'media caja%' then l.q / 2.0 else l.q end cajas                  -- MAYOREO-50 · media caja = 1/2
      from l left join public.products pr on pr.id = l.pid),
  r as (select coalesce(bool_or(q >= t_mayoreo and jm), false)
               or coalesce(sum(cajas) filter (where jm), 0) >= 50 mayoreo,                           -- regla 1 + 50 cajas
               coalesce(sum(q) filter (where t_medio = 10 and t_junta), 0) junta10 from t)
  select coalesce(jsonb_object_agg(t.pid, greatest(t.q,
           case when r.mayoreo and t.jm then coalesce(t.t_max, 0) else 0 end,                      -- regla 1 (solo los que juntan)
           case when t.t_medio = 10 and t.t_junta and r.junta10 >= 10 then 10 else 0 end,                -- regla 2
           -- regla 3 (2 dic 2026, dueño): si el pedido ya va a medio mayoreo (los de 10 juntaron 10), los productos con
           -- medio mayoreo MENOR a 10 (p. ej. Stoplip en 5) bajan también a su medio aunque lleven 1 pieza.
           case when t.t_medio < 10 and t.t_junta and t.jm and r.junta10 >= 10 then t.t_medio else 0 end)), '{}'::jsonb)   -- agujas y metabólicos no
    from t, r;
$function$;
