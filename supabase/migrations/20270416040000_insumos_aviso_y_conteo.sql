-- ============================================================================
-- INSUMOS · QUE AVISE SOLO Y QUE EL CONTEO DIGA LA VERDAD (28 dic 2026, David: «si hazlo» a las dos cosas que le dije
-- que faltaban para que el control fuera control y no una pantalla bonita).
--
-- 1) AVISO AL BAJAR DEL MÍNIMO. Hasta hoy la pantalla pintaba en rojo lo que estaba por acabarse, pero solo si alguien
--    entraba a verla. Ahora, cuando un movimiento deja un insumo en su mínimo o abajo, les llega aviso a Almacén y a
--    Dirección. Avisa cuando CRUZA el mínimo (de arriba hacia abajo), no en cada salida de algo que ya estaba bajo, y
--    nunca detiene el movimiento: si el aviso falla, la salida se registra igual.
--
-- 2) EL CONTEO CONTRA LO QUE SE DESCONTÓ. Un conteo que solo corrige el número no sirve de control: hay que saber si lo
--    que falta es mucho o poco comparado con lo que salió. `insumo_conteo_contexto` dice, desde el último conteo, qué
--    llegó, qué salió en pedidos y qué salió aparte, para que la ventana del conteo lo enseñe antes de teclear y para
--    poder decir después «faltan 60, que es el 25% de lo que salió».
--
-- 3) EL RESUMEN SEPARA CONSUMO DE MERMA y dice CUÁNTOS PEDIDOS DESCONTARON. Antes todo lo negativo se sumaba como
--    consumo, así que una merma de 200 geles se veía igual que haberlos usado. Ahora van por separado, y el resumen
--    cuenta cuántos pedidos del periodo descontaron empaque: si son 12 de 440, el dato no es que se gaste poco, es que
--    se está empacando sin capturar. Eso es lo que no se podía ver.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────── 1) aviso al bajar del mínimo
create or replace function public._insumo_bajo_minimo() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.insumos%rowtype; v_antes numeric;
begin
  select * into i from public.insumos where id = new.insumo_id;
  if not found or i.minimo is null or i.control <> 'pieza' or not i.activo then return new; end if;
  if new.existencia > i.minimo then return new; end if;            -- todavía alcanza
  v_antes := new.existencia - new.cantidad;                         -- cómo estaba antes de este movimiento
  if v_antes <= i.minimo then return new; end if;                   -- ya estaba bajo: no se repite el aviso
  perform public._cc_notificar('insumo_bajo', null, null, array['warehouse', 'admin'],
    format('Se está acabando %s: quedan %s y el mínimo son %s. Hay que pedir.', i.nombre, new.existencia::text, i.minimo::text),
    'costos_envio', 'insumo_bajo:' || i.id::text || ':' || new.existencia::text);
  return new;
exception when others then
  raise warning 'aviso de insumo bajo no emitido: %', sqlerrm;   -- un aviso nunca detiene una salida
  return new;
end $$;

drop trigger if exists trg_insumo_bajo_minimo on public.insumo_movimientos;
create trigger trg_insumo_bajo_minimo after insert on public.insumo_movimientos
  for each row execute function public._insumo_bajo_minimo();

-- ─────────────────────────────────────────────────────────────── 2) qué pasó desde el último conteo
create or replace function public.insumo_conteo_contexto(p_insumo uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.insumos%rowtype; v_desde date; v_entradas numeric; v_pedidos numeric; v_aparte numeric; v_npedidos int;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  select * into i from public.insumos where id = p_insumo;
  if not found then raise exception 'INSUMO_INEXISTENTE' using errcode = 'check_violation'; end if;
  select max(m.fecha) into v_desde from public.insumo_movimientos m where m.insumo_id = p_insumo and m.tipo = 'conteo';
  select coalesce(sum(case when m.tipo = 'entrada' then m.cantidad else 0 end), 0),
         coalesce(sum(case when m.tipo = 'salida' and m.order_id is not null then -m.cantidad else 0 end), 0),
         coalesce(sum(case when m.tipo = 'salida' and m.order_id is null then -m.cantidad else 0 end), 0),
         count(distinct m.order_id)
    into v_entradas, v_pedidos, v_aparte, v_npedidos
    from public.insumo_movimientos m
   where m.insumo_id = p_insumo and (v_desde is null or m.fecha >= v_desde);
  return jsonb_build_object('insumo', i.nombre, 'existencia', i.existencia, 'minimo', i.minimo,
    'ultimo_conteo', v_desde, 'entradas', v_entradas, 'pedidos', v_pedidos, 'aparte', v_aparte,
    'cuantos_pedidos', v_npedidos, 'salio', v_pedidos + v_aparte);
end $$;

revoke all on function public.insumo_conteo_contexto(uuid) from public;
grant execute on function public.insumo_conteo_contexto(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────── 3) el resumen separa consumo, merma y captura
create or replace function public.insumos_resumen(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_consumo numeric; v_merma numeric; v_merma_pzas numeric; v_entradas numeric; v_mensual numeric;
        v_pedidos int; v_con_consumo int; v_valor numeric;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  -- CONSUMO = lo que de verdad se usó (salidas). La merma de los conteos va aparte: cuesta igual, pero no es lo mismo.
  select coalesce(sum(-m.cantidad * coalesce(i.costo_unitario, 0)), 0) into v_consumo
    from public.insumo_movimientos m join public.insumos i on i.id = m.insumo_id
   where m.fecha between p_desde and p_hasta and m.cantidad < 0 and m.tipo = 'salida';
  select coalesce(sum(-m.cantidad * coalesce(i.costo_unitario, 0)), 0), coalesce(sum(-m.cantidad), 0)
    into v_merma, v_merma_pzas
    from public.insumo_movimientos m join public.insumos i on i.id = m.insumo_id
   where m.fecha between p_desde and p_hasta and m.cantidad < 0 and m.tipo = 'conteo';
  select coalesce(sum(m.costo_total), 0) into v_entradas
    from public.insumo_movimientos m where m.fecha between p_desde and p_hasta and m.tipo = 'entrada';
  -- GASTO DEL MES = solo los que no se pueden contar (cinta, emplaye, burbuja). Antes esta suma incluía TODOS los
  -- gastos ligados a un insumo, y desde que la entrada asienta la compra en Finanzas eso contaba doble: la compra de
  -- cartones sumaba al costo del periodo y además sumaba cada cartón al consumirse. La compra es existencia, no costo.
  select coalesce(sum(e.monto), 0) into v_mensual
    from public.expenses e join public.insumos i on i.id = e.insumo_id
   where i.control = 'mensual' and e.cancelado_at is null and e.fecha between p_desde and p_hasta;
  select count(*) into v_pedidos from public.orders o
   where o.created_at >= p_desde and o.created_at < (p_hasta + 1) and coalesce(o.status, '') <> 'cancelled';
  -- ¿SE ESTÁ CAPTURANDO? cuántos pedidos del periodo descontaron empaque. Si son pocos contra los pedidos, el costo
  -- bajo no significa que se gaste poco: significa que se empaca sin capturar.
  select count(distinct m.order_id) into v_con_consumo
    from public.insumo_movimientos m where m.fecha between p_desde and p_hasta and m.order_id is not null;
  select coalesce(sum(i.existencia * coalesce(i.costo_unitario, 0)), 0) into v_valor from public.insumos i where i.activo;
  return jsonb_build_object(
    'consumo', round(v_consumo, 2), 'entradas', round(v_entradas, 2), 'mensual', round(v_mensual, 2),
    'merma', round(v_merma, 2), 'merma_piezas', v_merma_pzas,
    'total', round(v_consumo + v_merma + v_mensual, 2), 'pedidos', v_pedidos, 'pedidos_con_consumo', v_con_consumo,
    'por_pedido', case when v_pedidos > 0 then round((v_consumo + v_merma + v_mensual) / v_pedidos, 2) else null end,
    'valor_existencia', round(v_valor, 2),
    'bajos', (select coalesce(jsonb_agg(jsonb_build_object('nombre', i.nombre, 'existencia', i.existencia, 'minimo', i.minimo) order by i.orden), '[]'::jsonb)
                from public.insumos i where i.activo and i.control = 'pieza' and i.minimo is not null and i.existencia <= i.minimo),
    'sin_costo', (select count(*) from public.insumos i where i.activo and i.control = 'pieza' and i.costo_unitario is null),
    'mensual_sin_captura', (select coalesce(jsonb_agg(i.nombre order by i.orden), '[]'::jsonb) from public.insumos i
                             where i.activo and i.control = 'mensual'
                               and not exists (select 1 from public.expenses e where e.insumo_id = i.id and e.cancelado_at is null and e.fecha between p_desde and p_hasta)),
    'mensual_detalle', (select coalesce(jsonb_object_agg(x.insumo_id, x.monto), '{}'::jsonb) from (
                          select e.insumo_id::text as insumo_id, round(sum(e.monto), 2) as monto
                            from public.expenses e join public.insumos i on i.id = e.insumo_id
                           where i.control = 'mensual' and e.cancelado_at is null and e.fecha between p_desde and p_hasta
                           group by e.insumo_id) x),
    -- qué insumos son los que faltaron en los conteos del periodo, para poder nombrarlos en el aviso
    'merma_detalle', (select coalesce(jsonb_agg(jsonb_build_object('nombre', x.nombre, 'piezas', x.piezas) order by x.piezas desc), '[]'::jsonb) from (
                        select i.nombre, sum(-m.cantidad) as piezas
                          from public.insumo_movimientos m join public.insumos i on i.id = m.insumo_id
                         where m.fecha between p_desde and p_hasta and m.cantidad < 0 and m.tipo = 'conteo'
                         group by i.nombre) x));
end $$;

-- el conteo devuelve la diferencia, para decir en la pantalla cuánto faltó o sobró
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'insumo_movimiento';
  if v_src is null then raise exception 'FALTA insumo_movimiento'; end if;
  if position('''diferencia''' in v_src) = 0 then
    v_new := replace(v_src,
      'return jsonb_build_object(''insumo'', i.nombre, ''existencia'', v_nuevo, ''costo_unitario'', v_cu, ''gasto'', v_gasto);',
      'return jsonb_build_object(''insumo'', i.nombre, ''existencia'', v_nuevo, ''costo_unitario'', v_cu, ''gasto'', v_gasto, ''diferencia'', v_dif, ''tipo'', v_tipo);');
    if v_new = v_src then raise exception 'no se pudo agregar la diferencia al resultado del movimiento'; end if;
    execute v_new;
  end if;
end $$;
