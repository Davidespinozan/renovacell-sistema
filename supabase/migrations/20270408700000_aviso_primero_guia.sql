-- PRIMER AVISO = LA GUÍA (4 dic 2026, Toño: «el mensaje que se manda después de la venta no tiene mucho sentido; que no se
-- moleste tanto al usuario, sino que el primer mensaje que se le mande sea cuando su pedido ya tiene guía y donde se le manda
-- la información de su compra y de dónde puede rastrear su pedido»).
--   · «Recibimos su pedido» y «Confirmamos el pago» ya NO salen por WhatsApp (el correo no cambia).
--   · Con guía de DHL o Estafeta sale la plantilla nueva aviso_pedido_guia: paquetería y guía, lo que compró, total y el
--     enlace de rastreo de la paquetería. Mientras Meta no la apruebe sigue saliendo el «va en camino» de siempre.
--   · Quien recoge en sucursal ya no recibe «va en camino con nuestro repartidor».
--   · Las plantillas se sincronizan con Meta cada 30 min (al aprobarse, se activan solas) y esta se manda a revisión aquí.
-- Solo funciones + datos (sin ALTER).

insert into public.cc_wa_plantillas (nombre, etiqueta, categoria, cuerpo, variables, botones) values
  ('aviso_pedido_guia', 'Pedido en camino con guía', 'UTILITY',
   'Hola {{1}}, gracias por su compra en Renovacell. Su pedido {{2}} ya va en camino {{3}}. Lo que incluye: {{4}}. Total del pedido: {{5}}. Puede rastrear su paquete en cualquier momento aquí: {{6}} Le avisaremos por este medio cuando se entregue.',
   array['cliente', 'folio', 'envio', 'mensaje', 'total', 'enlace'], '{}')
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
                               when 'pedido_enviado' then 'aviso_pedido_enviado' when 'pedido_entregado' then 'aviso_pedido_entregado' end;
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
        coalesce((select left(regexp_replace(string_agg(trim(to_char(i.qty, 'FM999990.##')) || ' ' || p.name, ', ' order by p.name), '\s+', ' ', 'g'), 400)
                    from public.order_items i join public.products p on p.id = i.product_id where i.order_id = new.order_id), 'sus productos'),
        (select to_char(coalesce(o.total, 0), 'FM$999,999,990.00') from public.orders o where o.id = new.order_id), v_link]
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

-- Sincronizar plantillas con Meta (estado y activación) sin abrir la pantalla.
create or replace function public._wa_plantillas_llamar(p_cuerpo jsonb)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_url text; v_secreto text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'comm_cron_secret';
  if v_url is null or v_secreto is null then return; end if;
  perform net.http_post(url := rtrim(v_url, '/') || '/functions/v1/wa-plantillas',
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secreto),
                        body := p_cuerpo, timeout_milliseconds := 60000);
end;
$function$;
revoke all on function public._wa_plantillas_llamar(jsonb) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'renovacell-wa-plantillas-sync';
select cron.schedule('renovacell-wa-plantillas-sync', '*/30 * * * *', $c$select public._wa_plantillas_llamar('{"accion":"sincronizar"}'::jsonb)$c$);

-- Mandarla a revisión de Meta ya (si ya existe allá, la Edge solo trae su estado).
select public._wa_plantillas_llamar('{"accion":"enviar","nombre":"aviso_pedido_guia"}'::jsonb);
