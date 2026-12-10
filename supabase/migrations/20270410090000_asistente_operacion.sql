-- ============================================================================
-- ASISTENTE DEL EQUIPO · FASE 1: LA OPERACIÓN EN VIVO (10 dic 2026, dueño: que el robotsito conteste con los datos de hoy
-- «¿cuánto hay de X?», «¿qué falta por surtir?», «¿qué falta por facturar?», «¿quién nos debe?»).
-- Sigue siendo SOLO CONSULTA: el Edge `asistente-equipo` llama estas funciones con el JWT de quien pregunta.
--   · ia_eq_existencias(texto): productos por nombre o SKU (máx. 10) con su existencia, número de lotes, próxima caducidad,
--     lotes que caducan en 90 días o menos, si se vende sobre pedido y si está activo. Dirección, Ventas, Almacén y Empaque.
--     Nunca devuelve el costo. Los ultrafiltrados se guardan por MEDIA caja: la existencia sale en CAJAS (igual que la UI,
--     lib/cajas.ts). La caducidad marcador 2099-12-31 (inventario inicial «POR CAPTURAR») cuenta como «por capturar».
--   · ia_eq_operacion(tema): {tema, total, casos[≤25]} con folio, cliente, fecha, monto (solo si se puede ver) y un detalle.
--       por_surtir .. liberado (pedido_liberado_para_surtir, la misma regla que surtir_pedido) y aún sin empacar/enviar/
--                     entregar/cancelar; fuera las salidas programadas para después de mañana (= seguimiento.ts isSurtible).
--       por_enviar .. preparados (status 'packed') que aún no salen (= «Preparados por enviar» de Almacén).
--       por_facturar  pagado (v_order_money.estado_pago) y enviado (shipped/delivered/fulfilled), sin CFDI
--                     (invoice_meta.status emitida|timbrada = tieneCfdi), total > 0 y levantado en el MES de negocio en
--                     curso (= Bandeja porFacturar). Primero los que pidieron factura.
--       por_cobrar .. saldo > 0 del libro (v_order_money), ni cancelado ni borrador, fuera mostrador salvo crédito
--                     (= kpi_por_cobrar). Con crédito: vencimiento y si ya venció; primero los vencidos.
--       por_validar . pagos declarados por validar (payment_claims 'reportado') de pedidos no cancelados. Solo Dirección.
--     monto = total del pedido; en por_cobrar además `saldo` (lo que falta). Montos solo para Dirección y Ventas.
--     Alcance: Dirección todo. Ventas: solo pedidos de su cartera (_c360_actor) o que ella capturó (placed_by_id).
--     Almacén, Empaque y Chofer: solo por_surtir y por_enviar, sin montos.
-- Solo crea dos funciones (sin tablas, columnas ni índices).
-- Rollback: drop function public.ia_eq_existencias(text); drop function public.ia_eq_operacion(text);
--   La existencia suma todos los lotes con piezas (incluidos los caducados, que se reportan aparte en existencia_caducada).
-- ============================================================================
do $pre$ begin
  if to_regprocedure('public.ia_eq_operacion(text)') is not null then raise exception 'ASISTENTE-OPERACION: ya aplicada'; end if;
  if to_regprocedure('public.ia_eq_pedido(text)') is null then raise exception 'ASISTENTE-OPERACION: falta el asistente del equipo (20270402120000)'; end if;
  if to_regprocedure('public._c360_actor(uuid)') is null or to_regprocedure('public.pedido_liberado_para_surtir(uuid)') is null
     or to_regprocedure('public.hoy_local()') is null or to_regprocedure('public._kpi_inicio(date)') is null then
    raise exception 'ASISTENTE-OPERACION: faltan funciones base (_c360_actor, pedido_liberado_para_surtir, hoy_local, _kpi_inicio)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'v_order_money' and column_name = 'estado_pago')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'v_order_money' and column_name = 'due_date') then
    raise exception 'ASISTENTE-OPERACION: v_order_money cambió'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'sobre_pedido') then
    raise exception 'ASISTENTE-OPERACION: falta products.sobre_pedido'; end if;
end $pre$;

create function public.ia_eq_existencias(p_texto text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_rol text := public.auth_role(); v_t text := btrim(coalesce(p_texto, '')); v_hoy date := public.hoy_local(); r jsonb;
begin
  if auth.uid() is null or v_rol is null or v_rol not in ('admin', 'pos', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO: el inventario lo consultan Dirección, Ventas y Almacén' using errcode = 'insufficient_privilege'; end if;
  if char_length(v_t) < 2 then raise exception 'BUSQUEDA_CORTA: escribe al menos 2 letras del producto o su clave' using errcode = 'check_violation'; end if;
  v_t := replace(replace(replace(left(v_t, 80), '\', '\\'), '%', '\%'), '_', '\_');
  with prods as (
    select p.id, p.sku, p.name, p.unit, p.active, p.sobre_pedido, (p.unit ~* '^media caja') as media
      from public.products p
     where p.name ilike '%' || v_t || '%' or p.sku ilike '%' || v_t || '%'
     order by p.active desc, (p.sku ilike v_t) desc, (p.name ilike v_t || '%') desc, p.name
     limit 10
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'producto', x.name, 'clave', x.sku, 'activo', coalesce(x.active, true), 'sobre_pedido', x.sobre_pedido,
      'unidad', case when x.media then 'cajas (se vende por media caja)' else x.unit end,
      'existencia', case when x.media then round(l.piezas / 2.0, 1) else l.piezas end,
      'existencia_caducada', case when x.media then round(l.caducada / 2.0, 1) else l.caducada end,
      'lotes', l.lotes,
      'proxima_caducidad', to_char(l.proxima, 'DD/MM/YYYY'),
      'lotes_caducidad_por_capturar', l.por_capturar,
      'lotes_caducados', l.caducados,
      'lotes_caducan_90_dias', l.prox90
    ) order by x.active desc nulls last, x.name), '[]'::jsonb) into r
    from prods x
    cross join lateral (
      select coalesce(sum(lo.quantity), 0) as piezas, coalesce(sum(lo.quantity) filter (where lo.expiry_date < v_hoy), 0) as caducada, count(*)::int as lotes,
             min(lo.expiry_date) filter (where lo.expiry_date < date '2099-12-31' and lo.expiry_date >= v_hoy) as proxima,
             count(*) filter (where lo.expiry_date >= date '2099-12-31')::int as por_capturar,
             count(*) filter (where lo.expiry_date < v_hoy)::int as caducados,
             coalesce(jsonb_agg(jsonb_build_object('lote', lo.lot_code, 'caduca', to_char(lo.expiry_date, 'DD/MM/YYYY'),
                        'cantidad', case when x.media then round(lo.quantity / 2.0, 1) else lo.quantity end) order by lo.expiry_date)
                      filter (where lo.expiry_date >= v_hoy and lo.expiry_date <= v_hoy + 90), '[]'::jsonb) as prox90
        from public.lots lo
       where lo.product_id = x.id and lo.quantity > 0
    ) l;
  return r;
end;
$function$;

create function public.ia_eq_operacion(p_tema text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid(); v_rol text := public.auth_role(); v_tema text := lower(btrim(coalesce(p_tema, '')));
  v_hoy date := public.hoy_local(); v_mes timestamptz; v_total int; v_casos jsonb;
begin
  if v_uid is null or v_rol is null or v_rol not in ('admin', 'pos', 'warehouse', 'packing', 'driver') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_tema not in ('por_surtir', 'por_enviar', 'por_facturar', 'por_cobrar', 'por_validar') then
    raise exception 'TEMA_INVALIDO: usa por_surtir, por_enviar, por_facturar, por_cobrar o por_validar' using errcode = 'invalid_parameter_value'; end if;
  if v_rol in ('warehouse', 'packing', 'driver') and v_tema not in ('por_surtir', 'por_enviar') then
    raise exception 'NO_AUTORIZADO: tu rol solo consulta lo que falta por preparar y por enviar' using errcode = 'insufficient_privilege'; end if;
  if v_tema = 'por_validar' and v_rol <> 'admin' then
    raise exception 'NO_AUTORIZADO: los pagos por validar los ve Dirección' using errcode = 'insufficient_privilege'; end if;
  v_mes := public._kpi_inicio(date_trunc('month', v_hoy)::date);

  with base as (
    select o.id, o.external_ref, o.created_at, o.total, o.status, o.invoice_requested, o.shipping_meta,
           coalesce(nullif(btrim(o.shipping_meta -> 'customer' ->> 'name'), ''), cu.full_name, 'Cliente') as cliente,
           m.saldo, m.estado_pago, m.credito_autorizado, m.due_date, m.vencido,
           (select c.declared_at from public.payment_claims c where c.order_id = o.id and c.status = 'reportado' order by c.declared_at desc limit 1) as declarado_at,
           (select jsonb_build_object('metodo', c.method, 'monto', c.amount_declared, 'referencia', left(c.reference, 40))
              from public.payment_claims c where c.order_id = o.id and c.status = 'reportado' order by c.declared_at desc limit 1) as declarado
      from public.orders o
      left join public.customers cu on cu.id = o.customer_id
      left join public.v_order_money m on m.order_id = o.id
     where o.status is not null
       -- alcance: Ventas solo lo suyo (cartera o capturado por ella); el resto de roles ya se filtró por tema
       and (v_rol <> 'pos' or (o.customer_id is not null and public._c360_actor(o.customer_id) is not null)
            or o.shipping_meta ->> 'placed_by_id' = v_uid::text)
       and case v_tema
         when 'por_surtir' then o.status not in ('packed', 'shipped', 'delivered', 'fulfilled', 'cancelled')
                                and public.pedido_liberado_para_surtir(o.id)
                                and not (coalesce(o.shipping_meta -> 'entrega' -> 'programada', 'false'::jsonb) = 'true'::jsonb
                                         and coalesce(o.shipping_meta -> 'entrega' ->> 'salida', '') > to_char(v_hoy + 1, 'YYYY-MM-DD'))
         when 'por_enviar' then o.status = 'packed'
         when 'por_facturar' then m.estado_pago = 'paid' and o.status in ('shipped', 'delivered', 'fulfilled')
                                  and coalesce(o.invoice_meta ->> 'status', '') not in ('emitida', 'timbrada')
                                  and coalesce(o.total, 0) > 0 and o.created_at >= v_mes
         when 'por_cobrar' then m.saldo > 0.0001 and o.status not in ('cancelled', 'draft')
                                and (coalesce(o.external_ref, '') not like 'POS%' or m.credito_autorizado)
         when 'por_validar' then o.status <> 'cancelled'
                                 and exists (select 1 from public.payment_claims c where c.order_id = o.id and c.status = 'reportado')
         else false end
  ),
  orden as (
    select b.*, row_number() over (order by
             case v_tema when 'por_facturar' then (case when b.invoice_requested then 0 else 1 end)
                         when 'por_cobrar' then (case when b.vencido then 0 when b.credito_autorizado then 1 else 2 end) else 0 end,
             case when v_tema = 'por_cobrar' then b.due_date end nulls last,
             case when v_tema = 'por_validar' then b.declarado_at end desc nulls last,
             b.created_at) as n,
           count(*) over () as n_total
      from base b
  )
  select coalesce(max(x.n_total), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
           'folio', x.external_ref,
           'cliente', x.cliente,
           'fecha', to_char(x.created_at at time zone 'America/Mazatlan', 'DD/MM/YYYY'),
           'monto', case when v_rol in ('admin', 'pos') then coalesce(x.total, 0) end,
           'saldo', case when v_tema = 'por_cobrar' and v_rol in ('admin', 'pos') then round(x.saldo, 2) end,
           'detalle', case v_tema
             when 'por_surtir' then concat_ws(' · ', nullif(x.shipping_meta -> 'entrega' ->> 'texto', ''),
                                     case when x.shipping_meta -> 'entrega' ->> 'salida' ~ '^\d{4}-\d{2}-\d{2}' then 'sale el ' || to_char(left(x.shipping_meta -> 'entrega' ->> 'salida', 10)::date, 'DD/MM') end,
                                     case when x.shipping_meta ? 'complemento_de' then 'complemento de ' || coalesce(x.shipping_meta ->> 'complemento_folio', 'otro pedido') end)
             when 'por_enviar' then coalesce(nullif(x.shipping_meta -> 'entrega' ->> 'texto', ''), 'preparado, falta que salga')
             when 'por_facturar' then case when x.invoice_requested then 'pidió factura' else 'no la pidió (público en general o global)' end
                                      || ' · ' || x.status
             when 'por_cobrar' then case when x.vencido then 'crédito VENCIDO el ' || to_char(x.due_date, 'DD/MM/YYYY')
                                         when x.credito_autorizado then 'crédito, vence el ' || to_char(x.due_date, 'DD/MM/YYYY')
                                         else case x.estado_pago when 'parcial' then 'pago parcial' else 'sin pago' end end
             when 'por_validar' then 'declaró ' || coalesce(x.declarado ->> 'metodo', 'pago') || ' por ' || coalesce(x.declarado ->> 'monto', '?')
                                     || ' el ' || to_char(x.declarado_at at time zone 'America/Mazatlan', 'DD/MM HH24:MI')
                                     || coalesce(' · ref. ' || nullif(x.declarado ->> 'referencia', ''), '')
           end
         ) order by x.n) filter (where x.n <= 25), '[]'::jsonb)
    into v_total, v_casos
    from orden x;

  return jsonb_build_object('tema', v_tema, 'total', v_total, 'casos', v_casos,
    'nota', case when v_rol = 'pos' then 'Solo tus pedidos (tu cartera o los que tú capturaste).' end);
end;
$function$;

revoke all on function public.ia_eq_existencias(text) from public, anon;
revoke all on function public.ia_eq_operacion(text) from public, anon;
grant execute on function public.ia_eq_existencias(text) to authenticated;
grant execute on function public.ia_eq_operacion(text) to authenticated;
comment on function public.ia_eq_existencias(text) is 'Asistente del equipo: existencia, lotes y caducidades por producto (sin costo). Dirección, Ventas, Almacén y Empaque.';
comment on function public.ia_eq_operacion(text) is 'Asistente del equipo: pendientes vivos por tema (por_surtir, por_enviar, por_facturar, por_cobrar, por_validar) según el rol.';
