-- RASTREO AUTOMÁTICO (4 dic 2026, Alberto: «las guías de DHL no se están rastreando en tiempo real; ya tenemos la API;
-- se pueden rastrear aunque sean de T1»). Cada 15 min el cron llama a la Edge `shipping` (x-cron-secret), que consulta a
-- DHL/Estafeta las guías en camino (también las hechas en T1 o registradas a mano) y, si la paquetería confirma la entrega,
-- la cierra aquí. Solo funciones + un trabajo de cron (sin ALTER de tablas).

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

  IF r = 'driver' AND OLD.driver_id = auth.uid() THEN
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
$function$
;

-- Cierre por la paquetería: solo el servicio, solo si el rastreo guardado dice «entregado», y solo un envío en camino.
create or replace function public.rastreo_cerrar_entregado(p_shipment uuid, p_received_by text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare s public.shipments; t public.shipment_tracking; v_quien text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if not public._cc_es_service() then raise exception 'NO_AUTORIZADO: lo cierra el rastreo automático' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.shipments where id = p_shipment for update;
  if not found then raise exception 'ENVIO_INEXISTENTE'; end if;
  if s.status = 'delivered' then return jsonb_build_object('status', 'ya_entregado'); end if;
  if s.status <> 'in_transit' then return jsonb_build_object('status', 'no_aplica', 'estado', s.status); end if;
  select * into t from public.shipment_tracking where shipment_id = p_shipment;
  if not found or t.estado <> 'entregado' then raise exception 'SIN_CONFIRMACION: la paquetería no ha confirmado la entrega'; end if;
  v_quien := coalesce(nullif(btrim(p_received_by), ''),
                      case when nullif(btrim(t.firmado_por), '') is not null then t.firmado_por || ' (confirmado por la paquetería)' end,
                      'Entrega confirmada por la paquetería');
  perform set_config('app.trusted', 'on', true);
  perform set_config('app.rastreo_cierre', s.id::text, true);
  update public.shipments set status = 'delivered', delivered_at = coalesce(t.entregado_at, now()), received_by = left(v_quien, 200) where id = s.id;
  update public.orders
     set status = 'delivered'
   where id = s.order_id
     and status = 'shipped'
     and not exists (select 1 from public.shipments x where x.order_id = s.order_id and x.status not in ('delivered', 'cancelado'))
     and (select count(distinct x.paquete) from public.shipments x where x.order_id = s.order_id and x.paquete > 0 and x.status = 'delivered')
         >= jsonb_array_length(coalesce(shipping_meta -> 'entrega' -> 'extras', '[]'::jsonb));
  perform set_config('app.rastreo_cierre', '', true);
  perform set_config('app.trusted', v_trusted, true);
  return jsonb_build_object('status', 'cerrado');
end;
$function$;
revoke all on function public.rastreo_cerrar_entregado(uuid, text) from public, anon, authenticated;
grant execute on function public.rastreo_cerrar_entregado(uuid, text) to service_role;

-- El cron (dueño de la base) solo dispara la Edge; ella decide qué consultar.
create or replace function public._rastreo_despachar()
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_url text; v_secreto text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'comm_cron_secret';
  if v_url is null or v_secreto is null then return; end if;
  if not exists (select 1 from public.shipments where status = 'in_transit' and tracking_number is not null) then return; end if;
  perform net.http_post(url := rtrim(v_url, '/') || '/functions/v1/shipping',
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secreto),
                        body := jsonb_build_object('action', 'rastreo_auto'), timeout_milliseconds := 140000);
end;
$function$;
revoke all on function public._rastreo_despachar() from public, anon, authenticated;

select cron.schedule('renovacell-rastreo', '*/15 * * * *', 'select public._rastreo_despachar()');
