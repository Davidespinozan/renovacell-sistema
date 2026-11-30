-- ============================================================================
-- IA · PEDIDOS RECIENTES DEL CLIENTE (30 nov 2026, Toño: «cuando metía la venta la IA les preguntaba qué querían, a dónde se
-- lo mandaban o si pasaban a la oficina, y la venta ya estaba metida a otra ciudad»). La IA de canal no veía pedidos de un
-- cliente sin cuenta. Esta lectura (solo servidor) le da los pedidos vivos de los últimos 10 días del cliente de la
-- conversación, para que NO vuelva a preguntar producto, piezas ni entrega de algo ya capturado. Solo función nueva.
-- ============================================================================
create or replace function public.cc_ia_pedidos_recientes(p_conv uuid) returns jsonb
 language sql stable security definer set search_path to 'public'
as $f$
  with c as (
    select coalesce(cv.customer_id, (select x.id from public.customers x where cv.profile_id is not null and x.profile_id = cv.profile_id limit 1)) as cust
      from public.cc_conversations cv where cv.id = p_conv
  )
  select coalesce(jsonb_agg(p order by p ->> 'creado' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'folio', o.external_ref,
      'creado', to_char(o.created_at at time zone 'America/Mazatlan', 'YYYY-MM-DD HH24:MI'),
      'total', o.total,
      'productos', (select string_agg(coalesce(pr.name, 'producto') || ' × ' || trim(to_char(i.qty, 'FM999990.##')), ', ' order by i.created_at)
                      from public.order_items i left join public.products pr on pr.id = i.product_id where i.order_id = o.id),
      'entrega', coalesce(nullif(o.shipping_meta -> 'entrega' ->> 'texto', ''), nullif(o.shipping_meta ->> 'method', ''), 'por definir'),
      'destino', nullif(concat_ws(', ', o.shipping_meta -> 'address' ->> 'city', o.shipping_meta -> 'address' ->> 'state'), ''),
      'pagado', o.payment_status = 'paid',
      'credito', exists (select 1 from public.credit_grants g where g.order_id = o.id and g.revoked_at is null),
      'estado', case o.status when 'pending_payment' then 'esperando pago' when 'paid' then 'pagado, en preparación' when 'packed' then 'empacado'
                              when 'shipped' then 'en camino' when 'delivered' then 'entregado' else o.status end,
      'guia', nullif(o.shipping_meta ->> 'tracking', ''),
      'vendedor', coalesce((select coalesce(nullif(pf.meta ->> 'name', ''), pf.full_name) from public.profiles pf where lower(pf.email) = lower(o.shipping_meta ->> 'seller') limit 1), nullif(o.shipping_meta ->> 'seller', ''))) as p
      from public.orders o, c
     where c.cust is not null and o.customer_id = c.cust
       and o.status not in ('cancelled', 'draft')
       and o.created_at > now() - interval '10 days'
     order by o.created_at desc limit 3
  ) t
$f$;
revoke all on function public.cc_ia_pedidos_recientes(uuid) from public, anon, authenticated;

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
