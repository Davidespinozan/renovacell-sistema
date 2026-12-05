-- CORREGIR FACTURA: VENDEDORES Y PARTES (4 dic 2026, campo: Ale —Ventas— «no pude timbrar» la de Ethel (POS-3VTQNUSA) y
-- no puede cambiar a transferencia una de las facturas en partes de S786580; Dirección sí pudo).
--
-- Causa de «no pude timbrar» (Ventas, factura completa Y partes): cfdi_preparar llama a pedido_fiscalmente_listo(), que
-- empieza con _pf_autorizar() (solo Dirección/Facturación). Para un vendedor la vista previa de la Edge `cfdi` truena →
-- 409 «No se pudo leer la solicitud de factura» → nunca aparece «Timbrar factura». 20270408550000 (vendedores facturan)
-- abrió cfdi_preparar a Ventas pero no esta consulta interna.
--
--   · pedido_fiscalmente_listo: también el vendedor del pedido (_sec_c1_pos_ve_pedido), igual que el resto del timbrado.
--   · corregir_solicitud_cfdi / solicitud_cfdi_para_corregir: también Ventas sobre SUS pedidos (_cfdi_vendedor_doc), con
--     las mismas validaciones; el rol queda en la bitácora (actor_role).
--   · FACTURAS EN PARTES: una parte sin timbrar se corrige (datos fiscales y forma de pago 01/02/03/04/28, PUE: las partes
--     son solo de pedidos pagados). Pendiente → en su lugar; fallida → parte NUEVA pendiente con el MISMO número, renglones,
--     total y envío (la fallida queda como historia). La forma de la parte vive en UN solo lugar: parte->>'forma_pago' (la
--     que ya lee la Edge); la columna forma_pago queda para la factura completa.
--   · partes_fiscales_pedido: muestra también la parte que falló y todavía se puede corregir (no reemplazada al volver a
--     dividir, sin otra más nueva con su número y cuyo importe cabe en lo que falta por facturar).
-- Solo funciones (sin ALTER). No modifica 20270408810000 ni 20270408820000 (ya aplicadas): las reemplaza aquí.

CREATE OR REPLACE FUNCTION public.pedido_fiscalmente_listo(p_order uuid)
 RETURNS TABLE(product_id uuid, sku text, nombre text, faltantes text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- VENDEDORES FACTURAN: el vendedor del pedido también (lo necesita cfdi_preparar para su vista previa de timbrado).
  if not (public.auth_role() = 'pos' and public._sec_c1_pos_ve_pedido(p_order)) then
    perform public._pf_autorizar();
  end if;
  return query
  select p.id, p.sku, p.name,
         case when pf.product_id is null then array['configuración fiscal sin iniciar']
              else public._pf_faltantes(p.id) end
    from public.order_items oi
    join public.products p on p.id = oi.product_id
    left join public.product_fiscal pf on pf.product_id = p.id
   where oi.order_id = p_order
     and coalesce(pf.validado, false) = false
   group by p.id, p.sku, p.name, pf.product_id
   order by p.name;
end;
$function$;

-- ¿Esta parte fallida todavía se puede corregir? (no descartada al volver a dividir, sin otra más nueva con su número,
-- y su importe cabe en lo que las partes vivas dejan sin facturar).
create or replace function public._cfdi_parte_corregible(p_doc uuid) returns boolean
  language sql stable security definer set search_path to 'public' as $function$
  select f.status = 'fallido' and f.parte is not null and coalesce(f.error_code, '') <> 'descartada'
     and not exists (select 1 from public.fiscal_documents g where g.order_id = f.order_id and g.kind = f.kind and g.id <> f.id
                       and g.parte is not null and (g.parte ->> 'n') = (f.parte ->> 'n')
                       and (g.created_at > f.created_at or g.status in ('pendiente','en_proceso','timbrado','incierto')))
     and not exists (select 1 from public.fiscal_documents g where g.order_id = f.order_id and g.kind = f.kind and g.parte is null
                       and g.status in ('pendiente','en_proceso','timbrado','incierto'))
     and coalesce((select sum((g.parte ->> 'total')::numeric) from public.fiscal_documents g where g.order_id = f.order_id and g.kind = f.kind
                     and g.parte is not null and g.status in ('pendiente','en_proceso','timbrado','incierto')), 0)
         + (f.parte ->> 'total')::numeric <= (select o.total from public.orders o where o.id = f.order_id) + 0.01
    from public.fiscal_documents f where f.id = p_doc;
$function$;
revoke all on function public._cfdi_parte_corregible(uuid) from public, anon, authenticated;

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
           'error', f.error_message, 'error_code', f.error_code,
           -- CORREGIR: la parte que falló y todavía se puede corregir se ve (con su motivo); la que no, sigue oculta.
           'corregible', f.status = 'pendiente' or (f.status = 'fallido' and public._cfdi_parte_corregible(f.id)))
           order by (f.parte ->> 'n')::int, f.created_at)
    from public.fiscal_documents f where f.order_id = p_order and f.kind = 'ingreso' and f.parte is not null
      and (f.status <> 'fallido' or public._cfdi_parte_corregible(f.id))), '[]'::jsonb);
end;
$function$;
revoke all on function public.partes_fiscales_pedido(uuid) from public, anon;
grant execute on function public.partes_fiscales_pedido(uuid) to authenticated, service_role;

-- Lo que la ventana «Corregir y volver a timbrar» necesita leer. Dirección/Facturación, o Ventas sobre SUS pedidos.
create or replace function public.solicitud_cfdi_para_corregir(p_doc uuid) returns jsonb
  language plpgsql stable security definer set search_path to 'public' as $function$
declare d public.fiscal_documents; o record;
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc)) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o el vendedor del pedido corrige una solicitud de factura' using errcode = 'insufficient_privilege';
  end if;
  select * into d from public.fiscal_documents where id = p_doc;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE: esa solicitud de factura no existe' using errcode = 'check_violation'; end if;
  select x.id, x.external_ref, x.payment_status, x.total, x.status into o from public.orders x where x.id = d.order_id;
  return jsonb_build_object(
    'doc_id', d.id, 'order_id', d.order_id, 'status', d.status, 'en_partes', d.parte is not null,
    'parte', case when d.parte is null then null else jsonb_build_object('n', (d.parte ->> 'n')::int, 'total', (d.parte ->> 'total')::numeric,
               'envio', coalesce((d.parte ->> 'envio')::numeric, 0), 'forma_pago', d.parte ->> 'forma_pago') end,
    'receiver', d.receiver,
    -- Una sola fuente por tipo: la parte guarda su forma en parte->>'forma_pago'; la factura completa, en la columna.
    'forma_pago', case when d.parte is null then d.forma_pago else d.parte ->> 'forma_pago' end,
    'metodo_pago', case when d.parte is null then d.metodo_pago else 'PUE' end,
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
  v_parte jsonb; v_n text; v_errs text[];
begin
  if p_doc_id is null then raise exception 'SOLICITUD_REQUERIDA: indica qué solicitud de factura se corrige'; end if;
  v_req := jsonb_build_object('corregir', p_doc_id, 'receiver', case when p_receiver is null then null else public._fiscal_clean(p_receiver) end,
                              'forma_pago', p_forma_pago, 'metodo_pago', p_metodo_pago, 'motivo', v_motivo);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_actualizado', v_req);
  if v_prev is not null then return v_prev; end if;

  -- Dirección/Facturación, o Ventas sobre los pedidos que vendió (VENDEDORES FACTURAN, 20270408550000).
  if not (v_role = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o el vendedor del pedido corrige una solicitud de factura' using errcode = 'insufficient_privilege';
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
  if d.kind <> 'ingreso' then raise exception 'ESTADO_INVALIDO: solo se corrigen facturas de ingreso' using errcode = 'check_violation'; end if;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: un pedido cancelado no se factura' using errcode = 'check_violation'; end if;
  if public._pedido_en_global(d.order_id) then
    raise exception 'FACTURA_EN_GLOBAL: esta venta ya está en la factura global del mes a público en general' using errcode = 'check_violation';
  end if;

  -- Datos fiscales: los que se capturan aquí (o, si no se mandan, los de la solicitud).
  v_recv := public._fiscal_clean(coalesce(p_receiver, d.receiver));
  v_err := public._fiscal_error(v_recv);
  if v_err is not null then
    raise exception 'DATOS_FISCALES_INVALIDOS: %', v_err using errcode = 'check_violation';
  end if;

  v_pagado := o.payment_status = 'paid';
  v_forma := nullif(btrim(coalesce(p_forma_pago, '')), '');
  v_metodo := upper(nullif(btrim(coalesce(p_metodo_pago, '')), ''));

  -- ── FACTURA EN PARTES ──────────────────────────────────────────────────────────────────────
  if d.parte is not null then
    v_n := d.parte ->> 'n';
    if d.status = 'fallido' and coalesce(d.error_code, '') = 'descartada' then
      raise exception 'PARTE_REEMPLAZADA: esa parte se reemplazó al volver a dividir la factura; corrige la que la sustituyó' using errcode = 'check_violation';
    end if;
    if d.status = 'fallido' and exists (select 1 from public.fiscal_documents g where g.order_id = d.order_id and g.kind = d.kind and g.id <> d.id
                 and g.parte is not null and (g.parte ->> 'n') = v_n and (g.created_at > d.created_at or g.status in ('pendiente','en_proceso','timbrado','incierto'))) then
      raise exception 'YA_CORREGIDA: esa parte ya se volvió a solicitar; corrige la más reciente (factura %)', v_n using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.fiscal_documents g where g.order_id = d.order_id and g.kind = d.kind and g.parte is null
                 and g.status in ('pendiente','en_proceso','timbrado','incierto')) then
      raise exception 'YA_HAY_OTRA_FACTURA: este pedido tiene una factura completa viva; no se mezcla con partes' using errcode = 'check_violation';
    end if;
    -- Las partes son solo de pedidos pagados → de contado (PUE) con la forma real.
    if not v_pagado then
      raise exception 'PEDIDO_SIN_PAGAR: las facturas en partes son de pedidos pagados; el pedido ya no está pagado' using errcode = 'check_violation';
    end if;
    if v_metodo is not null and v_metodo <> 'PUE' then
      raise exception 'METODO_PAGO_INVALIDO: el pedido ya está pagado, así que la factura va en una sola exhibición (PUE), no en parcialidades (PPD)' using errcode = 'check_violation';
    end if;
    if v_forma is null or v_forma = '99' then
      raise exception 'FORMA_PAGO_REQUERIDA: elige cómo pagó el cliente esta parte (efectivo, transferencia, tarjeta de crédito o débito, cheque). «99 · Por definir» es solo para lo que no se ha cobrado' using errcode = 'check_violation';
    end if;
    if v_forma <> all (array['01','02','03','04','28']) then
      raise exception 'FORMA_PAGO_INVALIDA: forma de pago % no reconocida (usa 01, 02, 03, 04 o 28)', v_forma using errcode = 'check_violation';
    end if;

    -- Una sola fuente de la forma de la parte: parte->>'forma_pago' (la que usan cfdi_preparar y la Edge).
    v_parte := jsonb_set(d.parte, '{forma_pago}', to_jsonb(v_forma), true);
    v_fp := public._w3_fingerprint(d.order_id, v_recv) || ':p' || v_n;
    v_ev := jsonb_build_object('motivo', v_motivo, 'parte', v_n::int,
              'antes', jsonb_build_object('rfc', d.receiver ->> 'rfc', 'regimen', d.receiver ->> 'regimen', 'cp', d.receiver ->> 'cp', 'uso_cfdi', d.receiver ->> 'uso_cfdi',
                                          'forma_pago', d.parte ->> 'forma_pago', 'error', d.error_message),
              'despues', jsonb_build_object('rfc', v_recv ->> 'rfc', 'regimen', v_recv ->> 'regimen', 'cp', v_recv ->> 'cp', 'uso_cfdi', v_recv ->> 'uso_cfdi',
                                            'forma_pago', v_forma, 'metodo_pago', 'PUE'));
    perform set_config('app.trusted', 'on', true);
    if d.status = 'pendiente' then
      update public.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp, parte = v_parte where id = d.id;
      v_id := d.id;
      insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
      values (d.id, 'pendiente', 'pendiente', 'solicitud_corregida',
              'Corrección de la parte ' || v_n || ' antes de timbrar' || coalesce(': ' || v_motivo, ''), v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
    else
      -- Falló: la fallida queda como historia; nace la MISMA parte (número, renglones, total, envío) pendiente.
      v_id := p_op_id;
      insert into public.fiscal_documents (id, order_id, kind, status, request_fingerprint, receiver, total, currency, actor, actor_role, op_id, parte)
      values (v_id, d.order_id, 'ingreso', 'pendiente', v_fp, v_recv, d.total, coalesce(d.currency, 'MXN'), auth.uid(), coalesce(v_role, ''), p_op_id, v_parte);
      insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
      values (v_id, null, 'pendiente', 'solicitud',
              'Corrección de la parte ' || v_n || ' que no se timbró (' || d.id || ')' || coalesce(': ' || v_motivo, ''), v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
      insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
      values (d.id, 'fallido', 'fallido', 'corregida', 'Se corrigió y se volvió a solicitar como ' || v_id, v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
    end if;
    perform set_config('app.trusted', v_trusted, true);

    -- Las partes vivas siguen cubriendo exactamente la venta (ni un peso dos veces).
    v_errs := public._cfdi_partes_errores(d.order_id);
    if coalesce(array_length(v_errs, 1), 0) > 0 then
      raise exception 'PARTES_NO_CUADRAN: % Usa «Facturar lo que falta» o vuelve a dividir.', array_to_string(v_errs, ' ') using errcode = 'check_violation';
    end if;
    v_metodo := 'PUE';
  else
  -- ── FACTURA COMPLETA (igual que 20270408820000) ─────────────────────────────────────────────
    if exists (select 1 from public.fiscal_documents f where f.order_id = d.order_id and f.kind = 'ingreso' and f.id <> d.id
                 and f.status in ('pendiente','en_proceso','timbrado','incierto')) then
      raise exception 'YA_HAY_OTRA_FACTURA: este pedido ya tiene otra factura viva (solicitada, timbrando o timbrada); revísala antes de corregir esta' using errcode = 'check_violation';
    end if;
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
      update public.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp, total = o.total, currency = coalesce(o.currency, 'MXN'),
             forma_pago = v_forma, metodo_pago = v_metodo
       where id = d.id;
      v_id := d.id;
      insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
      values (d.id, 'pendiente', 'pendiente', 'solicitud_corregida',
              coalesce('Corrección antes de timbrar: ' || v_motivo, 'Corrección antes de timbrar'), v_ev, auth.uid(), coalesce(v_role, ''), p_op_id);
    else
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
  end if;

  perform public._w3_proyectar(d.order_id);
  perform public._fiscal_audit('Solicitud de CFDI corregida', 'order:' || d.order_id, v_recv);
  begin
    perform public.log_audit('Factura corregida para volver a timbrar', 'order:' || d.order_id,
      jsonb_build_object('doc', v_id, 'anterior', d.id, 'parte', d.parte ->> 'n', 'forma_pago', v_forma, 'metodo_pago', v_metodo, 'motivo', v_motivo,
                         'rol', coalesce(v_role, ''), 'rfc', left(upper(coalesce(v_recv ->> 'rfc', '')), 4) || '***')::text, 'Fiscal');
  exception when others then null;   -- la bitácora general nunca detiene la corrección (la fiscal ya quedó en fiscal_document_events)
  end;

  v_res := jsonb_build_object('status', 'corregida', 'doc_id', v_id, 'anterior', d.id, 'fiscal_status', 'pendiente',
                              'parte', (d.parte ->> 'n')::int, 'forma_pago', v_forma, 'metodo_pago', v_metodo, 'pagado', v_pagado);
  return public._w3_op_finish(p_op_id, 'cfdi_actualizado', v_req, v_res);
end;
$function$;
revoke all on function public.corregir_solicitud_cfdi(uuid, uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.corregir_solicitud_cfdi(uuid, uuid, jsonb, text, text, text) to authenticated;
