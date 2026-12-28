-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- INSUMOS DE EMPAQUE · lo que cuesta mandar un pedido y de lo que hoy no se lleva ningún control
--   David, 28 dic 2026: «cinta, emplaye rollos, cartones 23x17x15, 24.5x22x22, hieleras, geles refrigerantes
--   100/200/400 gramos, burbuja rollos; estos son costos de los cuales no se lleva control, deberíamos poder llevar
--   control; los que no se pueden medir unitariamente los podemos manejar como gastos mensuales, como la cinta, el emplaye».
--
--   Hoy existe `empaques` (13 hieleras y cajas CON MEDIDAS, para cotizar la guía) pero sin costo, sin existencia y sin
--   registrar cuál se usó; de geles, cinta, emplaye y burbuja no hay nada. En 30 días salieron 407 guías y 97 pedidos sin
--   guía: todo eso consumió empaque que nadie contó.
--
--   Dos formas de control, como las pidió David:
--     · control = 'pieza'   → se cuenta (cartones, hieleras, geles). Entra con su costo, sale al usarse o al contar.
--     · control = 'mensual' → no se puede medir por pieza (cinta, emplaye, burbuja): se captura el GASTO DEL MES y ya.
--
--   · insumos              catálogo con existencia y costo unitario (promedio ponderado de lo que se ha comprado).
--   · insumo_movimientos   bitácora de entradas, salidas y conteos (append-only: nada se borra).
--   · empaques.insumo_id   deja ligada cada hielera/caja con su insumo, para que mañana el empaque elegido descuente solo.
--   · expenses.insumo_id   el gasto mensual de cinta/emplaye/burbuja queda contado en Finanzas Y en este reporte.
--   · insumos_lista() / insumo_guardar() / insumo_movimiento() / insumos_resumen()
--   NO toca pedidos, guías, inventario de producto ni la pantalla de Empaque. Aplicar en UNA transacción.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regclass('public.insumos') is not null then raise exception 'INSUMOS: ya aplicada'; end if;
  if to_regclass('public.empaques') is null then raise exception 'INSUMOS: falta el catálogo de empaques'; end if;
  if to_regclass('public.expenses') is null then raise exception 'INSUMOS: falta expenses'; end if;
end $pre$;

create table public.insumos (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null check (length(btrim(nombre)) between 2 and 120),
  categoria      text not null default 'otro' check (categoria in ('caja', 'hielera', 'gel', 'proteccion', 'otro')),
  unidad         text not null default 'pieza' check (unidad in ('pieza', 'rollo', 'kg', 'metro', 'paquete')),
  control        text not null check (control in ('pieza', 'mensual')),
  costo_unitario numeric check (costo_unitario is null or (costo_unitario >= 0 and costo_unitario <= 100000)),
  existencia     numeric not null default 0,
  minimo         numeric check (minimo is null or minimo >= 0),   -- avisa cuando la existencia baja de aquí
  nota           text check (nota is null or length(nota) <= 200),
  activo         boolean not null default true,
  orden          smallint not null default 100,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles(id)
);
create unique index uq_insumos_nombre on public.insumos (lower(btrim(nombre)));
comment on table public.insumos is 'Insumos de empaque (28 dic 2026): cartones, hieleras, geles por pieza; cinta, emplaye y burbuja como gasto mensual.';
alter table public.insumos enable row level security;
revoke all on public.insumos from public, anon, authenticated;

create table public.insumo_movimientos (
  id          uuid primary key default gen_random_uuid(),
  insumo_id   uuid not null references public.insumos(id),
  fecha       date not null default (now() at time zone 'America/Mazatlan')::date,
  tipo        text not null check (tipo in ('entrada', 'salida', 'conteo')),
  cantidad    numeric not null check (cantidad <> 0),    -- lo que se movió (+ entra, − sale); en un conteo, la diferencia
  existencia  numeric not null,                          -- cómo quedó después del movimiento
  costo_total numeric check (costo_total is null or costo_total >= 0),   -- solo en entradas: lo que se pagó por todo
  nota        text check (nota is null or length(nota) <= 300),
  order_id    uuid references public.orders(id),         -- si mañana el empaque se descuenta al empacar
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id)
);
create index ix_insumo_mov_insumo on public.insumo_movimientos (insumo_id, fecha desc);
create index ix_insumo_mov_fecha on public.insumo_movimientos (fecha desc);
comment on table public.insumo_movimientos is 'Bitácora de insumos de empaque: entradas (compras), salidas (consumo) y conteos. Append-only.';
alter table public.insumo_movimientos enable row level security;
revoke all on public.insumo_movimientos from public, anon, authenticated;
create trigger insumo_movimientos_append_only before update or delete on public.insumo_movimientos
  for each row execute function public.ledger_append_only();

alter table public.empaques add column if not exists insumo_id uuid references public.insumos(id);
comment on column public.empaques.insumo_id is 'Qué insumo consume esta hielera o caja (para costear y, más adelante, descontar al empacar).';
alter table public.expenses add column if not exists insumo_id uuid references public.insumos(id);
comment on column public.expenses.insumo_id is 'Gasto mensual de un insumo que no se mide por pieza (cinta, emplaye, burbuja).';

-- Lo que dictó David, en su orden. Las cajas y hieleras quedan ligadas al catálogo de empaques más abajo.
insert into public.insumos (nombre, categoria, unidad, control, orden, nota) values
  ('Cinta',                        'proteccion', 'rollo', 'mensual',  1, 'No se mide por pieza: se captura el gasto del mes'),
  ('Emplaye',                      'proteccion', 'rollo', 'mensual',  2, 'No se mide por pieza: se captura el gasto del mes'),
  ('Burbuja',                      'proteccion', 'rollo', 'mensual',  3, 'No se mide por pieza: se captura el gasto del mes'),
  ('Cartón 23×17×15',              'caja',       'pieza', 'pieza',   10, null),
  ('Cartón 24.5×22×22',            'caja',       'pieza', 'pieza',   11, null),
  ('Hielera',                      'hielera',    'pieza', 'pieza',   20, 'Si se manejan precios distintos por tamaño, agrégalas por separado'),
  ('Gel refrigerante 100 gramos',  'gel',        'pieza', 'pieza',   30, null),
  ('Gel refrigerante 200 gramos',  'gel',        'pieza', 'pieza',   31, null),
  ('Gel refrigerante 400 gramos',  'gel',        'pieza', 'pieza',   32, null);

-- Las cajas del catálogo de empaques que son justo las que dictó David, ligadas a su insumo.
update public.empaques e set insumo_id = i.id
  from public.insumos i
 where i.nombre = 'Cartón 23×17×15' and e.tipo = 'caja' and e.largo_cm = 23 and e.ancho_cm = 17 and e.alto_cm = 15;
update public.empaques e set insumo_id = i.id
  from public.insumos i
 where i.nombre = 'Hielera' and e.tipo = 'hielera' and e.insumo_id is null;

-- Lista (todo el personal la ve; capturar es otra cosa).
create function public.insumos_lista(p_todos boolean default false) returns jsonb
  language sql stable security definer set search_path = public as
$$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'nombre', i.nombre, 'categoria', i.categoria, 'unidad', i.unidad, 'control', i.control,
           'costo_unitario', i.costo_unitario, 'existencia', i.existencia, 'minimo', i.minimo, 'nota', i.nota,
           'activo', i.activo, 'orden', i.orden,
           'bajo', (i.control = 'pieza' and i.minimo is not null and i.existencia <= i.minimo))
         order by i.activo desc, i.orden, lower(i.nombre)), '[]'::jsonb)
    from public.insumos i
   where auth.uid() is not null and public.auth_role() in ('admin', 'warehouse', 'packing', 'billing')
     and (i.activo or coalesce(p_todos, false))
$$;

-- Alta/edición del catálogo: solo Dirección (los gastos y los costos los lleva Dirección).
create function public.insumo_guardar(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as
$$
declare v_id uuid; r public.insumos%rowtype;
begin
  if auth.uid() is null or public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: los insumos los administra Dirección' using errcode = 'insufficient_privilege';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then raise exception 'INSUMO_INVALIDO' using errcode = 'check_violation'; end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  if v_id is null then
    insert into public.insumos (nombre, categoria, unidad, control, costo_unitario, minimo, nota, activo, orden, updated_by)
    values (btrim(p ->> 'nombre'), coalesce(nullif(p ->> 'categoria', ''), 'otro'), coalesce(nullif(p ->> 'unidad', ''), 'pieza'),
            coalesce(nullif(p ->> 'control', ''), 'pieza'), nullif(p ->> 'costo_unitario', '')::numeric, nullif(p ->> 'minimo', '')::numeric,
            nullif(btrim(coalesce(p ->> 'nota', '')), ''), coalesce((p ->> 'activo')::boolean, true), coalesce((p ->> 'orden')::smallint, 100), auth.uid())
    returning * into r;
  else
    select * into r from public.insumos where id = v_id for update;
    if not found then raise exception 'INSUMO_INEXISTENTE' using errcode = 'check_violation'; end if;
    update public.insumos set
      nombre         = coalesce(nullif(btrim(p ->> 'nombre'), ''), r.nombre),
      categoria      = coalesce(nullif(p ->> 'categoria', ''), r.categoria),
      unidad         = coalesce(nullif(p ->> 'unidad', ''), r.unidad),
      control        = coalesce(nullif(p ->> 'control', ''), r.control),
      costo_unitario = case when p ? 'costo_unitario' then nullif(p ->> 'costo_unitario', '')::numeric else r.costo_unitario end,
      minimo         = case when p ? 'minimo' then nullif(p ->> 'minimo', '')::numeric else r.minimo end,
      nota           = case when p ? 'nota' then nullif(btrim(coalesce(p ->> 'nota', '')), '') else r.nota end,
      activo         = coalesce((p ->> 'activo')::boolean, r.activo),
      orden          = coalesce((p ->> 'orden')::smallint, r.orden),
      updated_at = now(), updated_by = auth.uid()
    where id = v_id returning * into r;
  end if;
  perform public.log_audit('Insumo de empaque guardado', r.nombre, left(p::text, 500), 'Dirección');
  return jsonb_build_object('id', r.id, 'nombre', r.nombre, 'control', r.control, 'existencia', r.existencia, 'costo_unitario', r.costo_unitario);
end;
$$;

-- Entrada (lo que llegó, con lo que se pagó), salida (lo que se usó) o conteo (lo que de verdad hay).
-- Dirección y Almacén: Almacén es quien tiene las cajas en la mano y puede contarlas.
-- p: {insumo_id, tipo: entrada|salida|conteo, cantidad, costo_total?, fecha?, nota?}
create function public.insumo_movimiento(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as
$$
declare v_rol text := public.auth_role(); i public.insumos%rowtype; v_tipo text; v_cant numeric; v_dif numeric; v_costo numeric; v_nuevo numeric; v_cu numeric;
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse') then
    raise exception 'NO_AUTORIZADO: el movimiento de insumos lo registra Dirección o Almacén' using errcode = 'insufficient_privilege';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'MOVIMIENTO_INVALIDO' using errcode = 'check_violation'; end if;
  select * into i from public.insumos where id = nullif(p ->> 'insumo_id', '')::uuid for update;
  if not found then raise exception 'INSUMO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if i.control <> 'pieza' then
    raise exception 'INSUMO_MENSUAL: % no se cuenta por pieza; su gasto se captura en Finanzas', i.nombre using errcode = 'check_violation';
  end if;
  v_tipo := coalesce(p ->> 'tipo', '');
  if v_tipo not in ('entrada', 'salida', 'conteo') then raise exception 'TIPO_INVALIDO' using errcode = 'check_violation'; end if;
  v_cant := (p ->> 'cantidad')::numeric;
  if v_cant is null or v_cant < 0 or v_cant > 1000000 then raise exception 'CANTIDAD_INVALIDA: escribe cuántas piezas' using errcode = 'check_violation'; end if;
  v_costo := nullif(p ->> 'costo_total', '')::numeric;

  if v_tipo = 'conteo' then
    v_nuevo := v_cant;                 -- en un conteo, la cantidad ES lo que hay
    v_dif := v_nuevo - i.existencia;
    if v_dif = 0 then return jsonb_build_object('id', null, 'existencia', i.existencia, 'sin_cambio', true); end if;
  else
    if v_cant = 0 then raise exception 'CANTIDAD_INVALIDA: escribe cuántas piezas' using errcode = 'check_violation'; end if;
    v_dif := case when v_tipo = 'entrada' then v_cant else -v_cant end;
    v_nuevo := i.existencia + v_dif;
    if v_nuevo < 0 then raise exception 'NO_ALCANZA: hay % y quieres sacar %', i.existencia, v_cant using errcode = 'check_violation'; end if;
  end if;

  -- El costo unitario es el promedio de lo comprado: así el consumo se valora a lo que de verdad costó.
  v_cu := i.costo_unitario;
  if v_tipo = 'entrada' and v_costo is not null and v_cant > 0 then
    v_cu := case when i.existencia > 0 and i.costo_unitario is not null
                 then round(((i.existencia * i.costo_unitario) + v_costo) / (i.existencia + v_cant), 4)
                 else round(v_costo / v_cant, 4) end;
  end if;

  update public.insumos set existencia = v_nuevo, costo_unitario = v_cu, updated_at = now(), updated_by = auth.uid() where id = i.id;
  insert into public.insumo_movimientos (insumo_id, fecha, tipo, cantidad, existencia, costo_total, nota, created_by)
  values (i.id, coalesce(nullif(p ->> 'fecha', '')::date, (now() at time zone 'America/Mazatlan')::date), v_tipo, v_dif, v_nuevo,
          case when v_tipo = 'entrada' then v_costo else null end, nullif(btrim(coalesce(p ->> 'nota', '')), ''), auth.uid());
  perform public.log_audit('Insumo · ' || v_tipo, i.nombre, v_dif::text || ' → quedan ' || v_nuevo::text, case when v_rol = 'admin' then 'Dirección' else 'Almacén' end);
  return jsonb_build_object('insumo', i.nombre, 'existencia', v_nuevo, 'costo_unitario', v_cu);
end;
$$;

-- Lo que costó el empaque en un periodo: lo que se consumió por pieza (valorado a su costo) + los gastos mensuales.
create function public.insumos_resumen(p_desde date, p_hasta date) returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
declare v_consumo numeric; v_entradas numeric; v_mensual numeric; v_pedidos int; v_valor numeric;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(sum(-m.cantidad * coalesce(i.costo_unitario, 0)), 0) into v_consumo
    from public.insumo_movimientos m join public.insumos i on i.id = m.insumo_id
   where m.fecha between p_desde and p_hasta and m.cantidad < 0;
  select coalesce(sum(m.costo_total), 0) into v_entradas
    from public.insumo_movimientos m where m.fecha between p_desde and p_hasta and m.tipo = 'entrada';
  select coalesce(sum(e.monto), 0) into v_mensual
    from public.expenses e where e.insumo_id is not null and e.cancelado_at is null and e.fecha between p_desde and p_hasta;
  select count(*) into v_pedidos from public.orders o
   where o.created_at >= p_desde and o.created_at < (p_hasta + 1) and coalesce(o.status, '') <> 'cancelled';
  select coalesce(sum(i.existencia * coalesce(i.costo_unitario, 0)), 0) into v_valor from public.insumos i where i.activo;
  return jsonb_build_object(
    'consumo', round(v_consumo, 2), 'entradas', round(v_entradas, 2), 'mensual', round(v_mensual, 2),
    'total', round(v_consumo + v_mensual, 2), 'pedidos', v_pedidos,
    'por_pedido', case when v_pedidos > 0 then round((v_consumo + v_mensual) / v_pedidos, 2) else null end,
    'valor_existencia', round(v_valor, 2),
    'bajos', (select coalesce(jsonb_agg(jsonb_build_object('nombre', i.nombre, 'existencia', i.existencia, 'minimo', i.minimo) order by i.orden), '[]'::jsonb)
                from public.insumos i where i.activo and i.control = 'pieza' and i.minimo is not null and i.existencia <= i.minimo),
    'sin_costo', (select count(*) from public.insumos i where i.activo and i.control = 'pieza' and i.costo_unitario is null),
    'mensual_sin_captura', (select coalesce(jsonb_agg(i.nombre order by i.orden), '[]'::jsonb) from public.insumos i
                             where i.activo and i.control = 'mensual'
                               and not exists (select 1 from public.expenses e where e.insumo_id = i.id and e.cancelado_at is null and e.fecha between p_desde and p_hasta)),
    -- cuánto se lleva capturado en el periodo de cada insumo que va por gasto mensual
    'mensual_detalle', (select coalesce(jsonb_object_agg(x.insumo_id, x.monto), '{}'::jsonb) from (
                          select e.insumo_id::text as insumo_id, round(sum(e.monto), 2) as monto
                            from public.expenses e join public.insumos i on i.id = e.insumo_id
                           where e.cancelado_at is null and e.fecha between p_desde and p_hasta
                           group by e.insumo_id) x));
end;
$$;

alter function public.insumos_lista(boolean) owner to postgres;
alter function public.insumo_guardar(jsonb) owner to postgres;
alter function public.insumo_movimiento(jsonb) owner to postgres;
alter function public.insumos_resumen(date, date) owner to postgres;
revoke all on function public.insumos_lista(boolean), public.insumo_guardar(jsonb), public.insumo_movimiento(jsonb), public.insumos_resumen(date, date) from public, anon;
grant execute on function public.insumos_lista(boolean), public.insumo_guardar(jsonb), public.insumo_movimiento(jsonb), public.insumos_resumen(date, date) to authenticated;

do $post$ begin
  if (select count(*) from public.insumos) <> 9 then raise exception 'INSUMOS: la semilla no quedó'; end if;
  if (select count(*) from public.insumos where control = 'mensual') <> 3 then raise exception 'INSUMOS: faltan los de gasto mensual'; end if;
  if has_table_privilege('authenticated', 'public.insumos', 'select') or has_function_privilege('anon', 'public.insumos_lista(boolean)', 'execute') then raise exception 'INSUMOS: permisos inesperados'; end if;
end $post$;
