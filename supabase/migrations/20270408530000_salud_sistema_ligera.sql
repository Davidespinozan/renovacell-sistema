-- SALUD DEL SISTEMA LIGERA (2 dic 2026). `salud_sistema()` recorría TODO cron.job_run_details (431 mil filas,
-- 15 mil nuevas al día, sin índice por jobid) dos veces por llamada: ~2 s en caliente y, con la base ocupada,
-- los 8 s del statement_timeout → 101 de las 108 consultas cortadas del 2 dic fueron esta función, y mientras
-- tanto el resto (Inicio de Almacén, pedidos) esperaba. Ahora solo mira las últimas 25 000 corridas (≈1.6 días,
-- por la llave primaria runid): basta para la corrida más reciente de la alerta DIARIA; si la alerta lleva más
-- tiempo sin correr, el latido (sistema_latidos) ya la marca STALE. Mismo resultado y misma forma de respuesta;
-- los conteos «7d» pasan a contar dentro de esa ventana (la pantalla no los usa).
create or replace function public.salud_sistema()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  l public.sistema_latidos; v_cron boolean; r record; v_estado text; v_msg text;
  v_corridas int := 0; v_fallidas int := 0; v_ultima_fallida timestamptz; v_motivo text; v_running boolean := false;
  v_fallo_cron boolean := false; v_fallo_latido boolean; v_job bigint; v_desde bigint;
begin
  if public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: la salud del sistema es de Dirección';
  end if;
  select * into l from public.sistema_latidos where fuente = 'alertas_diarias';
  v_cron := to_regclass('cron.job_run_details') is not null;
  if v_cron then
    select j.jobid into v_job from cron.job j where j.jobname = 'renovacell-alertas-diarias';
    select coalesce(max(d.runid), 0) - 25000 into v_desde from cron.job_run_details d;
    select count(*)::int, count(*) filter (where d.status = 'failed')::int,
           max(d.start_time) filter (where d.status = 'failed')
      into v_corridas, v_fallidas, v_ultima_fallida
      from cron.job_run_details d
     where d.runid > v_desde and d.jobid = v_job and d.start_time > now() - interval '7 days';
    select d.status, d.start_time, d.return_message into r
      from cron.job_run_details d
     where d.runid > v_desde and d.jobid = v_job
     order by d.start_time desc limit 1;
    if found then
      if r.status in ('starting', 'running', 'connecting', 'sending') then
        if r.start_time > now() - public._salud_umbral_running() then v_running := true;
        else v_fallo_cron := r.start_time > coalesce(l.ultimo_ok, '-infinity'); v_motivo := 'la ejecución no terminó'; end if;
      elsif r.status = 'failed' and r.start_time > coalesce(l.ultimo_ok, '-infinity') then
        v_fallo_cron := true;
        v_motivo := left(regexp_replace(split_part(coalesce(r.return_message, ''), E'\n', 1), '^ERROR:\s*', ''), 200);
      end if;
    end if;
  end if;
  v_fallo_latido := l.ultimo_error is not null and l.ultimo_error > coalesce(l.ultimo_ok, '-infinity');

  if v_running then v_estado := 'RUNNING';
  elsif l.ultimo_ok is null or l.ultimo_ok < now() - public._salud_umbral_stale() then v_estado := 'STALE';
  elsif v_fallo_latido or v_fallo_cron then v_estado := 'FAILED';
  else v_estado := 'OK'; end if;

  v_msg := case v_estado
    when 'RUNNING' then 'Las alertas automáticas se están ejecutando.'
    when 'STALE' then case when l.ultimo_ok is null then 'Las alertas automáticas nunca se han ejecutado correctamente.'
                           else format('Alertas automáticas sin ejecutarse correctamente desde el %s.', to_char(l.ultimo_ok at time zone 'America/Mazatlan', 'DD/MM/YYYY HH24:MI')) end
    when 'FAILED' then format('La última ejecución de las alertas automáticas falló (%s).', coalesce(case when v_fallo_latido then l.detalle end, v_motivo, 'motivo no disponible'))
    else null end;

  return jsonb_build_object(
    'fuente', 'alertas_diarias', 'estado', v_estado, 'mensaje', v_msg,
    'ultimo_ok', l.ultimo_ok, 'horas_desde_ok', case when l.ultimo_ok is null then null else round(extract(epoch from (now() - l.ultimo_ok)) / 3600, 1) end,
    'ultimo_error', l.ultimo_error, 'detalle', case when v_fallo_latido then l.detalle end,
    'procesados', l.procesados, 'duracion_ms', l.duracion_ms,
    'cron', jsonb_build_object('disponible', v_cron, 'corridas_7d', v_corridas, 'fallidas_7d', v_fallidas, 'ultima_fallida', v_ultima_fallida,
                               'motivo', case when v_fallo_cron then v_motivo end),
    'umbral_stale_horas', extract(epoch from public._salud_umbral_stale()) / 3600);
end; $function$;
