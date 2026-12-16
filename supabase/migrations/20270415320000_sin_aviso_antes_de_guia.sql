-- SIN AVISO ANTES DE LA GUÍA (16 dic 2026, Toño: «me aparece que le va a avisar que se está preparando el pedido; de favor
-- que no avise nada hasta que salga la entrega con su guía»). El WhatsApp de recibido/pago ya no salía desde el 4 dic; el
-- CORREO sí. Ahora, en ventas capturadas por el equipo (shipping_meta.aviso_cliente), tampoco sale el correo. «Va en camino»
-- (con guía) y «Entregado» siguen igual. Solo redefine _comm_encolar; no toca tablas.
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
    -- 16 dic 2026 (Toño: «que no avise nada hasta que salga la entrega con su guía»): en la venta capturada por el equipo
    -- (trae aviso_cliente) ya no sale ni «Recibimos su pedido» ni «Confirmamos el pago». El primer aviso es el de la guía.
    -- Los pedidos que el doctor hace solo (portal, IA) siguen recibiendo su confirmación.
    if v_canales is not null then return; end if;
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
