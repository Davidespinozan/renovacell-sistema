-- MOVIMIENTOS DE DINERO DE VENTAS QUE DIRECCIÓN ACEPTA (15 dic 2026, David: «que toda devolución de dinero la puedan
-- hacer los vendedores pero tengan que explicarle a Dirección por qué, y que Dirección simplemente vea los movimientos
-- y los acepte»). El vendedor hace la operación en SUS pedidos con su motivo; queda aquí hasta que Dirección la acepta.
-- Aceptar no deshace ni rehace nada: es el visto bueno de Dirección.

create table if not exists public.revision_ventas_movs (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('devolucion_autorizada','devolucion_entregada','devolucion_anulada','cobro_no_entro','pago_pasado','pago_duplicado')),
  order_id uuid not null references public.orders(id) on delete cascade,
  monto numeric not null default 0,
  motivo text,
  ref_id uuid,
  actor uuid not null,
  actor_nombre text,
  created_at timestamptz not null default now(),
  aceptado_at timestamptz,
  aceptado_por uuid,
  aceptado_por_nombre text
);
create index if not exists revision_ventas_movs_pend on public.revision_ventas_movs (created_at) where aceptado_at is null;
alter table public.revision_ventas_movs enable row level security;
revoke all on public.revision_ventas_movs from anon, authenticated;

create or replace function public._rev_ventas_anotar(p_tipo text, p_order uuid, p_monto numeric, p_motivo text, p_ref uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_nombre text; v_folio text;
begin
  if coalesce(public.auth_role(), '') <> 'pos' then return; end if;   -- lo que hace Dirección no se revisa a sí mismo
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  insert into public.revision_ventas_movs (tipo, order_id, monto, motivo, ref_id, actor, actor_nombre)
  values (p_tipo, p_order, coalesce(p_monto, 0), left(p_motivo, 400), p_ref, auth.uid(), v_nombre);
  select external_ref into v_folio from public.orders where id = p_order;
  begin
    perform public._cc_notificar('rev_ventas', null, null, array['admin'],
      coalesce(v_nombre, 'Ventas') || ' hizo un movimiento de dinero en ' || coalesce(v_folio, '') || ' (' ||
      case p_tipo when 'devolucion_autorizada' then 'devolución autorizada' when 'devolucion_entregada' then 'devolución entregada'
                  when 'devolucion_anulada' then 'devolución anulada' when 'cobro_no_entro' then 'cobro que no entró'
                  when 'pago_pasado' then 'pago pasado a otro pedido' else 'pago duplicado' end ||
      ', $' || to_char(coalesce(p_monto, 0), 'FM999,999,990.00') || '). Revísalo en Revisión económica.',
      'av_revision', 'rev_ventas:' || p_order::text || ':' || p_tipo || ':' || extract(epoch from clock_timestamp())::bigint::text);
  exception when others then raise warning 'REV_VENTAS: aviso falló (%)', sqlerrm;
  end;
end;
$function$;
revoke all on function public._rev_ventas_anotar(text, uuid, numeric, text, uuid) from public, anon, authenticated;

create or replace function public.revision_ventas_pendientes()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'tipo', m.tipo, 'order_id', m.order_id, 'folio', o.external_ref,
             'cliente', coalesce(o.shipping_meta -> 'customer' ->> 'name', ''), 'monto', m.monto, 'motivo', m.motivo,
             'quien', m.actor_nombre, 'fecha', m.created_at) order by m.created_at)
      from public.revision_ventas_movs m join public.orders o on o.id = m.order_id
     where m.aceptado_at is null), '[]'::jsonb);
end;
$function$;

create or replace function public.revision_ventas_aceptar(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_n int; v_nombre text;
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing') then
    raise exception 'NO_AUTORIZADO: solo Dirección acepta' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  update public.revision_ventas_movs set aceptado_at = now(), aceptado_por = auth.uid(), aceptado_por_nombre = v_nombre
   where id = any (p_ids) and aceptado_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('aceptados', v_n);
end;
$function$;
revoke all on function public.revision_ventas_pendientes() from public, anon;
revoke all on function public.revision_ventas_aceptar(uuid[]) from public, anon;
grant execute on function public.revision_ventas_pendientes() to authenticated;
grant execute on function public.revision_ventas_aceptar(uuid[]) to authenticated;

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
  -- (15 dic, 2ª parte) cualquier devolución de dinero de SUS pedidos; Dirección la ve y la acepta en Revisión económica.
  if not (public.auth_role() = any (array['admin','billing'])
          or (public.auth_role() = 'pos' and public._venta_puede_cobrar(p_order))) then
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

  perform public._rev_ventas_anotar('devolucion_autorizada', p_order, p_monto, p_tipo || ': ' || btrim(p_motivo), v_id);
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

  perform public._rev_ventas_anotar('devolucion_entregada', v_r.order_id, v_r.monto, 'Se le devolvió por ' || p_method || ' · ' || coalesce(v_r.motivo, ''), p_refund_id);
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
  perform public._rev_ventas_anotar('devolucion_anulada', r.order_id, r.monto, 'No había que devolver: ' || v_mot, r.id);
  return jsonb_build_object('anulado', r.id, 'monto', r.monto);
end;
$function$;

create or replace function public.cobro_no_entro(p_op_id uuid, p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_req jsonb; v_prev jsonb; o public.orders; e public.payment_entries; m public.v_order_money;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), ''); v_n int := 0; v_total numeric := 0;
begin
  v_req := jsonb_build_object('order', p_order, 'motivo', v_motivo);
  v_prev := public._w2_op_begin(p_op_id, 'reversa_asiento', v_req);
  if v_prev is not null then return v_prev; end if;

  if not public._venta_puede_cobrar(p_order) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o el vendedor del pedido' using errcode = 'insufficient_privilege';
  end if;
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo «la tarjeta no pasó; pagó por transferencia en otro pedido»';
  end if;
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if o.status <> 'cancelled' then raise exception 'NO_CANCELADO: esto solo se usa en un pedido cancelado'; end if;
  select * into m from public.v_order_money where order_id = p_order;
  if coalesce(m.reembolso_pendiente, 0) > 0.009 then
    raise exception 'DEVOLUCION_PENDIENTE: este pedido tiene una devolución autorizada; primero anúlala con «No había que devolver»';
  end if;
  if exists (select 1 from public._cobros_vivos(p_order) x
              where x.method = 'stripe' or exists (select 1 from public.card_payment_attempts a where a.cs_payment_id is not null and a.cs_payment_id = x.external_ref)) then
    raise exception 'COBRO_EN_LINEA: un cobro lo registró el banco (pago en línea): sí entró; revísalo con Dirección';
  end if;

  for e in select * from public._cobros_vivos(p_order) loop
    perform public._w2_asiento(case when v_n = 0 then p_op_id else gen_random_uuid() end, p_order, 'out', e.method, e.amount,
              public.hoy_local(), null, null, null, e.bank_account_id, null, e.id, left('No entró: ' || v_motivo, 400));
    v_n := v_n + 1; v_total := v_total + e.amount;
  end loop;
  if v_n = 0 then raise exception 'SIN_COBROS: este pedido no tiene cobros registrados'; end if;
  perform public._w2_recalc_payment_status(p_order);
  begin
    perform public.log_audit('Cobro que no entró', coalesce(o.external_ref, p_order::text),
      jsonb_build_object('monto', v_total, 'cobros', v_n, 'motivo', v_motivo)::text, 'Dinero');
  exception when others then null;
  end;
  perform public._rev_ventas_anotar('cobro_no_entro', p_order, v_total, v_motivo, null);
  return public._w2_op_finish(p_op_id, 'reversa_asiento', v_req,
    jsonb_build_object('status', 'applied', 'monto', v_total, 'cobros', v_n, 'folio', o.external_ref));
end;
$function$;

CREATE OR REPLACE FUNCTION public.pasar_pago_a_pedido(p_op_id uuid, p_desde uuid, p_hacia uuid, p_modo text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_req jsonb; v_prev jsonb; a public.orders; b public.orders; ma public.v_order_money; mb public.v_order_money;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), ''); e public.payment_entries;
  v_libre numeric; v_mover numeric := 0; v_cupo numeric; v_n int := 0; v_nota text;
begin
  v_req := jsonb_build_object('desde', p_desde, 'hacia', p_hacia, 'modo', p_modo, 'motivo', v_motivo);
  v_prev := public._w2_op_begin(p_op_id, 'pago_a_otro_pedido', v_req);
  if v_prev is not null then return v_prev; end if;

  if p_modo not in ('pasar', 'duplicado') then raise exception 'MODO_INVALIDO'; end if;
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo «se recapturó con folio nuevo»';
  end if;
  if p_desde = p_hacia then raise exception 'MISMO_PEDIDO: elige otro pedido'; end if;
  if not (public._venta_puede_cobrar(p_desde) and public._venta_puede_cobrar(p_hacia)) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o quien cobra los dos pedidos' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.orders where id = p_desde for update;
  select * into b from public.orders where id = p_hacia for update;
  if a.id is null or b.id is null then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if a.status <> 'cancelled' then raise exception 'NO_CANCELADO: el pago solo se pasa desde un pedido cancelado'; end if;
  if b.status = 'cancelled' then raise exception 'DESTINO_CANCELADO: el pedido nuevo está cancelado'; end if;
  if not public._mismo_cliente(a.id, b.id) then raise exception 'OTRO_CLIENTE: los dos pedidos deben ser del mismo cliente'; end if;

  select * into ma from public.v_order_money where order_id = a.id;
  select * into mb from public.v_order_money where order_id = b.id;
  v_libre := greatest(coalesce(ma.cobrado_neto, 0) - coalesce(ma.reembolso_pendiente, 0), 0);
  if v_libre <= 0 then raise exception 'SIN_DINERO: el pedido cancelado ya no tiene dinero por aplicar'; end if;

  v_cupo := case when p_modo = 'pasar' then greatest(coalesce(mb.saldo, 0), 0) else greatest(coalesce(mb.cobrado_neto, 0), 0) end;
  v_cupo := least(v_cupo, v_libre);
  if v_cupo <= 0 then
    raise exception '%', case when p_modo = 'pasar' then 'DESTINO_PAGADO: ese pedido ya está pagado; si es el mismo dinero, usa «Es el mismo pago»'
                              else 'DESTINO_SIN_COBRO: ese pedido no tiene el pago registrado; usa «Pasar el pago»' end;
  end if;

  for e in select * from public._cobros_vivos(a.id) loop
    exit when v_mover + e.amount > v_cupo + 0.001;
    v_nota := case when p_modo = 'pasar' then 'Pasa al pedido ' || coalesce(b.external_ref, '') || ': ' || v_motivo
                   else 'Duplicado: el mismo pago está registrado en ' || coalesce(b.external_ref, '') || ': ' || v_motivo end;
    perform public._w2_asiento(case when v_n = 0 then p_op_id else gen_random_uuid() end, a.id, 'out', e.method, e.amount, public.hoy_local(),
              null, null, null, e.bank_account_id, null, e.id, left(v_nota, 400));
    if p_modo = 'pasar' then
      perform public._w2_asiento(gen_random_uuid(), b.id, 'in', e.method, e.amount, e.value_date, null, null,
                case when e.method in ('tarjeta', 'stripe') then null else e.external_ref end,
                e.bank_account_id, concat_ws(';', nullif(e.evidence_ref, ''), 'viene_de=' || e.id),
                null, left('Viene del pedido cancelado ' || coalesce(a.external_ref, '') || ': ' || v_motivo, 400));
    end if;
    v_mover := v_mover + e.amount; v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'NO_CABE: ningún cobro completo del cancelado cabe en ese pedido (debe o tiene registrado menos); revísalo con Dirección';
  end if;

  perform public._w2_recalc_payment_status(a.id);
  perform public._w2_recalc_payment_status(b.id);
  begin
    perform public.log_audit(case when p_modo = 'pasar' then 'Pago pasado a otro pedido' else 'Pago duplicado corregido' end,
      'order:' || a.id, jsonb_build_object('desde', a.external_ref, 'hacia', b.external_ref, 'monto', v_mover, 'motivo', v_motivo)::text, 'Dinero');
  exception when others then null;
  end;
  perform public._rev_ventas_anotar(case when p_modo = 'pasar' then 'pago_pasado' else 'pago_duplicado' end, a.id, v_mover,
    case when p_modo = 'pasar' then 'Pasó a ' else 'Mismo pago que ' end || coalesce(b.external_ref, '') || ': ' || v_motivo, null);
  return public._w2_op_finish(p_op_id, 'pago_a_otro_pedido', v_req,
    jsonb_build_object('status', 'applied', 'modo', p_modo, 'monto', v_mover, 'cobros', v_n,
                       'queda', v_libre - v_mover, 'desde', a.external_ref, 'hacia', b.external_ref));
end;
$function$;

-- Lo que Ventas ya resolvió hoy (antes de esta lista) también queda para que Dirección lo vea y lo acepte.
insert into public.revision_ventas_movs (tipo, order_id, monto, motivo, actor, actor_nombre, created_at)
select case when a.action = 'Cobro que no entró' then 'cobro_no_entro' else 'pago_duplicado' end,
       case when a.resource_id like 'order:%' then substr(a.resource_id, 7)::uuid else (select id from public.orders where external_ref = a.resource_id) end,
       coalesce(((a.payload ->> 'detail')::jsonb ->> 'monto')::numeric, 0),
       case when a.action = 'Cobro que no entró' then (a.payload ->> 'detail')::jsonb ->> 'motivo'
            else 'Mismo pago que ' || ((a.payload ->> 'detail')::jsonb ->> 'hacia') || ': ' || ((a.payload ->> 'detail')::jsonb ->> 'motivo') end,
       p.id, p.full_name, a.created_at
  from public.audit_logs a join public.profiles p on p.full_name = a.payload ->> 'actor_name' and p.role_id = 'pos'
 where a.created_at >= '2026-12-15' and a.action in ('Pago duplicado corregido', 'Cobro que no entró')
   and not exists (select 1 from public.revision_ventas_movs m where m.created_at = a.created_at);
