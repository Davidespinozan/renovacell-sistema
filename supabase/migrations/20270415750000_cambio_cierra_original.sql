-- CAMBIO DE PRODUCTO · AL ENTREGAR EL REENVÍO SE CIERRA EL PEDIDO ORIGINAL (22 dic 2026).
--
-- Toño: «el de diana montaño S182512 sigue activo como atrasado y no lo relaciono con el S182512-C1 que ya está
-- entregado». Lo que pasaba: el chofer cierra la entrega del cambio «-C1» y el pedido original se queda para siempre
-- con su envío en reparto, porque nadie se acuerda de cerrarlo a mano. En el modelo de cambios el reenvío va en $0 y el
-- cobro vive en el ORIGINAL: si el cliente ya recibió el reemplazo, el original está saldado y debe quedar entregado.
--
-- Dos piezas:
--   · `shipments_guard` estrena la marca `app.cambio_cierre`, igual que la del rastreo automático: deja cerrar UN envío
--     concreto —el del anfitrión— sin importar de quién sea el chofer, y solo con las tres columnas del cierre. Sin ella
--     el chofer no puede tocar un envío que no es suyo (y muchas veces el del original es de otro).
--   · `confirmar_entrega` cierra, además del suyo, el envío abierto del anfitrión y pasa el pedido original a entregado.
-- Al final se arrastra el único caso que ya estaba colgado en producción (S182512).

-- ── 1. El candado de envíos reconoce el cierre por cambio ────────────────────
CREATE OR REPLACE FUNCTION public.shipments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r text := public.auth_role();
  k constant text[] := array['status', 'load_confirmed_at', 'incident'];
BEGIN
  IF r = 'admin' OR r IN ('warehouse','packing') THEN
    RETURN NEW;
  END IF;

  -- 4 dic 2026 · RASTREO AUTOMÁTICO: la paquetería confirmó la entrega y el servicio la cierra SOLO dentro de
  -- rastreo_cerrar_entregado (que deja su marca para ESTE envío), y solo con las columnas del cierre.
  IF coalesce(current_setting('app.rastreo_cierre', true), '') = OLD.id::text THEN
    IF OLD.status = 'in_transit' AND NEW.status = 'delivered'
       AND (to_jsonb(NEW) - array['status', 'delivered_at', 'received_by']) = (to_jsonb(OLD) - array['status', 'delivered_at', 'received_by']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'No autorizado: cierre automático fuera de contrato';
  END IF;

  -- 22 dic 2026 · CAMBIO DE PRODUCTO: se entregó el reenvío «-C<n>» y con él se cierra el envío del pedido ORIGINAL.
  -- Solo dentro de confirmar_entrega (que deja esta marca para ESE envío y la retira al terminar), solo desde un estado
  -- en el que el paquete YA SALIÓ, y solo con las tres columnas del cierre. El chofer del original puede ser otro: por
  -- eso esta compuerta va antes de la del chofer y no mira driver_id.
  IF coalesce(current_setting('app.cambio_cierre', true), '') = OLD.id::text THEN
    IF OLD.status IN ('despachado', 'out_for_delivery', 'incident', 'in_transit') AND NEW.status = 'delivered'
       AND (to_jsonb(NEW) - array['status', 'delivered_at', 'received_by']) = (to_jsonb(OLD) - array['status', 'delivered_at', 'received_by']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'No autorizado: cierre por cambio fuera de contrato';
  END IF;

  -- 4 dic 2026 · AUTOBÚS CON HORARIO: el chofer dejó el paquete en la central de autobuses. SOLO dentro de
  -- entrega_autobus_en_central (marca para ESTE envío), solo a «en camino por autobús» y solo estado, guía, datos del proveedor e incidencia.
  IF coalesce(current_setting('app.autobus_central', true), '') = OLD.id::text THEN
    IF OLD.status IN ('despachado', 'out_for_delivery', 'incident') AND NEW.status = 'in_transit'
       AND (to_jsonb(NEW) - array['status', 'tracking_number', 'provider_meta', 'incident'])
           = (to_jsonb(OLD) - array['status', 'tracking_number', 'provider_meta', 'incident']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'No autorizado: entrega en central fuera de contrato';
  END IF;

  IF OLD.driver_id = auth.uid() AND public._es_repartidor(auth.uid()) THEN
    -- Un envío entregado o cancelado es inmutable para el chofer (ni reabrirlo, ni tocar receptor, fecha o evidencia).
    IF OLD.status IN ('delivered', 'cancelado') THEN
      RAISE EXCEPTION 'ENVIO_CERRADO: un envío entregado o cancelado ya no se modifica';
    END IF;

    -- Cierre de entrega: SOLO dentro de confirmar_entrega (que deja su marca para ESTE envío y la retira al terminar),
    -- y solo con las columnas del cierre.
    IF coalesce(current_setting('app.sec_c3b_entrega', true), '') = OLD.id::text THEN
      IF NEW.status = 'delivered'
         AND (to_jsonb(NEW) - array['status', 'delivered_at', 'proof_image_url', 'received_by'])
             = (to_jsonb(OLD) - array['status', 'delivered_at', 'proof_image_url', 'received_by']) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'No autorizado: cierre de entrega fuera de contrato';
    END IF;

    -- Escritura directa: cualquier columna fuera de estado / carga confirmada / incidencia queda como estaba
    -- (pedido, chofer, guía, destinatario, receptor, fecha de entrega, evidencia, costos… y las que se agreguen después).
    IF (to_jsonb(NEW) - k) IS DISTINCT FROM (to_jsonb(OLD) - k) THEN
      RAISE EXCEPTION 'No autorizado: el chofer solo confirma su carga o reporta una incidencia';
    END IF;

    -- Transiciones del flujo real: confirmar la carga, o reportar / actualizar una incidencia.
    IF OLD.status = 'despachado' AND NEW.status = 'out_for_delivery' AND NEW.incident IS NOT DISTINCT FROM OLD.incident THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'out_for_delivery' AND NEW.status = 'out_for_delivery' AND NEW.incident IS NOT DISTINCT FROM OLD.incident THEN
      NEW.load_confirmed_at := OLD.load_confirmed_at;   -- reintento de "confirmar carga": no cambia nada
      RETURN NEW;
    END IF;
    IF OLD.status IN ('despachado', 'out_for_delivery', 'incident') AND NEW.status = 'incident'
       AND NEW.incident IS NOT NULL AND NEW.load_confirmed_at IS NOT DISTINCT FROM OLD.load_confirmed_at THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'TRANSICION_NO_PERMITIDA: de % a % no es un paso del chofer', OLD.status, NEW.status;
  END IF;

  RAISE EXCEPTION 'No autorizado';
END;
$function$;

-- ── 2. Cerrar el original es parte de entregar el cambio ─────────────────────
-- `_cambio_cerrar_anfitrion` se llama DENTRO de confirmar_entrega, con `app.trusted` ya abierto. Es conservadora:
-- solo toca envíos del anfitrión que YA SALIERON (nunca inventa una entrega de algo que sigue en el almacén) y solo
-- pasa el pedido a entregado si estaba «shipped», con las mismas condiciones de envíos extra que usa la entrega normal.
CREATE OR REPLACE FUNCTION public._cambio_cerrar_anfitrion(p_order uuid, p_received_by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_host    uuid;
  v_folio   text;
  v_quien   text;
  e         record;
BEGIN
  SELECT (o.shipping_meta ->> 'complemento_de')::uuid, o.external_ref
    INTO v_host, v_folio
    FROM public.orders o
   WHERE o.id = p_order
     AND o.shipping_meta ->> 'complemento_tipo' = 'cambio'
     AND o.shipping_meta ->> 'complemento_de' IS NOT NULL;
  IF v_host IS NULL THEN RETURN; END IF;   -- no es un cambio: no hay nada que cerrar

  v_quien := left(coalesce(nullif(btrim(p_received_by), ''), 'El cliente') || ' (recibió el cambio ' || coalesce(v_folio, '') || ')', 200);

  FOR e IN SELECT id FROM public.shipments
            WHERE order_id = v_host AND status IN ('despachado', 'out_for_delivery', 'incident', 'in_transit')
            FOR UPDATE
  LOOP
    PERFORM set_config('app.cambio_cierre', e.id::text, true);
    UPDATE public.shipments SET status = 'delivered', delivered_at = now(), received_by = v_quien WHERE id = e.id;
  END LOOP;
  PERFORM set_config('app.cambio_cierre', '', true);

  UPDATE public.orders
     SET status = 'delivered'
   WHERE id = v_host
     AND status = 'shipped'
     AND NOT EXISTS (SELECT 1 FROM public.shipments x WHERE x.order_id = v_host AND x.status NOT IN ('delivered', 'cancelado'))
     AND (SELECT count(DISTINCT x.paquete) FROM public.shipments x WHERE x.order_id = v_host AND x.paquete > 0 AND x.status = 'delivered')
         >= jsonb_array_length(coalesce(shipping_meta -> 'entrega' -> 'extras', '[]'::jsonb));
END;
$function$;
REVOKE ALL ON FUNCTION public._cambio_cerrar_anfitrion(uuid, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.confirmar_entrega(p_shipment_id uuid, p_proof_path text DEFAULT NULL, p_received_by text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
declare
  v_uid    uuid := auth.uid();
  v_rol    text;
  v_staff  boolean;
  v_path   text := nullif(btrim(p_proof_path), '');
  s        public.shipments;
begin
  if v_uid is null then
    raise exception 'No tienes permiso para cerrar esta entrega';
  end if;
  v_rol := public.auth_role();          -- lanza CUENTA_SUSPENDIDA si la cuenta está suspendida
  v_staff := v_rol in ('admin', 'warehouse', 'packing');

  -- Candado de fila: dos cierres simultáneos del mismo envío se atienden uno tras otro.
  select * into s from public.shipments where id = p_shipment_id for update;
  if not found then
    raise exception 'El envío no existe';
  end if;

  -- Solo el chofer asignado (con rol de chofer vigente), o Almacén/Empaque/Dirección desde el escritorio.
  if not (v_staff or (v_rol = 'driver' and coalesce(s.driver_id = v_uid, false))) then
    raise exception 'No tienes permiso para cerrar esta entrega';
  end if;

  -- La evidencia es obligatoria: sin quién recibió, no hay entrega comprobable.
  if coalesce(btrim(p_received_by), '') = '' then
    raise exception 'Falta el nombre de quien recibió';
  end if;

  if s.status = 'delivered' then
    return; -- idempotente: reintento del celular sin señal no rompe nada (ni cambia receptor, fecha o evidencia)
  end if;
  if s.status = 'cancelado' then
    raise exception 'ENVIO_CANCELADO: un envío cancelado no se entrega';
  end if;
  -- El chofer entrega lo que ya trae a bordo: en reparto, o con una incidencia abierta.
  if not v_staff and s.status not in ('out_for_delivery', 'incident') then
    raise exception 'ESTADO_INVALIDO: confirma tu carga antes de entregar';
  end if;

  -- Evidencia: debe ser un archivo REAL de proofs/<archivo>, subido por el chofer del envío (o por quien cierra), y no
  -- ser ya la prueba de otro envío. La autoría la escribe Storage (owner / owner_id), no el cliente. Un solo mensaje
  -- para todos los casos: no se revela si un archivo ajeno existe.
  if v_path is not null then
    perform 1 from storage.objects o where o.bucket_id = 'proofs' and o.name = v_path for share;   -- un borrado en curso espera
    if not found
       or (storage.foldername(v_path))[1] is distinct from 'proofs'
       or array_length(storage.foldername(v_path), 1) is distinct from 1
       or exists (select 1 from storage.objects o where o.bucket_id = 'proofs' and o.name = v_path
                   and not ( coalesce(o.owner = v_uid, false) or coalesce(o.owner_id = v_uid::text, false)
                             or (v_staff and s.driver_id is not null
                                 and (coalesce(o.owner = s.driver_id, false) or coalesce(o.owner_id = s.driver_id::text, false))) ))
       or exists (select 1 from public.shipments x where md5(x.proof_image_url) = md5(v_path) and x.proof_image_url = v_path and x.id <> s.id) then
      raise exception 'EVIDENCIA_INVALIDA: la foto no existe, no la subiste tú o ya es la prueba de otra entrega';
    end if;
  end if;

  -- `orders_guard()` no reconoce al rol chofer y SECURITY DEFINER no cambia el JWT que el guard consulta: se abre su
  -- compuerta (ámbito: la transacción) y la del candado de envíos, solo para ESTE envío, y se cierran al terminar.
  perform set_config('app.trusted', 'on', true);
  perform set_config('app.sec_c3b_entrega', s.id::text, true);

  begin
    update public.shipments
       set status = 'delivered',
           delivered_at = now(),
           proof_image_url = coalesce(v_path, proof_image_url),
           received_by = p_received_by, incident = case when incident is null then null else incident || jsonb_build_object('resolved', true, 'resolved_on_delivery', true) end
     where id = s.id;
  exception when unique_violation then
    perform set_config('app.sec_c3b_entrega', '', true);
    perform set_config('app.trusted', 'off', true);
    raise exception 'EVIDENCIA_INVALIDA: la foto no existe, no la subiste tú o ya es la prueba de otra entrega';
  end;

  update public.orders
     set status = 'delivered'
   where id = s.order_id
     and status = 'shipped'
     -- ENVÍOS EXTRA · ningún otro paquete en camino y todos los extras entregados
     and not exists (select 1 from public.shipments x where x.order_id = s.order_id and x.status not in ('delivered', 'cancelado'))
     and (select count(distinct x.paquete) from public.shipments x where x.order_id = s.order_id and x.paquete > 0 and x.status = 'delivered')
         >= jsonb_array_length(coalesce(shipping_meta -> 'entrega' -> 'extras', '[]'::jsonb));   -- solo se entrega lo que salió

  perform set_config('app.sec_c3b_entrega', '', true);

  -- CAMBIO DE PRODUCTO (22 dic 2026) · si lo que se acaba de entregar es el reenvío «-C<n>», el pedido ORIGINAL queda
  -- cerrado con él: el cambio va en $0 y el cobro vive en el original. Antes se quedaba en reparto para siempre.
  perform public._cambio_cerrar_anfitrion(s.order_id, p_received_by);

  perform set_config('app.trusted', 'off', true);
end;
$function$;

-- ── 3. Arrastrar lo que ya estaba colgado ────────────────────────────────────
-- Al 22 dic 2026 solo hay un caso: S182512 (Diana Montaño), cuyo S182512-C1 se entregó a las 18:35 y dejó el original
-- en reparto. Se cierra con la misma función, para que no quede un camino aparte que nadie vuelve a probar.
DO $$
DECLARE c record; n int := 0;
BEGIN
  PERFORM set_config('app.trusted', 'on', true);
  FOR c IN SELECT o.id, coalesce(s.received_by, 'El cliente') AS quien
             FROM public.orders o
             LEFT JOIN LATERAL (SELECT received_by FROM public.shipments x WHERE x.order_id = o.id AND x.status = 'delivered'
                                 ORDER BY delivered_at DESC LIMIT 1) s ON true
            WHERE o.status = 'delivered'
              AND o.shipping_meta ->> 'complemento_tipo' = 'cambio'
              AND EXISTS (SELECT 1 FROM public.orders h WHERE h.id = (o.shipping_meta ->> 'complemento_de')::uuid AND h.status <> 'delivered')
  LOOP
    PERFORM public._cambio_cerrar_anfitrion(c.id, c.quien);
    n := n + 1;
  END LOOP;
  PERFORM set_config('app.trusted', 'off', true);
  RAISE NOTICE 'cambios arrastrados: %', n;
END $$;
