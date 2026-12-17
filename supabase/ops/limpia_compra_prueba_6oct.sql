-- ============================================================================
-- LIMPIEZA · PRIMERA COMPRA DE PRUEBA (proveedor «david», 6 oct 2026) — SCRIPT OPERATIVO (NO es una migración).
-- Pedido por David (16 dic 2026), junto con la limpieza de la prueba del 15 dic: «también hay un proveedor, una compra
-- a daen o david no recuerdo, fue la primera».
--   Es el primer renglón de compra del sistema: 60 Golden Placenta Mask a $100 ($6,000), capturado por la cuenta interna
--   de Dirección, «recibida» y «pagada». Su lote y su entrada de inventario se borraron en la base limpia del 2 nov; hoy
--   solo quedan el renglón, el proveedor «david» y dos registros de operación. No tiene recepciones, pagos ni gasto.
-- Qué NO toca: el producto Golden Placenta Mask ni sus existencias reales (lote de la carga del 21 nov), ni ninguna
--   otra compra o proveedor.
-- Respaldo en purga_20261216.filas. La última línea decide: SIMULACRO (se deshace) o APLICAR (commit).
-- ============================================================================
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
create schema if not exists purga_20261216;
create table if not exists purga_20261216.filas (id bigserial primary key, tabla text not null, fila jsonb not null, archivado_at timestamptz not null default now());
create table if not exists purga_20261216.conteo (tabla text primary key, borradas bigint not null default 0, en_blanco bigint not null default 0);
select set_config('renovacell.purge', 'on', true), set_config('app.trusted', 'on', true);
set local session_replication_role = replica;

create temp table r2 on commit drop as select
  '955e5109-4c28-45bd-9813-d770dfe31e42'::uuid as renglon, '6697b74c-0d13-4624-9010-8efabe9c49c4'::uuid as proveedor,
  '3bbc195a-e623-4330-89e5-60885e3022c7'::uuid as producto,
  (select count(*) from public.replenishments) n_renglones, (select count(*) from public.proveedores) n_proveedores, (select count(*) from public.lots) n_lotes,
  (select count(*) from public.inventory_movements) n_movs, (select coalesce(sum(quantity), 0) from public.lots where product_id = '3bbc195a-e623-4330-89e5-60885e3022c7') existencias,
  (select count(*) from public.inventory_operations) n_ops;
create temp table r2_ops on commit drop as
  select x.op_id from public.inventory_operations x where coalesce(x.result::text, '') ilike '%955e5109-4c28-45bd-9813-d770dfe31e42%';

do $c$
declare k record;
begin
  select * into k from r2;
  if not exists (select 1 from public.replenishments r join public.profiles p on p.id = r.created_by
                  where r.id = k.renglon and r.supplier = 'david' and r.product_id = k.producto and r.qty = 60 and r.unit_cost = 100 and r.compra_id is null
                    and r.proveedor_id = k.proveedor and p.interna and r.created_at < '2026-10-08') then raise exception 'LIMPIA2_ABORT: el renglón de compra de prueba cambió'; end if;
  if exists (select 1 from public.purchase_receipts x where x.replenishment_id = k.renglon) or exists (select 1 from public.pagos_proveedor x where x.replenishment_id = k.renglon) then
    raise exception 'LIMPIA2_ABORT: la compra de prueba tiene recepciones o pagos'; end if;
  if not exists (select 1 from public.proveedores p where p.id = k.proveedor and p.nombre = 'david' and p.rfc is null)
     or (select count(*) from public.replenishments r where r.proveedor_id = k.proveedor) <> 1
     or exists (select 1 from public.compras c where c.proveedor_id = k.proveedor) or exists (select 1 from public.expenses e where e.proveedor_id = k.proveedor) then
    raise exception 'LIMPIA2_ABORT: el proveedor de prueba tiene otros movimientos'; end if;
  if (select count(*) from r2_ops) <> 2 or exists (select 1 from public.inventory_movements m where m.op_id in (select op_id from r2_ops))
     or exists (select 1 from public.custody_lines c where c.inventory_op_id in (select op_id from r2_ops)) then
    raise exception 'LIMPIA2_ABORT: las operaciones de inventario de la compra de prueba cambiaron'; end if;
end $c$;

insert into purga_20261216.filas (tabla, fila) select 'inventory_operations', to_jsonb(t) from public.inventory_operations t where t.op_id in (select op_id from r2_ops);
delete from public.inventory_operations where op_id in (select op_id from r2_ops);
insert into purga_20261216.filas (tabla, fila) select 'replenishments', to_jsonb(t) from public.replenishments t where t.id = (select renglon from r2);
delete from public.replenishments where id = (select renglon from r2);
insert into purga_20261216.filas (tabla, fila) select 'proveedores', to_jsonb(t) from public.proveedores t where t.id = (select proveedor from r2);
delete from public.proveedores where id = (select proveedor from r2);
insert into purga_20261216.conteo as c (tabla, borradas) values ('inventory_operations', 2), ('replenishments', 1), ('proveedores', 1)
  on conflict (tabla) do update set borradas = c.borradas + excluded.borradas;

do $v$
declare k record; t record; n bigint;
begin
  select * into k from r2;
  if (select count(*) from public.replenishments) <> k.n_renglones - 1 or (select count(*) from public.proveedores) <> k.n_proveedores - 1 or (select count(*) from public.inventory_operations) <> k.n_ops - 2 then
    raise exception 'LIMPIA2_ABORT: se borró algo de más o de menos'; end if;
  if (select count(*) from public.lots) <> k.n_lotes or (select count(*) from public.inventory_movements) <> k.n_movs
     or (select coalesce(sum(quantity), 0) from public.lots where product_id = k.producto) <> k.existencias or not exists (select 1 from public.products where id = k.producto) then
    raise exception 'LIMPIA2_ABORT: cambió el inventario o el producto real'; end if;
  for t in select c.oid::regclass r from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('select count(*) from %s x where x::text ilike any (array[%L, %L])', t.r, '%' || k.renglon::text || '%', '%' || k.proveedor::text || '%') into n;
    if n > 0 then raise exception 'LIMPIA2_ABORT: quedan % filas que mencionan la compra o el proveedor de prueba en %', n, t.r; end if;
  end loop;
end $v$;

-- ── APLICAR (pedido por David, 16 dic 2026). No corre dos veces: el renglón ya no existiría. ──
commit;
