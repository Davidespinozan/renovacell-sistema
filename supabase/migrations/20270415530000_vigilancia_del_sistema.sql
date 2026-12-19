-- VIGILANCIA DEL SISTEMA (18 dic 2026, David: «ya no deben de pasar esos errores»). Avisa a soporte (la cuenta interna de Dirección,
-- con push) antes de que lo reporte el equipo: (1) un proceso automático que falla, (2) llamadas internas que fallan en racha,
-- (3) un mismo rechazo del servidor repetido en el día. No le llega a Renovacell. Solo funciones y una tarea programada.
create or replace function public._avisar_soporte(p_body text, p_key text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ids uuid[];
begin
  select array_agg(id) into v_ids from public.profiles where interna and active and role_id = 'admin';
  perform public._cc_notificar('error_app', null, v_ids, case when v_ids is null then array['admin'] end, p_body, 'sistema_errores', p_key);   -- sin cuenta interna, que no quede en silencio
end $$;
revoke all on function public._avisar_soporte(text, text) from public, anon, authenticated;

create or replace function public.vigilar_sistema() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare j record; v_desde bigint; v_dia text := to_char(now() at time zone 'America/Mazatlan', 'YYYYMMDD'); v_n int; v_msg text; n int := 0;
begin
  select coalesce(max(runid), 0) - 25000 into v_desde from cron.job_run_details;
  -- Los frecuentes: sus últimas 3 corridas fallaron (una sola puede ser un tropiezo). Los de una vez al día: la última.
  for j in
    select b.jobid, replace(b.jobname, 'renovacell-', '') nombre, u.n, u.malas, u.motivo
      from cron.job b
      cross join lateral (
        select count(*)::int n, (count(*) filter (where x.status = 'failed'))::int malas, (array_agg(x.return_message order by x.start_time desc))[1] motivo
          from (select d.status, d.return_message, d.start_time from cron.job_run_details d
                 where d.runid > v_desde and d.jobid = b.jobid and d.status in ('succeeded', 'failed') and d.start_time > now() - interval '26 hours'
                 order by d.start_time desc limit case when b.schedule like '*%' then 3 else 1 end) x) u
     where b.active and u.n > 0 and u.malas = u.n and (u.n = 3 or b.schedule not like '*%')
  loop
    v_msg := format('El proceso automático «%s» está fallando: %s', j.nombre, left(regexp_replace(split_part(coalesce(j.motivo, 'sin detalle'), E'\n', 1), '^ERROR:\s*', ''), 160));
    perform public._avisar_soporte(v_msg, 'cron_falla:' || j.jobid || ':' || v_dia);
    insert into public.errores_app (huella, origen, mensaje) values ('cron:' || j.jobid || ':' || v_dia, 'edge', v_msg)
      on conflict (huella) do update set n = errores_app.n + 1, ultima = now();
    n := n + 1;
  end loop;
  -- Llamadas internas (correos, WhatsApp, avisos, rastreo): 10 o más fallidas en 15 minutos.
  select count(*) into v_n from net._http_response where created > now() - interval '15 minutes' and (status_code is null or status_code >= 400);
  if v_n >= 10 then
    v_msg := format('Fallaron %s llamadas internas en 15 minutos (correos, WhatsApp o avisos pueden estar detenidos).', v_n);
    perform public._avisar_soporte(v_msg, 'http_falla:' || v_dia);
    insert into public.errores_app (huella, origen, mensaje) values ('http:' || v_dia, 'edge', 'Llamadas internas fallando en racha')
      on conflict (huella) do update set n = errores_app.n + 1, ultima = now();
    n := n + 1;
  end if;
  delete from public.errores_app where huella ~ '^(rechazo|cron|http):' and ultima < now() - interval '60 days';
  return n;
end $$;
revoke all on function public.vigilar_sistema() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.registrar_error(p_origen text, p_mensaje text, p_ruta text DEFAULT NULL::text, p_huella text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_huella text; v_nuevo boolean; v_rol text := public.auth_role(); v_msg text; v_n int; v_rechazo boolean := p_origen = 'rechazo';
begin
  if auth.uid() is null and not public._cc_es_service() then return 'ignorado'; end if;
  if v_rechazo then p_origen := 'escritura'; end if;   -- rechazo del servidor a algo que la pantalla dejó hacer
  if p_origen not in ('cliente','escritura','edge') or nullif(btrim(p_mensaje), '') is null then return 'ignorado'; end if;
  v_msg := left(btrim(p_mensaje), 300);
  v_huella := left(coalesce(nullif(btrim(p_huella), ''), md5(p_origen || '|' || regexp_replace(v_msg, '[0-9a-f-]{8,}|\d+', '#', 'gi') || '|' || coalesce(p_ruta, ''))), 64);
  -- Los rechazos se cuentan por día: uno suelto es normal; el mismo repetido suele ser una falla nuestra.
  if v_rechazo then v_huella := 'rechazo:' || md5(regexp_replace(v_msg, '\d+', '#', 'g')) || ':' || to_char(now() at time zone 'America/Mazatlan', 'YYYYMMDD'); end if;
  -- freno: un mismo error cuenta a lo más una vez cada 10 s
  update public.errores_app set n = n + 1, ultima = now(), ultimo_usuario = auth.uid(), rol = coalesce(nullif(v_rol, ''), rol)
   where huella = v_huella and ultima < now() - interval '10 seconds'
  returning n into v_n;
  if found then
    if v_rechazo then
      if v_n in (3, 25, 100) then
        perform public._avisar_soporte(format('El sistema rechazó lo mismo %s veces hoy (%s): %s', v_n, coalesce(nullif(v_rol, ''), 'sin rol'), left(v_msg, 180)), 'rechazo_rep:' || v_huella || ':' || v_n);
      end if;
    elsif v_n in (25, 100, 500) then
      perform public._cc_notificar('error_app', null, null, array['admin'],
        format('Error repetido %s veces: %s', v_n, left(v_msg, 160)), 'sistema_errores', 'error_rep:' || v_huella || ':' || v_n);
    end if;
    return 'contado';
  end if;
  if exists (select 1 from public.errores_app where huella = v_huella) then return 'frenado'; end if;
  if (select count(*) from public.errores_app where primera > now() - interval '1 hour') >= 200 then return 'tope'; end if;
  insert into public.errores_app (huella, origen, mensaje, ruta, rol, ultimo_usuario)
  values (v_huella, p_origen, v_msg, left(p_ruta, 200), nullif(v_rol, ''), auth.uid())
  on conflict (huella) do nothing returning true into v_nuevo;
  if v_nuevo and not v_rechazo then
    perform public._cc_notificar('error_app', null, null, array['admin'],
      format('Error nuevo en la app (%s): %s', coalesce(nullif(v_rol, ''), p_origen), left(v_msg, 160)), 'sistema_errores', 'error:' || v_huella);
  end if;
  return 'nuevo';
end;
$function$;

select cron.schedule('renovacell-vigilancia', '*/10 * * * *', 'select public.vigilar_sistema();');
select public._avisar_soporte('Vigilancia activada: aquí te llegará el aviso si un proceso falla o un rechazo se repite.', 'vigilancia_activada');
