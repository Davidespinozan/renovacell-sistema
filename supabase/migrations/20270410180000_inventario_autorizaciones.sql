-- ============================================================================
-- 10 dic 2026 · DUEÑO (pedido de Claudia): Alberto también decide el destino de las devoluciones, pero las MERMAS y
-- CORRECCIONES de inventario que pide Almacén / Auxiliar necesitan autorización de Dirección.
--   · inventario_autorizaciones: la solicitud (pendiente → aprobada / rechazada), idempotente por op_id.
--   · ajustar_lote: si lo pide warehouse/packing (no custodia) se guarda la solicitud y NO mueve inventario.
--   · disponer_devolucion: warehouse puede; «vendible» se aplica, «merma» queda como solicitud.
--   · inv_autorizacion_decidir: Dirección aprueba (se aplica con su usuario) o rechaza (con nota).
-- Rollback: recrear ajustar_lote (20270410150000) y disponer_devolucion previos; drop inv_autorizacion_decidir y la tabla.
-- ============================================================================
create table if not exists public.inventario_autorizaciones (
  id uuid primary key default gen_random_uuid(),
  op_id uuid not null unique,
  tipo text not null check (tipo in ('merma', 'ajuste', 'correccion_recepcion', 'devolucion_merma')),
  lot_id uuid references public.lots(id),
  delta integer,
  kind text,
  reason text,
  receipt_id uuid,
  return_line_ids uuid[],
  resumen text not null,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  solicitado_por uuid,
  solicitado_rol text,
  created_at timestamptz not null default now(),
  decidido_por uuid,
  decidido_at timestamptz,
  nota_decision text,
  error_aplicar text
);
create index if not exists inventario_autorizaciones_pend on public.inventario_autorizaciones (created_at desc) where estado = 'pendiente';
alter table public.inventario_autorizaciones enable row level security;
drop policy if exists inv_aut_leer on public.inventario_autorizaciones;
create policy inv_aut_leer on public.inventario_autorizaciones for select to authenticated
  using (public.auth_role() in ('admin', 'warehouse', 'packing'));
revoke all on public.inventario_autorizaciones from anon;
revoke insert, update, delete on public.inventario_autorizaciones from authenticated;
grant select on public.inventario_autorizaciones to authenticated;

CREATE OR REPLACE FUNCTION public.ajustar_lote(p_op_id uuid, p_lot uuid, p_delta integer, p_kind text, p_reason text, p_receipt_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.auth_role(); v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_lot record; v_aut uuid; v_rc record; v_rep record; v_corr int; v_new_rec int; v_new_status text;
begin
  if p_kind is null or p_kind not in ('merma','ajuste','correccion_recepcion') then
    raise exception 'TIPO_AJUSTE_INVALIDO: usa merma, ajuste o correccion_recepcion';
  end if;
  if p_delta is null or p_delta = 0 then raise exception 'CANTIDAD_INVALIDA: el ajuste no puede ser cero'; end if;
  if p_kind = 'merma' and p_delta > 0 then raise exception 'MERMA_DEBE_SER_NEGATIVA: una merma solo da de baja'; end if;
  if p_kind = 'correccion_recepcion' and p_delta > 0 then
    raise exception 'CORRECCION_DEBE_SER_NEGATIVA: si faltó capturar, registra otra recepción';
  end if;
  if p_delta > 0 or p_kind = 'correccion_recepcion' then
    if v_role not in ('admin', 'warehouse') then
      raise exception 'NO_AUTORIZADO: % positivo/corrección de recepción requiere Dirección', p_kind;
    end if;
  elsif not (v_role = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: sin permiso para dar de baja inventario';
  end if;

  v_req := jsonb_build_object('lot', p_lot, 'delta', p_delta, 'kind', p_kind, 'reason', p_reason, 'receipt', p_receipt_id);
  v_prev := public._w1_op_begin(p_op_id, 'ajuste', v_req);
  if v_prev is not null then return v_prev; end if;

  if nullif(btrim(p_reason), '') is null then raise exception 'MOTIVO_REQUERIDO: toda baja/ajuste requiere motivo'; end if;
  -- TRAZABILIDAD (10 dic 2026): ajuste y merma explican qué pasó («tipo · lote · explicación»).
  if p_kind in ('ajuste', 'merma') and p_reason not like 'custodia %' and length(btrim(split_part(p_reason, ' · ', 3))) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo qué pedido, quién contó o dónde estaba';
  end if;
  if p_lot is null then raise exception 'LOTE_REQUERIDO'; end if;
  select * into v_lot from public.lots where id = p_lot for update;
  if not found then raise exception 'LOTE_INEXISTENTE'; end if;

  -- AUTORIZACIÓN DE DIRECCIÓN (10 dic 2026, dueño): mermas y correcciones que pide Almacén / Auxiliar no se aplican
  -- solas: quedan como solicitud y se aplican cuando Dirección aprueba (inv_autorizacion_decidir). Las bajas de
  -- custodia («custodia …») siguen su propio flujo.
  if v_role in ('warehouse', 'packing') and p_reason not like 'custodia %' then
    if p_delta < 0 and v_lot.quantity + p_delta < 0 then
      raise exception 'INVENTARIO_INSUFICIENTE: el lote % tiene % y la baja es de %', v_lot.lot_code, v_lot.quantity, -p_delta;
    end if;
    insert into public.inventario_autorizaciones (op_id, tipo, lot_id, delta, kind, reason, receipt_id, resumen, solicitado_por, solicitado_rol)
    values (p_op_id, p_kind, p_lot, p_delta, p_kind, btrim(p_reason), p_receipt_id,
            (case p_kind when 'merma' then 'Merma' when 'ajuste' then 'Corrección' else 'Corrección de recepción' end)
              || ' · lote ' || v_lot.lot_code || ' · ' || case when p_delta > 0 then '+' else '' end || p_delta::text || ' · ' || btrim(p_reason),
            v_uid, v_role)
    returning id into v_aut;
    perform public._cc_notificar('inv_autorizacion', null, null, array['admin'],
      'Almacén pide autorizar: ' || (case p_kind when 'merma' then 'merma' else 'corrección' end) || ' del lote ' || v_lot.lot_code
        || ' (' || case when p_delta > 0 then '+' else '' end || p_delta::text || ')',
      'av_control_inv', 'inv_aut:' || v_aut::text);
    v_res := jsonb_build_object('status', 'pendiente_autorizacion', 'autorizacion_id', v_aut, 'lot_id', p_lot, 'delta', p_delta, 'kind', p_kind);
    return public._w1_op_finish(p_op_id, 'ajuste', v_req, v_res);
  end if;

  if p_kind = 'correccion_recepcion' then
    if p_receipt_id is null then raise exception 'RECEPCION_REQUERIDA: la corrección se liga a su recepción'; end if;
    select * into v_rc from public.purchase_receipts where id = p_receipt_id;
    if not found then raise exception 'RECEPCION_INEXISTENTE'; end if;
    if v_rc.lot_id <> p_lot then raise exception 'RECEPCION_DE_OTRO_LOTE'; end if;
    select coalesce(sum(-change), 0) into v_corr from public.inventory_movements
     where receipt_id = p_receipt_id and reason = 'correccion_recepcion';
    if v_corr + (-p_delta) > v_rc.qty then
      raise exception 'CORRECCION_EXCEDE_RECEPCION: recibido %, ya corregido %, solicitado %', v_rc.qty, v_corr, -p_delta;
    end if;
    if v_rc.kind = 'orden' then
      select * into v_rep from public.replenishments where id = v_rc.replenishment_id for update;
      v_new_rec := v_rep.received_qty - (-p_delta);
      v_new_status := case
        when v_rep.status in ('recibida','cerrada_incompleta') then 'cerrada_incompleta'  -- nunca se reabre
        when v_new_rec = 0 then 'pendiente'
        else 'parcial' end;
      perform public._w1_trusted(true);
      update public.replenishments
         set received_qty = v_new_rec,
             status       = v_new_status,
             closed_by    = case when v_rep.status = 'recibida' then v_uid else closed_by end,
             closed_at    = case when v_rep.status = 'recibida' then now() else closed_at end,
             close_reason = case when v_rep.status = 'recibida' then 'Corrección de recepción: ' || btrim(p_reason) else close_reason end
       where id = v_rep.id;
      perform public._w1_trusted(false);
    end if;
  elsif p_receipt_id is not null then
    raise exception 'RECEPCION_NO_APLICA: solo la corrección de recepción referencia una recepción';
  end if;

  if p_delta < 0 then
    -- W2-C · W1-X1: la baja no puede comerse las unidades que están EN CUSTODIA.
    -- El piso es la existencia en poder de algún tenedor: esas unidades no están en
    -- el almacén y solo salen por el comando de pérdida de custodia (que registra la
    -- línea ANTES de llamar aquí, así que para él el piso ya bajó).
    update public.lots set quantity = quantity + p_delta
     where id = p_lot and quantity + p_delta >= public.custody_held(p_lot);
    if not found then
      if v_lot.quantity + p_delta >= 0 then
        raise exception 'CUSTODIA_EN_PODER: el lote % tiene % unidades en custodia; solo hay % disponibles para dar de baja',
          v_lot.lot_code, public.custody_held(p_lot), v_lot.quantity - public.custody_held(p_lot);
      end if;
      raise exception 'INVENTARIO_INSUFICIENTE: el lote % tiene % y la baja es de %', v_lot.lot_code, v_lot.quantity, -p_delta;
    end if;
  else
    update public.lots set quantity = quantity + p_delta where id = p_lot;
  end if;

  insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, receipt_id)
  values (p_lot, p_delta, p_kind, btrim(p_reason), v_uid, p_op_id, p_receipt_id);

  v_res := jsonb_build_object('status', 'applied', 'lot_id', p_lot, 'delta', p_delta, 'kind', p_kind,
             'quantity', v_lot.quantity + p_delta);
  return public._w1_op_finish(p_op_id, 'ajuste', v_req, v_res);
end;
$function$;

CREATE OR REPLACE FUNCTION public.disponer_devolucion(p_op_id uuid, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  r record; v_mermas jsonb; v_aut uuid; v_desc text; v_folio text; v_given int; v_distinct int; v_found int; v_v int := 0; v_m int := 0;
begin
  -- 10 dic 2026 (dueño): Almacén también decide el destino; «Merma» que pide Almacén necesita autorización de Dirección.
  if public.auth_role() not in ('admin', 'warehouse') then raise exception 'NO_AUTORIZADO: solo Dirección o Almacén disponen devoluciones'; end if;
  if public.auth_role() = 'warehouse' and p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    v_mermas := coalesce((select jsonb_agg(x) from jsonb_array_elements(p_lines) x where x ->> 'disposition' = 'merma'), '[]'::jsonb);
    if jsonb_array_length(v_mermas) > 0 and exists (select 1 from public.inventario_autorizaciones a where a.op_id = p_op_id) then
      null;   -- reintento de la misma solicitud: no se duplica
    elsif jsonb_array_length(v_mermas) > 0 then
      if exists (select 1 from public.inventario_autorizaciones a
                  where a.estado = 'pendiente' and a.tipo = 'devolucion_merma'
                    and a.return_line_ids && array(select (x ->> 'line_id')::uuid from jsonb_array_elements(v_mermas) x)) then
        raise exception 'AUTORIZACION_PENDIENTE: ya pediste autorizar esa merma; espera a Dirección';
      end if;
      if exists (select 1 from jsonb_array_elements(v_mermas) x join public.stock_return_lines rl on rl.id = (x ->> 'line_id')::uuid
                  where rl.disposition is not null or rl.inspection is null) then
        raise exception 'LINEA_YA_DISPUESTA';
      end if;
      select string_agg(coalesce(p.name, 'Producto') || ' ' || rl.qty::text || ' u (' || coalesce(l.lot_code, '') || ')', ', '), min(o.external_ref)
        into v_desc, v_folio
        from jsonb_array_elements(v_mermas) x join public.stock_return_lines rl on rl.id = (x ->> 'line_id')::uuid
        left join public.lots l on l.id = rl.lot_id left join public.products p on p.id = l.product_id
        left join public.orders o on o.id = rl.order_id;
      insert into public.inventario_autorizaciones (op_id, tipo, kind, return_line_ids, reason, resumen, solicitado_por, solicitado_rol)
      values (p_op_id, 'devolucion_merma', 'merma', array(select (x ->> 'line_id')::uuid from jsonb_array_elements(v_mermas) x),
              'Devolución ' || coalesce(v_folio, ''), 'Merma de devolución ' || coalesce(v_folio, '') || ' · ' || coalesce(v_desc, ''), v_uid, 'warehouse')
      on conflict (op_id) do nothing
      returning id into v_aut;
      if v_aut is not null then
        perform public._cc_notificar('inv_autorizacion', null, null, array['admin'],
          'Almacén pide autorizar merma de la devolución ' || coalesce(v_folio, '') || ': ' || coalesce(v_desc, ''), 'av_control_inv', 'inv_aut:' || v_aut::text);
      end if;
    end if;
    if jsonb_array_length(v_mermas) > 0 then
      p_lines := coalesce((select jsonb_agg(x) from jsonb_array_elements(p_lines) x where x ->> 'disposition' is distinct from 'merma'), '[]'::jsonb);
      if jsonb_array_length(p_lines) = 0 then
        return jsonb_build_object('status', 'pendiente_autorizacion', 'merma_pendiente', jsonb_array_length(v_mermas), 'vendible', 0, 'merma', 0);
      end if;
    end if;
  end if;
  v_req := jsonb_build_object('lines', p_lines);
  v_prev := public._w1_op_begin(p_op_id, 'disposicion_devolucion', v_req);
  if v_prev is not null then return v_prev; end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'RENGLONES_REQUERIDOS';
  end if;
  select count(*), count(distinct x.line_id), count(rl.id) into v_given, v_distinct, v_found
    from jsonb_to_recordset(p_lines) as x(line_id uuid, disposition text)
    left join public.stock_return_lines rl on rl.id = x.line_id;
  if v_given <> v_distinct then raise exception 'RENGLON_DUPLICADO'; end if;
  if v_given <> v_found then raise exception 'RENGLON_INEXISTENTE'; end if;

  for r in
    select rl.id, rl.lot_id, rl.qty, rl.order_id, rl.order_item_id, rl.inspection, rl.disposition,
           sr.origin, l.expiry_date, o.external_ref, x.disposition as d
      from jsonb_to_recordset(p_lines) as x(line_id uuid, disposition text)
      join public.stock_return_lines rl on rl.id = x.line_id
      join public.stock_returns sr on sr.id = rl.return_id
      join public.lots l on l.id = rl.lot_id
      join public.orders o on o.id = rl.order_id
     order by rl.lot_id, rl.id
       for update of rl, l
  loop
    if r.d is null or r.d not in ('vendible','merma') then raise exception 'DISPOSICION_INVALIDA: usa vendible o merma'; end if;
    if r.inspection is null then raise exception 'LINEA_SIN_INSPECCION: Almacén aún no confirma el reingreso'; end if;
    if r.disposition is not null then raise exception 'LINEA_YA_DISPUESTA'; end if;
    if r.d = 'vendible' then
      if r.inspection <> 'ok' then
        raise exception 'VENDIBLE_NO_PERMITIDO: la inspección fue %; solo puede ir a merma', r.inspection;
      end if;
      if public.lote_caducado(r.expiry_date) then
        raise exception 'VENDIBLE_NO_PERMITIDO: el lote caducó el %; solo puede ir a merma', r.expiry_date;
      end if;
      update public.lots set quantity = quantity + r.qty where id = r.lot_id;
      insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id, return_line_id)
      values (r.lot_id, r.qty, case when r.origin = 'cancelacion' then 'cancelacion' else 'devolucion' end,
              coalesce(r.external_ref, r.order_id::text), v_uid, p_op_id, r.order_id, r.order_item_id, r.id);
      v_v := v_v + 1;
    else
      v_m := v_m + 1;
    end if;
    update public.stock_return_lines
       set disposition = r.d, disposed_by = v_uid, disposed_at = now(), disposition_op_id = p_op_id
     where id = r.id;
  end loop;

  v_res := jsonb_build_object('status', 'applied', 'vendible', v_v, 'merma', v_m, 'merma_pendiente', coalesce(jsonb_array_length(v_mermas), 0));
  return public._w1_op_finish(p_op_id, 'disposicion_devolucion', v_req, v_res);
end;
$function$;

create or replace function public.inv_autorizacion_decidir(p_id uuid, p_aprobar boolean, p_nota text default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as
$$
declare a public.inventario_autorizaciones; v_nota text := nullif(btrim(left(coalesce(p_nota, ''), 300)), ''); v_r jsonb; v_quien text;
begin
  if auth.uid() is null or public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección autoriza mermas y correcciones'; end if;
  select * into a from public.inventario_autorizaciones where id = p_id for update;
  if not found then raise exception 'AUTORIZACION_INEXISTENTE: esa solicitud no existe'; end if;
  if a.estado <> 'pendiente' then raise exception 'AUTORIZACION_YA_DECIDIDA: esa solicitud ya se % ', a.estado; end if;
  if not p_aprobar then
    if v_nota is null or length(v_nota) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué la rechazas'; end if;
    update public.inventario_autorizaciones set estado = 'rechazada', decidido_por = auth.uid(), decidido_at = now(), nota_decision = v_nota where id = p_id;
  else
    select coalesce(nullif(btrim(full_name), ''), email) into v_quien from public.profiles where id = a.solicitado_por;
    if a.tipo = 'devolucion_merma' then
      v_r := public.disponer_devolucion(gen_random_uuid(),
               (select jsonb_agg(jsonb_build_object('line_id', x, 'disposition', 'merma')) from unnest(a.return_line_ids) x));
    else
      v_r := public.ajustar_lote(gen_random_uuid(), a.lot_id, a.delta, a.kind, a.reason || ' · pidió ' || coalesce(v_quien, 'Almacén') || ', autorizó Dirección', a.receipt_id);
    end if;
    update public.inventario_autorizaciones set estado = 'aprobada', decidido_por = auth.uid(), decidido_at = now(), nota_decision = v_nota where id = p_id;
  end if;
  if a.solicitado_por is not null then
    perform public._cc_notificar('inv_autorizacion', null, array[a.solicitado_por], null,
      (case when p_aprobar then 'Dirección autorizó: ' else 'Dirección rechazó: ' end) || a.resumen || coalesce(' · ' || v_nota, ''),
      case when a.tipo = 'devolucion_merma' then 'devoluciones' else 'stock' end, 'inv_aut_dec:' || p_id::text);
  end if;
  return jsonb_build_object('id', p_id, 'estado', case when p_aprobar then 'aprobada' else 'rechazada' end, 'resultado', v_r);
end;
$$;
revoke all on function public.inv_autorizacion_decidir(uuid, boolean, text) from public, anon;
grant execute on function public.inv_autorizacion_decidir(uuid, boolean, text) to authenticated, service_role;
