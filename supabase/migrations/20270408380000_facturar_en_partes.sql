-- ============================================================================
-- FACTURAR EN PARTES (28 nov 2026, dueño: «muchas veces pagan con dos tarjetas y quieren factura para cada tarjeta …
-- que el sistema esté preparado para todas las eventualidades»).
--   · fiscal_documents.parte: la porción del pedido que factura ese documento (renglones con cantidad e importe, envío,
--     forma de pago, número de parte). NULL = factura completa (como siempre).
--   · uq_fiscal_doc_vivo: una factura viva por pedido… o una por PARTE.
--   · solicitar_cfdi_partes: registra las partes; juntas cubren el pedido exacto (ni un peso dos veces, ni uno sin facturar).
--   · cfdi_preparar: una parte factura solo lo suyo. La cancelación de cada parte vive en invoice_meta.cancel_partes.p<n>.
-- FUERA DE HORARIO (ALTER de tabla e índice). Rollback: drop column parte (sin partes creadas), índice anterior, funciones previas.
-- ============================================================================
alter table public.fiscal_documents add column if not exists parte jsonb;
alter table public.fiscal_documents drop constraint if exists ck_fiscal_parte;
alter table public.fiscal_documents add constraint ck_fiscal_parte check (parte is null or (jsonb_typeof(parte) = 'object' and (parte ->> 'n') is not null));
drop index if exists public.uq_fiscal_doc_vivo;
create unique index uq_fiscal_doc_vivo on public.fiscal_documents (order_id, kind, coalesce((parte ->> 'n')::int, 0))
  where status in ('pendiente','en_proceso','timbrado','incierto');

-- Lo que las partes VIVAS de un pedido no respetan del pedido (vacío = cuadra). Solo cuentan las partes vivas (pendiente,
-- en proceso, timbrada, incierta): una cancelada o descartada ya no factura nada.
create or replace function public._cfdi_partes_errores(p_order uuid) returns text[]
language sql stable security definer set search_path to 'public' as $function$
  with vivas as (
    select f.parte from public.fiscal_documents f
     where f.order_id = p_order and f.kind = 'ingreso' and f.parte is not null
       and f.status in ('pendiente','en_proceso','timbrado','incierto')),
  pl as (
    select (x ->> 'product_id')::uuid pid, sum((x ->> 'qty')::numeric) qty, sum((x ->> 'importe')::numeric) imp
      from vivas, jsonb_array_elements(vivas.parte -> 'lineas') x group by 1),
  ol as (
    select i.product_id pid, sum(i.qty) qty, sum(i.qty * i.unit_price) imp from public.order_items i where i.order_id = p_order group by 1),
  o as (select x.total, coalesce(x.shipping_cost, 0) envio from public.orders x where x.id = p_order)
  select coalesce(array_agg(e), '{}') from (
    select 'Un producto de las partes ya no está en el pedido: vuelve a dividir la factura.' e
      from pl left join ol using (pid) where ol.pid is null
    union all
    select 'Las partes facturan más de lo vendido de un producto: vuelve a dividir la factura.'
      from pl join ol using (pid) where pl.imp > ol.imp + 0.01 or pl.qty > ol.qty + 0.000001
    union all
    select 'Las partes facturan más envío del cobrado: vuelve a dividir la factura.'
      from o where (select coalesce(sum((v.parte ->> 'envio')::numeric), 0) from vivas v) > o.envio + 0.01
    union all
    select 'Las partes suman ' || to_char((select sum((v.parte ->> 'total')::numeric) from vivas v), 'FM999999990.00')
           || ' y el pedido ' || to_char(o.total, 'FM999999990.00') || ': cada peso de la venta va en una sola factura.'
      from o where abs((select coalesce(sum((v.parte ->> 'total')::numeric), 0) from vivas v) - o.total) > 0.01
  ) t;
$function$;

-- Proyección de un pedido facturado en partes. El pedido cuenta como FACTURADO solo cuando todas sus partes vivas están
-- timbradas y cubren el total. No escribe facturama_id: la descarga/envío/cancelación se hace parte por parte.
create or replace function public._w3_proyectar_partes(p_order uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_meta jsonb; v_partes jsonb; v_total numeric; v_vivas int; v_timb int; v_suma_timb numeric; v_uuid text; v_at timestamptz;
begin
  select coalesce(o.invoice_meta, '{}'::jsonb), o.total into v_meta, v_total from public.orders o where o.id = p_order;
  select coalesce(jsonb_agg(jsonb_build_object('doc_id', f.id, 'n', (f.parte ->> 'n')::int, 'status', f.status, 'uuid', f.uuid,
           'serie', f.serie, 'folio', f.folio, 'total', (f.parte ->> 'total')::numeric, 'forma_pago', f.parte ->> 'forma_pago',
           'rfc', f.receiver ->> 'rfc', 'razon_social', f.receiver ->> 'razon_social', 'facturama_id', f.provider_ref)
           order by (f.parte ->> 'n')::int), '[]'::jsonb),
         count(*) filter (where f.status in ('pendiente','en_proceso','timbrado','incierto')),
         count(*) filter (where f.status = 'timbrado'),
         coalesce(sum((f.parte ->> 'total')::numeric) filter (where f.status = 'timbrado'), 0),
         (array_agg(f.uuid order by (f.parte ->> 'n')::int) filter (where f.status = 'timbrado'))[1],
         max(f.provider_stamped_at) filter (where f.status = 'timbrado')
    into v_partes, v_vivas, v_timb, v_suma_timb, v_uuid, v_at
    from public.fiscal_documents f where f.order_id = p_order and f.kind = 'ingreso' and f.parte is not null;

  v_meta := (v_meta - 'cancel' - 'status' - 'uuid' - 'facturama_id' - 'emitida_at' - 'simulated')
            || jsonb_build_object('partes', v_partes,
                 'fiscal', jsonb_build_object('modo', 'partes', 'status',
                   case when v_vivas > 0 and v_timb = v_vivas and abs(v_suma_timb - v_total) <= 0.01 then 'timbrado'
                        when v_vivas = 0 then 'cancelado' else 'pendiente' end, 'updated_at', now()));
  if v_vivas > 0 and v_timb = v_vivas and abs(v_suma_timb - v_total) <= 0.01 then
    v_meta := v_meta || jsonb_build_object('status', 'timbrada', 'uuid', v_uuid, 'emitida_at', v_at, 'simulated', false);
  end if;
  -- Facturas completas canceladas antes de pasar a partes: quedan en el historial.
  if exists (select 1 from public.fiscal_documents x where x.order_id = p_order and x.kind = 'ingreso' and x.parte is null and x.status = 'cancelado') then
    v_meta := v_meta || jsonb_build_object('anteriores',
      (select jsonb_agg(jsonb_build_object('uuid', x.uuid, 'serie', x.serie, 'folio', x.folio) order by x.created_at) from public.fiscal_documents x
        where x.order_id = p_order and x.kind = 'ingreso' and x.parte is null and x.status = 'cancelado'));
  end if;
  perform set_config('app.trusted', 'on', true);
  update public.orders set invoice_meta = v_meta, invoice_requested = true where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
end;
$function$;

-- SOLICITAR FACTURA EN PARTES. p_partes = [{ lineas: [{product_id, qty, importe}], envio, forma_pago, receiver? }].
-- Las partes nuevas se SUMAN a las partes ya timbradas (o en curso) y, juntas, deben cubrir el pedido exacto. Las partes
-- pendientes (y una factura completa pendiente) se reemplazan. Una factura completa ya timbrada se cancela primero.
create or replace function public.solicitar_cfdi_partes(p_op_id uuid, p_order_id uuid, p_partes jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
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

  select o.status, o.total, o.currency, (o.created_at at time zone 'America/Mazatlan')::date, coalesce(o.shipping_cost, 0)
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
    raise exception 'FACTURA_FUERA_DE_MES: la venta es de %; la factura se pide a más tardar el % y ahora va en la factura global del mes',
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
revoke all on function public.solicitar_cfdi_partes(uuid, uuid, jsonb) from public, anon;
grant execute on function public.solicitar_cfdi_partes(uuid, uuid, jsonb) to authenticated, service_role;
revoke all on function public._cfdi_partes_errores(uuid) from public, anon, authenticated;
revoke all on function public._w3_proyectar_partes(uuid) from public, anon, authenticated;

-- Las partes de un pedido para la pantalla (fresco, sin depender de la proyección), con su cancelación.
create or replace function public.partes_fiscales_pedido(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_role text := public.auth_role(); v_meta jsonb;
begin
  if not (v_role = any (array['admin','billing']) or (v_role = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: no puedes consultar las facturas de este pedido';
  end if;
  select coalesce(invoice_meta, '{}'::jsonb) into v_meta from public.orders where id = p_order;
  return coalesce((select jsonb_agg(jsonb_build_object('doc_id', f.id, 'n', (f.parte ->> 'n')::int, 'status', f.status, 'uuid', f.uuid,
           'serie', f.serie, 'folio', f.folio, 'total', (f.parte ->> 'total')::numeric, 'envio', (f.parte ->> 'envio')::numeric,
           'forma_pago', f.parte ->> 'forma_pago', 'lineas', f.parte -> 'lineas', 'receiver', f.receiver,
           'descargable', f.status in ('timbrado','cancelado') and f.provider_ref is not null,
           'cancel', v_meta -> 'cancel_partes' -> ('p' || (f.parte ->> 'n')),
           'error', f.error_message) order by (f.parte ->> 'n')::int)
    from public.fiscal_documents f where f.order_id = p_order and f.kind = 'ingreso' and f.parte is not null and f.status <> 'fallido'), '[]'::jsonb);
end;
$function$;
revoke all on function public.partes_fiscales_pedido(uuid) from public, anon;
grant execute on function public.partes_fiscales_pedido(uuid) to authenticated, service_role;

-- Cancelación confirmada: la factura completa (invoice_meta.cancel) o una parte (invoice_meta.cancel_partes.p<n>).
create or replace function public._cfdi_cancelado_tr() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare d record; k text;
begin
  if coalesce(new.invoice_meta -> 'cancel' ->> 'status', '') = 'cancelada'
     and coalesce(old.invoice_meta -> 'cancel' ->> 'status', '') is distinct from 'cancelada' then
    for d in select id from public.fiscal_documents f where f.order_id = new.id and f.kind = 'ingreso' and f.status = 'timbrado' and f.parte is null
               and (new.invoice_meta ->> 'uuid' is null or f.uuid = new.invoice_meta ->> 'uuid') loop
      perform public._w3_transicion(d.id, 'cancelado', 'cancelacion', 'timbrado',
        'Cancelación confirmada ante el SAT (motivo ' || coalesce(new.invoice_meta -> 'cancel' ->> 'motive', '?') || ')', new.invoice_meta -> 'cancel');
    end loop;
  end if;
  for k in select key from jsonb_each(coalesce(new.invoice_meta -> 'cancel_partes', '{}'::jsonb))
            where value ->> 'status' = 'cancelada'
              and coalesce(old.invoice_meta -> 'cancel_partes' -> key ->> 'status', '') <> 'cancelada' loop
    for d in select id from public.fiscal_documents f where f.order_id = new.id and f.kind = 'ingreso' and f.status = 'timbrado'
               and 'p' || (f.parte ->> 'n') = k loop
      perform public._w3_transicion(d.id, 'cancelado', 'cancelacion', 'timbrado',
        'Cancelación confirmada ante el SAT (parte ' || substr(k, 2) || ', motivo ' || coalesce(new.invoice_meta -> 'cancel_partes' -> k ->> 'motive', '?') || ')',
        new.invoice_meta -> 'cancel_partes' -> k);
    end loop;
  end loop;
  return new;
exception when others then
  raise warning 'CFDI-CANCELADO: no se liberó el documento (%)', sqlerrm;
  return new;
end;
$function$;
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

  -- FACTURAR EN PARTES (28 nov 2026): el documento más reciente es una parte → el pedido se proyecta como «en partes».
  if d.parte is not null then
    perform public._w3_proyectar_partes(p_order);
    return;
  end if;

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
CREATE OR REPLACE FUNCTION public.cfdi_preparar(p_doc uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.fiscal_documents; o record; cs record; env public.fiscal_concepto_envio; v_falta text[] := '{}'; v_lineas jsonb; v_cobros jsonb; v_suma numeric;
begin
  perform public._pf_autorizar();
  select * into d from public.fiscal_documents where id = p_doc;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE' using errcode = 'check_violation'; end if;
  select x.id, x.external_ref, x.status, x.payment_status, x.total, coalesce(x.shipping_cost, 0) shipping_cost, coalesce(x.currency, 'MXN') currency into o
    from public.orders x where x.id = d.order_id;
  select razon_social, rfc, regimen_fiscal, cp into cs from public.company_settings where id = 'default';
  select * into env from public.fiscal_concepto_envio where id = 'envio';

  select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', i.qty, 'unit_price', i.unit_price,
           'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
           'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by i.created_at, i.id), '[]'::jsonb),
         coalesce(sum(i.qty * i.unit_price), 0)
    into v_lineas, v_suma
    from public.order_items i join public.products p on p.id = i.product_id left join public.product_fiscal f on f.product_id = i.product_id
   where i.order_id = d.order_id;

  -- FACTURAR EN PARTES (28 nov 2026): una parte factura SOLO sus renglones (cantidad e importe propios) y su parte del envío.
  if d.parte is not null then
    select coalesce(jsonb_agg(jsonb_build_object('product_id', pl.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', pl.qty,
             'unit_price', round(pl.importe / pl.qty, 6), 'importe', pl.importe,
             'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
             'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by pl.ord), '[]'::jsonb),
           coalesce(sum(pl.importe), 0)
      into v_lineas, v_suma
      from (select (x ->> 'product_id')::uuid product_id, (x ->> 'qty')::numeric qty, (x ->> 'importe')::numeric importe, ord
              from jsonb_array_elements(d.parte -> 'lineas') with ordinality t(x, ord)) pl
      join public.products p on p.id = pl.product_id left join public.product_fiscal f on f.product_id = pl.product_id;
    v_falta := v_falta || public._cfdi_partes_errores(d.order_id);
    o.total := (d.parte ->> 'total')::numeric;
    o.shipping_cost := coalesce((d.parte ->> 'envio')::numeric, 0);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('method', m, 'amount', a) order by a desc), '[]'::jsonb) into v_cobros
    from (select e.method m, sum(case when e.direction = 'in' then e.amount else -e.amount end) a
            from public.payment_entries e where e.order_id = d.order_id and e.refund_id is null group by e.method) t where a > 0;

  if d.status <> 'pendiente' then v_falta := v_falta || ('La solicitud está en estado ' || d.status || '.'); end if;
  if o.status = 'cancelled' then v_falta := v_falta || 'El pedido está cancelado.'::text; end if;
  if o.payment_status <> 'paid' then v_falta := v_falta || 'El pedido debe estar pagado.'::text; end if;
  -- SOBRE PEDIDO (dueño, 26 nov 2026): no se factura hasta recibir la mercancía y surtir el pedido.
  if public._pedido_esperando_mercancia(d.order_id) then v_falta := v_falta || 'Pedido sobre pedido: se factura cuando llegue la mercancía y se surta.'::text; end if;
  if nullif(btrim(coalesce(cs.rfc, '')), '') is null or nullif(btrim(coalesce(cs.razon_social, '')), '') is null
     or nullif(btrim(coalesce(cs.regimen_fiscal, '')), '') is null or coalesce(cs.cp, '') !~ '^[0-9]{5}$' then
    v_falta := v_falta || 'Faltan datos fiscales del emisor (Configuración): RFC, razón social, régimen o CP.'::text;
  end if;
  v_falta := v_falta || coalesce((select array_agg(x.nombre || ': falta ' || array_to_string(x.faltantes, ', ') order by x.nombre) from public.pedido_fiscalmente_listo(d.order_id) x), '{}');
  if o.shipping_cost > 0 and not coalesce(env.validado, false) then
    v_falta := v_falta || 'Envío: configura y valida su clave SAT en Revisión fiscal.'::text;
  end if;
  if abs(v_suma + o.shipping_cost - o.total) > 0.005 then
    v_falta := v_falta || ('El total del pedido (' || o.total || ') no cuadra con sus renglones más el envío (' || (v_suma + o.shipping_cost) || '): revísalo antes de facturar.');
  end if;

  return jsonb_build_object('doc_id', d.id, 'status', d.status, 'receiver', d.receiver,
    'order', jsonb_build_object('id', o.id, 'folio', o.external_ref, 'status', o.status, 'payment_status', o.payment_status, 'total', o.total, 'shipping_cost', o.shipping_cost, 'currency', o.currency),
    'lineas', v_lineas,
    'envio', case when o.shipping_cost > 0 and env.id is not null then jsonb_build_object('clave_prod_serv', env.clave_prod_serv, 'clave_unidad', env.clave_unidad,
               'objeto_imp', env.objeto_imp, 'tratamiento_iva', env.tratamiento_iva, 'iva_tasa', env.iva_tasa, 'descripcion_fiscal', env.descripcion_fiscal, 'validado', env.validado) end,
    'cobros', v_cobros,
    'emisor', jsonb_build_object('rfc', upper(btrim(coalesce(cs.rfc, ''))), 'razon_social', cs.razon_social, 'regimen_fiscal', cs.regimen_fiscal, 'cp', cs.cp),
    'parte', d.parte,
    'faltantes', to_jsonb(v_falta), 'listo', coalesce(array_length(v_falta, 1), 0) = 0);
end;
$function$;
CREATE OR REPLACE FUNCTION public.conciliar_cfdi()
 RETURNS TABLE(check_id text, severidad text, entidad text, entidad_id uuid, detalle text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección'; end if;
  return query
  select 'C1_timbrado_sin_uuid', 'error', 'fiscal_document', d.id,
         'documento timbrado sin UUID del SAT'
    from public.fiscal_documents d where d.status = 'timbrado' and d.uuid is null
  union all
  select 'C2_dos_documentos_vivos', 'error', 'order', d.order_id,
         count(*)::text || ' documentos vivos para el mismo pedido'
    from public.fiscal_documents d
   where d.status in ('pendiente','en_proceso','timbrado','incierto')
   group by d.order_id, d.kind, coalesce((d.parte ->> 'n')::int, 0) having count(*) > 1
  union all
  select 'C3_claim_abandonado', 'error', 'fiscal_document', d.id,
         'en_proceso desde ' || d.claimed_at::text || ' · requiere reclasificar a incierto, NO reintentar'
    from public.fiscal_documents d
   where d.status = 'en_proceso' and d.claimed_at < now() - interval '15 minutes'
  union all
  select 'C4_incierto_sin_conciliar', 'error', 'fiscal_document', d.id,
         'no se sabe si el SAT lo timbró · sondeos registrados: '
           || (select count(*)::text from public.fiscal_reconciliations r where r.fiscal_document_id = d.id)
    from public.fiscal_documents d where d.status = 'incierto' and d.reconciled_at is null
  union all
  select 'C5_pedido_cancelado_con_cfdi', 'error', 'order', d.order_id,
         'pedido cancelado con CFDI ' || coalesce(d.uuid, '(sin timbrar)') || ' en estado ' || d.status
    from public.fiscal_documents d join public.orders o on o.id = d.order_id
   where o.status = 'cancelled' and d.status in ('pendiente','en_proceso','timbrado','incierto')
  union all
  select 'C6_proyeccion_vs_documento', 'error', 'order', d.order_id,
         'invoice_meta.fiscal.status=' || coalesce(o.invoice_meta->'fiscal'->>'status', '(nulo)')
           || ' vs documento=' || d.status
    from public.fiscal_documents d join public.orders o on o.id = d.order_id
   where d.status in ('pendiente','en_proceso','timbrado','incierto','cancelado')
     and coalesce(o.invoice_meta->'fiscal'->>'status', '') is distinct from d.status
     and d.parte is null   -- las partes se proyectan en invoice_meta.partes
  union all
  select 'C7_uuid_sin_entorno', 'error', 'fiscal_document', d.id,
         'UUID sin entorno declarado: no se puede saber si es real o de sandbox'
    from public.fiscal_documents d where d.uuid is not null and d.provider_env is null
  union all
  select 'C8_uuid_duplicado', 'error', 'fiscal_document', (array_agg(d.id order by d.created_at))[1],
         'el mismo UUID aparece en ' || count(*)::text || ' documentos'
    from public.fiscal_documents d where d.uuid is not null group by d.uuid having count(*) > 1
  union all
  select 'C9_estado_sin_bitacora', 'error', 'fiscal_document', d.id,
         'estado ' || d.status || ' sin transición registrada'
    from public.fiscal_documents d
   where d.status is distinct from (
           select e.to_status from public.fiscal_document_events e
            where e.fiscal_document_id = d.id order by e.created_at desc, e.id desc limit 1)
  union all
  select 'C10_comprobante_sandbox', 'alerta', 'fiscal_document', d.id,
         'UUID de SANDBOX: no es un comprobante fiscal real'
    from public.fiscal_documents d where d.uuid is not null and d.provider_env = 'sandbox'
  union all
  select 'C11_timbre_legacy_sin_documento', 'error', 'order', o.id,
         'invoice_meta declara CFDI ' || coalesce(o.invoice_meta->>'uuid', '(sin uuid)')
           || ' sin documento fiscal · requiere adopción manual'
    from public.orders o
   where coalesce(o.invoice_meta->>'status', '') in ('timbrada','emitida')
     and not exists (select 1 from public.fiscal_documents d where d.order_id = o.id)
  union all
  -- ── W3-B ───────────────────────────────────────────────────────────────
  -- C12: folio repetido dentro de la identidad del proveedor. Imposible por el
  -- índice; se verifica igual, porque es la colisión que el PAC vería.
  select 'C12_folio_repetido_proveedor', 'error', 'fiscal_document',
         (array_agg(d.id order by d.created_at))[1],
         'folio ' || d.folio || ' repetido en ' || count(*)::text
           || ' documentos del mismo emisor/entorno (la deduplicación del PAC no mira la serie)'
    from public.fiscal_documents d where d.folio is not null
   group by d.provider, coalesce(d.provider_env, ''), coalesce(d.issuer_rfc, ''), d.folio
  having count(*) > 1
  union all
  -- C13: intención que llegó al proveedor sin identidad completa.
  select 'C13_identidad_incompleta', 'error', 'fiscal_document', d.id,
         'estado ' || d.status || ' sin identidad completa ante el proveedor'
    from public.fiscal_documents d
   where d.status in ('en_proceso','timbrado','incierto','cancelado')
     and (d.serie is null or d.folio is null or d.provider_date_sent is null
          or d.issuer_rfc is null or d.provider_env is null)
  union all
  -- C14: la ventana segura de reenvío ya venció y sigue sin resolverse. A partir
  -- de aquí solo la consulta puede cerrarlo: reenviar ya no es una opción.
  select 'C14_ventana_reenvio_vencida', 'alerta', 'fiscal_document', d.id,
         'venció la ventana segura de reenvío (' || public._w3_replay_vence(d.provider_date_sent)::text
           || '); solo queda resolver por consulta o adopción'
    from public.fiscal_documents d
   where d.status in ('en_proceso','incierto')
     and d.provider_date_sent is not null
     and public._w3_replay_vence(d.provider_date_sent) <= now()
  union all
  -- C15: un sondeo encontró comprobante y la intención sigue sin adoptarlo.
  select 'C15_evidencia_positiva_sin_adoptar', 'error', 'fiscal_document', d.id,
         'un sondeo encontró folio fiscal y el documento sigue en ' || d.status
    from public.fiscal_documents d
   where d.status in ('en_proceso','incierto')
     and exists (select 1 from public.fiscal_reconciliations r
                  where r.fiscal_document_id = d.id and r.uuid_found is not null)
  union all
  -- C16: varios candidatos en el proveedor. Nunca se autocorrige.
  select 'C16_candidatos_multiples', 'error', 'fiscal_document', d.id,
         'la consulta devolvió varios comprobantes candidatos · REVISION MANUAL'
    from public.fiscal_documents d
   where d.status in ('en_proceso','incierto')
     and exists (select 1 from public.fiscal_reconciliations r
                  where r.fiscal_document_id = d.id and r.outcome = 'multiple');
end;
$function$;
