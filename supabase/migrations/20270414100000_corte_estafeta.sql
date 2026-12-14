-- ============================================================================
-- CORTE DE ESTAFETA 17:00 (14 dic 2026, Alberto: «el viernes entró un pedido de Estafeta después de las 3:30 y lo mandó
-- para el lunes; Estafeta es hasta las 5:00»). La pantalla ya mostraba 5:00 p.m. para Estafeta (CORTE_ESTAFETA), pero el
-- servidor calculaba la salida de TODA la paquetería con el corte general (15:30). Ahora Estafeta usa su propio corte,
-- configurable en entrega_config.corte_estafeta. DHL y lo demás siguen con el corte general.
-- ============================================================================
alter table public.entrega_config add column if not exists corte_estafeta time not null default '17:00';

create or replace function public._entrega_salida(p_ahora timestamptz, p_dias smallint[], p_corte time)
returns jsonb language plpgsql stable set search_path = public as $function$
declare cfg public.entrega_config%rowtype; loc timestamp; hoy date; antes boolean; v_corte time;
begin
  select * into cfg from public.entrega_config where id = 1;
  v_corte := coalesce(p_corte, cfg.corte);
  loc := p_ahora at time zone public._entrega_zona();
  hoy := loc::date; antes := loc::time < v_corte;
  return jsonb_build_object('salida', case when antes and public._entrega_dia_valido(hoy, p_dias) then hoy else public._entrega_siguiente_dia(hoy + 1, p_dias) end,
                            'antes_de_corte', antes, 'hoy', hoy, 'corte', to_char(v_corte, 'HH24:MI'), 'zona', public._entrega_zona());
end;
$function$;

create or replace function public._entrega_salida(p_ahora timestamptz, p_dias smallint[])
returns jsonb language sql stable set search_path = public as $function$
  select public._entrega_salida(p_ahora, p_dias, null::time);
$function$;

create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure,
  '  s_paq jsonb; s_cho jsonb; ops jsonb',
  '  s_paq jsonb; s_est jsonb; s_cho jsonb; ops jsonb');
select pg_temp._parchar('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure,
  '  s_cho := public._entrega_salida(p_ahora, cfg.dias_chofer);',
  '  s_cho := public._entrega_salida(p_ahora, cfg.dias_chofer);
  s_est := public._entrega_salida(p_ahora, cfg.dias_paqueteria, cfg.corte_estafeta);   -- CORTE ESTAFETA 17:00 (14 dic 2026)');
select pg_temp._parchar('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure,
  '                       cfg.estafeta_activo, s_paq, public._entrega_sumar_dias((s_paq ->> ''salida'')::date, cfg.estafeta_transito_min, cfg.dias_entrega_foranea),
                       public._entrega_sumar_dias((s_paq ->> ''salida'')::date, cfg.estafeta_transito_max, cfg.dias_entrega_foranea), ''Envío por Estafeta'');',
  '                       cfg.estafeta_activo, s_est, public._entrega_sumar_dias((s_est ->> ''salida'')::date, cfg.estafeta_transito_min, cfg.dias_entrega_foranea),
                       public._entrega_sumar_dias((s_est ->> ''salida'')::date, cfg.estafeta_transito_max, cfg.dias_entrega_foranea), ''Envío por Estafeta'');');
