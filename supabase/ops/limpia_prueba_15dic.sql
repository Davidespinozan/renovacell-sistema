-- ============================================================================
-- LIMPIEZA DE LA PRUEBA DEL 15 DIC 2026 — SCRIPT OPERATIVO (NO es una migración). Pedido por David (16 dic 2026):
--   «ayer creé un producto llamado prueba prueba y hay salida en almacén esperando y hay rastros de todo eso, se
--    hicieron 4 compras, necesito que borres todo rastro de eso».
--
-- Qué borra (todo en UNA transacción; ante cualquier error, nada):
--   · Los 4 pedidos de prueba S100041–S100044 ($2 c/u, cuenta interna «Pruebas Tarjeta») y lo que cuelga de ellos:
--     renglones, cobros, intentos de cobro con tarjeta, correos en cola, carritos, revisión de checkout.
--   · El producto PRUEBAPRUEBA (SKU PRUEBA), su lote PRUEBAS (4 u), su entrada de inventario, su costo, la compra
--     «por pagar» de $4.64 y el proveedor PRUEBAS.
--   · La conversación de la cuenta de pruebas (13 mensajes del 15–16 dic, atendida por Roberto), su carrito abierto,
--     su asignación a la cartera de Roberto y sus 10 oportunidades «ganado» del embudo (4 de estos pedidos y 6 de
--     pruebas del 30 nov cuyos pedidos ya no existen).
--   · Avisos de campana y renglones de bitácora que nombran esos pedidos o el producto.
-- Qué NO toca: la cuenta interna «Pruebas Tarjeta» y su ficha (se siguen usando para probar), ningún otro pedido,
--   producto, lote, cliente ni vendedor. Los 4 cargos reales de $2 en el banco no se pueden borrar desde aquí.
--
-- Todo lo borrado se copia antes a purga_20261216.filas (esquema sin acceso desde la API).
-- Mismo método que supabase/ops/base_limpia_2.sql. La última línea decide: SIMULACRO (se deshace) o APLICAR (commit).
-- ============================================================================
begin;
set local lock_timeout = '5s';
set local statement_timeout = '300s';

create schema if not exists purga_20261216;
revoke all on schema purga_20261216 from public, anon, authenticated;
create table if not exists purga_20261216.filas (id bigserial primary key, tabla text not null, fila jsonb not null, archivado_at timestamptz not null default now());
create table if not exists purga_20261216.conteo (tabla text primary key, borradas bigint not null default 0, en_blanco bigint not null default 0);

select set_config('renovacell.purge', 'on', true), set_config('app.trusted', 'on', true), set_config('app.cc_purga', 'on', true);
set local session_replication_role = replica;

-- ── Raíces exactas ──────────────────────────────────────────────────────────────────────────────────────────────────
create temp table r_const on commit drop as select
  'b1f09c45-a790-4852-89c7-18557713e1f8'::uuid as cuenta,      -- «Pruebas Tarjeta» (interna)
  'f5203084-ace9-4762-92fc-a892e553f668'::uuid as ficha,
  'd034d739-b00e-41d0-8345-17a70569501f'::uuid as producto,    -- PRUEBAPRUEBA
  'da6dc398-3979-4bd3-ad1a-41004a2f5536'::uuid as conv,
  '7ab8814c-46b4-460c-8d4f-781cb182b326'::uuid as compra,
  '1e1c2037-2e3f-4fb6-8d11-0be0eaaa833c'::uuid as proveedor;
create temp table r_orders on commit drop as
  select o.id from public.orders o where o.external_ref in ('S100041', 'S100042', 'S100043', 'S100044');
create temp table r_antes on commit drop as
  select (select count(*) from public.orders) pedidos, (select count(*) from public.products) productos, (select count(*) from public.lots) lotes,
         (select count(*) from public.payment_entries) cobros, (select count(*) from public.inventory_movements) movimientos,
         (select count(*) from public.customers) fichas, (select count(*) from public.profiles) cuentas, (select count(*) from auth.users) usuarios,
         (select count(*) from public.cc_conversations) conversaciones, (select count(*) from public.proveedores) proveedores, (select count(*) from public.compras) compras;

do $c$
declare k record;
begin
  select * into k from r_const;
  if (select count(*) from r_orders) <> 4 then raise exception 'LIMPIA_ABORT: se esperaban 4 pedidos de prueba, hay %', (select count(*) from r_orders); end if;
  if exists (select 1 from public.orders o join r_orders r on r.id = o.id where o.doctor_id is distinct from k.cuenta or o.total <> 2) then raise exception 'LIMPIA_ABORT: algún pedido no es de la cuenta de pruebas o no es de $2'; end if;
  if not exists (select 1 from public.profiles p where p.id = k.cuenta and p.interna and p.email = 'pruebas-tarjeta@renovacell.mx') then raise exception 'LIMPIA_ABORT: la cuenta de pruebas cambió'; end if;
  if (select count(*) from public.orders o where o.doctor_id = k.cuenta or o.customer_id = k.ficha) <> 4 then raise exception 'LIMPIA_ABORT: la cuenta de pruebas tiene otros pedidos'; end if;
  if not exists (select 1 from public.products p where p.id = k.producto and p.name = 'PRUEBAPRUEBA' and p.sku = 'PRUEBA') then raise exception 'LIMPIA_ABORT: el producto de prueba cambió'; end if;
  if exists (select 1 from public.order_items i where i.product_id = k.producto and i.order_id not in (select id from r_orders)) then raise exception 'LIMPIA_ABORT: el producto de prueba está en otros pedidos'; end if;
  if exists (select 1 from public.order_items i where i.order_id in (select id from r_orders) and i.product_id <> k.producto) then raise exception 'LIMPIA_ABORT: los pedidos de prueba traen otros productos'; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id in (select id from r_orders)) then raise exception 'LIMPIA_ABORT: hay facturas de esos pedidos'; end if;
  if exists (select 1 from public.shipments s where s.order_id in (select id from r_orders)) or exists (select 1 from public.inventory_movements m where m.order_id in (select id from r_orders)) or exists (select 1 from public.refunds f where f.order_id in (select id from r_orders)) then
    raise exception 'LIMPIA_ABORT: esos pedidos ya tienen envío, salida de inventario o reembolso'; end if;
  if (select count(*) from public.lots l where l.product_id = k.producto) <> 1 or not exists (select 1 from public.lots l where l.product_id = k.producto and l.lot_code = 'PRUEBAS' and l.quantity = 4) then raise exception 'LIMPIA_ABORT: el lote de prueba cambió'; end if;
  if exists (select 1 from public.cc_cart_items i join public.cc_carts c on c.id = i.cart_id where i.product_id = k.producto and c.profile_id is distinct from k.cuenta) then raise exception 'LIMPIA_ABORT: el producto de prueba está en el carrito de otra persona'; end if;
  if (select count(*) from public.replenishments r where r.compra_id = k.compra or r.proveedor_id = k.proveedor or r.product_id = k.producto) <> 1 then raise exception 'LIMPIA_ABORT: la compra de prueba cambió'; end if;
  if not exists (select 1 from public.proveedores p where p.id = k.proveedor and p::text ilike '%PRUEBAS%') or (select count(*) from public.compras c where c.proveedor_id = k.proveedor) <> 1
     or exists (select 1 from public.expenses e where e.proveedor_id = k.proveedor) or exists (select 1 from public.pagos_proveedor g join public.replenishments r on r.id = g.replenishment_id where r.product_id = k.producto) then
    raise exception 'LIMPIA_ABORT: el proveedor de prueba tiene otros movimientos'; end if;
  if not exists (select 1 from public.cc_conversations c where c.id = k.conv and c.profile_id = k.cuenta) or (select count(*) from public.cc_conversations c where c.profile_id = k.cuenta) <> 1 then raise exception 'LIMPIA_ABORT: la conversación de pruebas cambió'; end if;
  if exists (select 1 from public.cc_carts c where (c.handoff_conversation_id = k.conv or c.conversation_id = k.conv) and c.profile_id is distinct from k.cuenta) then raise exception 'LIMPIA_ABORT: un carrito ajeno apunta a la conversación de pruebas'; end if;
end $c$;

create temp table r_blanco (tabla regclass, col name) on commit drop;
-- Referencias que la base dejaría en blanco pero aquí se BORRAN: son parte de la misma prueba.
create temp table r_borrar (tabla regclass, col name) on commit drop;
insert into r_borrar values ('public.notifications', 'conversation_id'), ('public.cc_carts', 'converted_order_id'), ('public.cc_checkout_operations', 'order_id'),
  ('public.cc_checkout_reviews', 'order_id'), ('public.crm_oportunidades', 'order_id'), ('public.crm_oportunidades', 'conversation_id');

create function pg_temp.purgar(p_tabla regclass, p_cond text, p_ruta regclass[] default '{}') returns void language plpgsql as $f$
declare fk record; v_sub text; n bigint;
begin
  for fk in
    select c.conrelid::regclass t, a.attname col, af.attname refcol, c.confdeltype del
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
     where c.contype = 'f' and c.confrelid = p_tabla and array_length(c.conkey, 1) = 1
  loop
    v_sub := format('%I in (select %I from %s where %s)', fk.col, fk.refcol, p_tabla, p_cond);
    if (exists (select 1 from r_blanco b where b.tabla = fk.t and b.col = fk.col) or fk.del = 'n')
       and not exists (select 1 from r_borrar b where b.tabla = fk.t and b.col = fk.col) then
      begin
        execute format('update %s set %I = null where %s', fk.t, fk.col, v_sub);
        get diagnostics n = row_count;
        if n > 0 then insert into purga_20261216.conteo as k (tabla, en_blanco) values (fk.t::text || '.' || fk.col, n) on conflict (tabla) do update set en_blanco = k.en_blanco + excluded.en_blanco; end if;
      exception when check_violation or not_null_violation then
        if fk.t = p_tabla or fk.t = any (p_ruta) then raise; end if;
        perform pg_temp.purgar(fk.t, v_sub, p_ruta || p_tabla);
      end;
    elsif fk.t = p_tabla or fk.t = any (p_ruta) then
      null;   -- autorreferencia / ciclo: esas filas ya caen en un nivel de arriba de esta misma rama
    else
      perform pg_temp.purgar(fk.t, v_sub, p_ruta || p_tabla);
    end if;
  end loop;
  execute format('insert into purga_20261216.filas (tabla, fila) select %L, to_jsonb(t) from %s t where %s', p_tabla::text, p_tabla, p_cond);
  execute format('delete from %s where %s', p_tabla, p_cond);
  get diagnostics n = row_count;
  if n > 0 then insert into purga_20261216.conteo as k (tabla, borradas) values (p_tabla::text, n) on conflict (tabla) do update set borradas = k.borradas + excluded.borradas; end if;
end $f$;

create temp table r_huerfanos_antes (llave text primary key, n bigint) on commit drop;
create function pg_temp.huerfanos() returns table (llave text, n bigint) language plpgsql as $o$
declare fk record; c bigint;
begin
  for fk in select c.conrelid::regclass t, a.attname col, c.confrelid::regclass r, af.attname refcol
              from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
              join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
             where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.connamespace in ('public'::regnamespace, 'auth'::regnamespace)
  loop
    execute format('select count(*) from %s x where x.%I is not null and not exists (select 1 from %s y where y.%I = x.%I)', fk.t, fk.col, fk.r, fk.refcol, fk.col) into c;
    if c > 0 then llave := fk.t::text || '.' || fk.col || ' → ' || fk.r::text; n := c; return next; end if;
  end loop;
end $o$;
insert into r_huerfanos_antes select * from pg_temp.huerfanos();

-- Patrones para los rastros sin llave (avisos, bitácora, operaciones) y para la verificación final.
create temp table r_pat on commit drop as
  select '%' || x || '%' as p from (
    select id::text x from r_orders union all select unnest(array['S100041', 'S100042', 'S100043', 'S100044', 'PRUEBAPRUEBA'])
    union all select producto::text from r_const union all select conv::text from r_const union all select compra::text from r_const union all select proveedor::text from r_const
    union all select l.id::text from public.lots l, r_const k where l.product_id = k.producto
    union all select r.id::text from public.replenishments r, r_const k where r.product_id = k.producto
    union all select c.id::text from public.cc_carts c, r_const k where c.profile_id = k.cuenta) s;

-- ── Borrado (orden pensado para que ningún ciclo deje filas colgando) ───────────────────────────────────────────────
select pg_temp.purgar('public.cc_carts', 'profile_id = (select cuenta from r_const)');
select pg_temp.purgar('public.cc_conversations', 'id = (select conv from r_const)');
select pg_temp.purgar('public.orders', 'id in (select id from r_orders)');
select pg_temp.purgar('public.crm_oportunidades', 'profile_id = (select cuenta from r_const) or customer_id = (select ficha from r_const)');
select pg_temp.purgar('public.cc_cartera', 'profile_id = (select cuenta from r_const)');
select pg_temp.purgar('public.cc_cartera_historial', 'profile_id = (select cuenta from r_const)');
select pg_temp.purgar('public.cc_cartera_eventos', 'profile_id = (select cuenta from r_const)');
select pg_temp.purgar('public.products', 'id = (select producto from r_const)');
select pg_temp.purgar('public.compras', 'id = (select compra from r_const)');
select pg_temp.purgar('public.proveedores', 'id = (select proveedor from r_const)');
select pg_temp.purgar('public.inventory_operations', $$coalesce(result::text, '') ilike any (select p from r_pat)$$);
select pg_temp.purgar('public.money_operations', $$coalesce(result::text, '') ilike any (select p from r_pat)$$);
select pg_temp.purgar('public.notifications', $$(coalesce(body, '') || ' ' || coalesce(event_key, '')) ilike any (select p from r_pat)$$);
select pg_temp.purgar('public.audit_logs', $$(coalesce(resource_id::text, '') || ' ' || coalesce(payload::text, '')) ilike any (select p from r_pat)$$);

-- Renglón de bitácora de la limpieza misma (sin nombrar lo borrado; el detalle está en purga_20261216).
insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
values (null, 'Datos de prueba borrados', 'app', 'Limpieza 16 dic 2026',
        jsonb_build_object('area', 'Sistema', 'actor_name', 'Sistema · a petición de David',
                           'detail', 'Prueba de cobro con tarjeta del 15 dic: 4 pedidos de $2, su producto, lote, compra, proveedor y conversación. Respaldo en purga_20261216.'));

-- ── Verificación ────────────────────────────────────────────────────────────────────────────────────────────────────
do $v$
declare a record; k record; t record; n bigint;
begin
  select * into a from r_antes; select * into k from r_const;
  if (select count(*) from public.orders) <> a.pedidos - 4 then raise exception 'LIMPIA_ABORT: se borraron % pedidos (debían ser 4)', a.pedidos - (select count(*) from public.orders); end if;
  if (select count(*) from public.products) <> a.productos - 1 then raise exception 'LIMPIA_ABORT: se borró más de un producto'; end if;
  if (select count(*) from public.lots) <> a.lotes - 1 then raise exception 'LIMPIA_ABORT: se borró más de un lote'; end if;
  if (select count(*) from public.payment_entries) <> a.cobros - 4 then raise exception 'LIMPIA_ABORT: se borraron % cobros (debían ser 4)', a.cobros - (select count(*) from public.payment_entries); end if;
  if (select count(*) from public.inventory_movements) <> a.movimientos - 1 then raise exception 'LIMPIA_ABORT: se borraron % movimientos de inventario (debía ser 1)', a.movimientos - (select count(*) from public.inventory_movements); end if;
  if (select count(*) from public.cc_conversations) <> a.conversaciones - 1 then raise exception 'LIMPIA_ABORT: se borró más de una conversación'; end if;
  if (select count(*) from public.proveedores) <> a.proveedores - 1 or (select count(*) from public.compras) <> a.compras - 1 then raise exception 'LIMPIA_ABORT: se borró más de un proveedor o compra'; end if;
  if (select count(*) from public.customers) <> a.fichas or (select count(*) from public.profiles) <> a.cuentas or (select count(*) from auth.users) <> a.usuarios then raise exception 'LIMPIA_ABORT: cambió el número de fichas o cuentas'; end if;
  if not exists (select 1 from public.profiles p where p.id = k.cuenta) or not exists (select 1 from public.customers c where c.id = k.ficha) then raise exception 'LIMPIA_ABORT: la cuenta de pruebas debía conservarse'; end if;
  -- Sin rastro: ninguna tabla nombra ya los pedidos, el producto, el lote, la compra, los carritos ni la conversación.
  -- (Se conserva ia_eq_consultas: dos respuestas del asistente a Claudia sobre facturas de proveedores mencionan la compra de prueba.)
  for t in select c.oid::regclass r from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'ia_eq_consultas' loop
    execute format('select count(*) from %s x where x::text ilike any (select p from r_pat)', t.r) into n;
    if n > 0 then raise exception 'LIMPIA_ABORT: quedan % filas con rastro de la prueba en %', n, t.r; end if;
  end loop;
end $v$;
do $h$ declare x record;
begin
  for x in select h.llave, h.n, coalesce(a.n, 0) antes from pg_temp.huerfanos() h left join r_huerfanos_antes a using (llave) where h.n > coalesce(a.n, 0) loop
    raise exception 'LIMPIA_ABORT: % filas huérfanas nuevas en % (antes %)', x.n - x.antes, x.llave, x.antes;
  end loop;
end $h$;

-- ── APLICAR (confirmado por David, 16 dic 2026). Se niega a correr dos veces: ya no habría 4 pedidos de prueba. ──
commit;
