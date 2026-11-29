-- ============================================================================
-- REFACTURAR (28 nov 2026, dueño: «hay veces que se tiene que refacturar: cancelar facturas y facturar de nuevo»).
-- Ya se podía cancelar (cfdi-cancel), pero el documento fiscal seguía «timbrado» y el pedido no aceptaba otra factura.
--   · disparador: cancelación confirmada ante el SAT → el documento pasa a 'cancelado' (transición registrada).
--   · solicitar_cfdi: volver a facturar tras una cancelación no tiene el límite del mes de la venta.
--   · _w3_proyectar: la factura nueva no hereda la cancelación de la anterior; queda el historial en «anteriores».
-- Fuera de horario. Rollback: drop trigger orders_cfdi_cancelado; funciones anteriores.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.solicitar_cfdi(p_op_id uuid, p_order_id uuid, p_receiver jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_req jsonb; v_prev jsonb; v_role text := public.auth_role();
  v_doctor uuid; v_cust uuid; v_status text; v_total numeric; v_curr text; v_venta date;
  v_recv jsonb; v_fp text; v_live public.fiscal_documents; v_res jsonb;
begin
  if p_order_id is null then raise exception 'PEDIDO_REQUERIDO'; end if;
  v_req := jsonb_build_object('order', p_order_id,
             'receiver', case when p_receiver is null then null else public._fiscal_clean(p_receiver) end);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_solicitado', v_req);
  if v_prev is not null then return v_prev; end if;

  select o.doctor_id, o.customer_id, o.status, o.total, o.currency, (o.created_at at time zone 'America/Mazatlan')::date
    into v_doctor, v_cust, v_status, v_total, v_curr, v_venta
    from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;

  -- Autorización: Dirección/Facturación/Punto de venta, o el propio dueño del pedido.
  -- AUTOFACTURA (27 nov 2026): la Edge `autofactura` (QR del recibo) pide la factura a nombre del cliente con la llave del
  -- servidor. Quien llega ahí ya probó que tiene el recibo de ESA compra (llave del enlace); queda registrado como 'cliente_qr'.
  if coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role' then v_role := 'cliente_qr';
  elsif v_role = any (array['admin','billing']) or (v_role = 'pos' and public._sec_c1_pos_ve_pedido(p_order_id)) then null;   -- FISCAL-1: Ventas, solo sus pedidos
  elsif v_doctor = auth.uid()
     or exists (select 1 from public.customers c where c.id = v_cust and c.profile_id = auth.uid()) then null;
  else raise exception 'NO_AUTORIZADO: no puedes solicitar la factura de este pedido';
  end if;

  if v_status = 'cancelled' then
    raise exception 'PEDIDO_CANCELADO: un pedido cancelado no se factura';
  end if;

  v_recv := public._w3_receptor(p_order_id, p_receiver);
  if v_recv is null then
    raise exception 'DATOS_FISCALES_REQUERIDOS: faltan datos fiscales completos del receptor (RFC, razón social, régimen, CP, uso de CFDI y correo). No se factura con datos incompletos.';
  end if;
  v_fp := public._w3_fingerprint(p_order_id, v_recv);

  select * into v_live from public.fiscal_documents f
   where f.order_id = p_order_id and f.kind = 'ingreso'
     and f.status in ('pendiente','en_proceso','timbrado','incierto');

  if found then
    if v_live.status = 'timbrado' then
      v_res := jsonb_build_object('status', 'already_stamped', 'doc_id', v_live.id, 'uuid', v_live.uuid);
      return public._w3_op_finish(p_op_id, 'cfdi_solicitado', v_req, v_res);
    elsif v_live.status = 'en_proceso' then
      raise exception 'CFDI_EN_PROCESO: ya hay un timbrado en curso para este pedido. Espera a que termine.';
    elsif v_live.status = 'incierto' then
      raise exception 'CFDI_INCIERTO: no se sabe si el SAT ya timbró este pedido. Dirección debe conciliar antes de volver a intentar.';
    end if;

    -- pendiente: se puede CORREGIR el contenido mientras no haya salido a ningún PAC.
    if v_live.request_fingerprint = v_fp then
      v_res := jsonb_build_object('status', 'already_requested', 'doc_id', v_live.id, 'fiscal_status', 'pendiente');
    else
      perform set_config('app.trusted', 'on', true);
      update public.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp,
             total = v_total, currency = coalesce(v_curr, 'MXN')
       where id = v_live.id;
      perform set_config('app.trusted', v_trusted, true);
      insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, actor, actor_role, op_id)
      values (v_live.id, 'pendiente', 'pendiente', 'solicitud_actualizada',
              'se corrigió el contenido de la solicitud antes de timbrar', auth.uid(), coalesce(v_role, ''), p_op_id);
      v_res := jsonb_build_object('status', 'updated', 'doc_id', v_live.id, 'fiscal_status', 'pendiente');
    end if;
    perform public._w3_proyectar(p_order_id);
    return public._w3_op_finish(p_op_id, 'cfdi_solicitado', v_req, v_res);
  end if;

  -- FACTURA GLOBAL (26 nov 2026): una venta incluida en la global del mes ya no se factura a nombre del cliente.
  if public._pedido_en_global(p_order_id) then
    raise exception 'FACTURA_EN_GLOBAL: esta venta ya está en la factura global del mes a público en general; no se puede facturar a nombre del cliente'
      using errcode = 'check_violation';
  end if;

  -- FACTURA EN EL MES (26 nov 2026, dueño): el cliente pide su factura a más tardar el ÚLTIMO DÍA del mes de la venta
  -- (hora de Culiacán). Después, la venta va a la factura global del mes a público en general y ya no se factura a su
  -- nombre. Solo frena solicitudes NUEVAS: una pedida a tiempo se puede corregir y timbrar.
  -- REFACTURAR (28 nov 2026): si la factura original se canceló, volver a facturar no tiene el límite del mes.
  if not exists (select 1 from public.fiscal_documents x where x.order_id = p_order_id and x.kind = 'ingreso' and x.status = 'cancelado')
     and public.hoy_local() > (date_trunc('month', v_venta) + interval '1 month - 1 day')::date then
    raise exception 'FACTURA_FUERA_DE_MES: la venta es de %; la factura se pide a más tardar el % y ahora va en la factura global del mes a público en general',
      to_char(v_venta, 'DD/MM/YYYY'), to_char((date_trunc('month', v_venta) + interval '1 month - 1 day')::date, 'DD/MM/YYYY')
      using errcode = 'check_violation';
  end if;

  -- Nueva intención. `total` y `currency` se congelan; el DESGLOSE (subtotal/IVA),
  -- la forma y el método de pago quedan nulos a propósito: dependen de decisiones
  -- fiscales abiertas (D-W3-1…4) y se derivan del libro de W2 en W3-C. No se
  -- inventa una tasa de IVA ni una forma de pago para rellenarlos.
  perform set_config('app.trusted', 'on', true);
  insert into public.fiscal_documents (id, order_id, kind, status, request_fingerprint, receiver,
                                       total, currency, actor, actor_role, op_id)
  values (p_op_id, p_order_id, 'ingreso', 'pendiente', v_fp, v_recv,
          v_total, coalesce(v_curr, 'MXN'), auth.uid(), coalesce(v_role, ''), p_op_id);
  perform set_config('app.trusted', v_trusted, true);

  insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, actor, actor_role, op_id)
  values (p_op_id, null, 'pendiente', 'solicitud', 'solicitud de CFDI registrada', auth.uid(), coalesce(v_role, ''), p_op_id);

  perform public._w3_proyectar(p_order_id);
  perform public._fiscal_audit('Solicitud de CFDI registrada', 'order:' || p_order_id, v_recv);

  return public._w3_op_finish(p_op_id, 'cfdi_solicitado', v_req,
    jsonb_build_object('status', 'applied', 'doc_id', p_op_id, 'fiscal_status', 'pendiente'));
end;
$function$;

CREATE OR REPLACE FUNCTION public._w3_proyectar(p_order uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  d public.fiscal_documents; v_meta jsonb;
begin
  select * into d from public.fiscal_documents f
   where f.order_id = p_order
   order by (f.status in ('pendiente','en_proceso','timbrado','incierto')) desc, f.created_at desc
   limit 1;
  if not found then return; end if;

  select coalesce(o.invoice_meta, '{}'::jsonb) into v_meta from public.orders o where o.id = p_order;
  v_meta := jsonb_set(v_meta, '{receiver}', d.receiver, true);
  v_meta := jsonb_set(v_meta, '{fiscal}', jsonb_build_object(
              'doc_id', d.id, 'status', d.status, 'uuid', d.uuid,
              'provider_env', d.provider_env, 'attempts', d.attempts,
              'error_code', d.error_code, 'updated_at', d.updated_at), true);
  -- Forma legacy SOLO cuando hay comprobante real. Nunca se escribe 'timbrada'
  -- sin UUID: es la misma regla que la constraint, repetida en la proyección.
  if d.status in ('timbrado','cancelado') and d.uuid is not null then
    v_meta := v_meta || jsonb_build_object('status', 'timbrada', 'uuid', d.uuid,
                'facturama_id', d.provider_ref, 'emitida_at', d.provider_stamped_at, 'simulated', false);
  end if;

  -- REFACTURAR (28 nov 2026): si hay una factura NUEVA (viva) después de una cancelada, la cancelación ya no es de esta;
  -- se guarda la(s) anterior(es) y, mientras la nueva no se timbre, el pedido no se ve «emitido».
  if d.status in ('pendiente','en_proceso','timbrado','incierto')
     and exists (select 1 from public.fiscal_documents x where x.order_id = p_order and x.kind = d.kind and x.status = 'cancelado') then
    v_meta := (v_meta - 'cancel') || jsonb_build_object('anteriores',
      (select jsonb_agg(jsonb_build_object('uuid', x.uuid, 'serie', x.serie, 'folio', x.folio) order by x.created_at) from public.fiscal_documents x
        where x.order_id = p_order and x.kind = d.kind and x.status = 'cancelado'));
    if d.status <> 'timbrado' then v_meta := v_meta - 'status' - 'uuid' - 'facturama_id' - 'emitida_at'; end if;
  end if;
  perform set_config('app.trusted', 'on', true);
  update public.orders set invoice_meta = v_meta, invoice_requested = true where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
end;
$function$;

-- Cuando la cancelación queda CONFIRMADA ante el SAT (invoice_meta.cancel.status = 'cancelada', la escriben cfdi-cancel o
-- cfdi-cancel-status), el documento fiscal pasa a 'cancelado' con su transición registrada: se libera el lugar del pedido.
create or replace function public._cfdi_cancelado_tr() returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare d record;
begin
  if coalesce(new.invoice_meta -> 'cancel' ->> 'status', '') = 'cancelada'
     and coalesce(old.invoice_meta -> 'cancel' ->> 'status', '') is distinct from 'cancelada' then
    for d in select id from public.fiscal_documents f where f.order_id = new.id and f.kind = 'ingreso' and f.status = 'timbrado'
               and (new.invoice_meta ->> 'uuid' is null or f.uuid = new.invoice_meta ->> 'uuid') loop
      perform public._w3_transicion(d.id, 'cancelado', 'cancelacion', 'timbrado',
        'Cancelación confirmada ante el SAT (motivo ' || coalesce(new.invoice_meta -> 'cancel' ->> 'motive', '?') || ')', new.invoice_meta -> 'cancel');
    end loop;
  end if;
  return new;
exception when others then
  raise warning 'CFDI-CANCELADO: no se liberó el documento (%)', sqlerrm;
  return new;
end;
$function$;
create trigger orders_cfdi_cancelado after update of invoice_meta on public.orders for each row execute function public._cfdi_cancelado_tr();
