-- FACTURA EN EL MES DEL COBRO (4 dic 2026, Claudia: «hay clientes que pagan después; Elfego compró el 27 de nov y pagó
-- ayer, y él sí factura»). La regla del dueño (26 nov) era «el cliente factura hasta el último día del mes de la venta; si no,
-- va a la global». Pero una venta a crédito que se cobra el mes siguiente se factura en el mes en que SE COBRA (CFDI de
-- contado al recibir el pago; la global también agrupa por cobro). Así:
--   · «Fecha fiscal» de la venta = el día en que quedó pagada (el último cobro vigente), o el día del pedido si fue antes.
--   · Mientras no esté pagada, el plazo no corre (no se manda a la global algo que no se ha cobrado).
--   · solicitar_cfdi, solicitar_cfdi_partes y la global mensual (_fg_elegibles) usan esa fecha.
-- Ej.: S410770 (pedido 27/11, pagado 02/12) → puede pedir factura hasta el 31/12; si no, va en la global de diciembre.
-- Solo funciones (sin ALTER).

create or replace function public._fecha_fiscal_venta(p_order uuid) returns date
  language sql stable security definer set search_path to 'public' as $function$
  select case when o.payment_status = 'paid'
              then greatest((o.created_at at time zone 'America/Mazatlan')::date,
                            coalesce((select max((e.created_at at time zone 'America/Mazatlan')::date) from public.payment_entries e
                                       where e.order_id = o.id and e.refund_id is null), (o.created_at at time zone 'America/Mazatlan')::date))
              else greatest((o.created_at at time zone 'America/Mazatlan')::date, public.hoy_local()) end
    from public.orders o where o.id = p_order;
$function$;
revoke all on function public._fecha_fiscal_venta(uuid) from public, anon, authenticated;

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

  select o.doctor_id, o.customer_id, o.status, o.total, o.currency, public._fecha_fiscal_venta(o.id)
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

  -- FACTURAR EN PARTES (28 nov 2026): si el pedido ya se factura en partes, la factura completa no se mezcla con ellas.
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order_id and f.kind = 'ingreso' and f.parte is not null
               and f.status in ('pendiente','en_proceso','timbrado','incierto')) then
    raise exception 'FACTURA_EN_PARTES: este pedido se está facturando en partes; termina o cancela esas facturas primero'
      using errcode = 'check_violation';
  end if;
  select * into v_live from public.fiscal_documents f
   where f.order_id = p_order_id and f.kind = 'ingreso'
     and f.parte is null and f.status in ('pendiente','en_proceso','timbrado','incierto');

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
    raise exception 'FACTURA_FUERA_DE_MES: la venta quedó pagada el %; la factura se pide a más tardar el % y ahora va en la factura global del mes a público en general',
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

CREATE OR REPLACE FUNCTION public.solicitar_cfdi_partes(p_op_id uuid, p_order_id uuid, p_partes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_role text := public.auth_role(); v_req jsonb; v_prev jsonb;
  v_status text; v_total numeric; v_curr text; v_venta date; v_envio numeric;
  p jsonb; l jsonb; v_recv jsonb; v_n int; v_id uuid; v_tot numeric; v_env numeric; v_ids jsonb := '[]'::jsonb; v_err text[]; x record;
begin
  if p_order_id is null then raise exception 'PEDIDO_REQUERIDO'; end if;
  if jsonb_typeof(p_partes) is distinct from 'array' or jsonb_array_length(p_partes) < 1 or jsonb_array_length(p_partes) > 10 then
    raise exception 'PARTES_INVALIDAS: indica de 1 a 10 partes' using errcode = 'check_violation';
  end if;
  v_req := jsonb_build_object('order', p_order_id, 'partes', p_partes);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_solicitado', v_req);
  if v_prev is not null then return v_prev; end if;

  select o.status, o.total, o.currency, public._fecha_fiscal_venta(o.id), coalesce(o.shipping_cost, 0)
    into v_status, v_total, v_curr, v_venta, v_envio
    from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if not (v_role = any (array['admin','billing']) or (v_role = 'pos' and public._sec_c1_pos_ve_pedido(p_order_id))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o Ventas divide la factura de un pedido';
  end if;
  if v_status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: un pedido cancelado no se factura'; end if;
  if public._pedido_en_global(p_order_id) then
    raise exception 'FACTURA_EN_GLOBAL: esta venta ya está en la factura global del mes a público en general' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.fiscal_documents f where f.order_id = p_order_id and f.kind = 'ingreso')
     and public.hoy_local() > (date_trunc('month', v_venta) + interval '1 month - 1 day')::date then
    raise exception 'FACTURA_FUERA_DE_MES: la venta quedó pagada el %; la factura se pide a más tardar el % y ahora va en la factura global del mes',
      to_char(v_venta, 'DD/MM/YYYY'), to_char((date_trunc('month', v_venta) + interval '1 month - 1 day')::date, 'DD/MM/YYYY') using errcode = 'check_violation';
  end if;

  -- Lo vivo que estorba: en proceso/incierto se espera o concilia; una factura completa timbrada se cancela antes.
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order_id and f.kind = 'ingreso' and f.status in ('en_proceso','incierto')) then
    raise exception 'CFDI_EN_PROCESO: hay una factura en curso o por conciliar en este pedido; termina eso primero' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order_id and f.kind = 'ingreso' and f.parte is null and f.status = 'timbrado') then
    raise exception 'YA_FACTURADO: el pedido ya tiene una factura completa; cancélala ante el SAT antes de dividirla' using errcode = 'check_violation';
  end if;
  -- Lo pendiente se reemplaza (nunca salió al SAT).
  for x in select f.id from public.fiscal_documents f where f.order_id = p_order_id and f.kind = 'ingreso' and f.status = 'pendiente' loop
    perform public._w3_transicion(p_doc => x.id, p_to => 'fallido', p_event => 'descarte', p_from_expected => 'pendiente',
      p_reason => 'reemplazada por la factura en partes', p_error_code => 'descartada', p_error_message => 'reemplazada por la factura en partes',
      p_reconcile_note => 'reemplazada por la factura en partes', p_op => p_op_id);
  end loop;

  select coalesce(max((f.parte ->> 'n')::int), 0) into v_n from public.fiscal_documents f where f.order_id = p_order_id and f.parte is not null;
  for p in select * from jsonb_array_elements(p_partes) loop
    v_n := v_n + 1;
    if coalesce(p ->> 'forma_pago', '') <> all (array['01','02','03','04','28','99']) then
      raise exception 'FORMA_DE_PAGO_INVALIDA: la parte % necesita forma de pago (01, 02, 03, 04, 28 o 99)', v_n using errcode = 'check_violation';
    end if;
    v_env := round(coalesce((p ->> 'envio')::numeric, 0), 2);
    if v_env < 0 then raise exception 'PARTES_INVALIDAS: envío negativo' using errcode = 'check_violation'; end if;
    v_tot := v_env;
    for l in select * from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) loop
      if (l ->> 'qty')::numeric <= 0 or (l ->> 'importe')::numeric <= 0
         or not exists (select 1 from public.order_items i where i.order_id = p_order_id and i.product_id = (l ->> 'product_id')::uuid) then
        raise exception 'PARTES_INVALIDAS: un renglón de la parte % no corresponde al pedido', v_n using errcode = 'check_violation';
      end if;
      v_tot := v_tot + round((l ->> 'importe')::numeric, 2);
    end loop;
    if v_tot <= 0 then raise exception 'PARTES_INVALIDAS: la parte % no tiene importe', v_n using errcode = 'check_violation'; end if;
    v_recv := public._w3_receptor(p_order_id, case when jsonb_typeof(p -> 'receiver') = 'object' then p -> 'receiver' end);
    if v_recv is null then
      raise exception 'DATOS_FISCALES_REQUERIDOS: la parte % no tiene datos fiscales completos (RFC, razón social, régimen, CP, uso de CFDI y correo)', v_n;
    end if;
    v_id := case when v_ids = '[]'::jsonb then p_op_id else gen_random_uuid() end;
    perform set_config('app.trusted', 'on', true);
    insert into public.fiscal_documents (id, order_id, kind, status, request_fingerprint, receiver, total, currency, actor, actor_role, op_id, parte)
    values (v_id, p_order_id, 'ingreso', 'pendiente', public._w3_fingerprint(p_order_id, v_recv) || ':p' || v_n, v_recv, v_tot, coalesce(v_curr, 'MXN'),
            auth.uid(), coalesce(v_role, ''), p_op_id,
            jsonb_build_object('n', v_n, 'total', v_tot, 'envio', v_env, 'forma_pago', p ->> 'forma_pago',
              'lineas', (select coalesce(jsonb_agg(jsonb_build_object('product_id', l2 ->> 'product_id', 'qty', round((l2 ->> 'qty')::numeric, 6),
                          'importe', round((l2 ->> 'importe')::numeric, 2))), '[]'::jsonb) from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) l2)));
    perform set_config('app.trusted', v_trusted, true);
    insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, actor, actor_role, op_id)
    values (v_id, null, 'pendiente', 'solicitud', 'solicitud de CFDI en partes (parte ' || v_n || ')', auth.uid(), coalesce(v_role, ''), p_op_id);
    v_ids := v_ids || to_jsonb(v_id);
  end loop;

  v_err := public._cfdi_partes_errores(p_order_id);
  if coalesce(array_length(v_err, 1), 0) > 0 then
    raise exception 'PARTES_NO_CUADRAN: %', array_to_string(v_err, ' ') using errcode = 'check_violation';
  end if;

  perform public._w3_proyectar(p_order_id);
  perform public._fiscal_audit('Solicitud de CFDI en partes', 'order:' || p_order_id, jsonb_build_object('partes', jsonb_array_length(p_partes)));
  return public._w3_op_finish(p_op_id, 'cfdi_solicitado', v_req, jsonb_build_object('status', 'applied', 'doc_ids', v_ids));
end;
$function$;

CREATE OR REPLACE FUNCTION public._fg_elegibles(p_anio integer, p_mes integer)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id from public.orders o
   where public._fecha_fiscal_venta(o.id) >= make_date(p_anio, p_mes, 1)
     and public._fecha_fiscal_venta(o.id) < (make_date(p_anio, p_mes, 1) + interval '1 month')::date
     and o.status <> 'cancelled' and o.payment_status = 'paid' and coalesce(o.total, 0) > 0
     and not exists (select 1 from public.fiscal_documents f where f.order_id = o.id and f.kind = 'ingreso' and f.status in ('pendiente', 'en_proceso', 'timbrado', 'incierto'))
     and not exists (select 1 from public.fiscal_global_pedidos gp where gp.order_id = o.id)
     and not public._pedido_esperando_mercancia(o.id)
     and not coalesce((select p.interna from public.profiles p where p.id::text = o.shipping_meta ->> 'seller_profile_id'), false);
$function$;
