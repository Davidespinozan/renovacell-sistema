-- ============================================================================
-- AVISO AL CLIENTE ELEGIDO EN LA CAPTURA (30 nov 2026). Toño: «en todas las ventas que capturamos le llega un mensaje al
-- cliente por cada pedido y les crea confusión». Dueño: que se previsualice y se elija si se manda y por qué medio.
-- La pantalla de captura guarda orders.shipping_meta.aviso_cliente = {"canales": [..]} con 'whatsapp' y/o 'correo' ([] = no
-- enviar). Rige «Recibimos su pedido» y «Confirmamos el pago» de ESE pedido; «Va en camino» y «Entregado» siguen igual.
-- Pedidos sin elección guardada (portal del doctor, IA, etc.): sin cambios. Solo funciones; no toca tablas.
-- ============================================================================
create or replace function public._aviso_cliente_canales(p_order uuid) returns text[]
 language sql stable security definer set search_path to 'public'
as $f$
  select case when o.shipping_meta ? 'aviso_cliente' and jsonb_typeof(o.shipping_meta -> 'aviso_cliente' -> 'canales') = 'array'
              then coalesce(array(select jsonb_array_elements_text(o.shipping_meta -> 'aviso_cliente' -> 'canales')), '{}') end
    from public.orders o where o.id = p_order
$f$;
revoke all on function public._aviso_cliente_canales(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._comm_encolar(p_event_key text, p_plantilla text, p_order uuid, p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_cust uuid; v_doc uuid; v_email text; v_name text; v_folio text; v_canales text[];
begin
  select o.customer_id, o.doctor_id, o.external_ref into v_cust, v_doc, v_folio
    from public.orders o where o.id = p_order;
  -- Venta de mostrador anónima: no hay a quién escribirle. No es un pendiente.
  if v_cust is null and v_doc is null then return; end if;

  if v_cust is not null then
    select c.email, c.full_name into v_email, v_name from public.customers c where c.id = v_cust;
  end if;
  if nullif(btrim(coalesce(v_email, '')), '') is null and v_doc is not null then
    select p.email, coalesce(v_name, p.full_name) into v_email, v_name from public.profiles p where p.id = v_doc;
  end if;
  v_email := nullif(lower(btrim(coalesce(v_email, ''))), '');
  -- AVISO AL CLIENTE (30 nov 2026, Toño/dueño): en la venta capturada por el equipo se eligió si la confirmación se manda y
  -- por qué medio. Aplica a «Recibimos su pedido» y «Confirmamos el pago». Sin elección guardada: como siempre.
  if p_plantilla in ('pedido_recibido', 'pago_recibido') then
    v_canales := public._aviso_cliente_canales(p_order);
    if v_canales is not null then
      if not ('whatsapp' = any (v_canales)) and not ('correo' = any (v_canales)) then return; end if;   -- «No enviar»
      if not ('correo' = any (v_canales)) then v_email := null; end if;   -- solo WhatsApp: el correo no sale
    end if;
  end if;

  perform set_config('app.trusted', 'on', true);
  insert into public.comm_outbox (event_key, plantilla, order_id, customer_id, profile_id,
                                  to_address, to_name, payload, status)
  values (p_event_key, p_plantilla, p_order, v_cust, v_doc, v_email, v_name,
          coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('folio', v_folio),
          case when v_email is null then 'sin_destinatario' else 'pendiente' end)
  on conflict (event_key) do nothing;   -- Regla 1: el mismo hecho no se encola dos veces.
  perform set_config('app.trusted', v_trusted, true);
exception when others then
  -- Regla 4: la comunicación JAMÁS tumba la operación que la originó.
  perform set_config('app.trusted', v_trusted, true);
  raise warning 'COMM_ENCOLAR_FALLO: % (%)', sqlerrm, p_event_key;
end;
$function$;

CREATE OR REPLACE FUNCTION public._wa_aviso_pedido_tr()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_n int; v_conv uuid; v_txt text; i int; v_wa text; v_pl text; v_cust uuid; v_tel text; v_nom text; v_params text[]; v_envio text; c public.customers;
begin
  begin
    v_pl := case new.plantilla when 'pedido_recibido' then 'aviso_pedido_recibido' when 'pago_recibido' then 'aviso_pago_confirmado'
                               when 'pedido_enviado' then 'aviso_pedido_enviado' when 'pedido_entregado' then 'aviso_pedido_entregado' end;
    if v_pl is null or new.order_id is null then return new; end if;
    -- AVISO AL CLIENTE (30 nov 2026): si en la captura se eligió sin WhatsApp, la confirmación no sale por WhatsApp.
    if new.plantilla in ('pedido_recibido', 'pago_recibido') and public._aviso_cliente_canales(new.order_id) is not null
       and not ('whatsapp' = any (public._aviso_cliente_canales(new.order_id))) then return new; end if;
    if not exists (select 1 from public.cc_wa_plantillas where nombre = v_pl and activa) then return new; end if;
    v_cust := coalesce(new.customer_id, (select x.id from public.customers x where new.profile_id is not null and x.profile_id = new.profile_id limit 1));
    if v_cust is null then return new; end if;
    v_tel := public._difwa_tel(v_cust);
    if v_tel is null then return new; end if;
    select * into c from public.customers where id = v_cust;
    v_nom := public._difwa_saludo(c);
    v_envio := case when nullif(new.payload ->> 'rastreo', '') is not null
                    then 'con ' || coalesce(nullif(upper(new.payload ->> 'paqueteria'), ''), 'paquetería') || ', guía ' || (new.payload ->> 'rastreo')
                    else 'con nuestro repartidor' end;
    v_params := case v_pl
      when 'aviso_pedido_recibido' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), to_char(coalesce((new.payload ->> 'total')::numeric, 0), 'FM$999,999,990.00')]
      when 'aviso_pedido_enviado' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio]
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
          for i in 1 .. coalesce(array_length(v_params, 1), 0) loop v_txt := replace(v_txt, '{{' || i || '}}', coalesce(v_params[i], '')); end loop;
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
