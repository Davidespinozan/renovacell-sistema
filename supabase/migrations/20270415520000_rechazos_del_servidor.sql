-- RECHAZOS DEL SERVIDOR QUE LA PANTALLA NO ANTICIPABA (18 dic 2026, David: «ya no deben de pasar esos errores»). De los registros
-- de producción de la semana: (1) cc_interes_despachar fallaba CADA MINUTO desde que un cliente vio una ficha (pedía un permiso
-- del servidor de IA) y dejaba la cola atorada; ahora corre, en «Solo recepción» solo avisa al vendedor y lo viejo se cierra sin
-- escribirle a nadie. (2) Guardar un domicilio sin nombre desde la ficha se rechazaba («alias requerido»); ahora toma el de su tipo.
-- Solo funciones.
CREATE OR REPLACE FUNCTION public._c360_ubic_validar(d jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare t text := upper(btrim(coalesce(d ->> 'tipo', ''))); o jsonb;
  f text; lim int;
begin
  if d is null or jsonb_typeof(d) <> 'object' then raise exception 'DOMICILIO_INVALIDO' using errcode = 'check_violation'; end if;
  if t not in ('CONSULTORIO', 'CLINICA_HOSPITAL', 'CASA', 'OFICINA', 'ALMACEN', 'OTRO') then raise exception 'DOMICILIO_INVALIDO: tipo' using errcode = 'check_violation'; end if;
  o := jsonb_build_object('tipo', t);
  foreach f in array array['name', 'line1', 'exterior_number', 'interior_number', 'neighborhood', 'postal_code', 'municipio', 'city', 'state', 'country', 'reference_notes', 'contact_name', 'contact_phone'] loop
    lim := case f when 'reference_notes' then 500 when 'line1' then 200 when 'exterior_number' then 80 when 'interior_number' then 80 when 'postal_code' then 5 when 'contact_phone' then 30 when 'state' then 80 else 120 end;
    if length(btrim(coalesce(d ->> f, ''))) > lim then raise exception 'DOMICILIO_INVALIDO: % demasiado largo', f using errcode = 'check_violation'; end if;
    o := o || jsonb_build_object(f, nullif(btrim(coalesce(d ->> f, '')), ''));
  end loop;
  if o ->> 'name' is null then   -- sin nombre no se rechaza: toma el de su tipo
    o := o || jsonb_build_object('name', case t when 'CONSULTORIO' then 'Consultorio' when 'CLINICA_HOSPITAL' then 'Clínica / hospital' when 'CASA' then 'Casa' when 'OFICINA' then 'Oficina' when 'ALMACEN' then 'Almacén' else 'Principal' end);
  end if;
  if coalesce(length(o ->> 'line1'), 0) < 3 then raise exception 'DOMICILIO_INVALIDO: calle requerida' using errcode = 'check_violation'; end if;
  if coalesce(o ->> 'postal_code', '') !~ '^[0-9]{5}$' then raise exception 'DOMICILIO_INVALIDO: el CP debe tener 5 dígitos' using errcode = 'check_violation'; end if;
  if o ->> 'city' is null or o ->> 'state' is null then raise exception 'DOMICILIO_INVALIDO: ciudad y estado requeridos' using errcode = 'check_violation'; end if;
  return o;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cc_interes_despachar()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cfg record; q record; v_conv uuid; cv record; v_texto text; v_cid text; v_seq bigint; v_seller uuid; v_cu uuid; n int := 0; v_nombre text; v_que text;
  v_recepcion boolean := coalesce((select modo = 'recepcion' from public.cc_ia_config where id), false);
begin
  select * into cfg from public.cc_interes_config where id;
  if not coalesce(cfg.activo, false) then return 0; end if;
  -- Lo de hace más de un día ya no es oportuno: se cierra sin escribirle al cliente ni avisar.
  update public.cc_interes_cola set enviado_at = now() where enviado_at is null and listo_at < now() - interval '1 day';
  for q in select * from public.cc_interes_cola where enviado_at is null and listo_at <= now() order by listo_at limit 50 for update skip locked loop
    -- Una vez cada N horas por doctor; solo doctores activos.
    if q.ultimo_envio_at is not null and q.ultimo_envio_at > now() - make_interval(hours => cfg.horas_entre) then
      update public.cc_interes_cola set enviado_at = now() where profile_id = q.profile_id; continue;
    end if;
    if public._cc_perfil_activo(q.profile_id) is distinct from 'doctor' then
      update public.cc_interes_cola set enviado_at = now() where profile_id = q.profile_id; continue;
    end if;
    v_conv := (public._cc_conversacion_de(null, q.profile_id) ->> 'conversation_id')::uuid;
    select * into cv from public.cc_conversations where id = v_conv;
    v_cu := public._cc_chk_customer(q.profile_id);
    v_seller := coalesce(cv.seller_profile_id, public._cc_vendedor_de_cliente(v_cu));
    v_nombre := coalesce((select coalesce(p.meta ->> 'name', p.full_name) from public.profiles p where p.id = q.profile_id), 'Un cliente');
    v_que := case when q.tipo = 'ficha' then 'está viendo ' || (select name from public.products where id = q.product_id) else 'buscó «' || q.termino || '» y no lo encontró' end;
    -- Con un asesor atendiendo, o si escribió en el chat en los últimos 10 min, la IA no interrumpe: solo se avisa al vendedor.
    -- En «Solo recepción» la IA tampoco le escribe: se entera el vendedor (igual que los seguimientos).
    if v_recepcion or cv.modo in ('human_assigned', 'human_active')
       or exists (select 1 from public.cc_messages m where m.conversation_id = v_conv and m.actor_type in ('doctor', 'visitor') and m.created_at > now() - interval '10 minutes') then
      if v_seller is not null then
        perform public._cc_notificar('interes', v_conv, array[v_seller], null, v_nombre || ' ' || v_que || ' en el catálogo.', 'asesorias', 'interes:' || q.profile_id || ':' || to_char(now(), 'YYYYMMDDHH24'));
      end if;
      update public.cc_interes_cola set enviado_at = now() where profile_id = q.profile_id; continue;
    end if;
    perform set_config('app.cc_interno', 'on', true);
    v_texto := public._cc_interes_texto(q.profile_id, q.tipo, q.product_id, q.termino);
    perform set_config('app.cc_interno', '', true);
    v_cid := 'tpl:interes:' || q.profile_id || ':' || to_char(now(), 'YYYYMMDDHH24MI');
    update public.cc_conversations set ultimo_seq = ultimo_seq + 1, last_message_at = now(), updated_at = now() where id = v_conv returning ultimo_seq into v_seq;
    insert into public.cc_messages (conversation_id, seq, actor_type, client_message_id, content, content_hash)
    values (v_conv, v_seq, 'ai', v_cid, v_texto, md5(v_texto)) on conflict do nothing;
    if v_seller is not null then
      perform public._cc_notificar('interes', v_conv, array[v_seller], null, v_nombre || ' ' || v_que || ' en el catálogo; la IA ya le escribió para ofrecerle.', 'asesorias', 'interes:' || q.profile_id || ':' || to_char(now(), 'YYYYMMDDHH24'));
    end if;
    update public.cc_interes_cola set enviado_at = now(), ultimo_envio_at = now() where profile_id = q.profile_id;
    n := n + 1;
  end loop;
  return n;
end;
$function$;
