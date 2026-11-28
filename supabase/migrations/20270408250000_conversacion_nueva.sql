-- ============================================================================
-- NUEVA CONVERSACIÓN «＋» (28 nov 2026, dueño: «en Conversaciones es donde inicias conversaciones por WhatsApp, portal,
-- Instagram, Facebook, correo; debería haber un + como en WhatsApp para abrir conversación nueva con alguien»).
--   contacto_canales(cliente): por dónde se le puede escribir (y por qué no), con las reglas de cartera de siempre.
--   conversacion_nueva(cliente, canal): abre (o devuelve) su conversación del portal, Instagram o Facebook.
--   (WhatsApp y correo van por cc_wa_escribir_cliente y correo_cliente_enviar, que ya existen.)
-- Instagram y Facebook: Meta solo deja escribir si la persona escribió en las últimas 24 h; aquí solo se abre su
-- conversación existente. Solo funciones; ninguna tabla cambia.
-- Rollback: drop function public.contacto_canales(uuid); drop function public.conversacion_nueva(uuid, text);
-- ============================================================================
create or replace function public._conv_meta_de_cliente(p_customer uuid, p_canal text)
 returns table(conversation_id uuid, ventana boolean) language sql stable security definer set search_path to 'public'
as $function$
  select cv.id, coalesce(m.ultimo_entrante_at > now() - interval '24 hours', false)
    from public.cc_conversations cv
    join public.cc_meta_contactos m on m.canal = p_canal and ((m.profile_id is not null and m.profile_id = cv.profile_id) or (m.visitor_id is not null and m.visitor_id = cv.visitor_id))
   where cv.customer_id = p_customer or (cv.profile_id is not null and cv.profile_id = (select cu.profile_id from public.customers cu where cu.id = p_customer))
   order by cv.updated_at desc nulls last limit 1
$function$;
revoke all on function public._conv_meta_de_cliente(uuid, text) from public, anon, authenticated;

create or replace function public.contacto_canales(p_customer uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare a record; cu public.customers; v_tel text; v_wa record; v_ig record; v_fb record; v_email text;
begin
  select * into a from public._dif_alcance();
  if not public._dif_es_mio(p_customer, a.todos, a.uid) then raise exception 'NO_AUTORIZADO: este cliente no es de tu cartera' using errcode = 'insufficient_privilege'; end if;
  select * into cu from public.customers where id = p_customer;
  v_tel := public._wa_id_cliente(p_customer);
  if v_tel is not null then
    select w.ultimo_entrante_at > now() - interval '24 hours' as ventana into v_wa from public.cc_wa_contactos w
     where right(w.wa_id, 10) = right(v_tel, 10) order by w.ultimo_entrante_at desc nulls last limit 1;
  end if;
  v_email := nullif(lower(btrim(coalesce(cu.email, ''))), '');
  select * into v_ig from public._conv_meta_de_cliente(p_customer, 'instagram');
  select * into v_fb from public._conv_meta_de_cliente(p_customer, 'messenger');
  return jsonb_build_object(
    'nombre', cu.full_name,
    'whatsapp', jsonb_build_object('ok', v_tel is not null, 'ventana', coalesce(v_wa.ventana, false), 'detalle', v_tel),
    'correo', jsonb_build_object('ok', v_email is not null and v_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$', 'detalle', v_email),
    'portal', jsonb_build_object('ok', cu.profile_id is not null and public._cc_perfil_activo(cu.profile_id) is not null),
    'instagram', jsonb_build_object('ok', v_ig.conversation_id is not null, 'ventana', coalesce(v_ig.ventana, false)),
    'facebook', jsonb_build_object('ok', v_fb.conversation_id is not null, 'ventana', coalesce(v_fb.ventana, false)));
end;
$function$;
revoke all on function public.contacto_canales(uuid) from public, anon;
grant execute on function public.contacto_canales(uuid) to authenticated;

create or replace function public.conversacion_nueva(p_customer uuid, p_canal text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare a record; cu public.customers; r jsonb; v_conv uuid;
begin
  select * into a from public._dif_alcance();
  if not public._dif_es_mio(p_customer, a.todos, a.uid) then raise exception 'NO_AUTORIZADO: este cliente no es de tu cartera' using errcode = 'insufficient_privilege'; end if;
  select * into cu from public.customers where id = p_customer;
  if p_canal = 'portal' then
    if cu.profile_id is null then raise exception 'CANAL_SIN_PORTAL: este cliente aún no tiene cuenta en el portal' using errcode = 'check_violation'; end if;
    r := public.cc_abrir_conversacion(null, cu.profile_id);
    v_conv := (r ->> 'conversation_id')::uuid;
    update public.cc_conversations set customer_id = p_customer, updated_at = now() where id = v_conv and customer_id is null;
  elsif p_canal in ('instagram', 'facebook') then
    select conversation_id into v_conv from public._conv_meta_de_cliente(p_customer, case p_canal when 'facebook' then 'messenger' else 'instagram' end);
    if v_conv is null then raise exception 'CANAL_SIN_META: esta persona no ha escrito por %; Meta no deja escribirle primero', initcap(p_canal) using errcode = 'check_violation'; end if;
  else
    raise exception 'CANAL_INVALIDO' using errcode = 'check_violation';
  end if;
  return jsonb_build_object('conversation_id', v_conv);
end;
$function$;
revoke all on function public.conversacion_nueva(uuid, text) from public, anon;
grant execute on function public.conversacion_nueva(uuid, text) to authenticated;
