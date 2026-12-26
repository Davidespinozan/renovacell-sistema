-- ARREGLO · EL REPARTIDOR DEL EQUIPO VUELVE A PODER CERRAR SU ENTREGA (26 dic 2026).
--
-- Alejandra, 26 dic: «No se guardó: confirmar la entrega — No tienes permiso para cerrar esta entrega».
--
-- Qué pasó: el 8 dic, la migración 20270408980000 (repartidor del equipo) parchó `confirmar_entrega` por texto,
-- cambiando `v_rol = 'driver'` por `public._es_repartidor(v_uid)`, para que Ventas y Almacén con permiso de repartidor
-- pudieran cerrar la entrega que llevan. El 22 dic, la migración 20270415750000 (cerrar el original al entregar un
-- cambio) reescribió la función COMPLETA tomando el cuerpo de la migración de NOVIEMBRE, y con eso revirtió ese parche
-- sin que nadie lo notara: desde entonces solo cerraban entrega quienes son admin/warehouse/packing o rol 'driver'.
-- Alejandra y Roberto son 'pos' con permiso de repartidor, así que se quedaron fuera cuatro días.
--
-- Se vuelve a aplicar POR TEXTO, como el 8 dic, en vez de reescribir la función: así se conserva todo lo demás que
-- tenga encima (envíos extra, incidencia resuelta al entregar, cierre del pedido original de un cambio) y no se vuelve
-- a pisar nada. Si el texto no está exactamente una vez, la migración falla y no cambia nada.
--
-- LECCIÓN (y por eso queda escrita aquí): `confirmar_entrega` se parcha por texto, NUNCA con CREATE OR REPLACE a
-- partir de un archivo viejo. Si hace falta reescribirla, el cuerpo se saca de `pg_get_functiondef` de producción
-- ENTERO, no de una migración anterior.

do $$
declare
  d text := pg_get_functiondef('public.confirmar_entrega(uuid,text,text)'::regprocedure);
  a text := 'if not (v_staff or (v_rol = ''driver'' and coalesce(s.driver_id = v_uid, false))) then';
  b text := 'if not (v_staff or (public._es_repartidor(v_uid) and coalesce(s.driver_id = v_uid, false))) then';
begin
  if position(b in d) > 0 then
    raise notice 'confirmar_entrega ya reconoce al repartidor del equipo: nada que hacer';
    return;
  end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then
    raise exception 'REPARTIDOR_FIX: no se encontró exactamente una vez la línea del permiso en confirmar_entrega';
  end if;
  execute replace(d, a, b);
end $$;

-- Comprobación: la función quedó con el permiso del repartidor Y conservó lo que ya tenía encima.
do $$
declare d text := pg_get_functiondef('public.confirmar_entrega(uuid,text,text)'::regprocedure);
begin
  if position('public._es_repartidor(v_uid)' in d) = 0 then
    raise exception 'REPARTIDOR_FIX: el permiso del repartidor no quedó';
  end if;
  if position('_cambio_cerrar_anfitrion' in d) = 0 then
    raise exception 'REPARTIDOR_FIX: se perdió el cierre del pedido original del cambio';
  end if;
  if position('ENVÍOS EXTRA' in d) = 0 then
    raise exception 'REPARTIDOR_FIX: se perdieron las condiciones de envíos extra';
  end if;
end $$;
