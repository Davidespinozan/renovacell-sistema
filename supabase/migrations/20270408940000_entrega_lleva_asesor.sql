-- LO LLEVA UN ASESOR (7 dic 2026, Alejandra: «Manuel ya está todo ocupado en la mañana; los asesores lo llevamos, pero el
-- sistema no me deja indicarlo ni continuar la venta»). Al vender (solo personal) una entrega por chofer —local o autobús a
-- la central (ETN, Unidos, Norte de Sinaloa)— se puede marcar «lo llevo yo»: no se exige ni aparta horario del chofer y la
-- entrega guarda lleva_asesor {id, nombre} de quien vende. Almacén lo prepara y se lo entrega en sucursal («para recoger»).
-- Solo redefine _entrega_normalizar (versión de prod de 20270408850000). Rollback: esa versión.
CREATE OR REPLACE FUNCTION public._entrega_normalizar(p_actor text, p_subtotal numeric, p_cp text, p_eleccion jsonb, p_ahora timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare ops jsonb; o jsonb; v_id text; v_prog date; v_calc timestamptz := p_ahora; v_normal date; v_costo numeric; v_motivo text; cfg public.entrega_config%rowtype; v_hor jsonb; v_bajo boolean := false; v_asesor jsonb;
begin
  if p_eleccion is null or jsonb_typeof(p_eleccion) <> 'object' then raise exception 'ENTREGA_REQUERIDA: el pedido necesita cómo se entrega' using errcode = 'check_violation'; end if;
  v_id := nullif(btrim(coalesce(p_eleccion ->> 'opcion', '')), '');
  ops := public.entrega_opciones(p_actor, p_subtotal, p_cp, p_ahora);
  select x into o from jsonb_array_elements(ops -> 'opciones') x where x ->> 'id' = v_id;
  -- SALIDA PROGRAMADA: el personal agenda la salida; la regla se calcula como si fuera ese día.
  if o is not null and nullif(btrim(coalesce(p_eleccion ->> 'salida_programada', '')), '') is not null then
    if p_actor <> 'staff' then raise exception 'SALIDA_SOLO_PERSONAL: la fecha de salida la agenda tu asesor' using errcode = 'check_violation'; end if;
    if (p_eleccion ->> 'salida_programada') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'SALIDA_INVALIDA: fecha de salida inválida' using errcode = 'check_violation'; end if;
    if o ->> 'tipo' = 'mostrador' then raise exception 'SALIDA_NO_APLICA: en mostrador se entrega en el momento' using errcode = 'check_violation'; end if;
    v_prog := (p_eleccion ->> 'salida_programada')::date; v_normal := (o ->> 'salida')::date;
    if v_prog < v_normal then raise exception 'SALIDA_ANTES_DE_TIEMPO: lo más pronto que puede salir es el %', to_char(v_normal, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    if v_prog > (p_ahora at time zone public._entrega_zona())::date + 90 then raise exception 'SALIDA_LEJANA: la salida se agenda hasta 90 días adelante' using errcode = 'check_violation'; end if;
    if v_prog = v_normal then v_prog := null;   -- es la salida de siempre: no es programada
    else
      v_calc := (v_prog::timestamp + time '08:00') at time zone public._entrega_zona();
      ops := public.entrega_opciones(p_actor, p_subtotal, p_cp, v_calc);
      select x into o from jsonb_array_elements(ops -> 'opciones') x where x ->> 'id' = v_id;
      if o is not null and public._entrega_paq_autobus(v_id) is null and (o ->> 'salida')::date <> v_prog then   -- AUTOBÚS CON HORARIO: lo lleva el chofer; manda el horario
        raise exception 'SALIDA_DIA_NO_VALIDO: ese día no hay salida; la siguiente es el %', to_char((o ->> 'salida')::date, 'DD/MM/YYYY') using errcode = 'check_violation';
      end if;
    end if;
  end if;
  if o is null then raise exception 'ENTREGA_INVALIDA: opción de entrega desconocida' using errcode = 'check_violation'; end if;
  if not (o ->> 'permitido')::boolean then raise exception 'ENTREGA_NO_PERMITIDA: %', coalesce(o ->> 'motivo', 'esa entrega no aplica') using errcode = 'check_violation'; end if;
  if not (o ->> 'disponible')::boolean then raise exception 'ENTREGA_NO_DISPONIBLE: esa paquetería aún no está activa' using errcode = 'check_violation'; end if;
  v_costo := (o ->> 'flete')::numeric;
  if p_actor = 'staff' and p_eleccion ? 'flete' and jsonb_typeof(p_eleccion -> 'flete') = 'number' then
    if (p_eleccion ->> 'flete')::numeric < 0 or (p_eleccion ->> 'flete')::numeric > 99999 then raise exception 'ENTREGA_FLETE_INVALIDO' using errcode = 'check_violation'; end if;
    if (p_eleccion ->> 'flete')::numeric <> v_costo then
      v_motivo := nullif(btrim(left(coalesce(p_eleccion ->> 'motivo', ''), 200)), '');
      if v_motivo is null or length(v_motivo) < 3 then raise exception 'ENTREGA_AJUSTE_SIN_MOTIVO: para cambiar el flete escribe el motivo' using errcode = 'check_violation'; end if;
      v_costo := round((p_eleccion ->> 'flete')::numeric, 2);
    end if;
  end if;
  -- ENT-P · paridad con el portal: la entrega con chofer es gratis desde el mínimo (al doctor abajo del mínimo se le ofrece
  -- recoger). El personal puede darla abajo del mínimo solo como CORTESÍA con motivo (≥ 3 letras); queda en el pedido.
  select * into cfg from public.entrega_config where id = 1;
  if p_actor = 'staff' and o ->> 'tipo' = 'local' and coalesce(cfg.local_gratis_desde, 0) > 0 and coalesce((ops ->> 'subtotal')::numeric, 0) < cfg.local_gratis_desde then
    v_motivo := coalesce(v_motivo, nullif(btrim(left(coalesce(p_eleccion ->> 'motivo', ''), 200)), ''));
    if v_motivo is null or length(v_motivo) < 3 then
      raise exception 'ENTREGA_MINIMO_SIN_MOTIVO: abajo del mínimo la entrega con chofer es cortesía; escribe el motivo' using errcode = 'check_violation';
    end if;
    v_bajo := true;
  end if;
  -- ENT-H · entrega local por chofer: el horario elegido se valida aquí (existe, día válido, no pasado, con cupo).
  -- AUTOBÚS CON HORARIO DEL CHOFER (4 dic 2026): ETN / Unidos / Norte de Sinaloa los lleva el chofer a la central: mismo horario.
  -- LO LLEVA UN ASESOR (7 dic 2026, Alejandra): el chofer está lleno y el asesor lo lleva; sin horario del chofer.
  if p_actor = 'staff' and coalesce(p_eleccion ->> 'lleva_asesor', '') = 'true'
     and ((o ->> 'tipo' = 'local' and o ->> 'paqueteria' = 'chofer') or public._entrega_paq_autobus(o ->> 'id') is not null) then
    v_asesor := jsonb_build_object('id', auth.uid(), 'nombre', (select p.full_name from public.profiles p where p.id = auth.uid()));
  elsif (o ->> 'tipo' = 'local' and o ->> 'paqueteria' = 'chofer') or public._entrega_paq_autobus(o ->> 'id') is not null then
    v_hor := public._entrega_horario_validar(p_eleccion -> 'horario' ->> 'fecha', p_eleccion -> 'horario' ->> 'inicio', v_calc, true);   -- con salida programada, el horario es desde esa fecha
  end if;
  return public._entrega_servicio(jsonb_strip_nulls(jsonb_build_object(
    'opcion', o ->> 'id', 'tipo', o ->> 'tipo', 'paqueteria', o -> 'paqueteria', 'texto', o ->> 'texto',
    'flete', v_costo, 'flete_regla', (o ->> 'flete')::numeric, 'ajuste_motivo', v_motivo, 'bajo_minimo', case when v_bajo then true end,
    'local', ops -> 'local', 'cp', ops -> 'cp', 'subtotal', ops -> 'subtotal',
    'salida', coalesce(public._entrega_fechas_horario(o ->> 'id', (v_hor ->> 'fecha')::date) -> 'salida', o -> 'salida'), 'antes_de_corte', o -> 'antes_de_corte',   -- AUTOBÚS CON HORARIO: sale el día del horario
    'llega_desde', coalesce(public._entrega_fechas_horario(o ->> 'id', (v_hor ->> 'fecha')::date) -> 'llega_desde', o -> 'llega_desde'),
    'llega_hasta', coalesce(public._entrega_fechas_horario(o ->> 'id', (v_hor ->> 'fecha')::date) -> 'llega_hasta', o -> 'llega_hasta'),
    'horario', v_hor, 'lleva_asesor', v_asesor,
    'recoge', case when o ->> 'tipo' = 'recoge' then jsonb_build_object('lugar', cfg.recoge_lugar, 'horario', cfg.recoge_horario) end,
    'actor', p_actor, 'programada', case when v_prog is not null then true end, 'calculado_at', p_ahora)),
    p_eleccion || case when v_prog is not null then jsonb_build_object('_salida_normal', v_normal) else '{}'::jsonb end, p_ahora);
end;
$function$;
