-- ============================================================================
-- VARIOS ENVÍOS A LA CENTRAL EN UN SOLO HORARIO (7 dic 2026, Toño: «si tiene 2 o más envíos a la central se complica
-- porque se tienen que reservar otros horarios; tiene que llevarse en el mismo horario todos los paquetes que van a la
-- central»). Un horario del chofer que YA lleva un paquete a la central de autobuses (ETN / Unidos / Norte de Sinaloa)
-- acepta más paquetes a la central aunque el cupo esté lleno: es el mismo viaje. Para entregas a domicilio no cambia nada.
-- Parches en sitio (abortan si el ancla no está una sola vez):
--   · _entrega_horario_validar_central (nueva, copia de _entrega_horario_validar + p_central)
--   · _entrega_normalizar  → usa la nueva con central = opción de autobús
--   · _entrega_aplicar     → la reserva también deja sumarse a la central
--   · entrega_horarios_disponibles → cada horario dice si ya va a la central ('central')
-- Rollback: volver a aplicar las definiciones anteriores (20270408950000 para _entrega_normalizar; prod de hoy para las demás)
--           y drop function _entrega_horario_validar_central, _entrega_horario_central.
-- ============================================================================

create or replace function public._entrega_horario_central(p_fecha date, p_inicio time) returns boolean
language sql stable set search_path to 'public' as $$
  select exists (
    select 1 from public.entrega_horarios h join public.orders o on o.id = h.order_id
     where h.fecha = p_fecha and h.inicio = p_inicio and h.estado = 'reservado'
       and coalesce(o.status, '') not in ('delivered', 'fulfilled', 'cancelled')
       and public._entrega_paq_autobus(o.shipping_meta -> 'entrega' ->> 'opcion') is not null)
$$;
revoke all on function public._entrega_horario_central(date, time) from public, anon, authenticated;

do $$
declare d text; n int;
  a_head text := 'CREATE OR REPLACE FUNCTION public._entrega_horario_validar(p_fecha text, p_inicio text, p_ahora timestamp with time zone DEFAULT now(), p_estricto boolean DEFAULT true)';
  a_cupo text := 'if public._entrega_horario_ocupados(f, i) >= cfg.horario_cupo then';
  a_norm text := 'public._entrega_horario_validar(p_eleccion -> ''horario'' ->> ''fecha'', p_eleccion -> ''horario'' ->> ''inicio'', v_calc, true)';
  a_apl  text := 'if public._entrega_horario_ocupados(v_f, v_i) >= v_cupo then';
  a_disp text := '''ocupados'', o.n, ''cupo'', cfg.horario_cupo,';
  v_sig regprocedure;
begin
  -- 1) copia con p_central
  d := pg_get_functiondef('public._entrega_horario_validar(text,text,timestamp with time zone,boolean)'::regprocedure);
  if position(a_head in d) = 0 then raise exception 'validar: encabezado no encontrado'; end if;
  n := (length(d) - length(replace(d, a_cupo, ''))) / length(a_cupo);
  if n <> 1 then raise exception 'validar: cupo encontrado % veces', n; end if;
  d := replace(d, a_head, 'CREATE OR REPLACE FUNCTION public._entrega_horario_validar_central(p_fecha text, p_inicio text, p_ahora timestamp with time zone, p_estricto boolean, p_central boolean)');
  d := replace(d, a_cupo, 'if not (p_central and public._entrega_horario_central(f, i)) and public._entrega_horario_ocupados(f, i) >= cfg.horario_cupo then');
  execute d;

  -- 2) _entrega_normalizar
  select p.oid::regprocedure into v_sig from pg_proc p where p.proname = '_entrega_normalizar' and p.pronamespace = 'public'::regnamespace;
  d := pg_get_functiondef(v_sig);
  n := (length(d) - length(replace(d, a_norm, ''))) / length(a_norm);
  if n <> 1 then raise exception 'normalizar: llamada encontrada % veces', n; end if;
  d := replace(d, a_norm, 'public._entrega_horario_validar_central(p_eleccion -> ''horario'' ->> ''fecha'', p_eleccion -> ''horario'' ->> ''inicio'', v_calc, true, public._entrega_paq_autobus(o ->> ''id'') is not null)');
  execute d;

  -- 3) _entrega_aplicar
  d := pg_get_functiondef('public._entrega_aplicar(uuid,jsonb)'::regprocedure);
  n := (length(d) - length(replace(d, a_apl, ''))) / length(a_apl);
  if n <> 1 then raise exception 'aplicar: cupo encontrado % veces', n; end if;
  d := replace(d, a_apl, 'if not (public._entrega_paq_autobus(p_entrega ->> ''opcion'') is not null and public._entrega_horario_central(v_f, v_i)) and public._entrega_horario_ocupados(v_f, v_i) >= v_cupo then');
  execute d;

  -- 4) entrega_horarios_disponibles
  d := pg_get_functiondef('public.entrega_horarios_disponibles(timestamp with time zone)'::regprocedure);
  n := (length(d) - length(replace(d, a_disp, ''))) / length(a_disp);
  if n <> 1 then raise exception 'disponibles: ancla encontrada % veces', n; end if;
  d := replace(d, a_disp, a_disp || ' ''central'', public._entrega_horario_central(d, s.inicio),');
  execute d;
end $$;

revoke all on function public._entrega_horario_validar_central(text, text, timestamptz, boolean, boolean) from public, anon, authenticated;
