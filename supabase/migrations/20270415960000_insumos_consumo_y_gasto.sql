-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- INSUMOS · EL CONSUMO SE DESCUENTA SOLO Y LA COMPRA LLEGA A FINANZAS (28 dic 2026, David dijo que sí a las dos)
--
--   Lo que faltaba para que esto fuera control de costos y no solo de compras:
--   (2) El consumo: hasta hoy alguien tenía que entrar a tocar «Se usó», y con ~470 pedidos al mes eso no pasa. Ahora,
--       cuando se arma el paquete y queda la guía, se descuenta la caja o la hielera que se eligió y los geles que se
--       capturaron. NO bloquea el empaque: si no hay existencia cargada, la existencia queda en negativo y eso se ve
--       en la pantalla como lo que es (falta cargar lo que hay), en vez de impedir que salga un pedido.
--   (3) La compra: registrar que llegaron 500 cartones por $4,000 subía la existencia pero no aparecía en la utilidad.
--       Ahora una entrada con costo asienta el gasto en Finanzas (categoría Insumos, ligado al insumo y al movimiento),
--       el día que se compró. Si se cancela el gasto en Finanzas, la entrada se queda: la mercancía llegó igual.
--
--   · insumo_movimientos.expense_id   el gasto que generó esa compra
--   · insumo_movimiento()             reemplazada: la entrada con costo crea el gasto
--   · insumo_consumo_pedido()         lo que se usó para empacar un pedido (Almacén, Empaque o Dirección), idempotente
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regclass('public.insumos') is null then raise exception 'CONSUMO: falta la de insumos'; end if;
  if to_regproc('public.insumo_consumo_pedido') is not null then raise exception 'CONSUMO: ya aplicada'; end if;
end $pre$;

alter table public.insumo_movimientos add column if not exists expense_id uuid references public.expenses(id);
comment on column public.insumo_movimientos.expense_id is 'El gasto de Finanzas que generó esta compra de insumos.';

-- Un pedido consume cada insumo UNA sola vez, aunque se reintente o se vuelva a abrir el modal de la guía.
create unique index if not exists uq_insumo_consumo_pedido on public.insumo_movimientos (order_id, insumo_id)
  where order_id is not null and tipo = 'salida';

create or replace function public.insumo_movimiento(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as
$$
declare v_rol text := public.auth_role(); i public.insumos%rowtype; v_tipo text; v_cant numeric; v_dif numeric; v_costo numeric;
        v_nuevo numeric; v_cu numeric; v_fecha date; v_gasto uuid;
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
  v_fecha := coalesce(nullif(p ->> 'fecha', '')::date, (now() at time zone 'America/Mazatlan')::date);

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

  -- LA COMPRA LLEGA A FINANZAS (28 dic 2026): lo que se pagó por los insumos es un gasto del negocio y tiene que pegar
  -- en la utilidad. Queda ligado al insumo, así que no se cuenta doble con el gasto mensual de cinta/emplaye/burbuja.
  if v_tipo = 'entrada' and v_costo is not null and v_costo > 0 then
    insert into public.expenses (fecha, categoria, concepto, monto, created_by, insumo_id)
    values (v_fecha, 'Insumos', i.nombre || ' · ' || v_cant::text || ' ' || i.unidad || case when v_cant = 1 then '' else 's' end
                     || coalesce(' · ' || nullif(btrim(coalesce(p ->> 'nota', '')), ''), ''),
            v_costo, auth.uid(), i.id)
    returning id into v_gasto;
  end if;

  update public.insumos set existencia = v_nuevo, costo_unitario = v_cu, updated_at = now(), updated_by = auth.uid() where id = i.id;
  insert into public.insumo_movimientos (insumo_id, fecha, tipo, cantidad, existencia, costo_total, nota, created_by, expense_id)
  values (i.id, v_fecha, v_tipo, v_dif, v_nuevo, case when v_tipo = 'entrada' then v_costo else null end,
          nullif(btrim(coalesce(p ->> 'nota', '')), ''), auth.uid(), v_gasto);
  perform public.log_audit('Insumo · ' || v_tipo, i.nombre, v_dif::text || ' → quedan ' || v_nuevo::text, case when v_rol = 'admin' then 'Dirección' else 'Almacén' end);
  return jsonb_build_object('insumo', i.nombre, 'existencia', v_nuevo, 'costo_unitario', v_cu, 'gasto', v_gasto);
end;
$$;

-- Lo que se usó para empacar un pedido. Lo llama la pantalla de Empaque cuando la guía queda registrada, con el empaque
-- que se eligió del catálogo y los geles que se capturaron. p_geles: {"<insumo_id>": cantidad}.
-- No bloquea nada: si un insumo no alcanza, la existencia queda en negativo (se ve en la pantalla que falta cargarla).
create function public.insumo_consumo_pedido(p_order uuid, p_empaque uuid default null, p_geles jsonb default '{}'::jsonb)
  returns jsonb language plpgsql security definer set search_path = public as
$$
declare v_rol text := public.auth_role(); v_insumo uuid; k text; v numeric; i public.insumos%rowtype; v_hecho jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO: lo registra quien empaca' using errcode = 'insufficient_privilege';
  end if;
  if p_order is null or not exists (select 1 from public.orders where id = p_order) then
    raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation';
  end if;

  -- la caja o la hielera que se eligió del catálogo (si ese empaque está ligado a un insumo)
  if p_empaque is not null then
    select insumo_id into v_insumo from public.empaques where id = p_empaque;
    if v_insumo is not null then v_hecho := v_hecho || public._insumo_salida_pedido(v_insumo, 1, p_order); end if;
  end if;

  -- los geles que puso quien empacó
  if p_geles is not null and jsonb_typeof(p_geles) = 'object' then
    for k, v in select key, (value #>> '{}')::numeric from jsonb_each(p_geles) loop
      if v is not null and v > 0 and v <= 1000 then
        select * into i from public.insumos where id = k::uuid and control = 'pieza';
        if found then v_hecho := v_hecho || public._insumo_salida_pedido(i.id, v, p_order); end if;
      end if;
    end loop;
  end if;
  return jsonb_build_object('descontado', v_hecho);
end;
$$;

-- Una salida de un pedido: idempotente (el índice único la deja pasar una sola vez) y sin tope de existencia.
create function public._insumo_salida_pedido(p_insumo uuid, p_cant numeric, p_order uuid)
  returns jsonb language plpgsql security definer set search_path = public as
$$
declare i public.insumos%rowtype; v_nuevo numeric;
begin
  select * into i from public.insumos where id = p_insumo for update;
  if not found then return '[]'::jsonb; end if;
  v_nuevo := i.existencia - p_cant;
  begin
    insert into public.insumo_movimientos (insumo_id, tipo, cantidad, existencia, nota, order_id, created_by)
    values (p_insumo, 'salida', -p_cant, v_nuevo, 'Se usó al empacar', p_order, auth.uid());
  exception when unique_violation then
    return '[]'::jsonb;      -- este pedido ya había descontado este insumo
  end;
  update public.insumos set existencia = v_nuevo, updated_at = now() where id = p_insumo;
  return jsonb_build_array(jsonb_build_object('insumo', i.nombre, 'cantidad', p_cant, 'existencia', v_nuevo));
end;
$$;

alter function public.insumo_movimiento(jsonb) owner to postgres;
alter function public.insumo_consumo_pedido(uuid, uuid, jsonb) owner to postgres;
alter function public._insumo_salida_pedido(uuid, numeric, uuid) owner to postgres;
revoke all on function public.insumo_consumo_pedido(uuid, uuid, jsonb), public._insumo_salida_pedido(uuid, numeric, uuid) from public, anon, authenticated;
grant execute on function public.insumo_consumo_pedido(uuid, uuid, jsonb) to authenticated;

do $post$ begin
  if to_regproc('public.insumo_consumo_pedido') is null then raise exception 'CONSUMO: no quedó la función'; end if;
  if has_function_privilege('authenticated', 'public._insumo_salida_pedido(uuid, numeric, uuid)', 'execute') then
    raise exception 'CONSUMO: la interna no debe poder llamarse desde el cliente';
  end if;
end $post$;
