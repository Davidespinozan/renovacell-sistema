-- REVIVIR UNA CANCELACIÓN (28 dic 2026, David: «necesito que los vendedores puedan resolver el anular una
-- cancelación»). Decisión del dueño: lo resuelve el VENDEDOR y a Dirección le llega el aviso.
--
-- Dos huecos reales, los dos del vendedor:
--  1) Pidió cancelar y se arrepintió antes de que Dirección decidiera: hoy no puede retirar su solicitud y, mientras
--     esté pendiente, el pedido queda congelado (no se puede hacer guía ni marcar enviado).
--  2) El pedido YA quedó cancelado y hay que echarlo para atrás: hoy no existe para nadie, ni para Dirección.
--
-- QUÉ SE PUEDE REVIVIR Y QUÉ NO (lo decide la integridad, no el permiso):
--  • Cancelado ANTES de empacar (prior_status draft/pending_payment/paid/picking): nadie tocó inventario ni envíos,
--    así que el pedido vuelve tal cual a donde estaba. En producción eso es 16 de las 20 cancelaciones que hay.
--  • Cancelado YA EMPACADO: la cancelación le ordenó a Almacén reingresar la mercancía y canceló el envío. Revivirlo
--    dejaría el inventario descuadrado, así que NO se revive: ese pedido se levanta de nuevo.
--  • Con un reembolso ya registrado: tampoco, el dinero ya salió.
--
-- `order_cancellations` es un libro append-only (no deja editar ni borrar) y tiene PRIMARY KEY (order_id): una sola
-- cancelación por pedido. Al revivir, el asiento se ARCHIVA COMPLETO en `order_cancellations_revividas` —con quién lo
-- revivió y por qué— y entonces sí se retira del libro vigente, para que el pedido se pueda volver a cancelar mañana
-- sin tocar `cancelar_pedido` (de las funciones más parcheadas del sistema) ni la llave por pedido de la que cuelgan
-- varias vistas. La puerta para retirarlo se abre SOLO en esta tabla, SOLO para DELETE y SOLO con el marcador que pone
-- esta función: para todo lo demás el libro sigue siendo inmutable.

-- ---------------------------------------------------------------------------
-- 1) Dónde queda el histórico de lo revivido
-- ---------------------------------------------------------------------------
create table if not exists public.order_cancellations_revividas (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  op_id uuid not null,
  prior_status text not null,
  reason text,
  cancelled_by uuid,
  actor_role text not null,
  money_signal text,
  refund_review text not null,
  return_id uuid,
  cancelled_at timestamptz not null,
  revivido_por uuid references public.profiles(id),
  revivido_rol text,
  revive_motivo text not null,
  revivido_at timestamptz not null default now()
);
create index if not exists ix_cancel_revividas_order on public.order_cancellations_revividas (order_id, revivido_at desc);
alter table public.order_cancellations_revividas enable row level security;
revoke all on table public.order_cancellations_revividas from public, anon, authenticated;
grant select on table public.order_cancellations_revividas to authenticated;   -- escribir: solo con el comando
grant select, insert, update, delete on table public.order_cancellations_revividas to service_role;
drop policy if exists cancel_revividas_ver on public.order_cancellations_revividas;
create policy cancel_revividas_ver on public.order_cancellations_revividas for select to authenticated
  using (public.auth_role() <> 'doctor' and exists (select 1 from public.orders o where o.id = order_id));

-- ---------------------------------------------------------------------------
-- 2) «Retirada» como desenlace de una solicitud (lo mismo que rechazada, pero lo hace quien la pidió)
-- ---------------------------------------------------------------------------
alter table public.order_cancel_requests drop constraint if exists order_cancel_requests_status_check;
alter table public.order_cancel_requests add constraint order_cancel_requests_status_check
  check (status = any (array['pendiente', 'aprobada', 'rechazada', 'retirada']));

create or replace function public.retirar_solicitud_cancelacion(p_request uuid, p_motivo text default null)
  returns jsonb language plpgsql security definer set search_path = public as
$$
declare r public.order_cancel_requests; o record; v_uid uuid := auth.uid(); v_rol text := public.auth_role();
        v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 500)), ''); v_quien text;
begin
  if v_uid is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.order_cancel_requests where id = p_request for update;
  if not found then raise exception 'SOLICITUD_INEXISTENTE' using errcode = 'check_violation'; end if;
  -- La retira quien la pidió (aunque Dirección también puede, por si el de Ventas ya se fue).
  if r.requested_by is distinct from v_uid and v_rol <> 'admin' then
    raise exception 'NO_AUTORIZADO: solo quien pidió la cancelación puede retirarla' using errcode = 'insufficient_privilege';
  end if;
  if r.status <> 'pendiente' then
    -- Ya resuelta: si Dirección la aprobó, el pedido está cancelado y lo que toca es revivirlo.
    return jsonb_build_object('id', r.id, 'status', r.status, 'idempotente', true);
  end if;
  update public.order_cancel_requests
     set status = 'retirada', resolved_by = v_uid, resolved_at = now(),
         resolution_note = coalesce(v_motivo, 'Retirada por quien la pidió')
   where id = r.id;
  select external_ref into o from public.orders where id = r.order_id;
  select coalesce(nullif(btrim(full_name), ''), 'Ventas') into v_quien from public.profiles where id = v_uid;
  perform public._cc_notificar('cancelacion_retirada', null, null, array['admin'],
    v_quien || ' retiró la solicitud de cancelar el pedido ' || coalesce(o.external_ref, '') ||
    coalesce(': ' || left(v_motivo, 140), '') || '. El pedido sigue su curso.', 'av_ventas', 'cancel_req_off:' || r.id::text);
  perform public.log_audit('cancelacion_retirada', 'order:' || r.order_id::text,
    coalesce(o.external_ref, '') || ' · ' || coalesce(v_motivo, 'sin motivo'), v_quien);
  return jsonb_build_object('id', r.id, 'status', 'retirada');
end;
$$;

-- ---------------------------------------------------------------------------
-- 2b) El libro de cancelaciones sigue siendo inmutable, salvo retirar un asiento ya archivado
--     `ledger_append_only` es la guardia GENÉRICA de todos los libros: no se toca. Esta tabla estrena la suya, que es
--     la misma más una puerta: borrar, solo si el asiento ya quedó copiado en `order_cancellations_revividas`.
-- ---------------------------------------------------------------------------
create or replace function public._order_cancellations_append_only() returns trigger
  language plpgsql set search_path = public as
$$
begin
  if current_setting('renovacell.purge', true) = 'on' then return coalesce(new, old); end if;   -- purga administrativa
  if tg_op = 'DELETE' and current_setting('renovacell.revivir_pedido', true) = 'on'
     and exists (select 1 from public.order_cancellations_revividas r where r.order_id = old.order_id and r.op_id = old.op_id) then
    return old;   -- el asiento ya está archivado con quién lo revivió y por qué
  end if;
  raise exception 'LEDGER_APPEND_ONLY: % es inmutable (auditoría/kardex). Para corregir, registra un asiento nuevo, no edites el histórico.', tg_table_name
    using errcode = 'check_violation';
end;
$$;
alter function public._order_cancellations_append_only() owner to postgres;
drop trigger if exists trg_order_cancellations_append_only on public.order_cancellations;
create trigger trg_order_cancellations_append_only before delete or update on public.order_cancellations
  for each row execute function public._order_cancellations_append_only();

-- ---------------------------------------------------------------------------
-- 3) Salir de «cancelado» solo por este camino
--    `orders_estado_terminal` prohíbe que un pedido cancelado cambie de estado. Se le abre la misma clase de puerta
--    que ya tiene «deshacer entrega»: un marcador de transacción que únicamente pone esta función.
-- ---------------------------------------------------------------------------
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'orders_estado_terminal';
  if v_src is null then raise exception 'FALTA orders_estado_terminal'; end if;
  if position('renovacell.revivir_pedido' in v_src) > 0 then return; end if;   -- ya parchada
  v_new := replace(v_src,
    '    IF OLD.status IN (''cancelled'', ''fulfilled'')',
    '    -- REVIVIR (28 dic 2026): único regreso permitido desde «cancelado», y solo por revivir_pedido().' || E'\n' ||
    '    IF OLD.status = ''cancelled'' AND current_setting(''renovacell.revivir_pedido'', true) = ''on'' THEN' || E'\n' ||
    '      RETURN NEW;' || E'\n' ||
    '    END IF;' || E'\n' ||
    '    IF OLD.status IN (''cancelled'', ''fulfilled'')');
  if v_new = v_src then raise exception 'orders_estado_terminal cambió: no se pudo parchar'; end if;
  execute v_new;
end $$;

-- ---------------------------------------------------------------------------
-- 4) Revivir el pedido
-- ---------------------------------------------------------------------------
create or replace function public.revivir_pedido(p_op_id uuid, p_order uuid, p_motivo text)
  returns jsonb language plpgsql security definer set search_path = public as
$$
declare
  v_rol text := public.auth_role(); v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb; v_c public.order_cancellations; v_o record;
  v_motivo text := btrim(coalesce(p_motivo, '')); v_quien text; v_dias int;
  v_factura boolean := false; v_seller uuid;
begin
  if v_uid is null or v_rol not in ('pos', 'admin') then
    raise exception 'NO_AUTORIZADO: solo Ventas o Dirección reviven un pedido' using errcode = 'insufficient_privilege';
  end if;
  if length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO: explica por qué se revive' using errcode = 'check_violation'; end if;
  v_req := jsonb_build_object('order', p_order, 'motivo', v_motivo);
  v_prev := public._w1_op_begin(p_op_id, 'cancelacion', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  -- El de Ventas solo los suyos (mismo criterio con el que pide cancelarlos).
  if v_rol = 'pos' and not public._cancel_req_ve_pedido(p_order) then
    raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation';
  end if;
  if v_o.status <> 'cancelled' then
    raise exception 'NO_ESTA_CANCELADO: el pedido % está en %', coalesce(v_o.external_ref, p_order::text), v_o.status using errcode = 'check_violation';
  end if;
  select * into v_c from public.order_cancellations where order_id = p_order;
  if not found then
    raise exception 'SIN_CANCELACION: no hay una cancelación que revivir en %', coalesce(v_o.external_ref, p_order::text) using errcode = 'check_violation';
  end if;

  -- Ya empacado: la mercancía salió del lote y la cancelación ordenó reingresarla. Revivirlo descuadra el inventario.
  if v_c.prior_status = 'packed' or v_c.return_id is not null then
    raise exception 'REVIVIR_EMPACADO: el pedido % ya estaba empacado cuando se canceló; la mercancía volvió al almacén. Levántalo de nuevo.',
      coalesce(v_o.external_ref, p_order::text) using errcode = 'check_violation';
  end if;
  -- Dinero ya devuelto: el pedido no puede volver a estar pagado.
  if exists (select 1 from public.refunds f where f.order_id = p_order
              and not exists (select 1 from public.refunds_anulados a where a.refund_id = f.id)) then
    raise exception 'REVIVIR_CON_REEMBOLSO: el pedido % ya tiene un reembolso registrado; lo tiene que ver Dirección.',
      coalesce(v_o.external_ref, p_order::text) using errcode = 'check_violation';
  end if;
  -- Ventana: Ventas revive lo reciente; más atrás que eso, que lo vea Dirección (los precios y las existencias ya cambiaron).
  v_dias := extract(day from (now() - v_c.created_at));
  if v_rol = 'pos' and v_dias > 7 then
    raise exception 'REVIVIR_VIEJO: el pedido % se canceló hace % días; pídeselo a Dirección.',
      coalesce(v_o.external_ref, p_order::text), v_dias using errcode = 'check_violation';
  end if;

  v_factura := coalesce(v_o.invoice_meta -> 'cancel' ->> 'status', '') = 'cancelada';

  -- Primero el archivo (el libro no suelta un asiento que no esté guardado), luego el pedido vuelve a donde estaba.
  -- El marcador abre las dos puertas —la del libro y la de `orders_estado_terminal`— y solo dentro de esta transacción.
  perform set_config('renovacell.revivir_pedido', 'on', true);
  insert into public.order_cancellations_revividas (order_id, op_id, prior_status, reason, cancelled_by, actor_role,
         money_signal, refund_review, return_id, cancelled_at, revivido_por, revivido_rol, revive_motivo)
  values (v_c.order_id, v_c.op_id, v_c.prior_status, v_c.reason, v_c.cancelled_by, v_c.actor_role,
          v_c.money_signal, v_c.refund_review, v_c.return_id, v_c.created_at, v_uid, v_rol, left(v_motivo, 500));
  delete from public.order_cancellations where order_id = p_order;
  perform public._w1_trusted(true);
  update public.orders set status = v_c.prior_status where id = p_order;
  perform public._w1_trusted(false);
  perform set_config('renovacell.revivir_pedido', 'off', true);

  select coalesce(nullif(btrim(full_name), ''), case when v_rol = 'admin' then 'Dirección' else 'Ventas' end)
    into v_quien from public.profiles where id = v_uid;
  perform public._cc_notificar('pedido_revivido', null, null, array['admin'],
    v_quien || ' revivió el pedido ' || coalesce(v_o.external_ref, '') || ' que estaba cancelado: ' || left(v_motivo, 140) ||
    case when v_c.money_signal is not null then ' (tenía pago registrado)' else '' end ||
    case when v_factura then ' · su factura quedó cancelada: hay que volver a timbrarla' else '' end,
    'av_ventas', 'revivir:' || p_op_id::text);
  -- Al vendedor del pedido, si lo revivió alguien más.
  begin v_seller := nullif(v_o.shipping_meta ->> 'seller_profile_id', '')::uuid; exception when others then v_seller := null; end;
  if v_seller is not null and v_seller is distinct from v_uid then
    perform public._cc_notificar('pedido_revivido', null, array[v_seller], null,
      'El pedido ' || coalesce(v_o.external_ref, '') || ' volvió a estar activo: ' || left(v_motivo, 140), 'clientes', 'revivir_v:' || p_op_id::text);
  end if;
  -- Al cliente ya le había llegado «tu pedido fue cancelado»: se le avisa que sigue en pie.
  if v_o.doctor_id is not null then
    perform public._cc_notificar('pedido_revivido', null, array[v_o.doctor_id], null,
      'Tu pedido ' || coalesce(v_o.external_ref, '') || ' sigue en pie: lo reactivamos.', 'pedidosdr', 'revivir_dr:' || p_op_id::text);
  end if;
  perform public.log_audit('pedido_revivido', 'order:' || p_order::text,
    coalesce(v_o.external_ref, '') || ' · ' || v_c.prior_status || ' · ' || v_motivo, v_quien);

  v_res := jsonb_build_object('status', 'applied', 'order_id', p_order, 'estado', v_c.prior_status,
             'tenia_pago', v_c.money_signal is not null, 'factura_cancelada', v_factura,
             'folio', coalesce(v_o.external_ref, ''));
  return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
end;
$$;

alter function public.retirar_solicitud_cancelacion(uuid, text) owner to postgres;
alter function public.revivir_pedido(uuid, uuid, text) owner to postgres;
revoke all on function public.retirar_solicitud_cancelacion(uuid, text), public.revivir_pedido(uuid, uuid, text) from public, anon;
grant execute on function public.retirar_solicitud_cancelacion(uuid, text), public.revivir_pedido(uuid, uuid, text) to authenticated, service_role;
