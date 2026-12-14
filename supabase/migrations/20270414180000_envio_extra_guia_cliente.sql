-- ============================================================================
-- ENVÍO EXTRA CON GUÍA DEL CLIENTE (14 dic 2026, Roberto: «agregar otro envío que no le genera costo al cliente porque
-- él me manda su guía»). Un envío extra marcado guia_cliente = true no se cobra (flete 0); Almacén registra la guía que
-- manda el cliente (subir el PDF / capturarla a mano) en vez de generarla. extras_flete = suma de los fletes reales.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._entrega_extras(p_actor text, p_lines jsonb, p_extras jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare x jsonb; l jsonb; snap jsonb; v_cp text; v_pid uuid; v_qty int; k int := 0; v_costo numeric; v_paq text; cfg public.entrega_config;
  v_out jsonb := '[]'::jsonb; v_lineas jsonb; v_pedido jsonb := '{}'::jsonb; v_usado jsonb := '{}'::jsonb; v_resto int; v_gc boolean; v_flete_tot numeric := 0;
begin
  if p_extras is null or jsonb_typeof(p_extras) = 'null' or (jsonb_typeof(p_extras) = 'array' and jsonb_array_length(p_extras) = 0) then return '{}'::jsonb; end if;
  if p_actor <> 'staff' then raise exception 'ENVIO_EXTRA_SOLO_PERSONAL: los envíos extra los agrega la vendedora' using errcode = 'check_violation'; end if;
  if jsonb_typeof(p_extras) <> 'array' or jsonb_array_length(p_extras) > 5 then
    raise exception 'ENVIO_EXTRA_INVALIDO: hasta 5 envíos extra por pedido' using errcode = 'check_violation'; end if;
  select envio_extra_costo into v_costo from public.entrega_config where id = 1;
  -- piezas del pedido por producto
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_pedido := v_pedido || jsonb_build_object(l ->> 'product_id', coalesce((v_pedido ->> (l ->> 'product_id'))::int, 0) + (l ->> 'qty')::int);
  end loop;
  for x in select * from jsonb_array_elements(p_extras) loop
    k := k + 1;
    -- PAQUETERÍA POR ENVÍO · la que eligió la vendedora para ESTE envío (debe existir y estar activa).
    v_paq := nullif(lower(btrim(coalesce(x ->> 'paqueteria', ''))), '');
    if v_paq is not null then
      if v_paq not in ('dhl', 'estafeta', 'etn', 'tus', 'tns') then
        raise exception 'ENVIO_EXTRA_PAQUETERIA: el envío extra % trae una paquetería que no existe', k using errcode = 'check_violation'; end if;
      if cfg.id is null then select * into cfg from public.entrega_config where id = 1; end if;
      if (v_paq = 'estafeta' and not cfg.estafeta_activo) or (v_paq = 'etn' and not cfg.etn_activo)
         or (v_paq = 'tus' and not cfg.tus_activo) or (v_paq = 'tns' and not cfg.tns_activo) then
        raise exception 'ENVIO_EXTRA_PAQUETERIA: la paquetería del envío extra % está apagada en Configuración', k using errcode = 'check_violation'; end if;
    end if;
    -- GUÍA DEL CLIENTE (14 dic 2026, Roberto): el cliente manda su propia guía → ese envío no se cobra.
    v_gc := lower(coalesce(x ->> 'guia_cliente', 'false')) = 'true';
    snap := public._cc_chk_direccion_snapshot(x -> 'address');
    v_cp := snap -> 'address' ->> 'cp';
    if snap is null or v_cp is null or v_cp !~ '^[0-9]{5}$' then
      raise exception 'ENVIO_EXTRA_SIN_DIRECCION: el envío extra % necesita calle y código postal de 5 dígitos', k using errcode = 'check_violation'; end if;
    if public._entrega_es_local(v_cp) then
      raise exception 'ENVIO_EXTRA_LOCAL: el envío extra % es a Culiacán; los envíos extra son solo foráneos (paquetería)', k using errcode = 'check_violation'; end if;
    if jsonb_typeof(x -> 'lineas') <> 'array' or jsonb_array_length(x -> 'lineas') = 0 then
      raise exception 'ENVIO_EXTRA_VACIO: indica qué productos van en el envío extra %', k using errcode = 'check_violation'; end if;
    v_lineas := '[]'::jsonb;
    for l in select * from jsonb_array_elements(x -> 'lineas') loop
      begin v_pid := (l ->> 'product_id')::uuid; v_qty := (l ->> 'qty')::int;
      exception when others then raise exception 'ENVIO_EXTRA_INVALIDO: producto o cantidad inválidos' using errcode = 'check_violation'; end;
      if v_qty is null or v_qty <= 0 then continue; end if;
      if not v_pedido ? v_pid::text then
        raise exception 'ENVIO_EXTRA_INVALIDO: el envío extra % lleva un producto que no está en el pedido', k using errcode = 'check_violation'; end if;
      v_usado := v_usado || jsonb_build_object(v_pid::text, coalesce((v_usado ->> v_pid::text)::int, 0) + v_qty);
      v_lineas := v_lineas || jsonb_build_object('product_id', v_pid, 'qty', v_qty, 'nombre', (select name from public.products where id = v_pid));
    end loop;
    if jsonb_array_length(v_lineas) = 0 then
      raise exception 'ENVIO_EXTRA_VACIO: indica qué productos van en el envío extra %', k using errcode = 'check_violation'; end if;
    v_out := v_out || jsonb_build_object('paquete', k, 'address', snap -> 'address', 'contacto', snap -> 'contacto', 'lineas', v_lineas, 'flete', case when v_gc then 0 else v_costo end, 'paqueteria', v_paq, 'guia_cliente', v_gc);
    v_flete_tot := v_flete_tot + case when v_gc then 0 else v_costo end;
  end loop;
  -- nadie reparte más piezas de las que lleva el pedido, y el envío principal se queda con algo
  for l in select jsonb_build_object('pid', key, 'n', value) from jsonb_each(v_usado) loop
    if (l ->> 'n')::int > (v_pedido ->> (l ->> 'pid'))::int then
      raise exception 'ENVIO_EXTRA_PIEZAS: repartiste más piezas de % de las que lleva el pedido', (select name from public.products where id = (l ->> 'pid')::uuid) using errcode = 'check_violation'; end if;
  end loop;
  select coalesce(sum(value::text::int), 0) - coalesce((select sum(value::text::int) from jsonb_each(v_usado)), 0) into v_resto from jsonb_each(v_pedido);
  if v_resto <= 0 then
    raise exception 'ENVIO_PRINCIPAL_VACIO: deja al menos un producto en el envío principal' using errcode = 'check_violation'; end if;
  return jsonb_build_object('extras', v_out, 'extras_flete', v_flete_tot);
end;
$function$;
