-- ============================================================================
-- ENVÍO + ENLACE PARA FACTURAR (30 nov 2026, Toño). Plantilla nueva aviso_envio_factura (se manda a Meta desde Plantillas;
-- nace inactiva). Cuando el pedido sale con guía y está pagado o con crédito vigente, el aviso «Va en camino» usa esta
-- plantilla con el enlace de autofactura (firmado por difusion-wa al enviar). Sin plantilla aprobada: como siempre.
-- ============================================================================
insert into public.cc_wa_plantillas (nombre, etiqueta, idioma, categoria, cuerpo, variables, botones, activa, estado_meta)
values ('aviso_envio_factura', 'Pedido enviado con enlace de factura', 'es_MX', 'UTILITY',
        'Hola {{1}}, su pedido {{2}} ya va en camino {{3}}. Si necesita factura, puede generarla usted mismo aquí: {{4}} Le avisaremos cuando se entregue.',
        array['cliente', 'folio', 'envio', 'enlace'], '{}', false, 'sin_enviar')
on conflict (nombre) do nothing;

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
    -- ENVÍO + FACTURA (30 nov 2026, Toño: «una vez que se genera la guía y esté cobrado el pedido o hecho a crédito», la guía
    -- y el enlace para que facturen ellos mismos). Con la plantilla aprobada y el pedido pagado o con crédito vigente, sale la
    -- versión con enlace; el enlace firmado lo pone difusion-wa al enviar (marcador autofactura:<pedido>).
    if v_pl = 'aviso_pedido_enviado'
       and exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_envio_factura' and activa)
       and exists (select 1 from public.orders o where o.id = new.order_id
                    and (o.payment_status = 'paid'
                         or exists (select 1 from public.credit_grants g where g.order_id = o.id and g.revoked_at is null))) then
      v_pl := 'aviso_envio_factura';
    end if;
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
