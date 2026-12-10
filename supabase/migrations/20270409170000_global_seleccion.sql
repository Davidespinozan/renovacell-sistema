-- SELECCIÓN DE LA FACTURA GLOBAL (10 dic 2026, David: «ellos deben decidir cuáles meten a la factura global y
-- seleccionarlas y picarle»). La global ya no junta TODO el mes: lleva solo las ventas que marcan (la Edge cfdi exige la
-- lista). Por eso un mes puede tener VARIAS globales (cada venta sigue entrando a una sola: uq_fgp_pedido).
-- Nada se factura solo: no hay tarea programada.

drop index if exists public.uq_fg_mes_vivo;

create or replace function public.factura_global_preparar(p_anio integer, p_mes integer)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare cs record; env public.fiscal_concepto_envio; v_falta text[] := '{}'; v_pedidos jsonb; v_fin date;
begin
  perform public._pf_autorizar();
  if p_anio is null or p_mes is null or p_mes not between 1 and 12 then raise exception 'PERIODO_INVALIDO' using errcode = 'check_violation'; end if;
  v_fin := (make_date(p_anio, p_mes, 1) + interval '1 month - 1 day')::date;
  select razon_social, rfc, regimen_fiscal, cp into cs from public.company_settings where id = 'default';
  select * into env from public.fiscal_concepto_envio where id = 'envio';
  if public.hoy_local() <= v_fin then v_falta := v_falta || ('El mes todavía no cierra: la global de ' || to_char(make_date(p_anio, p_mes, 1), 'MM/YYYY') || ' se emite a partir del ' || to_char(v_fin + 1, 'DD/MM/YYYY') || ' (hasta ese día los clientes aún pueden pedir su factura).'); end if;
  if nullif(btrim(coalesce(cs.rfc, '')), '') is null or nullif(btrim(coalesce(cs.razon_social, '')), '') is null
     or nullif(btrim(coalesce(cs.regimen_fiscal, '')), '') is null or coalesce(cs.cp, '') !~ '^[0-9]{5}$' then
    v_falta := v_falta || 'Faltan datos fiscales del emisor (Configuración): RFC, razón social, régimen o CP.'::text; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', o.id, 'folio', o.external_ref, 'total', o.total, 'shipping_cost', coalesce(o.shipping_cost, 0),
           'lineas', (select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', i.qty, 'unit_price', i.unit_price,
                        'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
                        'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by i.created_at, i.id), '[]'::jsonb)
                        from public.order_items i join public.products p on p.id = i.product_id left join public.product_fiscal f on f.product_id = i.product_id
                       where i.order_id = o.id and i.unit_price is not null),
           'cobros', (select coalesce(jsonb_agg(jsonb_build_object('method', m, 'amount', a) order by a desc), '[]'::jsonb)
                        from (select e.method m, sum(case when e.direction = 'in' then e.amount else -e.amount end) a
                                from public.payment_entries e where e.order_id = o.id and e.refund_id is null group by e.method) t where a > 0)
         ) order by o.created_at), '[]'::jsonb)
    into v_pedidos
    from public.orders o where o.id in (select public._fg_elegibles(p_anio, p_mes));

  return jsonb_build_object('anio', p_anio, 'mes', p_mes, 'periodo_fin', v_fin,
    'emisor', jsonb_build_object('rfc', upper(btrim(coalesce(cs.rfc, ''))), 'razon_social', cs.razon_social, 'regimen_fiscal', cs.regimen_fiscal, 'cp', cs.cp),
    'envio', case when env.id is not null then jsonb_build_object('clave_prod_serv', env.clave_prod_serv, 'clave_unidad', env.clave_unidad, 'objeto_imp', env.objeto_imp,
               'tratamiento_iva', env.tratamiento_iva, 'iva_tasa', env.iva_tasa, 'descripcion_fiscal', env.descripcion_fiscal, 'validado', env.validado) end,
    'pedidos', v_pedidos, 'faltantes', to_jsonb(v_falta),
    'globales', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'anio', g.anio, 'mes', g.mes, 'status', g.status, 'serie', g.serie, 'folio', g.folio,
                   'uuid', g.uuid, 'pedidos', g.pedidos, 'total', g.total, 'provider_env', g.provider_env, 'error_message', g.error_message, 'created_at', g.created_at) order by g.created_at desc), '[]'::jsonb)
                   from public.fiscal_globales g));
end;
$function$;

create or replace function public.factura_global_reclamar(p_anio integer, p_mes integer, p_provider_env text, p_pedidos uuid[], p_subtotal numeric, p_iva numeric, p_total numeric, p_forma_pago text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_id uuid := gen_random_uuid(); v_claim uuid := gen_random_uuid(); v_serie text; v_folio text; v_date text; v_rfc text; v_n int; v_suma numeric;
begin
  perform public._pf_autorizar();
  if p_provider_env not in ('sandbox', 'produccion') then raise exception 'ENTORNO_FISCAL_INVALIDO'; end if;
  if public.hoy_local() <= (make_date(p_anio, p_mes, 1) + interval '1 month - 1 day')::date then raise exception 'GLOBAL_MES_ABIERTO: el mes todavía no cierra'; end if;
  perform pg_advisory_xact_lock(hashtext('factura_global:' || p_anio || '-' || p_mes));
  if coalesce(array_length(p_pedidos, 1), 0) = 0 then raise exception 'GLOBAL_SIN_VENTAS: no hay ventas para la factura global'; end if;
  -- Solo ventas elegibles HOY (las que marcaron): si alguna cambió entre la vista previa y el reclamo, no se timbra.
  if exists (select unnest(p_pedidos) except select public._fg_elegibles(p_anio, p_mes)) then
    raise exception 'GLOBAL_CAMBIO: alguna venta ya no es elegible (se facturó, se canceló o cambió); vuelve a revisar'; end if;
  select sum(o.total) into v_suma from public.orders o where o.id = any (p_pedidos);
  if abs(v_suma - p_total) > 0.02 then raise exception 'GLOBAL_TOTAL: los conceptos (%) no cuadran con las ventas (%)', p_total, v_suma; end if;

  select upper(btrim(coalesce(rfc, ''))) into v_rfc from public.company_settings where id = 'default';
  if coalesce(v_rfc, '') = '' then raise exception 'EMISOR_SIN_RFC'; end if;
  select serie into v_serie from public.fiscal_series where activa and provider = 'facturama' order by serie limit 1;
  if v_serie is null then raise exception 'SERIE_FISCAL_INEXISTENTE'; end if;
  v_folio := public._w3_asignar_folio('facturama', p_provider_env, v_rfc);
  v_date := to_char(now() at time zone 'America/Mazatlan', 'YYYY-MM-DD"T"HH24:MI:SS');

  insert into public.fiscal_globales (id, anio, mes, status, serie, folio, provider_date_sent, issuer_rfc, provider_env, claim_id, claimed_by, pedidos, subtotal, iva, total, forma_pago)
  values (v_id, p_anio, p_mes, 'en_proceso', v_serie, v_folio, v_date, v_rfc, p_provider_env, v_claim, auth.uid(), array_length(p_pedidos, 1), p_subtotal, p_iva, p_total, p_forma_pago);
  insert into public.fiscal_global_pedidos (global_id, order_id, total) select v_id, o.id, o.total from public.orders o where o.id = any (p_pedidos);
  get diagnostics v_n = row_count;
  if v_n <> array_length(p_pedidos, 1) then raise exception 'GLOBAL_CAMBIO: no se pudieron congelar todas las ventas'; end if;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload, created_at)
  values (auth.uid(), 'Factura global', 'app', v_serie || '-' || v_folio, jsonb_build_object('area', 'Facturación', 'detail', format('Global %s/%s: %s ventas, total %s', lpad(p_mes::text, 2, '0'), p_anio, v_n, p_total)), now());
  return jsonb_build_object('id', v_id, 'serie', v_serie, 'folio', v_folio, 'provider_date_sent', v_date, 'order_number', 'G-' || v_id::text, 'claim_id', v_claim, 'issuer_rfc', v_rfc);
end;
$function$;
