-- DEVOLUCIONES DESDE LA REVISIÓN ECONÓMICA DEL VENDEDOR (15 dic 2026, David: «también lo necesitan los vendedores»).
-- Solo en SUS pedidos (_venta_puede_cobrar): autorizar la devolución de un cancelado que no se recapturó, registrar que
-- ya se le entregó (por la misma vía del cobro) y anularla si no había que devolver.

CREATE OR REPLACE FUNCTION public.autorizar_reembolso(p_op_id uuid, p_order uuid, p_tipo text, p_monto numeric, p_motivo text, p_return_id uuid DEFAULT NULL::uuid, p_usuario text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req jsonb; v_prev jsonb; v_o record; v_devuelto numeric; v_restante numeric; v_id uuid;
begin
  -- SEC-B: solo Dirección/Facturación crean una obligación de reembolso (POS no, sobre ningún pedido).
  -- 15 dic 2026 (David): el vendedor también resuelve su Revisión económica: autoriza la DEVOLUCIÓN de SU pedido
  -- CANCELADO cuando no se recapturó (nada más: ni correcciones ni cortesías ni pedidos vivos).
  if not (public.auth_role() = any (array['admin','billing'])
          or (public.auth_role() = 'pos' and p_tipo = 'devolucion' and public._venta_puede_cobrar(p_order)
              and exists (select 1 from public.orders where id = p_order and status = 'cancelled'))) then
    raise exception 'NO_AUTORIZADO: no tienes permiso para autorizar reembolsos';
  end if;
  v_req := jsonb_build_object('order', p_order, 'tipo', p_tipo, 'monto', p_monto, 'motivo', p_motivo, 'return', p_return_id);
  v_prev := public._w2_op_begin(p_op_id, 'reembolso_autorizado', v_req);
  if v_prev is not null then return v_prev; end if;

  if p_tipo is null or p_tipo <> all (array['devolucion','correccion','cortesia']) then
    raise exception 'TIPO_INVALIDO: usa devolucion, correccion o cortesia';
  end if;
  if nullif(btrim(p_motivo), '') is null then
    raise exception 'MOTIVO_REQUERIDO: sin motivo no se puede auditar el reembolso';
  end if;
  if p_monto is null or p_monto <= 0 then raise exception 'MONTO_INVALIDO: el monto debe ser mayor a cero'; end if;

  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INVALIDO: el pedido no existe'; end if;
  if v_o.status = 'draft' then raise exception 'PEDIDO_INVALIDO: no se puede reembolsar un borrador'; end if;
  if p_return_id is not null and not exists (
       select 1 from public.stock_returns sr where sr.id = p_return_id and sr.order_id = p_order) then
    raise exception 'DEVOLUCION_INVALIDA: esa devolución física no pertenece a este pedido';
  end if;

  select coalesce(sum(r.monto), 0) into v_devuelto from public.refunds r where r.order_id = p_order;
  v_restante := coalesce(v_o.total, 0) - v_devuelto;
  if p_monto > v_restante then
    raise exception 'MONTO_EXCEDE: el máximo por reembolsar de este pedido es %', v_restante;
  end if;

  insert into public.refunds (order_id, tipo, monto, motivo, metodo, usuario, created_by, items, op_id, return_id)
  values (p_order, p_tipo, p_monto, left(btrim(p_motivo), 400), v_o.payment_method,
          coalesce(nullif(btrim(p_usuario), ''), 'Sistema'), auth.uid(), null, p_op_id, p_return_id)
  returning id into v_id;

  return public._w2_op_finish(p_op_id, 'reembolso_autorizado', v_req,
    jsonb_build_object('status', 'applied', 'refund_id', v_id, 'restante', v_restante - p_monto,
                       'nota', 'Autorizado. El dinero NO ha salido hasta registrar el pago del reembolso.'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.pagar_reembolso(p_op_id uuid, p_refund_id uuid, p_method text, p_value_date date DEFAULT NULL::date, p_reference text DEFAULT NULL::text, p_motivo_via text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.auth_role();
  v_req jsonb; v_prev jsonb; v_r record; v_entry uuid; v_estado text; v_vias text[]; v_misma boolean;
begin
  -- 15 dic 2026 (David): el vendedor registra la devolución entregada de SU pedido (por otra vía sigue siendo Dirección).
  if not (v_role = any (array['admin','billing'])
          or (v_role = 'pos' and public._venta_puede_cobrar((select order_id from public.refunds where id = p_refund_id)))) then
    raise exception 'NO_AUTORIZADO: solo Dirección/Facturación o el vendedor del pedido registran la devolución';
  end if;
  v_req := jsonb_build_object('refund', p_refund_id, 'method', p_method, 'value_date', p_value_date,
             'reference', p_reference, 'motivo_via', p_motivo_via);
  v_prev := public._w2_op_begin(p_op_id, 'reembolso_pagado', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into v_r from public.refunds where id = p_refund_id;
  if not found then raise exception 'REEMBOLSO_INEXISTENTE'; end if;
  perform 1 from public.orders where id = v_r.order_id for update;
  if exists (select 1 from public.payment_entries e
              where e.refund_id = p_refund_id and e.reversal_of is null) then
    raise exception 'REEMBOLSO_YA_PAGADO: ese reembolso ya tiene su egreso registrado';
  end if;
  if p_method is null or p_method not in ('transferencia','efectivo','tarjeta','stripe','otro') then
    raise exception 'METODO_INVALIDO';
  end if;

  -- D-W2-5: vía distinta a la del cobro ⇒ Dirección + motivo. Siempre se registra la vía REAL.
  select array_agg(distinct e.method) into v_vias from public.payment_entries e
   where e.order_id = v_r.order_id and e.direction = 'in';
  v_misma := v_vias is not null and p_method = any (v_vias);
  if not v_misma then
    if v_role <> 'admin' then
      raise exception 'VIA_DISTINTA_REQUIERE_DIRECCION: reembolsar por una vía distinta a la del cobro requiere Dirección';
    end if;
    if nullif(btrim(p_motivo_via), '') is null then
      raise exception 'MOTIVO_VIA_REQUERIDO: explica por qué el reembolso sale por otra vía';
    end if;
  end if;

  v_entry := public._w2_asiento(p_op_id, v_r.order_id, 'out', p_method, v_r.monto,
               coalesce(p_value_date, public.hoy_local()), null, p_refund_id, p_reference, null,
               null, null, case when v_misma then null else 'Vía distinta: ' || btrim(p_motivo_via) end);
  v_estado := public._w2_recalc_payment_status(v_r.order_id);

  return public._w2_op_finish(p_op_id, 'reembolso_pagado', v_req,
    jsonb_build_object('status', 'applied', 'entry_id', v_entry, 'refund_id', p_refund_id,
                       'monto', v_r.monto, 'misma_via', v_misma, 'payment_status', v_estado));
end;
$function$;

CREATE OR REPLACE FUNCTION public.reembolso_anular(p_refund uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.refunds; v_mot text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  -- 15 dic 2026 (David): el vendedor también anula la devolución de SU pedido cuando no había que devolver.
  if not (public.auth_role() = 'admin'
          or (public.auth_role() = 'pos' and public._venta_puede_cobrar((select order_id from public.refunds where id = p_refund)))) then
    raise exception 'NO_AUTORIZADO: solo Dirección o el vendedor del pedido anulan esta devolución' using errcode = 'insufficient_privilege';
  end if;
  if v_mot is null then raise exception 'MOTIVO_REQUERIDO: escribe por qué se anula' using errcode = 'check_violation'; end if;
  select * into r from public.refunds where id = p_refund for update;
  if not found then raise exception 'REEMBOLSO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.payment_entries pe where pe.refund_id = p_refund) then
    raise exception 'REEMBOLSO_PAGADO: ese dinero ya se entregó; no se anula' using errcode = 'check_violation';
  end if;
  insert into public.refunds_anulados (refund_id, order_id, tipo, monto, motivo, usuario, autorizado_por, autorizado_at,
                                       motivo_anulacion, anulado_por, anulado_por_nombre)
  values (r.id, r.order_id, r.tipo, r.monto, r.motivo, r.usuario, r.created_by, r.created_at, left(v_mot, 300), auth.uid(),
          (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = auth.uid()));
  perform set_config('renovacell.refund_void', 'on', true);
  delete from public.refunds where id = p_refund;
  perform set_config('renovacell.refund_void', 'off', true);
  perform public.log_audit('Reembolso anulado', coalesce((select external_ref from public.orders where id = r.order_id), r.order_id::text),
    jsonb_build_object('monto', r.monto, 'motivo_original', r.motivo, 'motivo_anulacion', v_mot)::text, null);
  return jsonb_build_object('anulado', r.id, 'monto', r.monto);
end;
$function$;
