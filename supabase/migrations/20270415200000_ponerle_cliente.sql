-- PONERLE CLIENTE A UNA VENTA DE MOSTRADOR (15 dic 2026, David)
-- Antes: si en mostrador no se ponía el nombre, se recapturaba la venta y quedaba dinero e inventario duplicados
-- (POS-9LR53CO9 / S716389). Ahora la venta sin cliente recibe su cliente una vez, sin tocar dinero, inventario ni
-- vendedor (la atribución sigue inmutable). Solo Dirección/Facturación o quien hizo la venta.

CREATE OR REPLACE FUNCTION public.orders_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r text := public.auth_role();
BEGIN
  -- CX-0b · IDENTIDAD COMERCIAL INMUTABLE. Va ANTES de cualquier salida anticipada (app.trusted, service_role,
  -- Dirección): ninguna ruta legítima cambia la cuenta, el comprador ni el snapshot del cliente de un pedido
  -- creado; corregir un error = cancelar y recrear. Comparación NULL-safe y estructural (jsonb).
  -- PONERLE CLIENTE (15 dic 2026, David): única excepción. Una venta de mostrador SIN cliente puede recibir su cliente
  -- UNA vez, solo por el comando pedido_ponerle_cliente (marca de transacción). Nunca cambia un cliente que ya tiene.
  IF (NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
     OR (NEW.shipping_meta -> 'customer') IS DISTINCT FROM (OLD.shipping_meta -> 'customer'))
     AND NOT (coalesce(current_setting('renovacell.ponerle_cliente', true), '') = 'on'
              AND OLD.customer_id IS NULL AND OLD.doctor_id IS NULL AND (OLD.shipping_meta -> 'customer') IS NULL
              AND NEW.customer_id IS NOT NULL) THEN
    RAISE EXCEPTION 'IDENTIDAD_PEDIDO_INMUTABLE: la cuenta, el comprador y los datos del cliente de un pedido no se modifican; cancela y crea uno nuevo'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- CX-0c · ATRIBUCIÓN COMERCIAL INMUTABLE (D1/D4): vendedor, su id, su origen y el capturista se fijan al crear el
  -- pedido y no cambian por ninguna vía (incluye app.trusted, service_role y Dirección). Sin excepción administrativa.
  IF (NEW.shipping_meta -> 'seller') IS DISTINCT FROM (OLD.shipping_meta -> 'seller')
     OR (NEW.shipping_meta -> 'seller_profile_id') IS DISTINCT FROM (OLD.shipping_meta -> 'seller_profile_id')
     OR (NEW.shipping_meta -> 'seller_origen') IS DISTINCT FROM (OLD.shipping_meta -> 'seller_origen')
     OR (NEW.shipping_meta -> 'placed_by') IS DISTINCT FROM (OLD.shipping_meta -> 'placed_by') THEN
    RAISE EXCEPTION 'ATRIBUCION_PEDIDO_INMUTABLE: el vendedor y el capturista de un pedido no se modifican'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF coalesce(current_setting('app.trusted', true), '') = 'on'
     OR coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- SEG-E2E · P1-1: la entrega, la dirección y el servicio de paquetería del pedido solo cambian por comando del servidor.
  IF r = 'doctor' AND NEW.shipping_meta IS DISTINCT FROM OLD.shipping_meta THEN
    RAISE EXCEPTION 'ENTREGA_SOLO_POR_COMANDO: la entrega del pedido no se edita directamente' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- W3-A · H-3: la evidencia fiscal NO la escribe el cliente. `invoice_meta` es la
  -- PROYECCIÓN de fiscal_documents y `invoice_requested` la marca la solicitud.
  -- Un fallo de red del frontend jamás puede borrar el rastro de un timbre.
  IF NEW.invoice_meta IS DISTINCT FROM OLD.invoice_meta
     OR NEW.invoice_requested IS DISTINCT FROM OLD.invoice_requested THEN
    RAISE EXCEPTION 'FISCAL_SOLO_POR_COMANDO: la factura se solicita y se timbra con los comandos del servidor (solicitar_cfdi), no editando el pedido';
  END IF;

  -- W2 · F-4: los campos financieros SOLO los escriben los comandos del servidor.
  -- Vale para todos los roles, Dirección incluida: el dinero se registra con
  -- evidencia (registrar_cobro / revisar_pago / pagar_reembolso), no a mano.
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.payment_ref IS DISTINCT FROM OLD.payment_ref
     OR NEW.stripe_payment_id IS DISTINCT FROM OLD.stripe_payment_id THEN
    RAISE EXCEPTION 'PAGO_SOLO_POR_COMANDO: el estado de pago se registra con evidencia (registrar_cobro / revisar_pago / pagar_reembolso), no editando el pedido';
  END IF;

  -- W1: transiciones de inventario solo por comando; sin regresar desde empacado o posterior.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status IN ('packed','cancelled') THEN
      RAISE EXCEPTION 'TRANSICION_SOLO_POR_COMANDO: % → % solo por comando del servidor (surtir_pedido / cancelar_pedido)', OLD.status, NEW.status;
    END IF;
    IF OLD.status IN ('packed','shipped','delivered','fulfilled')
       AND NEW.status IN ('draft','pending_payment','paid','picking') THEN
      RAISE EXCEPTION 'TRANSICION_REGRESIVA: % → % no permitido', OLD.status, NEW.status;
    END IF;
    IF (NEW.status = 'picking'   AND OLD.status IS DISTINCT FROM 'paid')
       OR (NEW.status = 'shipped'   AND OLD.status IS DISTINCT FROM 'packed')
       OR (NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM 'shipped')
       OR (NEW.status = 'fulfilled' AND OLD.status IS DISTINCT FROM 'delivered') THEN
      RAISE EXCEPTION 'TRANSICION_INVALIDA: % → %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF r = 'admin' THEN RETURN NEW; END IF;

  IF r = 'doctor' AND OLD.doctor_id = auth.uid() THEN
    -- W2: la declaración de pago vive en payment_claims; el doctor no la fabrica en el JSON.
    IF NEW.shipping_meta -> 'transfer' IS DISTINCT FROM OLD.shipping_meta -> 'transfer' THEN
      RAISE EXCEPTION 'PAGO_SOLO_POR_COMANDO: reporta tu pago con el comando, no editando el pedido';
    END IF;
    IF OLD.status IS NOT NULL AND OLD.status NOT IN ('draft','pending_payment') THEN
      RAISE EXCEPTION 'No autorizado: el pedido ya está en proceso';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status NOT IN ('draft','pending_payment','cancelled') THEN
      RAISE EXCEPTION 'No autorizado: el doctor no puede mover el pedido a ese estado';
    END IF;
    IF NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.invoice_meta IS DISTINCT FROM OLD.invoice_meta THEN
      RAISE EXCEPTION 'No autorizado: no puedes modificar campos financieros del pedido';
    END IF;
    RETURN NEW;
  END IF;

  IF r IN ('warehouse','packing') THEN
    IF NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.invoice_meta IS DISTINCT FROM OLD.invoice_meta THEN
      RAISE EXCEPTION 'No autorizado: almacén/empaque solo actualiza estado y envío';
    END IF;
    RETURN NEW;
  END IF;

  IF r = 'billing' THEN
    IF NEW.doctor_id IS DISTINCT FROM OLD.doctor_id OR NEW.total IS DISTINCT FROM OLD.total THEN
      RAISE EXCEPTION 'No autorizado: facturación no modifica doctor ni total';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'No autorizado';
END; $function$;


create or replace function public.pedido_ponerle_cliente(p_order uuid, p_customer uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_rol text := public.auth_role(); v_uid uuid := auth.uid();
  o public.orders; c record; v_doc uuid; v_quien text; v_s uuid; v_desde timestamptz;
begin
  if v_uid is null or not (v_rol in ('admin', 'billing') or (v_rol = 'pos' and public._venta_puede_cobrar(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección o quien hizo la venta le pone cliente' using errcode = 'insufficient_privilege';
  end if;
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if o.customer_id is not null or o.doctor_id is not null or (o.shipping_meta -> 'customer') is not null then
    raise exception 'YA_TIENE_CLIENTE: esta venta ya tiene cliente; no se cambia';
  end if;
  if o.status = 'cancelled' then raise exception 'CANCELADO: la venta está cancelada'; end if;
  select id, full_name, phone, profile_id into c from public.customers where id = p_customer and active = true;
  if c.id is null then raise exception 'CLIENTE_INEXISTENTE: elige un cliente activo'; end if;
  if c.profile_id is not null and exists (select 1 from public.profiles where id = c.profile_id and role_id = 'doctor') then
    v_doc := c.profile_id;
  end if;

  perform set_config('renovacell.ponerle_cliente', 'on', true);
  perform public._w1_trusted(true);
  update public.orders
     set customer_id = c.id, doctor_id = v_doc,
         shipping_meta = jsonb_set(coalesce(shipping_meta, '{}'::jsonb), '{customer}',
                           jsonb_build_object('id', c.id, 'name', c.full_name, 'phone', c.phone), true)
                         || jsonb_build_object('cliente_puesto', jsonb_build_object('por', v_uid, 'at', now()))
   where id = p_order;
  perform public._w1_trusted(false);
  perform set_config('renovacell.ponerle_cliente', '', true);

  select coalesce(nullif(btrim(full_name), ''), 'Equipo') into v_quien from public.profiles where id = v_uid;
  begin
    perform public.log_audit('Cliente puesto a venta de mostrador', coalesce(o.external_ref, p_order::text),
      'Cliente: ' || coalesce(c.full_name, ''), coalesce(v_quien, 'Equipo'));
    perform public._crm_pedido(p_order);
  exception when others then raise warning 'PONERLE_CLIENTE: bitácora/CRM fallaron para % (%)', o.external_ref, sqlerrm;
  end;
  -- La compra pagada cuenta para el plazo de cartera del cliente (igual que al venderle con nombre).
  begin
    if o.payment_status = 'paid' then
      if v_doc is not null then
        update public.cc_cartera k set plazo_desde = now() from (select plazo_desde p0 from public.cc_cartera where profile_id = v_doc) x
         where k.profile_id = v_doc returning k.seller_profile_id, x.p0 into v_s, v_desde;
      end if;
      if v_s is null then
        update public.cc_cartera_clientes k set plazo_desde = now() from (select plazo_desde p0 from public.cc_cartera_clientes where customer_id = c.id) x
         where k.customer_id = c.id returning k.seller_profile_id, x.p0 into v_s, v_desde;
      end if;
      if v_s is not null then
        insert into public.cc_cartera_eventos (seller_profile_id, tipo, profile_id, customer_id, dias_sin_compra)
        values (v_s, 'renovado', v_doc, c.id, floor(extract(epoch from (now() - v_desde)) / 86400)::int);
      end if;
    end if;
  exception when others then raise warning 'PONERLE_CLIENTE: plazo de cartera (%)', sqlerrm;
  end;
  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'cliente', c.full_name);
end;
$function$;

revoke all on function public.pedido_ponerle_cliente(uuid, uuid) from public, anon;
grant execute on function public.pedido_ponerle_cliente(uuid, uuid) to authenticated;
