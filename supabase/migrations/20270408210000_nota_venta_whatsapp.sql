-- ============================================================================
-- NOTA DE VENTA POR EL WHATSAPP DE RENOVACELL (28 nov 2026, dueño: «la nota se manda por un botón que abre WhatsApp
-- por fuera; deberíamos poder mandarla por dentro y verla en la conversación»).
-- nota_venta_whatsapp(pedido, texto, enlace): ubica (o abre) la conversación de WhatsApp del cliente del pedido, con las
-- mismas reglas de cartera que «Escribir por WhatsApp» (cc_wa_escribir_cliente), y:
--   · si el cliente escribió en las últimas 24 h → manda la nota completa como mensaje normal;
--   · si no → manda la plantilla aprobada «nota_venta» (cliente, folio, total, enlace).
-- En los dos casos queda como mensaje DENTRO de la conversación (cc_enviar_mensaje), como cualquier plantilla.
-- Plantilla nueva «nota_venta» (UTILITY): se guarda inactiva; se activa sola cuando Meta la aprueba (wa-plantillas).
-- Solo funciones y un renglón de datos; ninguna tabla cambia.
-- Rollback: drop function public.nota_venta_whatsapp(uuid, text, text, text); delete from cc_wa_plantillas where nombre = 'nota_venta';
-- ============================================================================
insert into public.cc_wa_plantillas (nombre, etiqueta, idioma, categoria, cuerpo, variables, botones, activa)
values ('nota_venta', 'Nota de venta', 'es_MX', 'UTILITY',
        'Hola {{1}}, le compartimos la nota de venta de su pedido {{2}} por {{3}}. Puede verla y pedir su factura aquí: {{4}} Gracias por su compra.',
        array['cliente', 'folio', 'total', 'enlace'], '{}', false)
on conflict (nombre) do nothing;

create or replace function public.nota_venta_whatsapp(p_order uuid, p_texto text, p_enlace text default null, p_client_id text default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare a record; o public.orders; p_customer uuid; cu public.customers; v_tel text; k public.cc_wa_contactos; v_hash text; v_conv uuid;
        c record; v_uid uuid := auth.uid(); v_actor text; t public.cc_wa_plantillas; v_params text[]; v_texto text; v_cliente text; i int; r jsonb;
        v_cid text := 'nv:' || coalesce(nullif(regexp_replace(coalesce(p_client_id, ''), '[^A-Za-z0-9:_-]', '', 'g'), ''), gen_random_uuid()::text);
        v_abierta boolean;
begin
  if v_uid is null or not public._cc_puede_atender(v_uid) then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  p_customer := o.customer_id;
  if p_customer is null then raise exception 'NOTA_SIN_CLIENTE: esta venta no tiene cliente con celular; usa «Abrir en mi WhatsApp»' using errcode = 'check_violation'; end if;
  if nullif(btrim(coalesce(p_texto, '')), '') is null or length(p_texto) > 4000 then raise exception 'NOTA_TEXTO_INVALIDO' using errcode = 'check_violation'; end if;
  if p_enlace is not null and p_enlace !~ '^https://' then p_enlace := null; end if;
  select * into a from public._dif_alcance();
  if not public._dif_es_mio(p_customer, a.todos, a.uid) then raise exception 'NO_AUTORIZADO: este cliente no es de tu cartera' using errcode = 'insufficient_privilege'; end if;
  select * into cu from public.customers where id = p_customer;
  v_tel := public._wa_id_cliente(p_customer);   -- WA-INTL · wa_id completo (México 521…, extranjero con su lada)
  if v_tel is null then raise exception 'PLANTILLA_SIN_CELULAR: este cliente no tiene un celular válido en su ficha (10 dígitos en México, o con su lada si es del extranjero, p. ej. +1 …)' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('cc_wa_escribir:' || v_tel));
  -- Su contacto de WhatsApp (el que ya escribió con ese número) o uno nuevo con el formato con que llegan los de México.
  select * into k from public.cc_wa_contactos w where (case when v_tel like '521%' then w.wa_id like '52%' and right(w.wa_id, 10) = right(v_tel, 10) else w.wa_id = v_tel end) order by w.ultimo_entrante_at desc nulls last, w.created_at limit 1;
  if not found then
    insert into public.cc_wa_contactos (wa_id, nombre) values (v_tel, left(initcap(lower(btrim(cu.full_name))), 120)) on conflict (wa_id) do nothing;
    select * into k from public.cc_wa_contactos where wa_id = v_tel;
  end if;
  if k.profile_id is not null then
    v_conv := (public.cc_abrir_conversacion(null, k.profile_id) ->> 'conversation_id')::uuid;
  else
    if k.visitor_hash is null then
      v_hash := encode(extensions.digest(gen_random_uuid()::text || clock_timestamp()::text || random()::text, 'sha256'), 'hex');
      update public.cc_wa_contactos set visitor_hash = v_hash, visitor_id = (public.cc_visitante_abrir(null, v_hash, '{}'::jsonb, null) ->> 'visitor_id')::uuid
       where wa_id = k.wa_id;
    else v_hash := k.visitor_hash; end if;
    v_conv := (public.cc_abrir_conversacion(v_hash, null) ->> 'conversation_id')::uuid;
  end if;
  -- La conversación queda ligada al cliente: le toca a su vendedora y se ve con su nombre.
  if exists (select 1 from public.cc_conversations cv where cv.id = v_conv and cv.customer_id is not null and cv.customer_id <> p_customer
               and public.auth_role() <> 'admin' and public._cc_vendedor_de_cliente(cv.customer_id) is distinct from a.uid) then
    raise exception 'PLANTILLA_NUMERO_OCUPADO: ese celular ya está en la ficha de «%» (cartera de %). Pídele a Dirección que una las dos fichas',
      (select initcap(lower(cu2.full_name)) from public.cc_conversations cv join public.customers cu2 on cu2.id = cv.customer_id where cv.id = v_conv),
      coalesce(public._cc_nombre_personal(public._cc_vendedor_de_cliente((select cv.customer_id from public.cc_conversations cv where cv.id = v_conv))), 'otra vendedora')
      using errcode = 'check_violation';
  end if;
  update public.cc_conversations set customer_id = p_customer, updated_at = now() where id = v_conv and customer_id is null and profile_id is null;
  v_abierta := k.ultimo_entrante_at > now() - interval '24 hours';
  select * into c from public.cc_conversations where id = v_conv;
  if c.estado <> 'abierta' then raise exception 'CONVERSACION_CERRADA' using errcode = 'check_violation'; end if;
  v_actor := case when public._cc_es_admin() then 'admin' else 'seller' end;
  if v_abierta then
    v_texto := btrim(p_texto);
  else
    select * into t from public.cc_wa_plantillas where nombre = 'nota_venta' and activa;
    if not found then raise exception 'NOTA_PLANTILLA_PENDIENTE: el cliente no ha escrito en 24 horas y la plantilla de nota de venta aún espera la aprobación de Meta; usa «Abrir en mi WhatsApp»' using errcode = 'check_violation'; end if;
    v_cliente := coalesce(public._cc_primer_nombre(btrim(coalesce(cu.full_name, k.nombre, ''))), 'doctor(a)');
    v_params := array[v_cliente, coalesce(o.external_ref, 'su pedido'), to_char(coalesce(o.total, 0), 'FM$999,999,990.00'), coalesce(p_enlace, 'https://sistema.renovacell.mx')];
    v_texto := t.cuerpo;
    for i in 1 .. array_length(v_params, 1) loop v_texto := replace(v_texto, '{{' || i || '}}', v_params[i]); end loop;
  end if;
  -- Quien la manda queda atendiendo (igual que una plantilla): el vendedor la retoma; Dirección la toma.
  if not (c.modo = 'human_active' and ((v_actor = 'seller' and c.seller_profile_id = v_uid and c.tomada_por is null) or (v_actor = 'admin' and c.tomada_por = v_uid))) then
    if v_actor = 'seller' then perform public.cc_retomar_conversacion(v_conv); else perform public.cc_tomar_conversacion(v_conv, 'Nota de venta por WhatsApp'); end if;
  end if;
  r := public.cc_enviar_mensaje(v_conv, v_actor, null, v_uid, v_cid, v_texto);
  if not v_abierta then
    insert into public.cc_wa_plantilla_envios (message_id, plantilla, idioma, parametros, wa_id, enviado_por)
    values ((r ->> 'id')::uuid, t.nombre, t.idioma, v_params, k.wa_id, v_uid) on conflict (message_id) do nothing;
  end if;
  perform public.log_audit('Nota de venta por WhatsApp', coalesce(o.external_ref, p_order::text), case when v_abierta then 'mensaje' else 'plantilla' end, null);
  return jsonb_build_object('conversation_id', v_conv, 'message_id', r ->> 'id', 'via', case when v_abierta then 'mensaje' else 'plantilla' end);
end;
$function$;
revoke all on function public.nota_venta_whatsapp(uuid, text, text, text) from public, anon;
grant execute on function public.nota_venta_whatsapp(uuid, text, text, text) to authenticated;
