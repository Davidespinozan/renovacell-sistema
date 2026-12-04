-- REGRESAR A PREPARAR (4 dic 2026, Alberto: «si le doy empacar a un pedido, no lo puedo regresar; dame un botón para regresar
-- por si me equivoco»). Almacén regresa un pedido EMPACADO que todavía no sale a «Por preparar»:
--   · el producto vuelve a su lote (kardex append-only: un movimiento 'ajuste' POSITIVO ligado al pedido y al renglón, con la
--     referencia «Regreso a preparar <folio>: <motivo>»). Convención: un 'ajuste' con order_item_id = regreso de esa salida.
--   · el pedido vuelve a Pagado (si está pagado) o Por cobrar (crédito / pago parcial), y se puede volver a preparar.
--   · si ya tiene guía de paquetería o ya salió con el chofer, NO se regresa (primero se anula la guía / se usa devolución).
--     Una asignación a chofer que aún no sale se cancela sola.
--   · las funciones que suman «lo que salió» de un pedido ahora cuentan neto de esos regresos (cancelar, devolución,
--     conciliación y utilidad), para que volver a preparar no duplique salidas ni devoluciones.
-- Solo funciones: sin ALTER de tablas ni índices.

create or replace function public.regresar_a_preparar(p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public.auth_role();
  v_ord record; r record;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_ref text; v_nuevo text; v_piezas int := 0; v_attempt text; v_quien text;
begin
  if not (v_rol = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: solo Almacén o Dirección regresan un pedido a preparar';
  end if;
  if length(v_motivo) < 3 then
    raise exception 'MOTIVO_REQUERIDO: escribe por qué lo regresas';
  end if;

  select id, status, payment_status, external_ref into v_ord from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if v_ord.status <> 'packed' then
    raise exception 'PEDIDO_NO_EMPACADO: solo se regresa un pedido preparado que no ha salido (está %)', v_ord.status;
  end if;
  if exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'PEDIDO_CANCELADO: el pedido está cancelado';
  end if;

  select status into v_attempt from public.shipping_attempts
   where order_id = p_order and status in ('pending','succeeded','unknown_requires_reconciliation') limit 1;
  if found then
    raise exception 'GUIA_ACTIVA: el pedido ya tiene guía de paquetería; primero hay que anularla';
  end if;
  if exists (select 1 from public.shipments s
              where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado'
                and (s.dispatched_at is not null or s.status in ('despachado','in_transit','out_for_delivery','delivered','incident')
                     or nullif(btrim(coalesce(s.tracking_number, '')), '') is not null)) then
    raise exception 'YA_SALIO: el pedido ya salió o ya tiene guía; no se puede regresar a preparar';
  end if;

  v_ref := 'Regreso a preparar ' || coalesce(v_ord.external_ref, p_order::text) || ': ' || left(v_motivo, 200);

  -- lotes en orden determinista (mismo orden que surtir_pedido: evita deadlocks)
  perform 1 from public.lots where id in (select m.lot_id from public.inventory_movements m where m.order_id = p_order)
   order by id for update;

  for r in
    select m.lot_id, m.order_item_id, sum(-m.change)::int as neto
      from public.inventory_movements m
     where m.order_id = p_order
       and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
     group by m.lot_id, m.order_item_id
    having sum(-m.change) > 0
     order by m.lot_id
  loop
    update public.lots set quantity = quantity + r.neto where id = r.lot_id;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, order_id, order_item_id)
    values (r.lot_id, r.neto, 'ajuste', v_ref, v_uid, p_order, r.order_item_id);
    v_piezas := v_piezas + r.neto;
  end loop;

  -- asignación a chofer que todavía no sale: se cancela (se vuelve a asignar al empacar de nuevo)
  update public.shipments set status = 'cancelado'
   where order_id = p_order and dispatched_at is null and coalesce(status, '') not in ('cancelado','despachado','in_transit','out_for_delivery','delivered','incident');

  v_nuevo := case when v_ord.payment_status = 'paid' then 'paid' else 'pending_payment' end;
  perform public._w1_trusted(true);
  update public.orders set status = v_nuevo where id = p_order;
  perform public._w1_trusted(false);
  update public.order_items set lot_id = null where order_id = p_order;

  begin
    delete from public.notifications
     where body = format('Pedido %s surtido · por empacar', v_ord.external_ref) and roles @> array['warehouse'];
  exception when others then raise warning 'REGRESO: no se limpió el aviso de % (%)', v_ord.external_ref, sqlerrm;
  end;

  select coalesce(nullif(btrim(full_name), ''), case v_rol when 'admin' then 'Dirección' else 'Almacén' end)
    into v_quien from public.profiles where id = v_uid;
  v_quien := coalesce(v_quien, case v_rol when 'admin' then 'Dirección' else 'Almacén' end);
  begin
    perform public.log_audit('Regresado a preparar', coalesce(v_ord.external_ref, p_order::text), 'Motivo: ' || v_motivo, v_quien);
    perform public._cc_notificar('regreso_preparar', null, null, array['admin','warehouse'],
      v_quien || ' regresó el pedido ' || coalesce(v_ord.external_ref, '') || ' a «Por preparar». Motivo: «' || left(v_motivo, 160) || '»',
      'surtido', 'regreso_preparar:' || p_order::text || ':' || extract(epoch from now())::bigint::text);
  exception when others then raise warning 'REGRESO: aviso/bitácora fallaron para % (%)', v_ord.external_ref, sqlerrm;
  end;

  return jsonb_build_object('order_id', p_order, 'folio', v_ord.external_ref, 'status', v_nuevo, 'piezas', v_piezas);
end;
$function$;

revoke all on function public.regresar_a_preparar(uuid, text) from public, anon;
grant execute on function public.regresar_a_preparar(uuid, text) to authenticated;

-- cancelar_pedido: neto de regresos a preparar
CREATE OR REPLACE FUNCTION public.cancelar_pedido(p_op_id uuid, p_order uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.auth_role(); v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_o record; v_c record; v_money text; v_review text; v_ret uuid; v_attempt text;
  v_cobrado numeric; v_liberado boolean;
begin
  if not (v_role = any (array['admin','billing','doctor'])) then
    raise exception 'NO_AUTORIZADO: tu rol no cancela pedidos';
  end if;
  v_req := jsonb_build_object('order', p_order, 'reason', p_reason);
  v_prev := public._w1_op_begin(p_op_id, 'cancelacion', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into v_o from public.orders where id = p_order for update;
  if not found or (v_role = 'doctor' and v_o.doctor_id is distinct from v_uid) then
    raise exception 'PEDIDO_INEXISTENTE';
  end if;

  -- Ya cancelado ⇒ CERO efecto adicional (idempotencia natural por pedido).
  select * into v_c from public.order_cancellations where order_id = p_order;
  if found then
    v_res := jsonb_build_object('status', 'already_cancelled', 'order_id', p_order, 'prior_status', v_c.prior_status,
               'refund_review', v_c.refund_review, 'return_id', v_c.return_id);
    return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
  end if;
  if v_o.status = 'cancelled' then
    v_res := jsonb_build_object('status', 'already_cancelled', 'order_id', p_order);
    return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
  end if;

  if v_o.status in ('shipped','delivered','fulfilled') then
    raise exception 'USAR_DEVOLUCION: el pedido ya salió o se entregó (%); registra una devolución', v_o.status;
  end if;
  if v_o.status not in ('draft','pending_payment','paid','picking','packed') then
    raise exception 'ESTADO_INVALIDO: %', v_o.status;
  end if;
  -- BLOQUE1 · factura vigente: primero se cancela el CFDI (Facturación → Cancelar CFDI), luego el pedido.
  if coalesce(v_o.invoice_meta -> 'cancel' ->> 'status', '') <> 'cancelada'
     and (exists (select 1 from public.fiscal_documents fd where fd.order_id = p_order and fd.kind = 'ingreso'
                   and fd.status in ('timbrado','en_proceso','incierto'))
          or (v_o.invoice_meta ->> 'status' = 'timbrada' and coalesce(v_o.invoice_meta ->> 'simulated', 'false') <> 'true')) then
    raise exception 'CFDI_VIGENTE: el pedido % tiene factura vigente. Primero cancela la factura en Facturación (Cancelar CFDI) y después el pedido',
      coalesce(v_o.external_ref, p_order::text) using errcode = 'check_violation';
  end if;

  -- W2 · fuente canónica del dinero: el LIBRO y las declaraciones (sin shipping_meta).
  select cobrado_neto, liberado into v_cobrado, v_liberado from public.v_order_money where order_id = p_order;
  v_money := case
    when v_o.payment_status = 'paid' or coalesce(v_cobrado, 0) > 0 then 'pago_registrado'
    when exists (select 1 from public.payment_claims c where c.order_id = p_order and c.status = 'reportado')
      then 'pago_reportado_en_revision'
    when v_o.stripe_payment_id is not null then 'stripe'
    else null end;

  if v_o.status in ('draft','pending_payment') and v_money is null and not coalesce(v_liberado, false) then
    null;  -- antes de pagar y sin liberar: doctor (su pedido) o staff autorizado (admin/billing)
  elsif v_role <> 'admin' then
    raise exception 'CANCELACION_REQUIERE_DIRECCION: pedido % (%)%: solo Dirección puede cancelarlo',
      coalesce(v_o.external_ref, p_order::text), v_o.status,
      case when v_money is not null then ' con evidencia de pago'
           when coalesce(v_liberado, false) then ' con crédito autorizado' else '' end;
  end if;
  if v_role <> 'doctor' and nullif(btrim(p_reason), '') is null then
    raise exception 'MOTIVO_REQUERIDO: la cancelación requiere motivo';
  end if;
  v_review := case when v_money is not null then 'pendiente_revision' else 'no_aplica' end;

  if v_o.status = 'packed' then
    select status into v_attempt from public.shipping_attempts
     where order_id = p_order and status in ('pending','succeeded','unknown_requires_reconciliation') limit 1;
    if found then
      raise exception 'GUIA_ACTIVA: el pedido tiene una guía en estado %; %', v_attempt,
        case when v_attempt = 'unknown_requires_reconciliation' then 'requiere reconciliación con la paquetería antes de cancelar'
             when v_attempt = 'pending' then 'hay una guía en proceso'
             else 'Dirección debe registrar su anulación manual antes de cancelar' end;
    end if;
    if exists (select 1 from public.shipments
                where order_id = p_order
                  and (dispatched_at is not null or status in ('despachado','out_for_delivery','delivered','incident'))) then
      raise exception 'USAR_DEVOLUCION: el pedido ya salió con el chofer/paquetería';
    end if;

    -- REGRESO A PREPARAR (4 dic 2026): lo que se regresó con «Regresar a Preparar» (ajuste ligado al renglón) ya volvió al lote;
    -- solo se devuelve lo que sigue fuera (neto).
    if exists (select 1 from public.inventory_movements m where m.order_id = p_order and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
                group by m.order_item_id, m.lot_id having sum(-m.change) > 0) then
      v_ret := gen_random_uuid();
      insert into public.stock_returns (id, order_id, origin, notes, created_by)
      values (v_ret, p_order, 'cancelacion', btrim(p_reason), v_uid);
      insert into public.stock_return_lines (return_id, order_id, order_item_id, product_id, lot_id, qty)
      select v_ret, p_order, m.order_item_id, l.product_id, m.lot_id, sum(-m.change)
        from public.inventory_movements m join public.lots l on l.id = m.lot_id
       where m.order_id = p_order and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
       group by m.order_item_id, l.product_id, m.lot_id
      having sum(-m.change) > 0;
    end if;

    update public.shipments set status = 'cancelado'
     where order_id = p_order and dispatched_at is null
       and coalesce(status, '') not in ('despachado','out_for_delivery','delivered','incident');
  end if;

  perform public._w1_trusted(true);
  update public.orders set status = 'cancelled' where id = p_order;
  perform public._w1_trusted(false);

  insert into public.order_cancellations (order_id, op_id, prior_status, reason, cancelled_by, actor_role,
                                          money_signal, refund_review, return_id)
  values (p_order, p_op_id, v_o.status, nullif(btrim(p_reason), ''), v_uid, v_role, v_money, v_review, v_ret);

  v_res := jsonb_build_object('status', 'applied', 'order_id', p_order, 'prior_status', v_o.status,
             'refund_review', v_review, 'money_signal', v_money, 'return_id', v_ret,
             'reingreso_pendiente', v_ret is not null, 'cobrado_neto', coalesce(v_cobrado, 0));
  return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
end;
$function$;

-- recibir_devolucion: neto de regresos a preparar
CREATE OR REPLACE FUNCTION public.recibir_devolucion(p_op_id uuid, p_order uuid, p_lines jsonb, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_o record; r record; v_out int; v_prev_ret int; v_item uuid; v_n int := 0; v_q int := 0;
begin
  if not (public.auth_role() = any (array['admin','warehouse'])) then
    raise exception 'NO_AUTORIZADO: sin permiso para recibir devoluciones';
  end if;
  v_req := jsonb_build_object('order', p_order, 'lines', p_lines, 'notes', p_notes);
  v_prev := public._w1_op_begin(p_op_id, 'recepcion_devolucion', v_req);
  if v_prev is not null then return v_prev; end if;

  select id, status into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: no hay devolución sin pedido previo'; end if;
  if v_o.status = 'cancelled' or exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'DEVOLUCION_NO_PERMITIDA: el pedido está cancelado';
  end if;
  if v_o.status not in ('shipped','delivered','fulfilled') then
    raise exception 'DEVOLUCION_NO_PERMITIDA: el pedido está % %', v_o.status,
      case when v_o.status = 'packed' then ' (si no ha salido, cancélalo)' else '' end;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'RENGLONES_REQUERIDOS';
  end if;

  for r in select x.lot_id, x.qty, x.inspection from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text) loop
    if r.qty is null or r.qty <= 0 then raise exception 'CANTIDAD_INVALIDA: cada renglón debe ser mayor a cero'; end if;
    if r.inspection is null or r.inspection not in ('ok','dañado') then
      raise exception 'INSPECCION_REQUERIDA: indica ok o dañado por renglón';
    end if;
    if r.lot_id is null or not exists (select 1 from public.lots where id = r.lot_id) then raise exception 'LOTE_INEXISTENTE'; end if;
  end loop;

  for r in select x.lot_id, sum(x.qty) as q from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text) group by x.lot_id loop
    select coalesce(sum(-m.change), 0) into v_out from public.inventory_movements m
     where m.order_id = p_order and m.lot_id = r.lot_id and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null));
    if v_out = 0 then raise exception 'LOTE_NO_SURTIDO_EN_PEDIDO: el lote % no salió en este pedido', r.lot_id; end if;
    select coalesce(sum(qty), 0) into v_prev_ret from public.stock_return_lines where order_id = p_order and lot_id = r.lot_id;
    if r.q + v_prev_ret > v_out then
      raise exception 'DEVOLUCION_EXCEDE_SURTIDO: lote %: surtido %, ya devuelto %, solicitado %', r.lot_id, v_out, v_prev_ret, r.q;
    end if;
  end loop;

  insert into public.stock_returns (id, order_id, origin, notes, created_by)
  values (p_op_id, p_order, 'devolucion', nullif(btrim(p_notes), ''), v_uid);

  for r in
    select x.lot_id, x.qty, x.inspection, x.notes, l.product_id, l.expiry_date
      from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text, notes text)
      join public.lots l on l.id = x.lot_id
  loop
    select case when count(distinct m.order_item_id) = 1 then min(m.order_item_id::text)::uuid end into v_item
      from public.inventory_movements m
     where m.order_id = p_order and m.lot_id = r.lot_id and m.reason in ('surtido','venta');
    insert into public.stock_return_lines (return_id, order_id, order_item_id, product_id, lot_id, qty,
                                           inspection, inspected_by, inspected_at, notes)
    values (p_op_id, p_order, v_item, r.product_id, r.lot_id, r.qty,
            case when public.lote_caducado(r.expiry_date) then 'caducado' else r.inspection end,
            v_uid, now(), nullif(btrim(r.notes), ''));
    v_n := v_n + 1; v_q := v_q + r.qty;
  end loop;

  v_res := jsonb_build_object('status', 'applied', 'return_id', p_op_id, 'order_id', p_order, 'renglones', v_n, 'cantidad', v_q);
  return public._w1_op_finish(p_op_id, 'recepcion_devolucion', v_req, v_res);
end;
$function$;

-- conciliar_inventario: neto de regresos a preparar
CREATE OR REPLACE FUNCTION public.conciliar_inventario()
 RETURNS TABLE(check_id text, severidad text, entidad text, entidad_id uuid, detalle text, esperado numeric, obtenido numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección'; end if;
  return query
  -- C1: existencia del lote = Σ kardex
  select 'C1_lote_kardex', 'error', 'lot', l.id, l.lot_code, coalesce(m.s, 0)::numeric, l.quantity::numeric
    from public.lots l
    left join (select lot_id, sum(change) s from public.inventory_movements group by 1) m on m.lot_id = l.id
   where l.quantity <> coalesce(m.s, 0)
  union all
  -- C2: acumulado de compra = Σ recepciones de orden − correcciones
  select 'C2_compra_acumulado', 'error', 'replenishment', r.id, r.status,
         (coalesce(rc.s, 0) - coalesce(cc.s, 0))::numeric, r.received_qty::numeric
    from public.replenishments r
    left join (select replenishment_id, sum(qty) s from public.purchase_receipts where kind = 'orden' group by 1) rc
           on rc.replenishment_id = r.id
    left join (select pr.replenishment_id, sum(-m.change) s
                 from public.inventory_movements m join public.purchase_receipts pr on pr.id = m.receipt_id
                where m.reason = 'correccion_recepcion' and pr.kind = 'orden' group by 1) cc
           on cc.replenishment_id = r.id
   where r.received_qty <> coalesce(rc.s, 0) - coalesce(cc.s, 0)
  union all
  -- C3: todo renglón de un pedido surtido/entregado tiene exactamente sus salidas
  select 'C3_renglon_salidas', 'error', 'order_item', oi.id, o.external_ref, oi.qty::numeric, coalesce(s.s, 0)::numeric
    from public.order_items oi join public.orders o on o.id = oi.order_id
    left join (select m.order_item_id, sum(-m.change) s from public.inventory_movements m
                where (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null)) group by 1) s on s.order_item_id = oi.id
   where o.status in ('packed','shipped','delivered','fulfilled') and oi.qty <> coalesce(s.s, 0)
  union all
  -- C4: disposición vendible ⇔ exactamente su reingreso; merma ⇔ ninguno
  select 'C4_disposicion_movimiento', 'error', 'return_line', rl.id, coalesce(rl.disposition, 'pendiente'),
         (case when rl.disposition = 'vendible' then rl.qty else 0 end)::numeric, coalesce(mm.s, 0)::numeric
    from public.stock_return_lines rl
    left join (select return_line_id, sum(change) s from public.inventory_movements
                where return_line_id is not null group by 1) mm on mm.return_line_id = rl.id
   where coalesce(mm.s, 0) <> case when rl.disposition = 'vendible' then rl.qty else 0 end
  union all
  -- C5: devuelto ≤ surtido por pedido + lote
  select 'C5_devuelto_excede', 'error', 'order', x.order_id, x.lot_id::text, x.salido::numeric, x.devuelto::numeric
    from (select rl.order_id, rl.lot_id, sum(rl.qty) devuelto,
                 (select coalesce(sum(-m.change), 0) from public.inventory_movements m
                   where m.order_id = rl.order_id and m.lot_id = rl.lot_id and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))) salido
            from public.stock_return_lines rl group by 1, 2) x
   where x.devuelto > x.salido
  union all
  -- C6: pendientes físicos (stock físico esperado = lote + esto)
  select 'C6_pendiente_fisico', 'info', 'return_line', rl.id,
         case when rl.inspection is null then 'reingreso por confirmar (Almacén)' else 'disposición pendiente (Dirección)' end,
         rl.qty::numeric, null::numeric
    from public.stock_return_lines rl where rl.disposition is null
  union all
  -- C7 (alerta W2): cancelado con evidencia de pago sin marca de reembolso
  select 'C7_pago_tras_cancelar', 'alerta', 'order', o.id, o.external_ref, null::numeric, null::numeric
    from public.orders o left join public.order_cancellations c on c.order_id = o.id
   where o.status = 'cancelled'
     and (o.payment_status = 'paid' or (o.shipping_meta -> 'transfer' -> 'review' ->> 'status') = 'confirmed'
          or o.stripe_payment_id is not null)
     and coalesce(c.refund_review, 'no_aplica') = 'no_aplica'
  union all
  -- C8: caducados con existencia (no vendibles)
  select 'C8_caducado_en_stock', 'info', 'lot', l.id, l.lot_code || ' · caducó ' || l.expiry_date, null::numeric, l.quantity::numeric
    from public.lots l where public.lote_caducado(l.expiry_date) and l.quantity > 0
  union all
  -- C9 (D-06): bajas de almacén de los últimos 30 días, para revisión de Dirección
  select 'C9_baja_almacen', 'info', 'movement', m.id, m.reason || ' · ' || coalesce(m.reference, ''), null::numeric, m.change::numeric
    from public.inventory_movements m
   where m.reason in ('merma','ajuste') and m.change < 0 and m.created_at >= now() - interval '30 days';
end;
$function$;

-- kpi_resultado: neto de regresos a preparar
CREATE OR REPLACE FUNCTION public.kpi_resultado(p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ventas numeric; v_dev numeric; v_netas numeric;
  v_vendidas numeric; v_salidas numeric; v_sin_costo numeric; v_sin_surtir numeric;
  v_costo numeric; v_gastos numeric; v_mermas numeric; v_merma_sin numeric;
  v_ok boolean; v_ok_neta boolean; v_bruta numeric; v_neta numeric; v_pct int;
begin
  if public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: costo y utilidad son de Dirección';
  end if;
  if p_desde is not null and p_hasta is not null and p_hasta < p_desde then
    raise exception 'PERIODO_INVALIDO: el periodo termina antes de empezar';
  end if;

  select coalesce(sum(v.total), 0) into v_ventas from public._kpi_ventas(p_desde, p_hasta) v;

  select coalesce(sum(r.monto), 0) into v_dev
    from public.refunds r
   where r.order_id in (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v);
  v_netas := v_ventas - v_dev;

  -- Por pedido: lo vendido contra lo que realmente salió del almacén.
  with ventas as (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v),
  vendidas as (
    select oi.order_id, sum(oi.qty)::numeric as qty
      from public.order_items oi join ventas v on v.order_id = oi.order_id
     where oi.product_id is not null
     group by oi.order_id
  ),
  mov as (
    select m.order_id,
           coalesce(sum(-m.change) filter (where (m.reason in ('surtido', 'venta') and m.change < 0) or (m.reason = 'ajuste' and m.order_item_id is not null)), 0)::numeric as salidas,
           coalesce(sum(case when m.reason = 'ajuste' then -m.change else abs(m.change) end) filter (where m.unit_cost is null), 0)::numeric as sin_costo,
           coalesce(sum(-m.change * m.unit_cost), 0) as costo   -- salida suma, regreso resta; NULL no aporta
      from public.inventory_movements m join ventas v on v.order_id = m.order_id
     where (m.reason in ('surtido', 'venta') and m.change < 0)
        or (m.reason in ('cancelacion', 'devolucion') and m.change > 0)
        or (m.reason = 'ajuste' and m.order_item_id is not null)   -- REGRESO A PREPARAR: deshace la salida
     group by m.order_id
  )
  select coalesce(sum(coalesce(vd.qty, 0)), 0),
         coalesce(sum(coalesce(mv.salidas, 0)), 0),
         coalesce(sum(coalesce(mv.sin_costo, 0)), 0),
         coalesce(sum(greatest(coalesce(vd.qty, 0) - coalesce(mv.salidas, 0), 0)), 0),
         coalesce(sum(coalesce(mv.costo, 0)), 0)
    into v_vendidas, v_salidas, v_sin_costo, v_sin_surtir, v_costo
    from ventas v
    left join vendidas vd on vd.order_id = v.order_id
    left join mov mv on mv.order_id = v.order_id;

  select coalesce(sum(g.monto), 0) into v_gastos
    from public.expenses g
   where g.cancelado_at is null and (p_desde is null or g.fecha >= p_desde) and (p_hasta is null or g.fecha <= p_hasta);   -- cancelados no cuentan

  select coalesce(sum(-m.change * m.unit_cost), 0),
         coalesce(sum(-m.change) filter (where m.unit_cost is null), 0)
    into v_mermas, v_merma_sin
    from public.inventory_movements m
   where m.reason = 'merma' and m.change < 0
     and (p_desde is null or m.created_at >= public._kpi_inicio(p_desde))
     and (p_hasta is null or m.created_at <  public._kpi_inicio(p_hasta + 1));

  v_ok      := v_sin_costo = 0 and v_sin_surtir = 0;
  v_ok_neta := v_ok and v_merma_sin = 0;
  v_bruta   := case when v_ok then v_netas - v_costo end;
  v_neta    := case when v_ok_neta then v_netas - v_costo - v_gastos - v_mermas end;
  -- Cobertura: unidades vendidas cuyo costo se conoce. Nunca dice 100 si no es confiable.
  v_pct := case when v_vendidas <= 0 then 100
                else floor(100 * greatest(v_vendidas - v_sin_surtir - v_sin_costo, 0) / v_vendidas)::int end;
  if not v_ok then v_pct := least(v_pct, 99); end if;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'ventas', v_ventas,
    'devoluciones', v_dev,
    'ventas_netas', v_netas,
    'unidades_vendidas', v_vendidas,
    'unidades_sin_costo', v_sin_costo,
    'unidades_sin_surtir', v_sin_surtir,
    'cobertura_pct', v_pct,
    'costo_confiable', v_ok,
    'costo_ventas_conocido', v_costo,
    'costo_ventas', case when v_ok then v_costo end,
    'utilidad_bruta', v_bruta,
    'margen_bruto_pct', case when v_ok and v_netas > 0 then round(100 * v_bruta / v_netas, 1) end,
    'gastos', v_gastos,
    'mermas_conocidas', v_mermas,
    'merma_unidades_sin_costo', v_merma_sin,
    'utilidad_neta_confiable', v_ok_neta,
    'utilidad_neta', v_neta,
    'margen_neto_pct', case when v_ok_neta and v_netas > 0 then round(100 * v_neta / v_netas, 1) end);
end;
$function$;
