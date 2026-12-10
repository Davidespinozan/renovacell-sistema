-- ============================================================================
-- CAMBIO DE PRODUCTO (10 dic 2026, David · caso Rocío Albor S527983 / S160988)
-- Un pedido entregado cuyo producto regresa y se le manda OTRO igual (no es devolución de dinero ni venta nueva).
--   · order_cambios: el cambio (qué piezas, motivo, quién pagó la guía de regreso, si el reenvío se cobra, con qué
--     pedido viaja). Lo abren Ventas (sus pedidos / jefe de ventas) o Dirección.
--   · El reenvío es un pedido hijo «<folio>-C<n>» con el modelo del complemento (complemento_de = original,
--     complemento_tipo = 'cambio'): piezas a $0, no se factura, no es venta ni comisión, su costo va al original.
--     Si el reenvío se cobra, el C<n> lleva SOLO el flete y sigue el flujo de cobro normal (no se libera sin pago).
--   · «Va junto con»: el C<n> viaja en la caja de otro pedido del mismo cliente; cuando ese pedido sale o se entrega,
--     el C<n> ya preparado le sigue solo (misma guía).
--   · La devolución física se recibe con «Recibir devolución» de siempre (sobre el pedido original).
--   · reembolso_anular: un reembolso autorizado por error y SIN pagar se anula (Dirección, con motivo); queda la copia
--     en refunds_anulados para la trazabilidad.
--   · cambios_de_pedido: la historia completa, calculada de los registros reales (cambio, devolución recibida,
--     decisión, reenvío preparado/salió/entregado, reembolsos anulados).
-- Rollback: drop trigger trg_cambio_junto_con on orders; drop function cambio_crear, cambios_de_pedido,
--   reembolso_anular, _cambio_junto_con; drop table order_cambios, refunds_anulados; recrear refunds_append_only,
--   v_order_money y pedido_liberado_para_surtir como en 20270409120000.
-- ============================================================================

create table if not exists public.order_cambios (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  reenvio_id uuid references public.orders(id) on delete restrict,
  junto_con uuid references public.orders(id) on delete restrict,
  items jsonb not null,
  motivo text not null,
  regreso_paga text not null default 'cliente' check (regreso_paga in ('cliente', 'empresa', 'sin_regreso')),
  reenvio_cobro text not null default 'gratis' check (reenvio_cobro in ('gratis', 'cobrado', 'cortesia')),
  flete numeric not null default 0 check (flete >= 0),
  nota text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists order_cambios_order_idx on public.order_cambios (order_id);
alter table public.order_cambios enable row level security;
drop policy if exists order_cambios_leer on public.order_cambios;
create policy order_cambios_leer on public.order_cambios for select to authenticated
  using (public.auth_role() in ('admin', 'pos', 'billing', 'warehouse', 'packing'));
revoke insert, update, delete on public.order_cambios from authenticated, anon;

create table if not exists public.refunds_anulados (
  refund_id uuid primary key,
  order_id uuid not null references public.orders(id) on delete restrict,
  tipo text, monto numeric, motivo text, usuario text, autorizado_por uuid, autorizado_at timestamptz,
  motivo_anulacion text not null,
  anulado_por uuid, anulado_por_nombre text,
  anulado_at timestamptz not null default now()
);
alter table public.refunds_anulados enable row level security;
drop policy if exists refunds_anulados_leer on public.refunds_anulados;
create policy refunds_anulados_leer on public.refunds_anulados for select to authenticated
  using (public.auth_role() in ('admin', 'pos', 'billing'));
revoke insert, update, delete on public.refunds_anulados from authenticated, anon;

-- Los reembolsos siguen siendo inmutables; la ÚNICA salida es anular uno sin pagar desde reembolso_anular.
create or replace function public.refunds_append_only()
 returns trigger language plpgsql as $function$
begin
  if tg_op = 'DELETE' and current_setting('renovacell.refund_void', true) = 'on' then return old; end if;
  raise exception 'Las devoluciones son inmutables: registra una nueva en vez de editar o borrar (%).', tg_op;
end;
$function$;

create or replace function public.reembolso_anular(p_refund uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare r public.refunds; v_mot text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección anula un reembolso' using errcode = 'insufficient_privilege'; end if;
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
revoke all on function public.reembolso_anular(uuid, text) from public, anon;
grant execute on function public.reembolso_anular(uuid, text) to authenticated, service_role;

-- Dinero: el complemento SIN costo ($0) ya está pagado con su original; un reenvío por cambio que SÍ cobra flete
-- sigue el cobro normal.
create or replace view public.v_order_money as
 SELECT o.id AS order_id,
    o.external_ref,
    o.status AS order_status,
    o.payment_status,
    COALESCE(o.total, 0::numeric) AS total,
    COALESCE(e.cobrado, 0::numeric) AS cobrado,
    COALESCE(e.reembolsado, 0::numeric) AS reembolsado,
    COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric) AS cobrado_neto,
    COALESCE(o.total, 0::numeric) - (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) AS saldo,
        CASE
            WHEN (o.shipping_meta ? 'complemento_de'::text) AND COALESCE(o.total, 0::numeric) = 0::numeric AND COALESCE(e.reembolsado, 0::numeric) = 0::numeric THEN 'paid'::text
            WHEN COALESCE(e.reembolsado, 0::numeric) > 0::numeric AND (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) <= 0::numeric THEN 'refunded'::text
            WHEN (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) >= COALESCE(o.total, 0::numeric) AND COALESCE(e.cobrado, 0::numeric) > 0::numeric THEN 'paid'::text
            WHEN (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) > 0::numeric THEN 'parcial'::text
            ELSE 'pending'::text
        END AS estado_pago,
    (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) > COALESCE(o.total, 0::numeric) AS sobrepago,
    COALESCE(rf.pendiente, 0::numeric) AS reembolso_pendiente,
    cg.id IS NOT NULL AS credito_autorizado,
    cg.due_date,
    cg.id IS NOT NULL AND cg.due_date < hoy_local() AS vencido,
    (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) >= COALESCE(o.total, 0::numeric) AND COALESCE(o.total, 0::numeric) > 0::numeric OR cg.id IS NOT NULL OR (o.shipping_meta ? 'complemento_de'::text) AND COALESCE(o.total, 0::numeric) = 0::numeric AS liberado
   FROM orders o
     LEFT JOIN LATERAL ( SELECT sum(pe.amount) FILTER (WHERE pe.direction = 'in'::text) AS cobrado,
            sum(pe.amount) FILTER (WHERE pe.direction = 'out'::text) AS reembolsado
           FROM payment_entries pe
          WHERE pe.order_id = o.id) e ON true
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(r.monto), 0::numeric) - COALESCE(( SELECT sum(
                        CASE
                            WHEN pe.direction = 'out'::text THEN pe.amount
                            ELSE - pe.amount
                        END) AS sum
                   FROM payment_entries pe
                  WHERE pe.order_id = o.id AND pe.refund_id IS NOT NULL), 0::numeric) AS pendiente
           FROM refunds r
          WHERE r.order_id = o.id) rf ON true
     LEFT JOIN LATERAL ( SELECT cgx.id,
            cgx.due_date
           FROM credit_grants cgx
          WHERE cgx.order_id = o.id AND cgx.revoked_at IS NULL
         LIMIT 1) cg ON true
  WHERE pedido_visible(o.id);

create or replace function public.pedido_liberado_para_surtir(p_order uuid)
 returns boolean language sql stable security definer set search_path to 'public'
as $function$
  select coalesce((
    select (m.cobrado_neto >= m.total and m.total > 0) or m.credito_autorizado
      from public.v_order_money m where m.order_id = p_order
  ), false)
  -- ENTREGAS PARCIALES / CAMBIO: el complemento sin costo ya está pagado con su pedido original.
  or exists (select 1 from public.orders o where o.id = p_order and o.shipping_meta ? 'complemento_de'
               and coalesce(o.total, 0) = 0 and o.status <> 'cancelled');
$function$;

-- ABRIR UN CAMBIO
--   p_items: [{order_item_id, qty}] del pedido original · p_regreso_paga: cliente | empresa | sin_regreso
--   p_flete: lo que se cobra por el reenvío (0 = gratis) · p_cortesia: no se cobra aunque la regla lo pida
--   p_junto_con: pedido del mismo cliente con el que viaja (opcional)
create or replace function public.cambio_crear(p_op_id uuid, p_order uuid, p_items jsonb, p_motivo text, p_regreso_paga text,
                                               p_flete numeric, p_cortesia boolean, p_junto_con uuid, p_nota text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid(); v_rol text := public.auth_role();
  o record; v_h_status text; v_h_ref text; v_h_cust uuid; v_h_meta jsonb; v_bad int; v_n int;
  v_c1 uuid := gen_random_uuid(); v_ref text; v_meta jsonb; v_ent jsonb; v_flete numeric; v_items jsonb; v_mot text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if exists (select 1 from public.order_cambios where id = p_op_id) then
    return (select jsonb_build_object('cambio_id', c.id, 'folio', r.external_ref, 'status', 'already_applied')
              from public.order_cambios c left join public.orders r on r.id = c.reenvio_id where c.id = p_op_id);
  end if;
  select id, status, external_ref, customer_id, doctor_id, currency, shipping_meta into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if not (v_rol = 'admin' or (v_rol = 'pos' and (public._jefe_ventas() or (o.shipping_meta ->> 'seller_profile_id') = v_uid::text or (o.shipping_meta ->> 'placed_by_id') = v_uid::text))) then
    raise exception 'NO_AUTORIZADO: solo Dirección o la vendedora del pedido abren un cambio' using errcode = 'insufficient_privilege';
  end if;
  if o.shipping_meta ? 'complemento_de' then raise exception 'CAMBIO_SOBRE_COMPLEMENTO: abre el cambio en el pedido original' using errcode = 'check_violation'; end if;
  if o.status not in ('shipped', 'delivered', 'fulfilled') then
    raise exception 'CAMBIO_NO_PERMITIDO: el pedido todavía no sale (está %); si hay que cambiar algo, regrésalo a preparar', o.status using errcode = 'check_violation';
  end if;
  if v_mot is null then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia' using errcode = 'check_violation'; end if;
  if coalesce(p_regreso_paga, '') not in ('cliente', 'empresa', 'sin_regreso') then raise exception 'REGRESO_INVALIDO' using errcode = 'check_violation'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'PIEZAS_REQUERIDAS: elige qué se cambia' using errcode = 'check_violation'; end if;

  -- cada renglón: del pedido, cantidad > 0 y sin pasar lo pedido menos lo ya cambiado antes
  select count(*) into v_bad
    from jsonb_to_recordset(p_items) as i(order_item_id uuid, qty int)
    left join public.order_items oi on oi.id = i.order_item_id and oi.order_id = p_order
   where oi.id is null or coalesce(i.qty, 0) <= 0
      or i.qty + coalesce((select sum((e ->> 'qty')::int) from public.order_cambios c, jsonb_array_elements(c.items) e
                            where c.order_id = p_order and (e ->> 'order_item_id')::uuid = i.order_item_id), 0) > oi.qty;
  if v_bad > 0 then raise exception 'PIEZAS_INVALIDAS: una cantidad no es válida o pasa de lo que se vendió' using errcode = 'check_violation'; end if;

  select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'product_id', oi.product_id, 'producto', p.name, 'qty', i.qty) order by oi.created_at, oi.id)
    into v_items
    from jsonb_to_recordset(p_items) as i(order_item_id uuid, qty int)
    join public.order_items oi on oi.id = i.order_item_id join public.products p on p.id = oi.product_id;

  if p_junto_con is not null then
    select status, external_ref, customer_id, shipping_meta into v_h_status, v_h_ref, v_h_cust, v_h_meta from public.orders where id = p_junto_con;
    if not found or v_h_status in ('cancelled', 'shipped', 'delivered', 'fulfilled') or v_h_cust is distinct from o.customer_id then
      raise exception 'JUNTO_CON_INVALIDO: debe ser un pedido del mismo cliente que todavía no sale' using errcode = 'check_violation';
    end if;
  end if;

  v_flete := case when coalesce(p_cortesia, false) then 0 else greatest(coalesce(p_flete, 0), 0) end;

  select count(*) into v_n from public.orders where shipping_meta ->> 'complemento_de' = p_order::text and shipping_meta ->> 'complemento_tipo' = 'cambio';
  v_ref := coalesce(o.external_ref, left(p_order::text, 8)) || '-C' || (v_n + 1);
  while exists (select 1 from public.orders where external_ref = v_ref) loop v_n := v_n + 1; v_ref := coalesce(o.external_ref, left(p_order::text, 8)) || '-C' || (v_n + 1); end loop;

  select coalesce(jsonb_object_agg(k, o.shipping_meta -> k), '{}'::jsonb) into v_meta
    from unnest(array['customer','seller','seller_profile_id','seller_origen','placed_by_id','placed_by','address','location_id','aviso_cliente','method']) k
   where o.shipping_meta ? k;
  v_ent := case when p_junto_con is not null then v_h_meta -> 'entrega' else o.shipping_meta -> 'entrega' end;
  if v_ent is not null then
    v_ent := (v_ent - 'extras' - 'extras_flete') || jsonb_build_object('flete', v_flete);
    if p_junto_con is null then v_ent := (v_ent - 'horario' - 'programada') || jsonb_build_object('salida', public.hoy_local()::text, 'llega_desde', null, 'llega_hasta', null); end if;
    v_meta := v_meta || jsonb_build_object('entrega', v_ent);
  end if;
  if p_junto_con is not null and v_h_meta ? 'address' then v_meta := v_meta || jsonb_build_object('address', v_h_meta -> 'address'); end if;
  v_meta := v_meta || jsonb_build_object('complemento_de', p_order, 'complemento_folio', o.external_ref, 'complemento_origen', p_order,
                                         'complemento_tipo', 'cambio', 'cambio_id', p_op_id)
                   || case when p_junto_con is not null then jsonb_build_object('junto_con', p_junto_con, 'junto_con_folio', v_h_ref) else '{}'::jsonb end;

  insert into public.order_cambios (id, order_id, reenvio_id, junto_con, items, motivo, regreso_paga, reenvio_cobro, flete, nota, created_by)
  values (p_op_id, p_order, null, p_junto_con, v_items, left(v_mot, 500), p_regreso_paga,
          case when coalesce(p_cortesia, false) then 'cortesia' when v_flete > 0 then 'cobrado' else 'gratis' end, v_flete,
          nullif(btrim(coalesce(p_nota, '')), ''), v_uid);

  insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_status, shipping_cost, shipping_meta, payment_method)
  values (v_c1, v_ref, o.doctor_id, o.customer_id, v_flete, coalesce(o.currency, 'MXN'),
          case when v_flete > 0 then 'pending_payment' else 'paid' end, case when v_flete > 0 then 'pending' else 'paid' end,
          v_flete, v_meta, case when v_flete > 0 then 'transferencia' else null end);
  insert into public.order_items (order_id, product_id, qty, unit_price)
  select v_c1, (e ->> 'product_id')::uuid, (e ->> 'qty')::int, 0 from jsonb_array_elements(v_items) e;
  update public.order_cambios set reenvio_id = v_c1 where id = p_op_id;

  perform public.log_audit('Cambio de producto', o.external_ref, jsonb_build_object('reenvio', v_ref, 'motivo', v_mot, 'flete', v_flete, 'junto_con', v_h_ref)::text, null);
  return jsonb_build_object('cambio_id', p_op_id, 'folio', v_ref, 'flete', v_flete, 'status', 'applied');
end;
$function$;
revoke all on function public.cambio_crear(uuid, uuid, jsonb, text, text, numeric, boolean, uuid, text) from public, anon;
grant execute on function public.cambio_crear(uuid, uuid, jsonb, text, text, numeric, boolean, uuid, text) to authenticated, service_role;

-- «VA JUNTO CON»: cuando el pedido anfitrión sale o se entrega, el reenvío ya preparado le sigue con la misma guía.
create or replace function public._cambio_junto_con()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare c record;
begin
  for c in select id, status from public.orders
            where shipping_meta ->> 'junto_con' = new.id::text and status in ('packed', 'shipped') and status is distinct from new.status
  loop
    if new.status = 'delivered' and c.status not in ('packed', 'shipped') then continue; end if;
    perform public._w1_trusted(true);
    update public.orders
       set status = new.status,
           shipping_meta = shipping_meta || jsonb_strip_nulls(jsonb_build_object('carrier', new.shipping_meta -> 'carrier', 'tracking', new.shipping_meta -> 'tracking',
                                                                                 'salio_con', new.external_ref, 'salio_con_at', now()))
     where id = c.id;
    perform public._w1_trusted(false);
  end loop;
  return new;
exception when others then
  raise warning 'CAMBIO: el reenvío no siguió a %: %', new.external_ref, sqlerrm;
  return new;
end;
$function$;
drop trigger if exists trg_cambio_junto_con on public.orders;
create trigger trg_cambio_junto_con after update of status on public.orders
  for each row when (new.status in ('shipped', 'delivered') and old.status is distinct from new.status)
  execute function public._cambio_junto_con();

-- TRAZABILIDAD: todo lo que pasó, desde cualquiera de los pedidos involucrados (original, reenvío o el que lo llevó).
create or replace function public.cambios_de_pedido(p_order uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_res jsonb;
begin
  if public.auth_role() not in ('admin', 'pos', 'billing', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(x order by x ->> 'creado'), '[]'::jsonb) into v_res from (
    select jsonb_build_object(
      'id', c.id, 'creado', c.created_at, 'por', (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = c.created_by),
      'motivo', c.motivo, 'nota', c.nota, 'regreso_paga', c.regreso_paga, 'reenvio_cobro', c.reenvio_cobro, 'flete', c.flete, 'items', c.items,
      'original', jsonb_build_object('id', o.id, 'folio', o.external_ref),
      'reenvio', case when r.id is not null then jsonb_build_object('id', r.id, 'folio', r.external_ref, 'status', r.status, 'payment_status', r.payment_status,
                    'tracking', r.shipping_meta ->> 'tracking', 'carrier', r.shipping_meta ->> 'carrier', 'salio_con', r.shipping_meta ->> 'salio_con',
                    'preparado_at', (select min(m.created_at) from public.inventory_movements m where m.order_id = r.id and m.reason = 'surtido'),
                    'salio_at', coalesce((select min(s.created_at) from public.shipments s where s.order_id = coalesce(c.junto_con, r.id)), (r.shipping_meta ->> 'salio_con_at')::timestamptz),
                    'entregado_at', (select max(t.entregado_at) from public.shipment_tracking t join public.shipments s on s.id = t.shipment_id where s.order_id = coalesce(c.junto_con, r.id))) end,
      'junto_con', case when h.id is not null then jsonb_build_object('id', h.id, 'folio', h.external_ref, 'status', h.status) end,
      'devoluciones', coalesce((select jsonb_agg(jsonb_build_object('at', sr.created_at, 'notas', sr.notes,
                          'por', (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = sr.created_by),
                          'lineas', (select jsonb_agg(jsonb_build_object('producto', pp.name, 'qty', l.qty, 'inspeccion', l.inspection, 'destino', l.disposition, 'destino_at', l.disposed_at))
                                       from public.stock_return_lines l join public.products pp on pp.id = l.product_id where l.return_id = sr.id)) order by sr.created_at)
                         from public.stock_returns sr where sr.order_id = o.id and sr.origin = 'devolucion'), '[]'::jsonb)
    ) x
    from public.order_cambios c
    join public.orders o on o.id = c.order_id
    left join public.orders r on r.id = c.reenvio_id
    left join public.orders h on h.id = c.junto_con
   where c.order_id = p_order or c.reenvio_id = p_order or c.junto_con = p_order
  ) s;
  return jsonb_build_object('cambios', v_res,
    'reembolsos_anulados', coalesce((select jsonb_agg(jsonb_build_object('monto', a.monto, 'motivo', a.motivo, 'usuario', a.usuario, 'autorizado_at', a.autorizado_at,
                                         'motivo_anulacion', a.motivo_anulacion, 'anulado_por', a.anulado_por_nombre, 'anulado_at', a.anulado_at) order by a.anulado_at)
                                       from public.refunds_anulados a where a.order_id = p_order), '[]'::jsonb));
end;
$function$;
revoke all on function public.cambios_de_pedido(uuid) from public, anon;
grant execute on function public.cambios_de_pedido(uuid) to authenticated, service_role;

-- ============================================================================
-- CASO ROCÍO ALBOR (S527983 → regresó por paquetería, guía de regreso pagada por ella; se le mandó producto nuevo
-- dentro de la caja de S160988, que compró para que el envío le saliera gratis). Se registra como debió quedar:
-- reembolso de $19,300 anulado (no fue devolución de dinero), devolución recibida y vendible (mismos lotes),
-- reenvío S527983-C1 preparado y entregado junto con S160988 (guía DHL 5780117755). Inventario neto sin cambio
-- (regresaron y salieron las mismas piezas de los mismos lotes).
-- ============================================================================
do $rocio$
declare
  v_orig uuid; v_host uuid; v_host_meta jsonb; v_dir uuid := 'cdd6b7f8-5f9f-492c-8d72-07a49076d231';
  v_ref record; v_ret uuid := gen_random_uuid(); v_disp uuid := gen_random_uuid(); v_surt uuid := gen_random_uuid();
  v_cambio uuid := gen_random_uuid(); v_c1 uuid := gen_random_uuid(); v_items jsonb; m record; v_line uuid; v_c1_item uuid;
  t_ret timestamptz := '2026-12-09 20:00:00+00'; t_surt timestamptz; t_salio timestamptz; t_ent timestamptz;
begin
  select id into v_orig from public.orders where external_ref = 'S527983';
  select id, shipping_meta into v_host, v_host_meta from public.orders where external_ref = 'S160988';
  if v_orig is null or v_host is null then raise notice 'ROCIO: pedidos no encontrados; nada que registrar'; return; end if;
  if exists (select 1 from public.order_cambios where order_id = v_orig) then raise notice 'ROCIO: ya registrado'; return; end if;

  select min(created_at) into t_surt from public.inventory_movements where order_id = v_host and reason = 'surtido';
  select min(created_at) into t_salio from public.shipments where order_id = v_host;
  select max(t.entregado_at) into t_ent from public.shipment_tracking t join public.shipments s on s.id = t.shipment_id where s.order_id = v_host;

  -- 1) el reembolso de $19,300 no fue devolución de dinero: era un cambio
  for v_ref in select * from public.refunds where order_id = v_orig loop
    if exists (select 1 from public.payment_entries where refund_id = v_ref.id) then raise exception 'ROCIO: el reembolso ya tiene pago; revisar a mano'; end if;
    insert into public.refunds_anulados (refund_id, order_id, tipo, monto, motivo, usuario, autorizado_por, autorizado_at, motivo_anulacion, anulado_por, anulado_por_nombre)
    values (v_ref.id, v_ref.order_id, v_ref.tipo, v_ref.monto, v_ref.motivo, v_ref.usuario, v_ref.created_by, v_ref.created_at,
            'No fue devolución de dinero: fue CAMBIO de producto (se le mandó producto nuevo en S527983-C1).', v_dir, 'Dirección (registro del 10 dic)');
    perform set_config('renovacell.refund_void', 'on', true);
    delete from public.refunds where id = v_ref.id;
    perform set_config('renovacell.refund_void', 'off', true);
  end loop;

  -- 2) el cambio
  select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'product_id', oi.product_id, 'producto', p.name, 'qty', oi.qty) order by oi.created_at, oi.id)
    into v_items from public.order_items oi join public.products p on p.id = oi.product_id where oi.order_id = v_orig;
  insert into public.order_cambios (id, order_id, reenvio_id, junto_con, items, motivo, regreso_paga, reenvio_cobro, flete, nota, created_by, created_at)
  values (v_cambio, v_orig, null, v_host, v_items,
          'El paquete tardó unos 5 días en llegar por problemas de la paquetería; la clienta lo regresó y pidió producto nuevo (cambio, no devolución de dinero).',
          'cliente', 'gratis', 0,
          'Compró S160988 para que el envío le saliera gratis y se le mandó el cambio en esa misma caja. Registrado por Dirección el 10 dic con fechas aproximadas de la devolución.',
          v_dir, t_ret);

  -- 3) la devolución: recibida en buen estado y de vuelta a la venta (mismos lotes por los que salió)
  insert into public.stock_returns (id, order_id, origin, notes, created_by, created_at)
  values (v_ret, v_orig, 'devolucion', 'Cambio de producto: regresó por paquetería (guía de regreso pagada por la clienta).', v_dir, t_ret);
  for m in select mv.lot_id, mv.order_item_id, -mv.change as q, l.product_id from public.inventory_movements mv join public.lots l on l.id = mv.lot_id
            where mv.order_id = v_orig and mv.reason in ('surtido', 'venta') loop
    v_line := gen_random_uuid();
    insert into public.stock_return_lines (id, return_id, order_id, order_item_id, product_id, lot_id, qty, inspection, inspected_by, inspected_at,
                                           disposition, disposed_by, disposed_at, disposition_op_id, created_at)
    values (v_line, v_ret, v_orig, m.order_item_id, m.product_id, m.lot_id, m.q, 'ok', v_dir, t_ret, 'vendible', v_dir, t_ret, v_disp, t_ret);
    update public.lots set quantity = quantity + m.q where id = m.lot_id;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id, return_line_id, created_at)
    values (m.lot_id, m.q, 'devolucion', 'S527983', v_dir, v_disp, v_orig, m.order_item_id, v_line, t_ret);
  end loop;
  perform public._w1_op_finish(v_ret, 'recepcion_devolucion', jsonb_build_object('order', v_orig, 'registro', 'cambio_rocio'), jsonb_build_object('status', 'applied', 'return_id', v_ret));
  perform public._w1_op_finish(v_disp, 'disposicion_devolucion', jsonb_build_object('return', v_ret, 'registro', 'cambio_rocio'), jsonb_build_object('status', 'applied'));

  -- 4) el reenvío S527983-C1: mismas piezas a $0, preparado y salido dentro de la caja de S160988
  insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_status, shipping_cost, shipping_meta, created_at)
  select v_c1, 'S527983-C1', o.doctor_id, o.customer_id, 0, coalesce(o.currency, 'MXN'), 'delivered', 'paid', 0,
         (select coalesce(jsonb_object_agg(k, o.shipping_meta -> k), '{}'::jsonb) from unnest(array['customer','seller','seller_profile_id','seller_origen','placed_by_id','placed_by','location_id']) k where o.shipping_meta ? k)
         || jsonb_strip_nulls(jsonb_build_object('address', v_host_meta -> 'address', 'entrega', v_host_meta -> 'entrega', 'method', v_host_meta -> 'method',
              'carrier', v_host_meta -> 'carrier', 'tracking', v_host_meta -> 'tracking',
              'complemento_de', v_orig, 'complemento_folio', 'S527983', 'complemento_origen', v_orig, 'complemento_tipo', 'cambio', 'cambio_id', v_cambio,
              'junto_con', v_host, 'junto_con_folio', 'S160988', 'salio_con', 'S160988', 'salio_con_at', t_salio)),
         coalesce(t_surt, t_ret)
    from public.orders o where o.id = v_orig;
  for m in select mv.lot_id, mv.order_item_id, -mv.change as q, l.product_id from public.inventory_movements mv join public.lots l on l.id = mv.lot_id
            where mv.order_id = v_orig and mv.reason in ('surtido', 'venta') loop
    v_c1_item := gen_random_uuid();
    insert into public.order_items (id, order_id, product_id, qty, unit_price) values (v_c1_item, v_c1, m.product_id, m.q, 0);
    update public.lots set quantity = quantity - m.q where id = m.lot_id;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id, created_at)
    values (m.lot_id, -m.q, 'surtido', 'S527983-C1', v_dir, v_surt, v_c1, v_c1_item, coalesce(t_surt, t_ret));
  end loop;
  perform public._w1_op_finish(v_surt, 'surtido', jsonb_build_object('order', v_c1, 'registro', 'cambio_rocio'), jsonb_build_object('status', 'applied'));
  update public.order_cambios set reenvio_id = v_c1 where id = v_cambio;

  perform public.log_audit('Cambio de producto (registro)', 'S527983',
    jsonb_build_object('reenvio', 'S527983-C1', 'junto_con', 'S160988', 'reembolso_anulado', 19300, 'entregado_at', t_ent)::text, null);
end
$rocio$;
