-- LINK DE PAGO POR WHATSAPP (4 dic 2026, Claudia: «¿cómo les llegarán las ligas de pago a los clientes, por qué medio?»).
-- Hasta hoy el link salía por correo y SOLO por WhatsApp si el cliente tenía una conversación abierta (Elfego, S328757: solo
-- correo). Ahora el link sale también por el WhatsApp oficial con una plantilla UTILITY (aviso_link_pago), como los avisos
-- del pedido: mismo correo de comm_outbox → espejo en cc_wa_avisos ('wa:' + clave del correo) → Edge difusion-wa.
-- Mientras Meta no apruebe la plantilla, todo sigue como antes (correo + conversación abierta). Solo funciones + datos.

insert into public.cc_wa_plantillas (nombre, etiqueta, categoria, cuerpo, variables, botones) values
  ('aviso_link_pago', 'Link de pago con tarjeta', 'UTILITY',
   'Hola {{1}}, le compartimos su link de pago con tarjeta para el pedido {{2}} por {{3}}: {{4}} En cuanto se refleje el pago le avisaremos por este medio. Gracias por su compra en Renovacell.',
   array['cliente', 'folio', 'total', 'enlace'], '{}')
on conflict (nombre) do nothing;

CREATE OR REPLACE FUNCTION public._wa_aviso_pedido_tr()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_paq text; v_guia text; v_link text; v_n int; v_conv uuid; v_txt text; i int; v_wa text; v_pl text; v_cust uuid; v_tel text; v_nom text; v_params text[]; v_envio text; c public.customers;
begin
  begin
    v_pl := case new.plantilla when 'pedido_recibido' then 'aviso_pedido_recibido' when 'pago_recibido' then 'aviso_pago_confirmado'
                               when 'pedido_enviado' then 'aviso_pedido_enviado' when 'pedido_entregado' then 'aviso_pedido_entregado'
                               when 'link_pago' then 'aviso_link_pago' end;   -- LINK DE PAGO POR WHATSAPP (4 dic 2026, Claudia)
    if v_pl is null or new.order_id is null then return new; end if;
    -- PRIMER AVISO = LA GUÍA (4 dic 2026, Toño: «que no se moleste tanto al usuario; que el primer mensaje sea cuando su
    -- pedido ya tiene guía, con la información de su compra y de dónde puede rastrearlo»). «Recibimos su pedido» y
    -- «confirmamos su pago» ya no salen por WhatsApp (el correo sigue igual).
    if new.plantilla in ('pedido_recibido', 'pago_recibido') then return new; end if;
    -- Si lo recoge en sucursal no «va en camino con nuestro repartidor» (eso le llegaba a quien pasaba a recoger).
    if new.plantilla = 'pedido_enviado' and coalesce(new.payload ->> 'metodo', '') = 'recoge' then return new; end if;
    -- ENVÍO + FACTURA (30 nov 2026, Toño: «una vez que se genera la guía y esté cobrado el pedido o hecho a crédito», la guía
    -- y el enlace para que facturen ellos mismos). Con la plantilla aprobada y el pedido pagado o con crédito vigente, sale la
    -- versión con enlace; el enlace firmado lo pone difusion-wa al enviar (marcador autofactura:<pedido>).
    v_paq := btrim(regexp_replace(coalesce(new.payload ->> 'paqueteria', ''), '\s*\(T1\)', '', 'i'));
    v_guia := nullif(btrim(coalesce(new.payload ->> 'rastreo', '')), '');
    v_link := case when v_guia is null then null
                   when v_paq ~* 'dhl' then 'https://www.dhl.com/mx-es/home/rastreo.html?tracking-id=' || v_guia
                   when v_paq ~* 'estafeta' then 'https://www.estafeta.com/Herramientas/Rastreo?guias=' || v_guia end;
    if v_pl = 'aviso_pedido_enviado' and v_link is not null
       and exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_pedido_guia' and activa) then
      v_pl := 'aviso_pedido_guia';
    elsif v_pl = 'aviso_pedido_enviado'
       and exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_envio_factura' and activa)
       and exists (select 1 from public.orders o where o.id = new.order_id
                    and (o.payment_status = 'paid'
                         or exists (select 1 from public.credit_grants g where g.order_id = o.id and g.revoked_at is null))) then
      v_pl := 'aviso_envio_factura';
    end if;
    if not exists (select 1 from public.cc_wa_plantillas where nombre = v_pl and activa) then return new; end if;
    if v_pl = 'aviso_link_pago' and nullif(btrim(coalesce(new.payload ->> 'url', '')), '') is null then return new; end if;
    v_cust := coalesce(new.customer_id, (select x.id from public.customers x where new.profile_id is not null and x.profile_id = new.profile_id limit 1));
    if v_cust is null then return new; end if;
    v_tel := public._difwa_tel(v_cust);
    if v_tel is null then return new; end if;
    select * into c from public.customers where id = v_cust;
    v_nom := public._difwa_saludo(c);
    v_envio := case when v_guia is not null
                    then 'con ' || coalesce(nullif(case when v_paq ~* '^(dhl|estafeta)$' then upper(v_paq) else v_paq end, ''), 'paquetería') || ', guía ' || v_guia
                    else 'con nuestro repartidor' end;
    v_params := case v_pl
      when 'aviso_pedido_recibido' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), to_char(coalesce((new.payload ->> 'total')::numeric, 0), 'FM$999,999,990.00')]
      when 'aviso_pedido_enviado' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio]
      when 'aviso_pedido_guia' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio,
        -- ENTREGAS PARCIALES: lo que va en ESTE envío y, si salió incompleto, lo que falta (va sin costo cuando llegue)
        coalesce((select left(regexp_replace(string_agg(trim(to_char(i.qty - coalesce((select sum((f ->> 'faltan')::numeric) from jsonb_array_elements(o.shipping_meta -> 'parcial' -> 'faltan') f where (f ->> 'order_item_id')::uuid = i.id), 0), 'FM999990.##')) || ' ' || p.name, ', ' order by p.name)
                      filter (where i.qty - coalesce((select sum((f ->> 'faltan')::numeric) from jsonb_array_elements(o.shipping_meta -> 'parcial' -> 'faltan') f where (f ->> 'order_item_id')::uuid = i.id), 0) > 0)
                    || coalesce('. Falta por enviar (sin costo, en cuanto llegue): ' || (select string_agg(trim(to_char((f ->> 'faltan')::numeric, 'FM999990.##')) || ' ' || p2.name, ', ')
                         from public.orders o2 cross join lateral jsonb_array_elements(o2.shipping_meta -> 'parcial' -> 'faltan') f join public.products p2 on p2.id = (f ->> 'product_id')::uuid
                         where o2.id = new.order_id), ''), '\s+', ' ', 'g'), 400)
                    from public.order_items i join public.products p on p.id = i.product_id join public.orders o on o.id = i.order_id where i.order_id = new.order_id), 'sus productos'),
        (select case when o.shipping_meta ? 'complemento_de' then 'incluido en su pedido ' || coalesce(o.shipping_meta ->> 'complemento_folio', '')
                     else to_char(coalesce(o.total, 0), 'FM$999,999,990.00') end from public.orders o where o.id = new.order_id), v_link]
      when 'aviso_link_pago' then array[v_nom, coalesce((select o.external_ref from public.orders o where o.id = new.order_id), 'su pedido'),
        to_char(coalesce((new.payload ->> 'monto')::numeric, 0), 'FM$999,999,990.00'), new.payload ->> 'url']
      when 'aviso_envio_factura' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio, 'autofactura:' || new.order_id::text]
      else array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido')] end;
    insert into public.cc_wa_avisos (event_key, customer_id, destino, plantilla, parametros, titulo)
    values ('wa:' || new.event_key, v_cust, v_tel, v_pl, v_params, left((select etiqueta from public.cc_wa_plantillas where nombre = v_pl) || ' ' || coalesce(new.payload ->> 'folio', ''), 120))
    on conflict (event_key) do nothing;
    get diagnostics v_n = row_count;
    -- EN LA CONVERSACIÓN (28 nov 2026, dueño: «a los clientes les llega por WhatsApp y se ve en la trazabilidad de la venta,
    -- pero no dentro de la conversación»). Se deja una nota del sistema con el texto que recibió; no se vuelve a enviar
    -- (actor 'system' con marca «aviso:», que ninguna salida manda) ni reasigna nada. Solo si ya tiene conversación abierta.
    if v_n > 0 then
      begin
        select w.wa_id into v_wa from public.cc_wa_contactos w
         where right(w.wa_id, 10) = right(regexp_replace(v_tel, '\D', '', 'g'), 10)
         order by w.ultimo_entrante_at desc nulls last limit 1;
        select cv.id into v_conv from public.cc_conversations cv join public.cc_wa_contactos w on w.wa_id = v_wa
         where cv.estado = 'abierta' and ((w.profile_id is not null and cv.profile_id = w.profile_id) or (w.visitor_id is not null and cv.visitor_id = w.visitor_id))
         order by cv.updated_at desc nulls last limit 1;
        if v_conv is not null then
          select cuerpo into v_txt from public.cc_wa_plantillas where nombre = v_pl;
          for i in 1 .. coalesce(array_length(v_params, 1), 0) loop
            v_txt := replace(v_txt, '{{' || i || '}}', case when v_params[i] like 'autofactura:%' then '(enlace para facturar)' else coalesce(v_params[i], '') end);
          end loop;
          perform public.cc_enviar_mensaje(v_conv, 'system', null, null, 'aviso:' || new.event_key, left('Aviso automático por WhatsApp · ' || v_txt, 4000));
        end if;
      exception when others then raise warning 'WA-AVISO-CONV: no se reflejó en la conversación (%)', sqlerrm;
      end;
    end if;
  exception when others then
    raise warning 'WA-AVISO: no se encoló (%): el correo sigue', sqlerrm;   -- un aviso nunca tumba el pedido
  end;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_pago_enviar(p_link uuid, p_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.pago_links; o record; v_url text := btrim(coalesce(p_url, '')); v_dom text; v_bb boolean; v_conv uuid; v_seq bigint; v_t text; v_nombre text;
begin
  if not (public.auth_role() = any (array['pos', 'admin', 'billing'])) then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_url !~ '^https://[^[:space:]]+$' or length(v_url) > 2000 then raise exception 'LINK_INVALIDO: pega el link completo que empieza con https://' using errcode = 'check_violation'; end if;
  select * into l from public.pago_links where id = p_link for update;
  if not found or l.estado not in ('solicitado', 'enviado') then raise exception 'LINK_NO_ACTIVO: esa solicitud ya no está activa' using errcode = 'check_violation'; end if;
  if (select x.status from public.orders x where x.id = l.order_id) = 'cancelled' then raise exception 'PEDIDO_CANCELADO: ese pedido está cancelado; el link ya no sirve' using errcode = 'check_violation'; end if;
  if not public._lp_autorizado(l.order_id) then raise exception 'NO_AUTORIZADO: ese pedido es de otro vendedor' using errcode = 'insufficient_privilege'; end if;
  if l.estado = 'enviado' and l.enviado_por is distinct from auth.uid() and public.auth_role() = 'pos' then
    raise exception 'LINK_YA_ENVIADO: otro vendedor ya mandó ese link; pide a Dirección que lo cancele' using errcode = 'insufficient_privilege'; end if;
  v_dom := lower(substring(v_url from '^https://([^/:?#]+)'));
  v_bb := v_dom ~ '(^|\.)(bb\.com\.mx|bancobajio\.com\.mx|banbajio\.com\.mx|bajionet\.com\.mx)$';   -- el dominio ES del banco
  update public.pago_links set url = v_url, dominio = v_dom, banbajio = v_bb, estado = 'enviado', enviado_por = auth.uid(), enviado_at = now(), updated_at = now()
   where id = l.id returning * into l;
  select x.external_ref, x.doctor_id, x.customer_id into o from public.orders x where x.id = l.order_id;

  -- WhatsApp del doctor vinculado (su conversación abierta de WhatsApp). Si no se puede, no detiene la entrega.
  begin
    select c.id into v_conv from public.cc_wa_contactos w join public.cc_conversations c on c.visitor_id = w.visitor_id and c.profile_id is null
     where o.doctor_id is not null and w.vinculo_profile_id = o.doctor_id and c.estado = 'abierta' order by c.last_message_at desc nulls last limit 1;
    -- Con la plantilla aviso_link_pago aprobada, el link sale SIEMPRE por la plantilla (aunque no haya conversación abierta
    -- o la ventana de 24 h esté cerrada) desde _wa_aviso_pedido_tr; aquí ya no se manda el texto libre, para no duplicar.
    if v_conv is not null and not exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_link_pago' and activa) then
      select public._cc_primer_nombre(full_name) into v_nombre from public.profiles where id = o.doctor_id;
      v_t := 'Listo' || coalesce(', ' || v_nombre, '') || '. Aquí está tu link de pago con tarjeta del pedido ' || coalesce(o.external_ref, '') || ' por ' || public._cc_dinero(l.monto) || ' (BanBajío): ' || v_url
          || E'\n\n' || 'En cuanto se refleje el pago te avisamos. También lo tienes en tu pedido en sistema.renovacell.mx.';
      update public.cc_conversations set ultimo_seq = ultimo_seq + 1, last_message_at = now(), updated_at = now() where id = v_conv returning ultimo_seq into v_seq;
      insert into public.cc_messages (conversation_id, seq, actor_type, client_message_id, content, content_hash)
      values (v_conv, v_seq, 'ai', 'tpl:link_pago:' || l.id || ':' || left(md5(v_url), 8), v_t, md5(v_t)) on conflict do nothing;
    end if;
  exception when others then v_conv := null;
  end;
  perform public._comm_encolar('link_pago:' || l.id || ':' || left(md5(v_url), 8), 'link_pago', l.order_id, jsonb_build_object('url', v_url, 'monto', l.monto));
  if o.doctor_id is not null then
    perform public._cc_notificar('link_pago_listo', null, array[o.doctor_id], null, 'Tu link de pago con tarjeta del pedido ' || coalesce(o.external_ref, '') || ' ya está listo.', 'g_pedidosdr', 'link_pago_listo:' || l.id || ':' || left(md5(v_url), 8));
  end if;
  return public._lp_json(l) || jsonb_build_object('whatsapp', v_conv is not null);
end;
$function$;

-- Mandarla a revisión de Meta ya (el cron de cada 30 min la activa al aprobarse).
select public._wa_plantillas_llamar('{"accion":"enviar","nombre":"aviso_link_pago"}'::jsonb);
