-- AVISOS AUTOMÁTICOS DENTRO DE LA CONVERSACIÓN (28 nov 2026). _wa_aviso_pedido_tr, además de encolar el aviso de WhatsApp
-- (pedido recibido, pago, enviado, entregado), deja una nota del sistema en la conversación abierta del cliente con el
-- texto que recibió. No se reenvía (actor system, marca «aviso:»). Solo redefine la función.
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
