-- VENDEDORES FACTURAN (2 dic 2026, dueño: «los vendedores también deben poder facturar»; decidió: solo lo que ellos
-- vendieron, y también cancelar). Ventas (pos) timbra, concilia y registra el resultado de los pedidos que VE como
-- suyos (_sec_c1_pos_ve_pedido: vendedor del pedido, de la cartera o su venta de caja). La factura global y la
-- configuración fiscal de productos siguen siendo de Dirección y Facturación. Solo funciones; no toca tablas.
create or replace function public._cfdi_vendedor_doc(p_doc uuid) returns boolean
 language sql stable security definer set search_path to 'public'
as $f$ select public.auth_role() = 'pos' and exists (
     select 1 from public.fiscal_documents d where d.id = p_doc and d.order_id is not null and public._sec_c1_pos_ve_pedido(d.order_id)) $f$;
revoke all on function public._cfdi_vendedor_doc(uuid) from public, anon, authenticated;

-- Para las Edges de factura (timbrar, enviar, descargar, cancelar): ¿quien llama puede facturar este documento o pedido?
create or replace function public.cfdi_puedo(p_doc uuid default null, p_order uuid default null) returns boolean
 language sql stable security definer set search_path to 'public'
as $f$ select coalesce(public.auth_role() = any (array['admin','billing']), false)
     or (public.auth_role() = 'pos' and (p_doc is not null or p_order is not null)
         and (p_doc is null or public._cfdi_vendedor_doc(p_doc))
         and (p_order is null or public._sec_c1_pos_ve_pedido(p_order))) $f$;
revoke all on function public.cfdi_puedo(uuid, uuid) from public, anon;
grant execute on function public.cfdi_puedo(uuid, uuid) to authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.reclamar_cfdi(p_op_id uuid, p_doc_id uuid, p_provider_env text, p_claim_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_req jsonb; v_prev jsonb; v_role text := public.auth_role();
  v_st text; v_serie text; v_folio text; v_date text; v_rfc text;
  v_claim uuid := coalesce(p_claim_id, gen_random_uuid());
  v_t jsonb; v_n int;
begin
  if not (v_role = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o el vendedor del pedido inicia un timbrado';
  end if;
  v_req := jsonb_build_object('doc', p_doc_id, 'env', p_provider_env);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_reclamado', v_req);
  if v_prev is not null then return v_prev; end if;

  -- (1) BLOQUEO primero: el perdedor de una carrera aborta sin consumir folio.
  select status into v_st from public.fiscal_documents where id = p_doc_id for update;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;
  if v_st = 'timbrado' then
    raise exception 'CFDI_YA_TIMBRADO: este pedido ya tiene comprobante; no se vuelve a timbrar';
  elsif v_st = 'incierto' then
    raise exception 'CFDI_INCIERTO: no se sabe si el SAT ya timbró este pedido. Dirección debe conciliar; no se asigna otro folio.';
  elsif v_st = 'en_proceso' then
    raise exception 'CFDI_EN_PROCESO: ya hay un timbrado en curso para este pedido';
  elsif v_st <> 'pendiente' then
    raise exception 'FISCAL_ESTADO_NO_RECLAMABLE: no se puede timbrar una intención en estado %', v_st;
  end if;

  -- Emisor: se congela el RFC vigente (lo exige la consulta de estatus del SAT).
  select upper(btrim(coalesce(rfc, ''))) into v_rfc from public.company_settings where id = 'default';
  if coalesce(v_rfc, '') = '' then
    raise exception 'EMISOR_SIN_RFC: captura el RFC fiscal de la empresa en Configuración antes de facturar';
  end if;

  select serie into v_serie from public.fiscal_series where activa and provider = 'facturama' order by serie limit 1;
  if v_serie is null then raise exception 'SERIE_FISCAL_INEXISTENTE: no hay una serie fiscal activa configurada'; end if;

  -- (2) Folio, ya con el bloqueo tomado.
  v_folio := public._w3_asignar_folio('facturama', p_provider_env, v_rfc);

  -- (3) `Date`: se genera UNA vez, en el huso del negocio (es la fecha local del
  --     lugar de expedición), y se guarda como el TEXTO EXACTO que irá al PAC.
  v_date := to_char(now() at time zone 'America/Mazatlan', 'YYYY-MM-DD"T"HH24:MI:SS');

  perform set_config('app.trusted', 'on', true);
  update public.fiscal_documents
     set serie = v_serie, folio = v_folio, provider_date_sent = v_date,
         issuer_rfc = v_rfc, provider_env = p_provider_env
   where id = p_doc_id and status = 'pendiente';
  get diagnostics v_n = row_count;
  perform set_config('app.trusted', v_trusted, true);
  if v_n = 0 then
    raise exception 'CFDI_EN_PROCESO: otra sesión tomó esta intención; no se asigna un segundo folio';
  end if;

  -- (4) Transición. Si la pierde, se ABORTA para revertir la asignación.
  v_t := public._w3_transicion(p_doc => p_doc_id, p_to => 'en_proceso', p_event => 'claim',
           p_from_expected => 'pendiente', p_reason => 'identidad fiscal asignada',
           p_claim => v_claim, p_op => p_op_id);
  if v_t is null then
    raise exception 'CFDI_EN_PROCESO: la intención cambió de estado durante el reclamo';
  end if;

  return public._w3_op_finish(p_op_id, 'cfdi_reclamado', v_req, jsonb_build_object(
    'status', 'applied', 'doc_id', p_doc_id, 'serie', v_serie, 'folio', v_folio,
    'provider_date_sent', v_date, 'issuer_rfc', v_rfc, 'provider_env', p_provider_env,
    'order_number', p_doc_id,            -- OrderNumber = id de la intención: estable por construcción
    'claim_id', v_claim,
    'replay_vence_en', public._w3_replay_vence(v_date)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_resultado_cfdi(p_op_id uuid, p_doc_id uuid, p_claim_id uuid, p_resultado text, p_uuid text DEFAULT NULL::text, p_provider_ref text DEFAULT NULL::text, p_stamped_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_error_code text DEFAULT NULL::text, p_error_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req jsonb; v_prev jsonb; d public.fiscal_documents; v_t jsonb; v_kind text;
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO';
  end if;
  if p_resultado not in ('timbrado','fallido','incierto') then
    raise exception 'RESULTADO_INVALIDO: usa timbrado, fallido o incierto';
  end if;
  v_kind := case p_resultado when 'timbrado' then 'cfdi_timbrado'
                             when 'fallido'  then 'cfdi_fallido'
                             else 'cfdi_incierto' end;
  v_req := jsonb_build_object('doc', p_doc_id, 'claim', p_claim_id, 'resultado', p_resultado,
             'uuid', p_uuid, 'ref', p_provider_ref, 'code', p_error_code);
  v_prev := public._w3_op_begin(p_op_id, v_kind, v_req);
  if v_prev is not null then return v_prev; end if;

  select * into d from public.fiscal_documents where id = p_doc_id for update;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;
  if d.status <> 'en_proceso' then
    raise exception 'FISCAL_SIN_RECLAMO_ACTIVO: el resultado solo se registra sobre una intención en proceso (estado actual: %)', d.status;
  end if;
  if d.claim_id is distinct from p_claim_id then
    raise exception 'FISCAL_RECLAMO_AJENO: este intento no es el dueño del reclamo vigente';
  end if;
  if p_resultado = 'timbrado' and nullif(btrim(coalesce(p_uuid, '')), '') is null then
    raise exception 'FISCAL_TIMBRE_SIN_UUID: no se marca timbrado sin folio fiscal del SAT';
  end if;
  if p_resultado <> 'timbrado' and nullif(btrim(coalesce(p_error_code, '')), '') is null then
    raise exception 'FISCAL_MOTIVO_REQUERIDO: un fallo o una ambigüedad llevan su clasificación';
  end if;

  v_t := public._w3_transicion(p_doc => p_doc_id, p_to => p_resultado,
           p_event => case p_resultado when 'timbrado' then 'timbre'
                                       when 'fallido' then 'fallo' else 'incierto' end,
           p_from_expected => 'en_proceso',
           p_reason => case p_resultado when 'timbrado' then 'comprobante timbrado por el PAC'
                                        when 'fallido'  then 'el PAC rechazó el comprobante sin producir efecto'
                                        else 'resultado desconocido: pudo haber efecto en el PAC' end,
           p_uuid => p_uuid, p_provider_ref => p_provider_ref,
           p_stamped_at => p_stamped_at,
           p_error_code => p_error_code, p_error_message => p_error_message, p_op => p_op_id);
  if v_t is null then raise exception 'FISCAL_SIN_RECLAMO_ACTIVO: la intención cambió de estado'; end if;

  return public._w3_op_finish(p_op_id, v_kind, v_req,
    jsonb_build_object('status', 'applied', 'doc_id', p_doc_id, 'fiscal_status', p_resultado, 'uuid', p_uuid));
end;
$function$;

CREATE OR REPLACE FUNCTION public.identidad_cfdi(p_doc_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.fiscal_documents;
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO: solo Dirección o Facturación';
  end if;
  select * into d from public.fiscal_documents where id = p_doc_id;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;
  return jsonb_build_object(
    'doc_id', d.id, 'status', d.status, 'serie', d.serie, 'folio', d.folio,
    'provider_date_sent', d.provider_date_sent, 'issuer_rfc', d.issuer_rfc,
    'provider_env', d.provider_env, 'order_number', d.id,
    'receiver', d.receiver, 'total', d.total, 'currency', d.currency,
    'uuid', d.uuid, 'provider_ref', d.provider_ref,
    'replay_vence_en', public._w3_replay_vence(d.provider_date_sent),
    'replay_permitido', d.provider_date_sent is not null
                        and public._w3_replay_vence(d.provider_date_sent) > now()
                        and d.status in ('en_proceso','incierto'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_sondeo_cfdi(p_op_id uuid, p_doc_id uuid, p_probe_kind text, p_outcome text, p_candidates integer DEFAULT 0, p_uuid text DEFAULT NULL::text, p_sat_status text DEFAULT NULL::text, p_detail text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req jsonb; v_prev jsonb; v_env text; v_st text;
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO: solo Dirección o Facturación concilia';
  end if;
  v_req := jsonb_build_object('doc', p_doc_id, 'kind', p_probe_kind, 'outcome', p_outcome,
             'candidates', p_candidates, 'uuid', p_uuid);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_conciliado', v_req);
  if v_prev is not null then return v_prev; end if;

  select status, provider_env into v_st, v_env from public.fiscal_documents where id = p_doc_id;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;

  insert into public.fiscal_reconciliations (fiscal_document_id, probe_kind, outcome, candidates,
         uuid_found, sat_status, provider_env, detail, actor, actor_role, op_id)
  values (p_doc_id, p_probe_kind, p_outcome, coalesce(p_candidates, 0),
          nullif(btrim(coalesce(p_uuid, '')), ''), p_sat_status, v_env,
          left(coalesce(p_detail, ''), 500), auth.uid(), coalesce(public.auth_role(), ''), p_op_id);

  return public._w3_op_finish(p_op_id, 'cfdi_conciliado', v_req,
    jsonb_build_object('status', 'applied', 'doc_id', p_doc_id, 'outcome', p_outcome));
end;
$function$;

CREATE OR REPLACE FUNCTION public.adoptar_cfdi(p_op_id uuid, p_doc_id uuid, p_uuid text, p_provider_ref text DEFAULT NULL::text, p_stamped_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_sat_status text DEFAULT NULL::text, p_evidencia text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req jsonb; v_prev jsonb; d public.fiscal_documents; v_t jsonb;
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO';
  end if;
  if nullif(btrim(coalesce(p_uuid, '')), '') is null then
    raise exception 'FISCAL_TIMBRE_SIN_UUID: adoptar exige el folio fiscal encontrado';
  end if;
  if p_sat_status is not null and p_sat_status not in ('Vigente','Cancelado','No encontrado') then
    raise exception 'SAT_STATUS_INVALIDO: usa Vigente, Cancelado o No encontrado';
  end if;
  if p_sat_status = 'No encontrado' then
    raise exception 'SAT_NO_ENCONTRADO: el SAT no reconoce ese folio fiscal; no se adopta';
  end if;
  v_req := jsonb_build_object('doc', p_doc_id, 'uuid', p_uuid, 'ref', p_provider_ref, 'sat', p_sat_status);
  v_prev := public._w3_op_begin(p_op_id, 'cfdi_conciliado', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into d from public.fiscal_documents where id = p_doc_id for update;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;
  if d.status not in ('incierto','en_proceso') then
    raise exception 'FISCAL_ESTADO_NO_ADOPTABLE: solo se adopta sobre una intención en proceso o incierta (estado actual: %)', d.status;
  end if;

  v_t := public._w3_transicion(p_doc => p_doc_id, p_to => 'timbrado', p_event => 'conciliacion',
           p_from_expected => d.status,
           p_reason => 'comprobante encontrado en el proveedor y adoptado',
           p_evidence => jsonb_build_object('sat_status', p_sat_status,
                           'evidencia', left(coalesce(p_evidencia, ''), 300)),
           p_uuid => p_uuid, p_provider_ref => p_provider_ref, p_stamped_at => p_stamped_at,
           p_reconcile_note => 'adoptado por conciliación: ' || coalesce(p_sat_status, 'sin verificación SAT'),
           p_op => p_op_id);
  if v_t is null then raise exception 'FISCAL_ESTADO_NO_ADOPTABLE: la intención cambió de estado'; end if;

  return public._w3_op_finish(p_op_id, 'cfdi_conciliado', v_req,
    jsonb_build_object('status', 'applied', 'doc_id', p_doc_id, 'fiscal_status', 'timbrado', 'uuid', p_uuid));
end;
$function$;
