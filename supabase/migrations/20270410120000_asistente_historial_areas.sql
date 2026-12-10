-- ============================================================================
-- ASISTENTE DEL EQUIPO · FASE 4: HISTORIA Y ÁREAS (10 dic 2026, dueño: que el robotsito conteste «¿quién hizo…?»,
-- «¿cuándo…?», «¿por qué está así?» y cómo van compras, custodias, cotizaciones, caja, comisiones, promociones, gastos
-- y choferes, con los datos reales). Sigue siendo SOLO CONSULTA: el Edge `asistente-equipo` llama estas funciones con el
-- JWT de quien pregunta. Todas son stable + security definer y revisan rol y alcance aquí adentro.
--   · ia_eq_historia(folio): línea de tiempo de UN pedido (máx. 60 eventos, los más recientes; en orden): alta (quién lo
--     capturó), cambios de estado (bitácora automática orders_audit_trigger), acciones con el folio (log_audit: pedido
--     modificado, entrega cambiada, guía anulada, CFDI enviado, regresado a preparar…), notas del pedido, pagos
--     (payment_entries), pagos declarados y quién los validó/rechazó (payment_claims), crédito (credit_grants),
--     reembolsos (refunds + refunds_anulados), solicitudes de cancelación y cancelación, salidas/regresos de inventario
--     (inventory_movements.order_id, una línea por operación), devoluciones físicas (stock_returns/lines), envíos
--     (bitácora automática de shipments) + rastreo de paquetería (últimos 8 eventos por guía), factura (fiscal_document_events)
--     y cambios de producto (order_cambios). Mismo permiso que ia_eq_pedido: Dirección y la vendedora del pedido (cartera
--     o capturado por ella) ven montos; Almacén, Empaque y Chofer ven solo la logística (sin montos, sin factura, sin
--     detalle de dinero).
--     El «empaque» no tiene tabla de eventos propia (public.empaques es el catálogo de cajas): se ve como el cambio de
--     estado a «preparado» con quién lo hizo.
--   · ia_eq_historia_cliente(customer_id): últimos 40 eventos de un cliente (pedidos, pagos, pagos declarados, notas de la
--     ficha, cambios de la ficha sin valores, cartera, asignaciones de sus conversaciones, cotizaciones, cancelaciones).
--     Alcance de cliente_360 (_c360_actor): Dirección todo; Ventas solo su cartera.
--   · ia_eq_historia_producto(texto): últimos 40 movimientos de los productos que coinciden (máx. 5): entradas, carga
--     inicial, salidas por pedido (folio), mermas, ajustes, correcciones de recepción y de lote, devoluciones y custodias.
--     Dirección, Almacén y Empaque. Costo unitario solo para Dirección.
--   · ia_eq_area(area): {area, total, casos[≤25], resumen, nota} para compras · custodias · cotizaciones · cierre_caja ·
--     comisiones · promociones · gastos · choferes (permisos en cada bloque). Otra cosa → AREA_INVALIDA.
-- Cuentas internas (profiles.interna, regla del dueño 3 dic, igual que staff_directory 20270408600000): nunca se nombran;
-- salen como «Sistema», salvo direccion@ (la que usa David con el equipo), la propia cuenta y si quien pregunta es interna.
-- Solo crea funciones (sin tablas, columnas ni índices). Nota: audit_logs no tiene índice por resource_id; la historia del
-- pedido la lee completa una vez por consulta (igual que deshacer_entrega y _ventas_equipo_seguimiento).
-- Rollback: drop function public.ia_eq_area(text); drop function public.ia_eq_historia_producto(text);
--   drop function public.ia_eq_historia_cliente(uuid); drop function public.ia_eq_historia(text);
--   drop function public._ia_eq_estado(text); drop function public._ia_eq_fecha(timestamptz);
--   drop function public._ia_eq_jsonb(text); drop function public._ia_eq_quien(uuid);
-- ============================================================================
do $pre$
declare v text; t text; c text;
begin
  if to_regprocedure('public.ia_eq_historia(text)') is not null then raise exception 'ASISTENTE-HISTORIA: ya aplicada'; end if;
  if to_regprocedure('public.ia_eq_operacion(text)') is null then raise exception 'ASISTENTE-HISTORIA: falta la fase 1 (20270410090000)'; end if;
  if to_regprocedure('public._c360_actor(uuid)') is null or to_regprocedure('public._es_interna()') is null or to_regprocedure('public.hoy_local()') is null
     or to_regprocedure('public._kpi_inicio(date)') is null or to_regprocedure('public._kpi_ventas(date, date)') is null or to_regprocedure('public._jefe_ventas()') is null
     or to_regprocedure('public._w2_corte_desde(date, text, uuid)') is null or to_regprocedure('public._w2_corte_cola(text, uuid)') is null
     or to_regprocedure('public._w2_efectivo_tramo(timestamptz, timestamptz, text, uuid)') is null then
    raise exception 'ASISTENTE-HISTORIA: faltan funciones base (_c360_actor, _es_interna, hoy_local, _kpi_*, _jefe_ventas, _w2_*)'; end if;
  foreach v in array array[
    'audit_logs.resource_id', 'audit_logs.payload', 'orders.shipping_meta', 'orders.customer_id', 'orders.doctor_id',
    'order_notas.esperar', 'order_notas.resuelta_por', 'order_cambios.reenvio_id', 'order_cambios.regreso_paga', 'order_cambios.flete',
    'payment_entries.refund_id', 'payment_entries.reversal_of', 'payment_entries.recorded_by', 'payment_claims.resolved_by', 'payment_claims.reject_reason',
    'credit_grants.revoked_at', 'refunds.created_by', 'refunds_anulados.anulado_por', 'order_cancel_requests.resolution_note', 'order_cancellations.cancelled_by',
    'order_cancellations.refund_review', 'inventory_movements.order_id', 'inventory_movements.op_id', 'inventory_movements.unit_cost', 'inventory_movements.receipt_id',
    'stock_returns.origin', 'stock_return_lines.inspection', 'stock_return_lines.disposition', 'shipments.driver_id', 'shipments.provider',
    'shipment_tracking_events.ocurrido_at', 'fiscal_documents.serie', 'fiscal_document_events.event', 'customer_notes.autor_profile_id', 'customer_events.tipo',
    'cc_cartera_clientes_historial.seller_nuevo', 'cc_cartera_historial.seller_nuevo', 'cc_conversations.customer_id', 'cc_conversation_events.detalle',
    'customers.profile_id', 'cotizaciones.vigente_hasta', 'cotizaciones.seller_profile_id', 'lote_correcciones.despues', 'custodies.holder_user_id',
    'custody_lines.held_delta', 'custody_members.profile_id', 'replenishments.compra_id', 'replenishments.received_qty', 'replenishments.proveedor_id',
    'compras.factura_folio', 'proveedores.nombre', 'pagos_proveedor.fecha', 'promociones.hasta', 'promocion_lineas.min_qty', 'expenses.cancelado_at', 'expenses.iva',
    'cash_closings.cajero', 'cash_closings.voids_closing_id', 'chofer_gps_estado.estado', 'chofer_ubicaciones.at', 'sales_targets.target',
    'comision_facturas.estado', 'profiles.interna', 'profiles.active', 'products.sku', 'lots.lot_code'] loop
    t := split_part(v, '.', 1); c := split_part(v, '.', 2);
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = c) then
      raise exception 'ASISTENTE-HISTORIA: falta %.%', t, c; end if;
  end loop;
end $pre$;

-- Nombre visible de una persona para el asistente. Cuentas internas → «Sistema» (salvo direccion@, la propia y si quien
-- pregunta es interna). Sin id → null (quien llama decide: «Sistema» para procesos automáticos). Doctores → nombre + «(cliente)».
create function public._ia_eq_quien(p_id uuid)
 returns text language sql stable security definer set search_path to 'public'
as $function$
  select case
    when x.id0 is null then null
    when p.id is null then 'Sistema'
    when coalesce(p.interna, false) and p.id <> 'cdd6b7f8-5f9f-492c-8d72-07a49076d231'::uuid
         and p.id is distinct from auth.uid() and not public._es_interna() then 'Sistema'
    when p.role_id = 'doctor' then coalesce(nullif(btrim(p.full_name), ''), 'El cliente') || ' (cliente)'
    else coalesce(nullif(btrim(p.meta ->> 'name'), ''), nullif(btrim(p.full_name), ''), 'Personal') end
    from (select p_id as id0) x left join public.profiles p on p.id = x.id0
$function$;

-- Texto → jsonb sin tronar (los detalles de log_audit a veces son JSON y a veces texto libre).
create function public._ia_eq_jsonb(p text)
 returns jsonb language plpgsql immutable set search_path to 'public'
as $function$
begin
  if p is null or left(btrim(p), 1) <> '{' then return null; end if;
  return p::jsonb;
exception when others then return null;
end;
$function$;

create function public._ia_eq_fecha(p timestamptz)
 returns text language sql stable set search_path to 'public'
as $function$ select to_char(p at time zone 'America/Mazatlan', 'DD/MM/YYYY HH24:MI') $function$;

-- Estado de pedido o de envío en palabras.
create function public._ia_eq_estado(p text)
 returns text language sql immutable set search_path to 'public'
as $function$
  select case p
    when 'draft' then 'borrador' when 'pending_payment' then 'pendiente de pago' when 'paid' then 'pagado'
    when 'picking' then 'en preparación' when 'packed' then 'preparado (listo para salir)' when 'shipped' then 'enviado (salió)'
    when 'delivered' then 'entregado' when 'fulfilled' then 'entregado en mostrador' when 'cancelled' then 'cancelado'
    when 'por_despachar' then 'por despachar' when 'despachado' then 'despachado al chofer' when 'in_transit' then 'en tránsito'
    when 'out_for_delivery' then 'en reparto' when 'incident' then 'con incidencia' when 'cancelado' then 'cancelado'
    else p end
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
create function public.ia_eq_historia(p_folio text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid(); v_rol text := public.auth_role(); o record; v_montos boolean; v_log boolean;
  v_folio text; v_envios uuid[]; v_total int; v_ev jsonb;
begin
  if v_uid is null or v_rol is null or v_rol not in ('admin', 'pos', 'warehouse', 'packing', 'driver') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where upper(external_ref) = upper(btrim(coalesce(p_folio, ''))) limit 1;
  if not found then return jsonb_build_object('encontrado', false); end if;
  v_montos := coalesce(v_rol = 'admin' or (v_rol = 'pos' and ((o.customer_id is not null and public._c360_actor(o.customer_id) is not null)
                                                              or o.shipping_meta ->> 'placed_by_id' = v_uid::text)), false);
  v_log := v_rol in ('warehouse', 'packing', 'driver');
  if not v_montos and not v_log then raise exception 'NO_AUTORIZADO: ese pedido no es de tu cartera' using errcode = 'insufficient_privilege'; end if;
  v_folio := upper(o.external_ref);
  select coalesce(array_agg(s.id), '{}') into v_envios from public.shipments s where s.order_id = o.id;

  with aud as (
    -- Una sola lectura de la bitácora: filas automáticas del pedido y de sus envíos + acciones con el folio.
    select a.id, a.created_at, a.actor, a.action, a.resource_type, a.resource_id, a.payload
      from public.audit_logs a
     where (a.resource_type = 'orders' and a.resource_id = o.id::text)
        or (a.resource_type = 'shipments' and a.resource_id = any (select x::text from unnest(v_envios) x))
        or (a.resource_type = 'app' and v_folio is not null and (upper(a.resource_id) = v_folio or upper(a.resource_id) like v_folio || ' %'))
  ),
  est_ped as (
    select a.created_at, a.actor, a.payload ->> 'status' as st,
           lag(a.payload ->> 'status') over (order by a.created_at, a.id) as prev, a.action
      from aud a where a.resource_type = 'orders'
  ),
  est_env as (
    select a.created_at, a.actor, a.payload, a.action, a.payload ->> 'status' as st,
           lag(a.payload ->> 'status') over (partition by a.resource_id order by a.created_at, a.id) as prev
      from aud a where a.resource_type = 'shipments' and a.action in ('INSERT shipments', 'UPDATE shipments')
  ),
  ev(t, que, quien_id, quien_txt, detalle, monto) as (
    -- 1) alta del pedido: quién lo capturó (placed_by_id), si no el actor de la bitácora, si no el doctor desde el portal
    select o.created_at, 'Pedido creado',
           coalesce(case when o.shipping_meta ->> 'placed_by_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (o.shipping_meta ->> 'placed_by_id')::uuid end,
                    (select e.actor from est_ped e where e.action = 'INSERT orders' order by e.created_at limit 1), o.doctor_id),
           null::text,
           concat_ws(' · ',
             case when o.shipping_meta ->> 'seller_profile_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'vendedor: ' || public._ia_eq_quien((o.shipping_meta ->> 'seller_profile_id')::uuid) end,
             case when coalesce(o.external_ref, '') like 'POS%' then 'venta de mostrador' end,
             nullif(o.shipping_meta -> 'entrega' ->> 'texto', '')),
           case when v_montos then o.total end
    union all
    -- 2) cambios de estado del pedido (bitácora automática)
    select e.created_at, 'Estado: ' || public._ia_eq_estado(e.st), e.actor, null, null, null::numeric
      from est_ped e where e.action <> 'INSERT orders' and e.prev is not null and e.st is distinct from e.prev
    union all
    -- 3) acciones con el folio (log_audit). Sin montos: solo el nombre de la acción, salvo las de logística.
    select a.created_at, a.action, a.actor, null,
           case when v_montos or (a.action ~* '(entreg|gu[ií]a|chofer|almac|prepar|central|salida|regres|recog|paquete|modificado)' and a.action !~* 'costo') then
             case when a.action = 'Pedido modificado' and j.j is not null then
                    concat_ws(' · ', 'motivo: ' || (j.j ->> 'motivo'),
                      case when v_montos then 'total ' || coalesce(j.j -> 'antes' ->> 'total', '?') || ' → ' || coalesce(j.j -> 'despues' ->> 'total', '?') end)
                  when j.j is not null then nullif(concat_ws(' · ', 'motivo: ' || (j.j ->> 'motivo'), 'a ' || (j.j ->> 'to'),
                                                             case when j.j ->> 'result' = 'error' then 'falló' end), '')
                  else left(a.payload ->> 'detail', 300) end
           end,
           null
      from aud a cross join lateral (select public._ia_eq_jsonb(a.payload ->> 'detail') as j) j
     where a.resource_type = 'app' and (v_montos or a.action !~* '(cfdi|factura|pago|costo|reembols|comisi|nota de venta|cobr)')
    union all
    -- 3b) acciones manuales sobre sus envíos (regresó al almacén, chofer cambiado)
    select a.created_at, a.action, a.actor, null,
           concat_ws(' · ', 'motivo: ' || nullif(a.payload ->> 'motivo', ''),
             case when a.payload ->> 'ahora' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'nuevo chofer: ' || public._ia_eq_quien((a.payload ->> 'ahora')::uuid) end), null
      from aud a where a.resource_type = 'shipments' and a.action not in ('INSERT shipments', 'UPDATE shipments')
    union all
    -- 4) notas del pedido
    select n.created_at, case when n.esperar then 'Nota a Almacén (no darle salida)' else 'Nota del pedido' end, n.autor_id, null, left(n.texto, 300), null
      from public.order_notas n where n.order_id = o.id
    union all
    select n.resuelta_at, 'Nota resuelta', n.resuelta_por, null, left(n.texto, 120), null
      from public.order_notas n where n.order_id = o.id and n.resuelta_at is not null
    union all
    -- 5) libro de dinero
    select e.created_at,
           case when e.reversal_of is not null then 'Movimiento de dinero revertido'
                when e.direction = 'out' and e.refund_id is not null then 'Reembolso pagado'
                when e.direction = 'out' then 'Salida de dinero' else 'Pago registrado' end || ' (' || e.method || ')',
           e.recorded_by, null,
           case when v_montos then concat_ws(' · ', 'fecha contable ' || to_char(e.value_date, 'DD/MM/YYYY'), nullif(left(e.notes, 150), '')) end,
           case when v_montos then e.amount end
      from public.payment_entries e where e.order_id = o.id
    union all
    -- 6) pagos declarados y su revisión
    select c.declared_at, 'Pago declarado (' || c.method || ')', c.declared_by, null,
           case when v_montos then 'ref. ' || nullif(left(c.reference, 40), '') end, case when v_montos then c.amount_declared end
      from public.payment_claims c where c.order_id = o.id
    union all
    select c.resolved_at, case c.status when 'verificado' then 'Pago declarado validado' when 'rechazado' then 'Pago declarado rechazado' else 'Pago declarado: ' || c.status end,
           c.resolved_by, null, case when v_montos then left(c.reject_reason, 200) end, null
      from public.payment_claims c where c.order_id = o.id and c.resolved_at is not null
    union all
    -- 7) crédito
    select g.granted_at, 'Crédito autorizado (vence ' || to_char(g.due_date, 'DD/MM/YYYY') || ')', g.granted_by, null, case when v_montos then left(g.reason, 200) end, null
      from public.credit_grants g where g.order_id = o.id
    union all
    select g.revoked_at, 'Crédito revocado', g.revoked_by, null, case when v_montos then left(g.revoke_reason, 200) end, null
      from public.credit_grants g where g.order_id = o.id and g.revoked_at is not null
    union all
    -- 8) reembolsos autorizados y anulados (solo quien ve dinero)
    select r.created_at, 'Reembolso autorizado (' || r.tipo || ')', r.created_by, null, left(r.motivo, 200), r.monto
      from public.refunds r where r.order_id = o.id and v_montos
    union all
    select x.anulado_at, 'Reembolso anulado', x.anulado_por, null, left(x.motivo_anulacion, 200), x.monto
      from public.refunds_anulados x where x.order_id = o.id and v_montos
    union all
    -- 9) cancelación
    select q.created_at, 'Solicitud de cancelación', q.requested_by, null, left(q.reason, 200), null
      from public.order_cancel_requests q where q.order_id = o.id
    union all
    select q.resolved_at, 'Solicitud de cancelación ' || q.status, q.resolved_by, null, left(q.resolution_note, 200), null
      from public.order_cancel_requests q where q.order_id = o.id and q.resolved_at is not null
    union all
    select c.created_at, 'Pedido cancelado', c.cancelled_by, null,
           concat_ws(' · ', nullif(left(c.reason, 200), ''), case when v_montos and c.refund_review = 'pendiente_revision' then 'dinero por revisar para reembolso' end), null
      from public.order_cancellations c where c.order_id = o.id
    union all
    -- 10) inventario: una línea por operación (todas las piezas de un surtido juntas)
    select min(m.created_at),
           case m.reason when 'surtido' then 'Salió de inventario (surtido)' when 'venta' then 'Salió de inventario (venta de mostrador)'
                         when 'devolucion' then 'Regresó a inventario (devolución)' when 'cancelacion' then 'Regresó a inventario (cancelación)'
                         else 'Inventario: ' || m.reason end,
           (array_agg(m.created_by))[1], null,
           left(string_agg(coalesce(p.name, 'producto') || ' lote ' || l.lot_code || ' × ' ||
                  case when p.unit ~* '^media caja' then round(abs(m.change) / 2.0, 1)::text || ' caja(s)' else abs(m.change)::text end, '; ' order by p.name), 400),
           null
      from public.inventory_movements m join public.lots l on l.id = m.lot_id left join public.products p on p.id = l.product_id
     where m.order_id = o.id
     group by m.op_id, m.reason
    union all
    -- 11) devoluciones físicas (registro, inspección y destino)
    select sr.created_at, 'Devolución física registrada (' || sr.origin || ')', sr.created_by, null, left(sr.notes, 200), null
      from public.stock_returns sr where sr.order_id = o.id
    union all
    select max(sl.inspected_at), 'Devolución inspeccionada', sl.inspected_by, null,
           left(string_agg(coalesce(p.name, 'producto') || ': ' || sl.inspection, '; '), 300), null
      from public.stock_return_lines sl left join public.products p on p.id = sl.product_id
     where sl.order_id = o.id and sl.inspected_at is not null group by sl.return_id, sl.inspected_by
    union all
    select max(sl.disposed_at), 'Devolución: destino decidido', sl.disposed_by, null,
           left(string_agg(coalesce(p.name, 'producto') || ': ' || sl.disposition, '; '), 300), null
      from public.stock_return_lines sl left join public.products p on p.id = sl.product_id
     where sl.order_id = o.id and sl.disposed_at is not null group by sl.return_id, sl.disposed_by
    union all
    -- 12) envíos: alta y cambios de estado (bitácora automática de shipments)
    select e.created_at,
           case when e.action = 'INSERT shipments' then 'Envío creado' else 'Envío: ' || public._ia_eq_estado(e.st) end, e.actor, null,
           concat_ws(' · ', nullif(coalesce(e.payload ->> 'carrier', e.payload ->> 'provider'), ''), 'guía ' || nullif(e.payload ->> 'tracking_number', ''),
             case when e.payload ->> 'driver_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'chofer: ' || public._ia_eq_quien((e.payload ->> 'driver_id')::uuid) end,
             case when e.st = 'delivered' then 'recibió: ' || nullif(e.payload ->> 'received_by', '') end,
             case when e.st = 'incident' then left(coalesce(e.payload -> 'incident' ->> 'type', e.payload -> 'incident' ->> 'motivo', ''), 120) end),
           null
      from est_env e where e.action = 'INSERT shipments' or (e.prev is not null and e.st is distinct from e.prev)
    union all
    -- 13) rastreo de paquetería (últimos 8 por envío)
    select te.ocurrido_at, 'Rastreo de paquetería', null, 'Paquetería', concat_ws(' · ', nullif(te.descripcion, ''), te.lugar), null
      from unnest(v_envios) sid
      cross join lateral (select * from public.shipment_tracking_events t0 where t0.shipment_id = sid order by t0.ocurrido_at desc limit 8) te
    union all
    -- 14) factura (solo quien ve dinero)
    select fe.created_at,
           case fe.event when 'solicitud' then 'Factura solicitada' when 'solicitud_actualizada' then 'Solicitud de factura actualizada'
                         when 'solicitud_corregida' then 'Solicitud de factura corregida' when 'descarte' then 'Solicitud de factura descartada'
                         when 'timbre' then 'Factura timbrada' when 'fallo' then 'El timbrado falló' when 'incierto' then 'Timbrado incierto (por conciliar)'
                         when 'conciliacion' then 'Factura conciliada' when 'cancelacion' then 'Factura cancelada' when 'corregida' then 'Factura corregida para volver a timbrar'
                         else 'Factura: ' || fe.event end,
           fe.actor, null,
           concat_ws(' · ', case when fd.serie is not null or fd.folio is not null then 'folio ' || concat_ws('-', fd.serie, fd.folio) end, nullif(left(fe.reason, 200), '')),
           case when fe.event = 'timbre' then fd.total end
      from public.fiscal_document_events fe join public.fiscal_documents fd on fd.id = fe.fiscal_document_id
     where fd.order_id = o.id and fe.event <> 'claim' and v_montos
    union all
    -- 15) cambios de producto (este pedido como original o como reenvío)
    select c.created_at, case when c.order_id = o.id then 'Cambio de producto registrado' else 'Este pedido es el reenvío de un cambio' end, c.created_by, null,
           concat_ws(' · ', 'motivo: ' || left(c.motivo, 200), 'regreso: ' || c.regreso_paga, 'reenvío ' || c.reenvio_cobro,
             'folio del reenvío ' || (select r.external_ref from public.orders r where r.id = c.reenvio_id),
             case when c.order_id <> o.id then 'pedido original ' || (select r.external_ref from public.orders r where r.id = c.order_id) end),
           case when v_montos and c.flete > 0 then c.flete end
      from public.order_cambios c where c.order_id = o.id or c.reenvio_id = o.id
  ),
  ult as (
    select ev.*, count(*) over () as n_total from ev where ev.t is not null and ev.que is not null order by ev.t desc limit 60
  )
  select coalesce(max(u.n_total), 0)::int,
         coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'fecha', public._ia_eq_fecha(u.t), 'que', u.que,
           'quien', coalesce(u.quien_txt, public._ia_eq_quien(u.quien_id), 'Sistema'),
           'detalle', nullif(btrim(u.detalle), ''),
           'monto', case when v_montos then u.monto end)) order by u.t), '[]'::jsonb)
    into v_total, v_ev
    from ult u;

  return jsonb_build_object('encontrado', true, 'folio', o.external_ref, 'estado', public._ia_eq_estado(o.status),
    'cliente', coalesce(nullif(btrim(o.shipping_meta -> 'customer' ->> 'name'), ''), (select full_name from public.customers where id = o.customer_id)),
    'total_eventos', v_total, 'eventos', v_ev,
    'nota', nullif(concat_ws(' ', case when v_total > 60 then format('Se muestran los 60 eventos más recientes de %s.', v_total) end,
                             case when v_log then 'Tu rol ve la logística, sin montos ni factura.' end), ''));
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
create function public.ia_eq_historia_cliente(p_customer uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_uid uuid := auth.uid(); v_rol text := public.auth_role(); cu record; v_total int; v_ev jsonb;
begin
  if v_uid is null or v_rol is null or v_rol not in ('admin', 'pos') then
    raise exception 'NO_AUTORIZADO: la historia del cliente la consultan Dirección y su vendedora' using errcode = 'insufficient_privilege'; end if;
  select id, full_name, profile_id into cu from public.customers where id = p_customer;
  if not found then raise exception 'CLIENTE_INEXISTENTE' using errcode = 'no_data_found'; end if;
  if public._c360_actor(p_customer) is null then raise exception 'NO_AUTORIZADO: ese cliente no es de tu cartera' using errcode = 'insufficient_privilege'; end if;

  with ped as (select o.* from public.orders o where o.customer_id = p_customer),
  conv as (select c.id from public.cc_conversations c where c.customer_id = p_customer),
  ev(t, que, quien_id, detalle, monto) as (
    select o.created_at, 'Pedido ' || coalesce(o.external_ref, 's/folio') || ' creado (hoy: ' || public._ia_eq_estado(o.status) || ')',
           coalesce(case when o.shipping_meta ->> 'placed_by_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (o.shipping_meta ->> 'placed_by_id')::uuid end, o.doctor_id),
           case when o.shipping_meta ->> 'seller_profile_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'vendedor: ' || public._ia_eq_quien((o.shipping_meta ->> 'seller_profile_id')::uuid) end,
           o.total
      from ped o
    union all
    select e.created_at, case when e.direction = 'out' then 'Salida de dinero' else 'Pago registrado' end || ' (' || e.method || ') de ' || coalesce(o.external_ref, 'un pedido'),
           e.recorded_by, null, e.amount
      from public.payment_entries e join ped o on o.id = e.order_id
    union all
    select c.declared_at, 'Pago declarado (' || c.method || ') de ' || coalesce(o.external_ref, 'un pedido') || ' · ' || c.status, c.declared_by,
           case when c.resolved_at is not null then 'revisó ' || public._ia_eq_quien(c.resolved_by) || ' el ' || public._ia_eq_fecha(c.resolved_at) end, c.amount_declared
      from public.payment_claims c join ped o on o.id = c.order_id
    union all
    select x.created_at, 'Pedido ' || coalesce(o.external_ref, '') || ' cancelado', x.cancelled_by, left(x.reason, 200), null
      from public.order_cancellations x join ped o on o.id = x.order_id
    union all
    select n.created_at, 'Nota en la ficha', n.autor_profile_id, left(n.texto, 300), null
      from public.customer_notes n where n.customer_id = p_customer
    union all
    select e.created_at, 'Ficha: ' || replace(e.tipo, '_', ' '), e.actor_profile_id, null, null
      from public.customer_events e where e.customer_id = p_customer and e.tipo <> 'nota_agregada'
    union all
    select h.created_at, 'Cartera: pasó de ' || coalesce(public._ia_eq_quien(h.seller_anterior), 'nadie') || ' a ' || coalesce(public._ia_eq_quien(h.seller_nuevo), 'nadie'),
           h.actor_profile_id, left(h.motivo, 200), null
      from public.cc_cartera_clientes_historial h where h.customer_id = p_customer
    union all
    select h.created_at, 'Cartera (cuenta del portal): pasó de ' || coalesce(public._ia_eq_quien(h.seller_anterior), 'nadie') || ' a ' || coalesce(public._ia_eq_quien(h.seller_nuevo), 'nadie'),
           h.actor_profile_id, left(h.motivo, 200), null
      from public.cc_cartera_historial h where cu.profile_id is not null and h.profile_id = cu.profile_id
    union all
    select e.created_at,
           case e.tipo when 'human_requested' then 'Conversación: pidió asesor'
                       when 'human_assigned' then 'Conversación asignada a ' || coalesce(public._ia_eq_quien(case when e.detalle ->> 'seller' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (e.detalle ->> 'seller')::uuid end), 'un vendedor')
                       when 'seller_unassigned' then 'Conversación: se le quitó a ' || coalesce(public._ia_eq_quien(case when e.detalle ->> 'anterior' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (e.detalle ->> 'anterior')::uuid
                                                                                                                  when e.detalle ->> 'seller' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (e.detalle ->> 'seller')::uuid end), 'un vendedor')
                       when 'human_started' then 'Conversación: el vendedor la inició'
                       when 'human_ended' then 'Conversación: terminó la atención'
                       when 'conversation_closed' then 'Conversación cerrada'
                       when 'bot_detectado' then 'Conversación: se detectó un bot' end,
           e.actor_profile_id, concat_ws(' · ', 'origen: ' || nullif(e.detalle ->> 'origen', ''), 'motivo: ' || nullif(e.detalle ->> 'motivo', '')), null
      from public.cc_conversation_events e where e.conversation_id in (select id from conv)
       and e.tipo in ('human_requested', 'human_assigned', 'seller_unassigned', 'human_started', 'human_ended', 'conversation_closed', 'bot_detectado')
    union all
    select q.created_at, 'Cotización ' || q.folio || ' (' || q.estado || ', vigente hasta ' || to_char(q.vigente_hasta at time zone 'America/Mazatlan', 'DD/MM/YYYY') || ')',
           coalesce(q.created_by, q.seller_profile_id), null, q.total
      from public.cotizaciones q where q.customer_id = p_customer
  ),
  ult as (select ev.*, count(*) over () as n_total from ev where ev.t is not null and ev.que is not null order by ev.t desc limit 40)
  select coalesce(max(u.n_total), 0)::int,
         coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fecha', public._ia_eq_fecha(u.t), 'que', u.que, 'quien', coalesce(public._ia_eq_quien(u.quien_id), 'Sistema'),
           'detalle', nullif(btrim(u.detalle), ''), 'monto', u.monto)) order by u.t), '[]'::jsonb)
    into v_total, v_ev from ult u;

  return jsonb_build_object('cliente', cu.full_name, 'total_eventos', v_total, 'eventos', v_ev,
    'nota', case when v_total > 40 then format('Se muestran los 40 eventos más recientes de %s.', v_total) end);
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
create function public.ia_eq_historia_producto(p_texto text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_rol text := public.auth_role(); v_t text := btrim(coalesce(p_texto, '')); v_ids uuid[]; v_prods jsonb; v_total int; v_ev jsonb;
begin
  if auth.uid() is null or v_rol is null or v_rol not in ('admin', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO: los movimientos de inventario los consultan Dirección y Almacén' using errcode = 'insufficient_privilege'; end if;
  if char_length(v_t) < 2 then raise exception 'BUSQUEDA_CORTA: escribe al menos 2 letras del producto o su clave' using errcode = 'check_violation'; end if;
  v_t := replace(replace(replace(left(v_t, 80), '\', '\\'), '%', '\%'), '_', '\_');

  select coalesce(array_agg(q.id), '{}') into v_ids from (
    select p.id from public.products p
     where p.name ilike '%' || v_t || '%' or p.sku ilike '%' || v_t || '%'
     order by p.active desc nulls last, (p.sku ilike v_t) desc, (p.name ilike v_t || '%') desc, p.name limit 5) q;
  select coalesce(jsonb_agg(jsonb_build_object('producto', p.name, 'clave', p.sku,
           'unidad', case when p.unit ~* '^media caja' then 'cajas (se guarda por media caja)' else 'piezas' end) order by p.name), '[]'::jsonb)
    into v_prods from public.products p where p.id = any (v_ids);

  with x0 as (select p.id, p.name, p.sku, (p.unit ~* '^media caja') as media from public.products p where p.id = any (v_ids)),
  ev(t, que, quien_id, detalle, cantidad, costo) as (
    select m.created_at,
           case m.reason when 'entrada' then 'Entrada (recepción de compra)' when 'carga_inicial' then 'Carga inicial'
                         when 'surtido' then 'Salida por pedido' when 'venta' then 'Salida por venta de mostrador'
                         when 'devolucion' then 'Regreso por devolución' when 'cancelacion' then 'Regreso por cancelación'
                         when 'merma' then 'Merma' when 'ajuste' then 'Ajuste de inventario' when 'correccion_recepcion' then 'Corrección de recepción'
                         else coalesce(m.reason, 'Movimiento') end,
           m.created_by,
           concat_ws(' · ', x.name, 'lote ' || l.lot_code, 'folio ' || o.external_ref, nullif(left(m.reference, 150), '')),
           case when x.media then round(m.change / 2.0, 1) else m.change end,
           case when v_rol = 'admin' then m.unit_cost end
      from x0 x join public.lots l on l.product_id = x.id join public.inventory_movements m on m.lot_id = l.id
      left join public.orders o on o.id = m.order_id
    union all
    select c.created_at, 'Corrección de lote', c.por,
           concat_ws(' · ', x.name, 'lote ' || coalesce(c.antes ->> 'lote', '') ||
                       case when c.despues ->> 'lote' is distinct from c.antes ->> 'lote' then ' → ' || coalesce(c.despues ->> 'lote', '') else '' end,
                     case when c.despues ->> 'caducidad' is distinct from c.antes ->> 'caducidad'
                          then 'caducidad ' || coalesce(c.antes ->> 'caducidad', '?') || ' → ' || coalesce(c.despues ->> 'caducidad', '?') end,
                     'motivo: ' || left(c.motivo, 200)), null, null
      from x0 x join public.lots l on l.product_id = x.id join public.lote_correcciones c on c.lot_id = l.id
    union all
    select sl.created_at, 'Devolución registrada' || case when sl.inspection is null then ' (por inspeccionar)' else ' (' || sl.inspection || coalesce(', ' || sl.disposition, ', destino por decidir') || ')' end,
           (select sr.created_by from public.stock_returns sr where sr.id = sl.return_id),
           concat_ws(' · ', x.name, 'lote ' || l.lot_code, 'folio ' || o.external_ref), case when x.media then round(sl.qty / 2.0, 1) else sl.qty end, null
      from x0 x join public.stock_return_lines sl on sl.product_id = x.id join public.lots l on l.id = sl.lot_id
      left join public.orders o on o.id = sl.order_id
    union all
    select cl.created_at, 'Custodia: ' || cl.kind, cl.actor,
           concat_ws(' · ', x.name, 'lote ' || l.lot_code,
             'en manos de ' || case when cs.holder_user_id is not null then public._ia_eq_quien(cs.holder_user_id)
                                    when cs.holder_customer_id is not null then (select full_name from public.customers where id = cs.holder_customer_id)
                                    else coalesce(cs.event_name, 'tercero') end,
             case when cs.event_name is not null then 'evento ' || cs.event_name end, 'folio ' || o.external_ref, nullif(left(cl.motivo, 120), '')),
           case when x.media then round(cl.held_delta / 2.0, 1) else cl.held_delta end, null
      from x0 x join public.custody_lines cl on cl.product_id = x.id join public.custodies cs on cs.id = cl.custody_id
      join public.lots l on l.id = cl.lot_id left join public.orders o on o.id = cl.order_id
  ),
  ult as (select ev.*, count(*) over () as n_total from ev where ev.t is not null order by ev.t desc limit 40)
  select coalesce(max(u.n_total), 0)::int,
         coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('fecha', public._ia_eq_fecha(u.t), 'que', u.que, 'quien', coalesce(public._ia_eq_quien(u.quien_id), 'Sistema'),
           'detalle', nullif(btrim(u.detalle), ''), 'cantidad', u.cantidad, 'costo_unitario', u.costo)) order by u.t), '[]'::jsonb)
    into v_total, v_ev from ult u;

  return jsonb_build_object('productos', v_prods, 'total_movimientos', v_total, 'movimientos', v_ev,
    'nota', concat_ws(' ', 'cantidad: + entra, − sale (en custodia: + se le entregó, − regresó/vendió).',
                      case when v_total > 40 then format('Se muestran los 40 más recientes de %s.', v_total) end));
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
create function public.ia_eq_area(p_area text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid(); v_rol text := public.auth_role(); v_area text := lower(btrim(coalesce(p_area, '')));
  v_hoy date := public.hoy_local(); v_mes date; v_total int := 0; v_casos jsonb := '[]'::jsonb; v_resumen jsonb; v_nota text;
  v_todos boolean;
begin
  if v_uid is null or v_rol is null or v_rol not in ('admin', 'pos', 'warehouse', 'packing', 'driver') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_area not in ('compras', 'custodias', 'cotizaciones', 'cierre_caja', 'comisiones', 'promociones', 'gastos', 'choferes') then
    raise exception 'AREA_INVALIDA: usa compras, custodias, cotizaciones, cierre_caja, comisiones, promociones, gastos o choferes' using errcode = 'invalid_parameter_value'; end if;
  if (v_area in ('compras', 'choferes') and v_rol not in ('admin', 'warehouse'))
     or (v_area = 'custodias' and v_rol not in ('admin', 'warehouse', 'pos'))
     or (v_area in ('cotizaciones', 'comisiones') and v_rol not in ('admin', 'pos'))
     or (v_area in ('cierre_caja', 'gastos') and v_rol <> 'admin') then
    raise exception 'NO_AUTORIZADO: tu rol no consulta esa área' using errcode = 'insufficient_privilege'; end if;
  v_mes := date_trunc('month', v_hoy)::date;

  if v_area = 'compras' then
    -- Órdenes a proveedor (replenishments): abiertas por recibir, por pagar (Dirección) y las de los últimos 30 días.
    with r as (
      select rp.*, coalesce(nullif(btrim(pv.nombre), ''), nullif(btrim(c.proveedor), ''), nullif(btrim(rp.supplier), ''), 'Proveedor sin nombre') as prov,
             c.factura_folio, (rp.status in ('pendiente', 'parcial')) as abierta, (rp.kind = 'compra' and not rp.paid) as por_pagar
        from public.replenishments rp
        left join public.compras c on c.id = rp.compra_id
        left join public.proveedores pv on pv.id = coalesce(rp.proveedor_id, c.proveedor_id)
       where rp.status in ('pendiente', 'parcial') or (v_rol = 'admin' and rp.kind = 'compra' and not rp.paid) or rp.created_at >= now() - interval '30 days'
    ),
    o as (select r.*, row_number() over (order by r.abierta desc, (v_rol = 'admin' and r.por_pagar) desc, r.created_at desc) n, count(*) over () nt from r)
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'fecha', to_char(o.created_at at time zone 'America/Mazatlan', 'DD/MM/YYYY'), 'proveedor', o.prov, 'producto', o.product_name,
             'pedidas', o.qty, 'recibidas', coalesce(o.received_qty, 0),
             'estado', case o.status when 'pendiente' then 'por recibir' when 'parcial' then 'recibida en parte' when 'recibida' then 'recibida'
                                     when 'cerrada_incompleta' then 'cerrada incompleta' else o.status end,
             'factura', o.factura_folio,
             'pagada', case when v_rol = 'admin' and o.kind = 'compra' then o.paid end,
             'pagada_el', case when v_rol = 'admin' then (select to_char(max(pp.fecha), 'DD/MM/YYYY') from public.pagos_proveedor pp where pp.replenishment_id = o.id) end,
             'monto', case when v_rol = 'admin' then round(o.qty * o.unit_cost, 2) end)) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_resumen := jsonb_strip_nulls(jsonb_build_object(
      'por_recibir', (select count(*) from public.replenishments where status in ('pendiente', 'parcial')),
      'por_pagar', case when v_rol = 'admin' then (select count(*) from public.replenishments where kind = 'compra' and not paid) end,
      'monto_por_pagar', case when v_rol = 'admin' then (select round(coalesce(sum(qty * unit_cost), 0), 2) from public.replenishments where kind = 'compra' and not paid) end));
    v_nota := case when v_rol <> 'admin' then 'Sin montos ni pagos para tu rol.' end;

  elsif v_area = 'custodias' then
    with cu as (
      select c.* from public.custodies c
       where c.status = 'abierta'
         and (v_rol in ('admin', 'warehouse') or c.holder_user_id = v_uid
              or exists (select 1 from public.custody_members m where m.custody_id = c.id and m.profile_id = v_uid))
    ),
    o as (select cu.*, row_number() over (order by cu.opened_at desc) n, count(*) over () nt from cu)
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'titular', case when o.holder_user_id is not null then public._ia_eq_quien(o.holder_user_id)
                             when o.holder_customer_id is not null then (select full_name from public.customers where id = o.holder_customer_id)
                             else coalesce(o.event_name, 'tercero') end,
             'tipo', o.kind, 'evento', o.event_name, 'lugar', o.event_venue, 'fecha_evento', to_char(o.event_date, 'DD/MM/YYYY'),
             'abierta_el', to_char(o.opened_at at time zone 'America/Mazatlan', 'DD/MM/YYYY'), 'abrio', public._ia_eq_quien(o.opened_by),
             'equipo', (select jsonb_agg(public._ia_eq_quien(m.profile_id)) from public.custody_members m where m.custody_id = o.id),
             'piezas_en_custodia', (select coalesce(sum(cl.held_delta), 0) from public.custody_lines cl where cl.custody_id = o.id),
             'vendidas', (select coalesce(sum(cl.qty), 0) from public.custody_lines cl where cl.custody_id = o.id and cl.kind = 'venta'),
             'productos', (select jsonb_agg(jsonb_build_object('producto', s.name, 'cantidad', s.held) order by s.name)
                             from (select p.name, sum(cl.held_delta) held from public.custody_lines cl join public.products p on p.id = cl.product_id
                                    where cl.custody_id = o.id group by p.name having sum(cl.held_delta) <> 0 order by p.name limit 12) s)
           )) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_nota := case when v_rol = 'pos' then 'Solo las custodias que tienes tú o en las que participas.' end;

  elsif v_area = 'cotizaciones' then
    with q as (
      select c.* from public.cotizaciones c
       where c.estado = 'enviada' and c.vigente_hasta > now()
         and (v_rol = 'admin' or c.seller_profile_id = v_uid or c.created_by = v_uid or public._c360_actor(c.customer_id) is not null)
    ),
    o as (select q.*, row_number() over (order by q.vigente_hasta) n, count(*) over () nt from q)
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'folio', o.folio, 'cliente', (select full_name from public.customers where id = o.customer_id),
             'vendedor', public._ia_eq_quien(coalesce(o.seller_profile_id, o.created_by)),
             'creada', to_char(o.created_at at time zone 'America/Mazatlan', 'DD/MM/YYYY'),
             'vence', to_char(o.vigente_hasta at time zone 'America/Mazatlan', 'DD/MM/YYYY HH24:MI'),
             'renglones', jsonb_array_length(o.lineas), 'total', o.total)) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_nota := case when v_rol = 'pos' then 'Solo tus cotizaciones (tuyas o de tu cartera).' end;

  elsif v_area = 'cierre_caja' then
    -- Efectivo que cada chofer o vendedora trae sin entregar (su tramo de cajero, misma cuenta que «efectivo_choferes»)
    -- + efectivo de la oficina sin cortar (tramo 'dia', = tramo_corte_caja) + último corte del día.
    with gente as (
      select p.id, p.role_id, d.desde from public.profiles p
      cross join lateral (select public._w2_corte_desde(v_hoy, 'cajero', p.id) as desde) d
       where p.role_id in ('driver', 'pos') and p.active and (not coalesce(p.interna, false) or public._es_interna())
    ),
    pend as (select g.*, public._w2_efectivo_tramo(g.desde, clock_timestamp(), 'cajero', g.id) as pendiente from gente g),
    o as (select pend.*, row_number() over (order by pendiente desc) n, count(*) over () nt from pend where abs(pendiente) > 0.004)
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_build_object(
             'persona', public._ia_eq_quien(o.id), 'rol', case o.role_id when 'driver' then 'chofer' else 'ventas' end,
             'efectivo_por_entregar', round(o.pendiente, 2), 'desde', public._ia_eq_fecha(o.desde),
             'cobros', (select count(*) from public.payment_entries e where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = o.id and e.created_at > o.desde))
           order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_resumen := jsonb_build_object(
      'oficina_sin_cortar', round(public._w2_efectivo_tramo(public._w2_corte_desde(v_hoy, 'dia', null), clock_timestamp(), 'dia', null), 2),
      'oficina_desde', public._ia_eq_fecha(public._w2_corte_desde(v_hoy, 'dia', null)),
      'ultimo_corte', (select jsonb_build_object('cuando', public._ia_eq_fecha(c.created_at), 'fecha', to_char(c.fecha, 'DD/MM/YYYY'), 'quien', public._ia_eq_quien(c.created_by),
                                                 'esperado', c.esperado, 'contado', c.contado, 'diferencia', c.diferencia, 'motivo', c.motivo)
                         from public.cash_closings c
                        where c.alcance = 'dia' and c.voids_closing_id is null
                          and not exists (select 1 from public.cash_closings x where x.voids_closing_id = c.id)
                        order by c.created_at desc limit 1));
    v_nota := 'Efectivo por entregar = cobros en efectivo desde su último corte (para el chofer, lo que aún no recibe la oficina).';

  elsif v_area = 'comisiones' then
    v_todos := v_rol = 'admin' or public._jefe_ventas();
    with vend as (
      select p.id, p.email from public.profiles p
       where p.role_id = 'pos' and p.active and (not coalesce(p.interna, false) or public._es_interna())
         and (v_todos or p.id = v_uid)
    ),
    ven as (
      select (o.shipping_meta ->> 'seller_profile_id') as sid, count(*) n, sum(k.total) total
        from public._kpi_ventas(v_mes, v_hoy) k join public.orders o on o.id = k.order_id
       group by 1
    ),
    cob as (
      select (o.shipping_meta ->> 'seller_profile_id') as sid, sum(case when e.direction = 'in' then e.amount else -e.amount end) total
        from public.payment_entries e join public.orders o on o.id = e.order_id
       where e.value_date between v_mes and v_hoy group by 1
    ),
    o as (
      select v.*, row_number() over (order by coalesce(ve.total, 0) desc) n, count(*) over () nt, ve.n as pedidos, ve.total as ventas, cb.total as cobrado,
             coalesce((select t.target from public.sales_targets t where t.seller = v.email), (select t.target from public.sales_targets t where t.seller = '__default__')) as meta
        from vend v left join ven ve on ve.sid = v.id::text left join cob cb on cb.sid = v.id::text
    )
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'vendedor', public._ia_eq_quien(o.id), 'pedidos_mes', coalesce(o.pedidos, 0), 'ventas_mes', round(coalesce(o.ventas, 0), 2),
             'cobrado_mes', round(coalesce(o.cobrado, 0), 2), 'meta_mes', o.meta,
             'avance_meta_pct', case when coalesce(o.meta, 0) > 0 then round(100 * coalesce(o.ventas, 0) / o.meta, 1) end,
             'facturas_comision', (select jsonb_agg(jsonb_build_object('mes', to_char(f.mes, 'MM/YYYY'), 'estado', f.estado, 'total', f.total) order by f.mes desc)
                                     from (select * from public.comision_facturas f0 where f0.vendedor_id = o.id order by f0.mes desc limit 3) f)
           )) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_resumen := jsonb_build_object('mes', to_char(v_mes, 'MM/YYYY'), 'del', to_char(v_mes, 'DD/MM/YYYY'), 'al', to_char(v_hoy, 'DD/MM/YYYY'));
    v_nota := concat_ws(' ', 'Ventas = pedidos confirmados del mes (misma regla que los indicadores); cobrado = pagos netos del mes.',
                        'La comisión exacta (porcentajes de cada vendedor) se ve en «Metas y comisiones».',
                        case when not v_todos then 'Solo tus números.' end);

  elsif v_area = 'promociones' then
    with q as (select pr.* from public.promociones pr where pr.activa and v_hoy between pr.desde and pr.hasta),
    o as (select q.*, row_number() over (order by q.hasta, q.nombre) n, count(*) over () nt from q)
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'nombre', o.nombre, 'descripcion', left(o.descripcion, 200), 'desde', to_char(o.desde, 'DD/MM/YYYY'), 'hasta', to_char(o.hasta, 'DD/MM/YYYY'),
             'solo_algunas_listas', case when o.listas is not null then true end,
             'productos', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('producto', s.name, 'desde_piezas', s.min_qty,
                                                                                 'precio', case when v_rol in ('admin', 'pos') then s.precio end)) order by s.name, s.min_qty)
                             from (select p.name, l.min_qty, l.precio from public.promocion_lineas l join public.products p on p.id = l.product_id
                                    where l.promocion_id = o.id order by p.name, l.min_qty limit 15) s)
           )) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_nota := case when v_rol not in ('admin', 'pos') then 'Sin precios para tu rol.' end;

  elsif v_area = 'gastos' then
    with g as (
      select e.categoria, count(*) n, sum(e.monto) monto, sum(coalesce(e.iva, 0)) iva
        from public.expenses e where e.fecha between v_mes and v_hoy and e.cancelado_at is null group by e.categoria
    ),
    o as (select g.*, row_number() over (order by g.monto desc) rn from g)
    select coalesce(sum(o.n), 0)::int, coalesce(jsonb_agg(jsonb_build_object('categoria', o.categoria, 'gastos', o.n, 'monto', round(o.monto, 2), 'iva', round(o.iva, 2))
                                                order by o.rn) filter (where o.rn <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_resumen := jsonb_build_object('del', to_char(v_mes, 'DD/MM/YYYY'), 'al', to_char(v_hoy, 'DD/MM/YYYY'),
      'total_mes', (select round(coalesce(sum(e.monto), 0), 2) from public.expenses e where e.fecha between v_mes and v_hoy and e.cancelado_at is null));
    v_nota := 'total = número de gastos del mes (sin cancelados); casos = por categoría.';

  elsif v_area = 'choferes' then
    with ch as (
      select p.id from public.profiles p
       where p.role_id = 'driver' and p.active and (not coalesce(p.interna, false) or public._es_interna())
    ),
    o as (
      select ch.id, g.estado, g.desde as gps_desde, u.at as ult_at,
             row_number() over (order by u.at desc nulls last) n, count(*) over () nt
        from ch
        left join public.chofer_gps_estado g on g.driver_id = ch.id
        left join lateral (select x.at from public.chofer_ubicaciones x where x.driver_id = ch.id order by x.at desc limit 1) u on true
    )
    select coalesce(max(nt), 0)::int, coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'chofer', public._ia_eq_quien(o.id),
             'gps', case o.estado when 'activo' then 'activo' when 'denegado' then 'permiso de ubicación negado' when 'no_disponible' then 'sin GPS disponible' end
                    || coalesce(' desde ' || public._ia_eq_fecha(o.gps_desde), ''),
             'ultima_ubicacion', public._ia_eq_fecha(o.ult_at),
             'minutos_desde_ultima', case when o.ult_at is not null then floor(extract(epoch from (now() - o.ult_at)) / 60)::int end,
             'en_ruta', (select jsonb_agg(jsonb_build_object('folio', od.external_ref, 'estado', public._ia_eq_estado(s.status),
                                                             'cliente', coalesce(nullif(btrim(od.shipping_meta -> 'customer' ->> 'name'), ''), (select full_name from public.customers where id = od.customer_id)))
                                          order by s.created_at)
                           from public.shipments s join public.orders od on od.id = s.order_id
                          where s.driver_id = o.id and s.status in ('por_despachar', 'despachado', 'in_transit', 'out_for_delivery', 'incident')),
             'entregados_hoy', (select count(*) from public.shipments s where s.driver_id = o.id and s.status = 'delivered' and s.delivered_at >= public._kpi_inicio(v_hoy))
           )) order by o.n) filter (where o.n <= 25), '[]'::jsonb)
      into v_total, v_casos from o;
    v_nota := 'La ubicación solo se guarda mientras el chofer tiene entregas en ruta; el mapa está en «Choferes en ruta».';
  end if;

  return jsonb_strip_nulls(jsonb_build_object('area', v_area, 'total', v_total, 'casos', v_casos, 'resumen', v_resumen, 'nota', v_nota));
end;
$function$;

-- Ayudantes: solo para estas funciones (no se exponen).
revoke all on function public._ia_eq_quien(uuid) from public, anon, authenticated;
revoke all on function public._ia_eq_jsonb(text) from public, anon, authenticated;
revoke all on function public._ia_eq_fecha(timestamptz) from public, anon, authenticated;
revoke all on function public._ia_eq_estado(text) from public, anon, authenticated;

revoke all on function public.ia_eq_historia(text) from public, anon;
revoke all on function public.ia_eq_historia_cliente(uuid) from public, anon;
revoke all on function public.ia_eq_historia_producto(text) from public, anon;
revoke all on function public.ia_eq_area(text) from public, anon;
grant execute on function public.ia_eq_historia(text) to authenticated;
grant execute on function public.ia_eq_historia_cliente(uuid) to authenticated;
grant execute on function public.ia_eq_historia_producto(text) to authenticated;
grant execute on function public.ia_eq_area(text) to authenticated;
comment on function public.ia_eq_historia(text) is 'Asistente del equipo: línea de tiempo de un pedido (quién, cuándo, qué). Montos solo para Dirección y la vendedora del pedido.';
comment on function public.ia_eq_historia_cliente(uuid) is 'Asistente del equipo: últimos 40 eventos de un cliente. Alcance de cliente_360.';
comment on function public.ia_eq_historia_producto(text) is 'Asistente del equipo: últimos 40 movimientos de inventario de un producto. Dirección y Almacén; costo solo Dirección.';
comment on function public.ia_eq_area(text) is 'Asistente del equipo: resumen vivo por área (compras, custodias, cotizaciones, cierre_caja, comisiones, promociones, gastos, choferes) según el rol.';
