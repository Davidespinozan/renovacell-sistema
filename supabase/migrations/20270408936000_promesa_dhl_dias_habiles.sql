-- PROMESA DHL EN DÍAS HÁBILES (7 dic 2026, Alberto). Con salida movida (programada o al siguiente día de salida), la
-- fecha de DHL se corría en días de calendario: un envío de día siguiente cotizado en viernes y que sale el lunes quedaba
-- «llega el jueves». Ahora se cuentan días hábiles. Solo redefine _entrega_servicio (versión de prod). Rollback: esa versión.
CREATE OR REPLACE FUNCTION public._entrega_servicio(p_norm jsonb, p_eleccion jsonb, p_ahora timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q public.entrega_cotizaciones; v_id text; v_fecha date; v_corr int; v_normal date; v_sal date; v_n int;
begin
  -- PAQ-SIMPLE (23 nov 2026) · solo DHL trae cotización en vivo; Estafeta (y lo demás) se queda con la regla.
  if p_norm ->> 'tipo' <> 'foraneo' or coalesce(p_norm ->> 'paqueteria', '') <> 'dhl' or p_eleccion is null or not (p_eleccion ? 'servicio')
     or jsonb_typeof(p_eleccion -> 'servicio') <> 'object' then return p_norm; end if;
  v_id := p_eleccion -> 'servicio' ->> 'cotizacion_id';
  if v_id is null or v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return p_norm; end if;
  select * into q from public.entrega_cotizaciones where id = v_id::uuid;
  -- La cotización solo sirve para la promesa: si no existe, venció o es de otra dirección, queda el rango de la regla.
  if not found or q.expira_at < p_ahora or q.proveedor <> 'dhl' or q.cp is distinct from (p_norm ->> 'cp') then return p_norm; end if;
  -- Promesa conservadora: la llegada MÁS TARDÍA de los servicios cotizados (la Edge ya quitó los prohibidos).
  select max(left(x ->> 'llega_fecha', 10)::date) into v_fecha from jsonb_array_elements(q.servicios) x
   where coalesce(x ->> 'llega_fecha', '') ~ '^\d{4}-\d{2}-\d{2}';
  if v_fecha is null then return p_norm; end if;
  -- SALIDA PROGRAMADA · la cotización es para salir hoy: la fecha se corre lo mismo que la salida.
  -- DÍAS HÁBILES (7 dic 2026, Alberto: «marca en 3 días, nosotros manejamos día siguiente»): antes se sumaban días de
  -- calendario (de viernes a lunes = 3) y un DHL de día siguiente salía «en 3 días». Ahora se cuentan los días hábiles
  -- (lunes a viernes) que tarda DHL desde la salida normal y se cuentan igual desde la salida nueva.
  v_normal := nullif(p_eleccion ->> '_salida_normal', '')::date; v_sal := (p_norm ->> 'salida')::date;
  v_corr := coalesce(v_sal - v_normal, 0);
  if v_corr <> 0 then
    select count(*)::int into v_n from generate_series(v_normal + 1, v_fecha, interval '1 day') d where extract(isodow from d) < 6;
    if coalesce(v_n, 0) <= 0 then v_fecha := v_sal;
    else
      select d::date into v_fecha from generate_series(v_sal + 1, v_sal + 40, interval '1 day') d
       where extract(isodow from d) < 6 order by d offset v_n - 1 limit 1;
    end if;
  end if;
  return p_norm || jsonb_build_object('llega_desde', v_fecha::text, 'llega_hasta', v_fecha::text,
    'servicio', jsonb_build_object('proveedor', 'dhl', 'llega_fecha', v_fecha::text, 'cotizacion_id', q.id, 'promesa', 'mas_tardia'));
end;
$function$;
