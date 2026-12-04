-- CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia: «cuando las facturas se solicitan y no se timbró por alguna razón, no
-- permite editar para corregir y que se pueda solicitar el timbrado de nuevo». Ej. ETHEL BERENICE AISPURO: venta 30 oct,
-- pagó el 1 dic; la factura se pidió cuando aún no pagaba y la forma de pago salía 99 «Por definir»).
--
-- Lo que pasaba:
--   · La forma de pago NO se podía elegir: la factura la tomaba del cobro mayor. «Otro» (o un cobro sin forma SAT) salía
--     como 99 con método PUE; solo para tarjeta se preguntaba crédito/débito.
--   · Una solicitud que Facturama rechazó (fallido) quedaba muerta: volver a pedirla pasaba por la solicitud NUEVA, que
--     cobra el límite del mes de la venta, y en ningún lado se podían corregir la forma y el método de pago.
--
-- Ahora:
--   · corregir_solicitud_cfdi: Dirección/Facturación corrige los datos fiscales y la forma/método de pago de una solicitud
--     que NO se timbró (pendiente o fallida; nunca timbrada, en proceso o por conciliar). Si estaba pendiente se corrige en
--     su lugar; si falló, nace una solicitud NUEVA pendiente (la fallida queda como historia) y se timbra por el camino de
--     siempre (Edge `cfdi`, «Timbrar factura»). Una solicitud pedida a tiempo NO vuelve a cobrar el límite del mes.
--   · REGLA PUE/PPD (la misma que ya usa el sistema: solo se timbra lo cobrado, «CFDI de contado al recibir el pago», ver
--     20270408790000): pedido PAGADO → PUE con la forma real (01, 02, 03, 04, 28); 99 no se acepta. Pedido SIN PAGAR → la
--     forma queda por definir (99/PPD solo informativo) y se fija al cobrar; el timbrado sigue esperando el pago.
--   · solicitud_cfdi_para_corregir: lo que necesita la ventana (solicitud, pedido y cobros con tipo de tarjeta).
--   · cfdi_preparar devuelve la forma/método guardados y el tipo de tarjeta de cada cobro (crédito 04 / débito 28).
-- Solo funciones (sin ALTER). Usa el tipo de operación existente 'cfdi_actualizado'.

-- Cobros netos del pedido por método y tipo de tarjeta (evidence_ref «tarjeta=credito|debito», ver 20270408540000).
create or replace function public._cfdi_cobros(p_order uuid) returns jsonb
  language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('method', m, 'tarjeta', t, 'amount', a) order by a desc), '[]'::jsonb)
    from (select e.method m, substring(coalesce(e.evidence_ref, '') from 'tarjeta=(credito|debito)') t,
                 sum(case when e.direction = 'in' then e.amount else -e.amount end) a
            from public.payment_entries e where e.order_id = p_order and e.refund_id is null
           group by 1, 2) x where a > 0;
$function$;
revoke all on function public._cfdi_cobros(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cfdi_preparar(p_doc uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.fiscal_documents; o record; cs record; env public.fiscal_concepto_envio; v_falta text[] := '{}'; v_lineas jsonb; v_cobros jsonb; v_suma numeric;
begin
  if not public._cfdi_vendedor_doc(p_doc) then perform public._pf_autorizar(); end if;   -- Ventas: sus pedidos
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

  -- CORREGIR Y VOLVER A TIMBRAR: cada cobro trae su tipo de tarjeta (crédito 04 / débito 28) si se anotó al cobrar.
  v_cobros := public._cfdi_cobros(d.order_id);

  if d.status <> 'pendiente' then v_falta := v_falta || ('La solicitud está en estado ' || d.status || '.'); end if;
  if o.status = 'cancelled' then v_falta := v_falta || 'El pedido está cancelado.'::text; end if;
  if o.payment_status <> 'paid' then v_falta := v_falta || 'El pedido debe estar pagado.'::text; end if;
  -- SOBRE PEDIDO (dueño, 26 nov 2026): no se factura hasta recibir la mercancía y surtir el pedido.
  -- ENTREGAS PARCIALES: el complemento no se factura; el pedido original ya incluye todo.
  if public._es_complemento(d.order_id) then v_falta := v_falta || 'Es el envío de lo que faltaba de otro pedido: se factura en el pedido original.'::text; end if;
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
    -- CORREGIR Y VOLVER A TIMBRAR: la forma/método que Facturación fijó al corregir (null = se toma de los cobros).
    'forma_pago', d.forma_pago, 'metodo_pago', d.metodo_pago,
    'faltantes', to_jsonb(v_falta), 'listo', coalesce(array_length(v_falta, 1), 0) = 0);
end;
$function$;

-- Lo que la ventana «Corregir y volver a timbrar» necesita leer. Solo Dirección/Facturación.
create or replace function public.solicitud_cfdi_para_corregir(p_doc uuid) returns jsonb
  language plpgsql stable security definer set search_path to 'public' as $function$
declare d public.fiscal_documents; o record;
begin
  if not (public.auth_role() = any (array['admin','billing'])) then
    raise exception 'NO_AUTORIZADO: solo Dirección o Facturación corrige una solicitud de factura' using errcode = 'insufficient_privilege';
  end if;
  select * into d from public.fiscal_documents where id = p_doc;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE: esa solicitud de factura no existe' using errcode = 'check_violation'; end if;
  select x.id, x.external_ref, x.payment_status, x.total, x.status into o from public.orders x where x.id = d.order_id;
  return jsonb_build_object(
    'doc_id', d.id, 'order_id', d.order_id, 'status', d.status, 'en_partes', d.parte is not null,
    'receiver', d.receiver, 'forma_pago', d.forma_pago, 'metodo_pago', d.metodo_pago,
    'error_code', d.error_code, 'error_message', d.error_message,
    'pedido', jsonb_build_object('folio', o.external_ref, 'pagado', o.payment_status = 'paid', 'payment_status', o.payment_status, 'total', o.total, 'status', o.status),
    'cobros', public._cfdi_cobros(d.order_id));
end;
$function$;
revoke all on function public.solicitud_cfdi_para_corregir(uuid) from public, anon;
grant execute on function public.solicitud_cfdi_para_corregir(uuid) to authenticated;

create or replace function public.corregir_solicitud_cfdi(
  p_op_id uuid, p_doc_id uuid, p_receiver jsonb, p_forma_pago text default null, p_metodo_pago text default null, p_motivo text default null
) returns jsonb
  language plpgsql security definer set search_path to 'public' as $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_role text := public.auth_role(); v_req jsonb; v_prev jsonb;
  d public.fiscal_documents; o record; v_recv jsonb; v_err text; v_fp text; v_forma text; v_metodo text; v_pagado boolean;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), ''); v_id uuid; v_ev jsonb; v_res jsonb;
begin
  if p_doc_id is null then raise exception 'SOLICITUD_REQUERIDA: indica qué solicitud de factura se corrige'; end if;
  v_req := jsonb_build_object('corregir', p_doc_id, 'receiver', case when p_receiver is null then null else public._fiscal_clean(p_receiver) end,
                              'forma_pago', p_forma_pago, 'metodo_pago', p_metodo_pago, 'motivo', v_motivo);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_actualizado', v_req);
  if v_prev is not null then return v_prev; end if;

  -- Mismo permiso que el resto de los comandos fiscales de Dirección/Facturación.
  if not (v_role = any (array['admin','billing'])) then
    raise exception 'NO_AUTORIZADO: solo Dirección o Facturación corrige una solicitud de factura' using errcode = 'insufficient_privilege';
  end if;

  select * into d from public.fiscal_documents where id = p_doc_id for update;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE: esa solicitud de factura no existe' using errcode = 'check_violation'; end if;
  select x.id, x.status, x.payment_status, x.total, x.currency into o from public.orders x where x.id = d.order_id for update;

  -- Nunca sobre algo que ya salió (o pudo salir) al SAT.
  if d.status = 'timbrado' then
    raise exception 'YA_TIMBRADA: esta factura ya está timbrada ante el SAT; para cambiarla hay que cancelarla y volver a facturar' using errcode = 'check_violation';
  elsif d.status = 'en_proceso' then
    raise exception 'CFDI_EN_PROCESO: se está timbrando en este momento; espera a que termine' using errcode = 'check_violation';
  elsif d.status = 'incierto' then
    raise exception 'CFDI_INCIERTO: no se sabe si el SAT ya la timbró; primero «Conciliar con Facturama»' using errcode = 'check_violation';
  elsif d.status = 'cancelado' then
    raise exception 'CFDI_CANCELADO: esa factura se canceló; usa «Volver a facturar»' using errcode = 'check_violation';
  elsif d.status not in ('pendiente', 'fallido') then
    raise exception 'ESTADO_INVALIDO: la solicitud está en estado %', d.status using errcode = 'check_violation';
  end if;
  if d.kind <> 'ingreso' or d.parte is not null then
    raise exception 'FACTURA_EN_PARTES: es una factura en partes; corrígela en «Facturas en partes» (volver a dividir)' using errcode = 'check_violation';
  end if;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: un pedido cancelado no se factura' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = d.order_id and f.kind = 'ingreso' and f.id <> d.id
               and f.status in ('pendiente','en_proceso','timbrado','incierto')) then
    raise exception 'YA_HAY_OTRA_FACTURA: este pedido ya tiene otra factura viva (solicitada, timbrando o timbrada); revísala antes de corregir esta' using errcode = 'check_violation';
  end if;
  if public._pedido_en_global(d.order_id) then
    raise exception 'FACTURA_EN_GLOBAL: esta venta ya está en la factura global del mes a público en general' using errcode = 'check_violation';
  end if;

  -- Datos fiscales: los que se capturan aquí (o, si no se mandan, los de la solicitud).
  v_recv := public._fiscal_clean(coalesce(p_receiver, d.receiver));
  v_err := public._fiscal_error(v_recv);
  if v_err is not null then
    raise exception 'DATOS_FISCALES_INVALIDOS: %', v_err using errcode = 'check_violation';
  end if;

  -- Forma y método de pago (regla del sistema: solo se timbra lo cobrado → PUE con la forma real).
  v_pagado := o.payment_status = 'paid';
  v_forma := nullif(btrim(coalesce(p_forma_pago, '')), '');
  v_metodo := upper(nullif(btrim(coalesce(p_metodo_pago, '')), ''));
  if v_pagado then
    if v_metodo is not null and v_metodo <> 'PUE' then
      raise exception 'METODO_PAGO_INVALIDO: el pedido ya está pagado, así que la factura va en una sola exhibición (PUE), no en parcialidades (PPD)' using errcode = 'check_violation';
    end if;
    if v_forma is null or v_forma = '99' then
      raise exception 'FORMA_PAGO_REQUERIDA: el pedido ya está pagado; elige cómo pagó el cliente (efectivo, transferencia, tarjeta de crédito o débito, cheque). «99 · Por definir» es solo para lo que no se ha cobrado' using errcode = 'check_violation';
    end if;
    if v_forma <> all (array['01','02','03','04','28']) then
      raise exception 'FORMA_PAGO_INVALIDA: forma de pago % no reconocida (usa 01, 02, 03, 04 o 28)', v_forma using errcode = 'check_violation';
    end if;
    v_metodo := 'PUE';
  else
    -- Sin pagar: no se inventa una forma. Queda por definir (99/PPD) y se fija con el cobro; el timbrado espera el pago.
    if v_forma is not null and v_forma <> '99' then
      raise exception 'PEDIDO_SIN_PAGAR: el pedido aún no está pagado; la forma de pago se define cuando se cobre (queda «99 · Por definir»)' using errcode = 'check_violation';
    end if;
    if v_metodo is not null and v_metodo not in ('PPD', 'PUE') then
      raise exception 'METODO_PAGO_INVALIDO: método de pago % no reconocido', v_metodo using errcode = 'check_violation';
    end if;
    v_forma := null; v_metodo := null;
  end if;

  v_fp := public._w3_fingerprint(d.order_id, v_recv);
  v_ev := jsonb_build_object('motivo', v_motivo,
            'antes', jsonb_build_object('rfc', d.receiver ->> 'rfc', 'regimen', d.receiver ->> 'regimen', 'cp', d.receiver ->> 'cp', 'uso_cfdi', d.receiver ->> 'uso_cfdi',
                                        'forma_pago', d.forma_pago, 'metodo_pago', d.metodo_pago, 'error', d.error_message),
            'despues', jsonb_build_object('rfc', v_recv ->> 'rfc', 'regimen', v_recv ->> 'regimen', 'cp', v_recv ->> 'cp', 'uso_cfdi', v_recv ->> 'uso_cfdi',
                                          'forma_pago', v_forma, 'metodo_pago', v_metodo));

  perform set_config('app.trusted', 'on', true);
  if d.status = 'pendiente' then
    -- Nunca salió al PAC: se corrige en su lugar.
    update public.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp, total = o.total, currency = coalesce(o.currency, 'MXN'),
           forma_pago = v_forma, metodo_pago = v_metodo
     where id = d.id;
    v_id := d.id;
    insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
    values (d.id, 'pendiente', 'pendiente', 'solicitud_corregida',
            coalesce('Corrección antes de timbrar: ' || v_motivo, 'Corrección antes de timbrar'), v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
  else
    -- Falló: la fallida queda como historia (no se reescribe) y nace una solicitud NUEVA pendiente con lo corregido.
    -- Se pidió a tiempo: no se vuelve a cobrar el límite del mes de la venta.
    v_id := p_op_id;
    insert into public.fiscal_documents (id, order_id, kind, status, request_fingerprint, receiver, total, currency, forma_pago, metodo_pago,
                                         actor, actor_role, op_id)
    values (v_id, d.order_id, 'ingreso', 'pendiente', v_fp, v_recv, o.total, coalesce(o.currency, 'MXN'), v_forma, v_metodo,
            auth.uid(), coalesce(v_role, ''), p_op_id);
    insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
    values (v_id, null, 'pendiente', 'solicitud',
            'Corrección de la solicitud que no se timbró (' || d.id || ')' || coalesce(': ' || v_motivo, ''), v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
    insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
    values (d.id, 'fallido', 'fallido', 'corregida', 'Se corrigió y se volvió a solicitar como ' || v_id, v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
  end if;
  perform set_config('app.trusted', v_trusted, true);

  perform public._w3_proyectar(d.order_id);
  perform public._fiscal_audit('Solicitud de CFDI corregida', 'order:' || d.order_id, v_recv);
  begin
    perform public.log_audit('Factura corregida para volver a timbrar', 'order:' || d.order_id,
      jsonb_build_object('doc', v_id, 'anterior', d.id, 'forma_pago', v_forma, 'metodo_pago', v_metodo, 'motivo', v_motivo,
                         'rfc', left(upper(coalesce(v_recv ->> 'rfc', '')), 4) || '***')::text, 'Fiscal');
  exception when others then null;   -- la bitácora general nunca detiene la corrección (la fiscal ya quedó en fiscal_document_events)
  end;

  v_res := jsonb_build_object('status', 'corregida', 'doc_id', v_id, 'anterior', d.id, 'fiscal_status', 'pendiente',
                              'forma_pago', v_forma, 'metodo_pago', v_metodo, 'pagado', v_pagado);
  return public._w3_op_finish(p_op_id, 'cfdi_actualizado', v_req, v_res);
end;
$function$;
revoke all on function public.corregir_solicitud_cfdi(uuid, uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.corregir_solicitud_cfdi(uuid, uuid, jsonb, text, text, text) to authenticated;
