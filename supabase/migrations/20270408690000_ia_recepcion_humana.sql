-- RECEPCIÓN HUMANA (4 dic 2026, Toño: los clientes sienten que se deshumaniza con la IA). La IA solo da la bienvenida,
-- avisa que ya viene su vendedor y contesta dudas mientras llega. Del lado de la base:
--   · _cc_es_cortesia: «gracias», «ok», emojis, reacciones y stickers no son una petición;
--   · la retoma («Ya le avisé a X…») ya no salta con una cortesía;
--   · el plan B («Perdón la espera…») ya no le insiste a quien solo dio las gracias, y ya no hace preguntas para adelantar
--     (producto, piezas, ciudad): solo avisa y ofrece ayudar con dudas.
-- Solo funciones (sin ALTER).

create or replace function public._cc_es_cortesia(p text)
returns boolean language sql immutable set search_path to 'public' as $function$
  select case
    when p is null or btrim(p) = '' then false
    when p ~* '^Reaccion[oó] con' or p ~* '^Envi[oó] un sticker' then true
    when p ~ '[?¿]' then false
    when lower(p) !~ '[a-z0-9ñáéíóú]' then true                                   -- solo emojis o signos
    else lower(translate(btrim(p), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) ~
      '^[^a-z0-9ñ]*((muchas|mil|muchisimas|gracias|ok|okey|oki|okis|okay|va|vale|sale|listo|lista|perfecto|perfecta|excelente|genial|super|claro|de|acuerdo|entendido|entendida|enterado|enterada|esta|bien|muy|recibido|recibida|igualmente|bendiciones|saludos|que|amable|a|ti|usted|le|lo|te|se|agradezco|agradecida|agradecido|tenga|tengas|buen|bonito|lindo|feliz|dia|tarde|noche|doctor|doctora|dra|dr|hasta|luego|pronto|bye|adios|igual|si|sip|aja|asi|quedo|y|ja(ja)+|je(je)+)([^a-z0-9ñ]+|$)){1,10}$'
  end
$function$;
revoke all on function public._cc_es_cortesia(text) from public, anon, authenticated;

create or replace function public._cc_ia_plan_b_texto(p_abierto boolean, p_asesor text, p_proxima timestamp with time zone, p_zona text, p_tiene_piezas boolean)
returns text language plpgsql stable set search_path to 'public' as $function$
declare v_quien text := coalesce(nullif(btrim(p_asesor), ''), 'nuestro equipo comercial'); v_cuando text; v_dias int;
begin
  -- p_tiene_piezas se conserva por firma; ya no cambia el texto (sin preguntas para adelantar).
  if p_abierto then
    return 'Perdón la espera. Ya le avisé a ' || v_quien || ' que sigues aquí; te responde en cuanto se desocupe. Si mientras tienes alguna duda, aquí estoy para ayudarte.';
  end if;
  if p_proxima is null then v_cuando := 'en cuanto abramos';
  else
    v_dias := (p_proxima at time zone coalesce(p_zona, 'America/Mazatlan'))::date - (now() at time zone coalesce(p_zona, 'America/Mazatlan'))::date;
    v_cuando := case v_dias when 0 then 'hoy' when 1 then 'mañana'
                  else 'el ' || (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from p_proxima at time zone coalesce(p_zona, 'America/Mazatlan'))::int] end
                || ' a partir de las ' || to_char(p_proxima at time zone coalesce(p_zona, 'America/Mazatlan'), 'HH24:MI');
  end if;
  return 'Ahorita estamos fuera de horario; ' || v_quien || ' te atiende ' || v_cuando || '. Si mientras tienes alguna duda, aquí estoy para ayudarte.';
end;
$function$;

CREATE OR REPLACE FUNCTION public._cc_retoma_tr()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c record; e record; v_horario jsonb; v_nombre text;
begin
  -- RECEPCIÓN HUMANA · un «gracias», «ok», emoji o reacción no reabre la atención ni manda «Ya le avisé…»
  if public._cc_es_cortesia(new.content) then return new; end if;
  select * into c from public.cc_conversations where id = new.conversation_id;
  if c.modo not in ('ai_active', 'human_ended') or c.ultimo_asesor_id is null or c.estado <> 'abierta' then return new; end if;
  -- La asesoría anterior se cerró por inactividad con el asesor atendiendo, hace menos de 24 h, y nadie la ha retomado.
  select * into e from public.cc_conversation_events
   where conversation_id = c.id and tipo = 'session_closed' order by created_at desc limit 1;
  if not found or e.detalle ->> 'motivo' <> 'inactividad' or e.detalle ->> 'modo_al_cerrar' <> 'human_active' or e.created_at < now() - interval '24 hours' then return new; end if;
  if exists (select 1 from public.cc_conversation_events x where x.conversation_id = c.id and x.tipo in ('human_assigned', 'human_requested') and x.created_at > e.created_at) then return new; end if;
  if not public._cc_vendedor_elegible(c.ultimo_asesor_id, false) then return new; end if;
  v_nombre := public._cc_primer_nombre(public._cc_nombre_personal(c.ultimo_asesor_id));
  v_horario := public._cc_horario_estado(now());
  if coalesce((v_horario ->> 'abierto')::boolean, false) then
    perform public._cc_handler_asignar(c.id, c.ultimo_asesor_id, 'system', null, 'retoma', 'retoma');
    perform public._cc_sistema(c.id, 'Ya le avisé a ' || coalesce(v_nombre, 'tu asesor') || ', quien te atendió, que escribiste. Te responde por aquí en un momento.',
                               'sys:solicitud:retoma:' || c.id || ':' || new.seq);
  else
    -- Fuera de horario: la IA atiende como siempre; el asesor se entera para retomarlo al abrir.
    perform public._cc_notificar('retoma', c.id, array[c.ultimo_asesor_id], null,
      public._cc_nombre_dueno(c.id) || ' te volvió a escribir (fuera de horario; la IA lo atiende mientras tanto).', 'asesorias',
      'retoma:' || c.id || ':' || to_char(now() at time zone 'America/Mazatlan', 'YYYYMMDD'));
  end if;
  return new;
exception when others then
  raise warning 'RETOMA: % (el mensaje se guardó)', sqlerrm;   -- la retoma nunca tumba el mensaje del cliente
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public._cc_ia_plan_b()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare hor jsonb; v_abierto boolean; r record; v_h timestamptz; v_ref timestamptz; v_min int; v_key text; v_txt text; v_seq bigint;
        v_asesor text; v_piezas boolean; n int := 0; v_folio text;
begin
  hor := public._cc_horario_estado(now());
  if not coalesce((hor ->> 'configurado')::boolean, false) then return 0; end if;   -- sin horario no se puede decir cuándo
  v_abierto := coalesce((hor ->> 'abierto')::boolean, false);
  for r in
    select c.* from public.cc_conversations c
     where c.estado = 'abierta' and c.modo in ('human_requested', 'human_assigned', 'human_active')
       and greatest(coalesce(c.asesoria_solicitada_at, '-infinity'::timestamptz), coalesce(c.asesoria_asignada_at, '-infinity'::timestamptz)) between now() - interval '12 hours' and now() - interval '10 minutes'
     order by c.updated_at limit 50
  loop
    begin
      -- el traspaso vigente: la solicitud o la asignación más reciente
      v_h := greatest(coalesce(r.asesoria_solicitada_at, '-infinity'::timestamptz), coalesce(r.asesoria_asignada_at, '-infinity'::timestamptz));
      v_ref := coalesce(r.asesoria_solicitada_at, r.asesoria_asignada_at);
      -- 1) llegó una persona: alguien del equipo escribió desde el traspaso → nada que hacer (nunca encima del vendedor)
      continue when exists (select 1 from public.cc_messages m where m.conversation_id = r.id and m.actor_type in ('seller', 'admin') and m.created_at >= least(v_h, v_ref));
      -- 1b) un vendedor que se acaba de unir tiene sus 10 minutos para escribir
      continue when r.modo = 'human_active' and r.asesoria_iniciada_at > now() - interval '10 minutes';
      -- 2) la IA sigue atendiendo (respondió hace menos de 10 min): no hace falta
      continue when exists (select 1 from public.cc_messages m where m.conversation_id = r.id and m.actor_type = 'ai' and m.created_at > now() - interval '10 minutes');
      -- 3) el cliente está esperando: escribió desde poco antes del traspaso
      continue when not exists (select 1 from public.cc_messages m where m.conversation_id = r.id and m.actor_type in ('visitor', 'doctor') and m.created_at >= v_h - interval '30 minutes');
      -- …y lo último fue suyo, o la IA le prometió a una persona (si la IA cerró el tema y él no volvió, no se le insiste)
      continue when not exists (select 1 from (select m.actor_type, m.content from public.cc_messages m where m.conversation_id = r.id and m.actor_type in ('visitor', 'doctor', 'ai')
                                                order by m.seq desc limit 1) u
                                 where u.actor_type in ('visitor', 'doctor') or u.content ~* '(asesor|asesora|equipo comercial|se unir|te atiende|te atender|persona del equipo|vendedor|vendedora)');
      -- 3b) RECEPCIÓN HUMANA · si lo último que escribió fue un «gracias», «ok», emoji o reacción, no está esperando: no se le insiste
      continue when public._cc_es_cortesia((select m.content from public.cc_messages m where m.conversation_id = r.id and m.actor_type in ('visitor', 'doctor') order by m.seq desc limit 1));
      -- 4) una sola vez por traspaso y como mucho una cada 3 horas por conversación
      v_key := 'tpl:planb:' || r.id::text || ':' || floor(extract(epoch from v_ref))::bigint::text;
      continue when exists (select 1 from public.cc_messages m where m.conversation_id = r.id and m.actor_type = 'ai'
                              and (m.client_message_id = v_key or (m.client_message_id like 'tpl:planb:%' and m.created_at > now() - interval '3 hours')));
      -- 5) la IA debe poder hablar en este canal (WhatsApp con IA encendida y el contacto atendido; Meta según su canal)
      continue when not public._cc_ia_permitida_en(r.id);
      -- 6) en horario: 10 minutos HÁBILES sin persona; fuera de horario: 10 minutos (ya filtrados) y se dice cuándo
      v_min := coalesce(public._cc_minutos_habiles(v_h, now()), 0);
      continue when v_abierto and v_min < 10;

      perform 1 from public.cc_conversations where id = r.id and estado = 'abierta' and modo = r.modo for update skip locked;
      continue when not found;   -- la tomó alguien en este instante
      -- Un vendedor que «se unió» y no escribió no llegó: regresa a asignada para que la IA pueda seguir atendiendo.
      if r.modo = 'human_active' then
        perform public._cc_cambiar_modo(r.id, 'human_assigned', 'human_assigned', 'system', null, null, jsonb_build_object('origen', 'ia_plan_b', 'motivo', 'asesor_sin_escribir'));
      end if;
      v_asesor := case when r.seller_profile_id is not null then public._cc_primer_nombre(public._cc_nombre_personal(r.seller_profile_id)) end;
      -- ¿ya dijo cuántas piezas? (un número corto en lo que escribió; una cédula de 7–8 dígitos no cuenta)
      v_piezas := exists (select 1 from public.cc_messages m where m.conversation_id = r.id and m.actor_type in ('visitor', 'doctor')
                            and m.created_at >= v_h - interval '2 hours' and m.content ~ '(^|[^0-9])[0-9]{1,3}([^0-9]|$)');
      -- PEDIDOS RECIENTES (30 nov 2026, Toño): si el equipo ya le capturó su pedido, no se le pregunta qué, cuántas ni a dónde.
      v_folio := public.cc_ia_pedidos_recientes(r.id) -> 0 ->> 'folio';
      v_txt := case
        when v_folio is not null and v_abierto then 'Perdón la espera. Ya le avisé a ' || coalesce(v_asesor, 'nuestro equipo comercial') || ' que sigues aquí. Tu pedido ' || v_folio || ' ya quedó registrado y te da seguimiento por aquí mismo.'
        when v_folio is not null then 'Ahorita estamos fuera de horario. Tu pedido ' || v_folio || ' ya quedó registrado y ' || coalesce(v_asesor, 'nuestro equipo comercial') || ' te da seguimiento en cuanto abramos.'
        else public._cc_ia_plan_b_texto(v_abierto, v_asesor, (hor ->> 'proxima_apertura')::timestamptz, hor ->> 'zona', v_piezas) end;
      update public.cc_conversations set ultimo_seq = ultimo_seq + 1, last_message_at = now(), updated_at = now() where id = r.id returning ultimo_seq into v_seq;
      insert into public.cc_messages (conversation_id, seq, actor_type, client_message_id, content, content_hash)
      values (r.id, v_seq, 'ai', v_key, v_txt, md5(v_txt)) on conflict do nothing;
      -- Alerta interna (en horario): al vendedor asignado y a Dirección. Fuera de horario la escalación normal corre al abrir.
      if v_abierto then
        perform public._cc_notificar('handoff_escalado', r.id, case when r.seller_profile_id is not null then array[r.seller_profile_id] end, array['admin'],
          format('La IA retomó: %s lleva %s min sin respuesta%s', public._cc_nombre_dueno(r.id), v_min,
                 case when r.seller_profile_id is not null then ' de ' || public._cc_nombre_perfil(r.seller_profile_id) || case when r.modo = 'human_active' then ' (se unió y no escribió)' else '' end else '' end),
          'av_atencion', 'planb:' || r.id::text || ':' || floor(extract(epoch from v_ref))::bigint::text);
      end if;
      n := n + 1;
    exception when others then
      raise warning 'IA-TANDA1 plan B: % (conversación %)', sqlerrm, r.id;   -- nunca tumba el cron de atención
    end;
  end loop;
  return n;
exception when others then
  raise warning 'IA-TANDA1 plan B: %', sqlerrm;
  return 0;
end;
$function$;
