-- ============================================================================
-- CORREO SUELTO A UN CLIENTE (28 nov 2026, dueño: «debería poder contactarlos por WhatsApp o por correo, no solo a los
-- que ya se comunicaron»). correo_cliente_enviar(cliente, asunto, texto): con las mismas reglas de cartera que
-- «Escribir por WhatsApp» (_dif_alcance/_dif_es_mio), encola un correo en el buzón de siempre (comm_outbox, plantilla
-- «difusion» sin enlace de baja: asunto, saludo, mensaje y quién escribe). Sale con la tarea de cada minuto y se ve en
-- «Correos al cliente». Solo una función; ninguna tabla cambia.
-- Rollback: drop function public.correo_cliente_enviar(uuid, text, text);
-- ============================================================================
create or replace function public.correo_cliente_enviar(p_customer uuid, p_asunto text, p_texto text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare a record; cu public.customers; v_email text; v_yo text; v_id uuid; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if auth.uid() is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into a from public._dif_alcance();
  if not public._dif_es_mio(p_customer, a.todos, a.uid) then raise exception 'NO_AUTORIZADO: este cliente no es de tu cartera' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_asunto, ''))) < 3 or length(p_asunto) > 150 then raise exception 'CORREO_ASUNTO: escribe un asunto (3 a 150 letras)' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_texto, ''))) < 3 or length(p_texto) > 4000 then raise exception 'CORREO_TEXTO: escribe el mensaje' using errcode = 'check_violation'; end if;
  select * into cu from public.customers where id = p_customer;
  v_email := nullif(lower(btrim(coalesce(cu.email, ''))), '');
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'CORREO_SIN_EMAIL: este cliente no tiene un correo válido en su ficha' using errcode = 'check_violation'; end if;
  select coalesce(nullif(meta ->> 'name', ''), full_name) into v_yo from public.profiles where id = auth.uid();
  perform set_config('app.trusted', 'on', true);
  insert into public.comm_outbox (event_key, plantilla, customer_id, to_address, to_name, payload, status)
  values ('correo:' || gen_random_uuid(), 'difusion', p_customer, v_email, cu.full_name,
          jsonb_build_object('titulo', btrim(p_asunto), 'texto', btrim(p_texto), 'vendedor', v_yo), 'pendiente')
  returning id into v_id;
  perform set_config('app.trusted', v_trusted, true);
  perform public.log_audit('Correo a cliente', coalesce(cu.full_name, p_customer::text), left(btrim(p_asunto), 150), null);
  return jsonb_build_object('id', v_id, 'para', v_email);
end;
$function$;
revoke all on function public.correo_cliente_enviar(uuid, text, text) from public, anon;
grant execute on function public.correo_cliente_enviar(uuid, text, text) to authenticated;
