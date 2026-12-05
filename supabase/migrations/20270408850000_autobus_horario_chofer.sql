-- ============================================================================
-- AUTOBÚS CON HORARIO DEL CHOFER (4 dic 2026). Roberto (Ventas), confirmado: las paqueterías de AUTOBÚS (ETN, Unidos de
-- Sinaloa, Norte de Sinaloa: opciones foraneo_etn / foraneo_tus / foraneo_tns) las lleva NUESTRO chofer local a la
-- central de autobuses de Culiacán. «Entra en los horarios de una entrega local»: al elegir una de ellas se elige un
-- horario del chofer, con el MISMO cupo, margen, días del chofer y reglas que la entrega local.
--
--   · _entrega_normalizar: con autobús EXIGE horario (_entrega_horario_validar, igual que local; con salida programada,
--     desde esa fecha). El tipo sigue 'foraneo' y el flete sigue la regla foránea (sin cambio).
--     FECHAS: el día del horario es cuando el chofer lo deja en la central y el autobús sale → salida = día del horario;
--     llega_desde / llega_hasta = ese día + autobus_transito_min / _max (días de entrega foránea), la misma cuenta que
--     entrega_opciones hacía desde la salida de paquetería. (Local: sin cambio, llega el día del horario.)
--     Con salida programada, el día programado ya no se compara con los días de PAQUETERÍA (lo lleva el chofer): basta
--     que el horario sea desde esa fecha.
--   · La reserva en entrega_horarios la hace lo que ya existe, porque la entrega normalizada trae «horario»:
--     _entrega_aplicar (venta de personal, doctor directo, checkout del doctor, Caja → envío), pedido_cambiar_entrega y
--     entrega_salida_programar (sueltan y vuelven a apartar). Cancelar o pasar a recoger la libera (disparador
--     orders_entrega_horario_liberar, sin cambio). _entrega_horario_ocupados: sin cambio (mismo cupo para todos).
--   · entrega_horario_reprogramar: acepta autobús y recalcula salida/llegada como arriba.
--   · entrega_horarios_agenda: cada pedido trae su opción y paquetería (la pantalla dice «Llevar a central · ETN · ciudad»).
--   · cc_ia_pedido_revisar (WhatsApp): también ofrece horarios cuando la opción elegida es de autobús.
--   · CHOFER: el envío de un pedido de autobús se asigna al chofer como cualquier local (shipments.driver_id), con la
--     paquetería en carrier/provider y provider_meta.autobus_central = true. Nueva entrega_autobus_en_central: el chofer
--     (o Almacén/Dirección) marca «lo dejé en la central» (con la guía del autobús si la tiene): el envío pasa a
--     'in_transit' (en camino por autobús) y el pedido sigue «En camino». Almacén/Dirección capturan o corrigen la guía
--     después con la misma función. El cierre final («entregado») sigue siendo confirmar_entrega por Almacén/Dirección;
--     el chofer NO puede cerrar como entregado un envío de autobús (lo entregó a la central, no al cliente).
--     shipments_guard: una compuerta más (marca app.autobus_central para ESTE envío; solo status, guía, provider_meta e
--     incidencia; solo de despachado / en reparto / incidencia a in_transit).
--   Estados escritos: shipments.status 'in_transit' (ya usado por las guías; sin CHECK en la tabla); entrega_horarios
--   'reservado'/'liberado' (ck_enth_estado, sin cambio). Ningún valor nuevo en CHECK ni en tipos de evento.
--
-- Rollback (en este orden): restaurar _entrega_normalizar (20270320120000 sobre 20270314120000 / 20270128120000),
--   entrega_horario_reprogramar y entrega_horarios_agenda (20270111120000), cc_ia_pedido_revisar (20270307120000),
--   shipments_guard (20270408680000), confirmar_entrega (20270407850000 sobre 20270407260000 / 20261127120000); luego
--   drop function public.entrega_autobus_en_central(uuid, text), public._entrega_fechas_horario(text, date).
--   Las reservas ya hechas por pedidos de autobús se quedan (se liberan al cancelar como cualquier otra).
-- ============================================================================

do $pre$ begin
  if to_regprocedure('public.entrega_autobus_en_central(uuid, text)') is not null then raise exception 'AUTOBUS-HORARIO: ya aplicada'; end if;
  if to_regprocedure('public._entrega_paq_autobus(text)') is null or to_regprocedure('public._entrega_destino_terminal(jsonb, text)') is null then
    raise exception 'AUTOBUS-HORARIO: falta AUTOBÚS SOLO CIUDAD (20270408800000)'; end if;
  if to_regprocedure('public._entrega_normalizar(text, numeric, text, jsonb, timestamptz)') is null
     or to_regprocedure('public.entrega_horario_reprogramar(uuid, text, text, text)') is null
     or to_regprocedure('public.entrega_horarios_agenda(date, date)') is null
     or to_regprocedure('public.entrega_salida_programar(uuid, date, jsonb, text)') is null
     or to_regprocedure('public.cc_ia_pedido_revisar(uuid, uuid, text, jsonb)') is null
     or to_regprocedure('public.shipments_guard()') is null
     or to_regprocedure('public.confirmar_entrega(uuid, text, text)') is null
     or to_regprocedure('public._entrega_sumar_dias(date, int, smallint[])') is null then
    raise exception 'AUTOBUS-HORARIO: faltan piezas previas (horarios, salida programada, WhatsApp, envíos)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'entrega_config' and column_name = 'autobus_transito_max')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'shipments' and column_name = 'provider_meta') then
    raise exception 'AUTOBUS-HORARIO: faltan columnas (entrega_config.autobus_transito_*, shipments.provider_meta)'; end if;
  -- Las reservas solo usan los estados que ya permite ck_enth_estado.
  if position('''reservado''' in pg_get_constraintdef((select oid from pg_constraint where conname = 'ck_enth_estado' and conrelid = 'public.entrega_horarios'::regclass))) = 0
     or position('''liberado''' in pg_get_constraintdef((select oid from pg_constraint where conname = 'ck_enth_estado' and conrelid = 'public.entrega_horarios'::regclass))) = 0 then
    raise exception 'AUTOBUS-HORARIO: ck_enth_estado cambió'; end if;
  -- shipments.status no tiene CHECK: 'in_transit' ya lo usan las guías.
  if exists (select 1 from pg_constraint where conrelid = 'public.shipments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%status%') then
    raise exception 'AUTOBUS-HORARIO: shipments tiene un CHECK de estado; revisar que acepte in_transit'; end if;
end $pre$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Fechas de una entrega con horario del chofer. Autobús: sale ese día y llega con el tránsito del autobús.
--    Local: llega ese día (sin cambio). Null si no hay fecha.
-- ─────────────────────────────────────────────────────────────────────────────
create function public._entrega_fechas_horario(p_opcion text, p_fecha date) returns jsonb
  language sql stable set search_path = public as
$$
  select case
    when p_fecha is null then null
    when public._entrega_paq_autobus(p_opcion) is not null then
      (select jsonb_build_object('salida', p_fecha,
                                 'llega_desde', public._entrega_sumar_dias(p_fecha, c.autobus_transito_min, c.dias_entrega_foranea),
                                 'llega_hasta', public._entrega_sumar_dias(p_fecha, c.autobus_transito_max, c.dias_entrega_foranea))
         from public.entrega_config c where c.id = 1)
    else jsonb_build_object('llega_desde', p_fecha, 'llega_hasta', p_fecha)
  end
$$;
alter function public._entrega_fechas_horario(text, date) owner to postgres;
revoke all on function public._entrega_fechas_horario(text, date) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) _entrega_normalizar: autobús exige horario del chofer; salida y llegada desde ese día.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public._entrega_normalizar(text,numeric,text,jsonb,timestamptz)'::regprocedure);
  a1 text := '  if o ->> ''tipo'' = ''local'' and o ->> ''paqueteria'' = ''chofer'' then';
  b1 text := '  -- AUTOBÚS CON HORARIO DEL CHOFER (4 dic 2026): ETN / Unidos / Norte de Sinaloa los lleva el chofer a la central: mismo horario.
  if (o ->> ''tipo'' = ''local'' and o ->> ''paqueteria'' = ''chofer'') or public._entrega_paq_autobus(o ->> ''id'') is not null then';
  a2 text := '''salida'', o -> ''salida'', ''antes_de_corte'', o -> ''antes_de_corte'',';
  b2 text := '''salida'', coalesce(public._entrega_fechas_horario(o ->> ''id'', (v_hor ->> ''fecha'')::date) -> ''salida'', o -> ''salida''), ''antes_de_corte'', o -> ''antes_de_corte'',   -- AUTOBÚS CON HORARIO: sale el día del horario';
  a3 text := '''llega_desde'', coalesce(v_hor -> ''fecha'', o -> ''llega_desde''), ''llega_hasta'', coalesce(v_hor -> ''fecha'', o -> ''llega_hasta''),';
  b3 text := '''llega_desde'', coalesce(public._entrega_fechas_horario(o ->> ''id'', (v_hor ->> ''fecha'')::date) -> ''llega_desde'', o -> ''llega_desde''),
    ''llega_hasta'', coalesce(public._entrega_fechas_horario(o ->> ''id'', (v_hor ->> ''fecha'')::date) -> ''llega_hasta'', o -> ''llega_hasta''),';
  a4 text := '      if o is not null and (o ->> ''salida'')::date <> v_prog then';
  b4 text := '      if o is not null and public._entrega_paq_autobus(v_id) is null and (o ->> ''salida'')::date <> v_prog then   -- AUTOBÚS CON HORARIO: lo lleva el chofer; manda el horario';
  x text;
begin
  foreach x in array array[a1, a2, a3, a4] loop
    if (length(v) - length(replace(v, x, ''))) / length(x) <> 1 then raise exception 'AUTOBUS-HORARIO: _entrega_normalizar cambió (%)', left(x, 60); end if;
  end loop;
  if position('v_calc, true);' in v) = 0 or position('_entrega_servicio' in v) = 0 then raise exception 'AUTOBUS-HORARIO: _entrega_normalizar sin salida programada o servicio'; end if;
  execute replace(replace(replace(replace(v, a1, b1), a2, b2), a3, b3), a4, b4);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) entrega_horario_reprogramar: también autobús; fechas recalculadas.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.entrega_horario_reprogramar(uuid,text,text,text)'::regprocedure);
  a1 text := '  if coalesce(o.shipping_meta -> ''entrega'' ->> ''paqueteria'', '''') <> ''chofer'' then raise exception ''HORARIO_NO_APLICA: solo las entregas locales por chofer llevan horario'' using errcode = ''check_violation''; end if;';
  b1 text := '  if coalesce(o.shipping_meta -> ''entrega'' ->> ''paqueteria'', '''') <> ''chofer'' and public._entrega_paq_autobus(o.shipping_meta -> ''entrega'' ->> ''opcion'') is null then   -- AUTOBÚS CON HORARIO
    raise exception ''HORARIO_NO_APLICA: solo las entregas por chofer (locales o a la central de autobuses) llevan horario'' using errcode = ''check_violation''; end if;';
  a2 text := 'jsonb_build_object(''horario'', v_hor, ''llega_desde'', v_hor -> ''fecha'', ''llega_hasta'', v_hor -> ''fecha'',';
  b2 text := 'public._entrega_fechas_horario(shipping_meta -> ''entrega'' ->> ''opcion'', (v_hor ->> ''fecha'')::date) || jsonb_build_object(''horario'', v_hor,';
begin
  if (length(v) - length(replace(v, a1, ''))) / length(a1) <> 1 or (length(v) - length(replace(v, a2, ''))) / length(a2) <> 1 then
    raise exception 'AUTOBUS-HORARIO: entrega_horario_reprogramar cambió'; end if;
  execute replace(replace(v, a1, b1), a2, b2);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) entrega_horarios_agenda: la opción y la paquetería de cada pedido (autobús → «Llevar a central»).
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.entrega_horarios_agenda(date,date)'::regprocedure);
  a text := '''flete'', o.shipping_cost, ''total'', o.total,';
  b text := '''opcion'', o.shipping_meta -> ''entrega'' ->> ''opcion'', ''paqueteria'', o.shipping_meta -> ''entrega'' ->> ''paqueteria'',   -- AUTOBÚS CON HORARIO
                          ''flete'', o.shipping_cost, ''total'', o.total,';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'AUTOBUS-HORARIO: entrega_horarios_agenda cambió'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) WhatsApp (cc_ia_pedido_revisar): con autobús también se ofrecen los horarios libres del chofer.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.cc_ia_pedido_revisar(uuid,uuid,text,jsonb)'::regprocedure);
  a text := '  if coalesce(r -> ''entrega_opciones'' ->> ''local'', ''false'') = ''true'' then';
  b text := '  if coalesce(r -> ''entrega_opciones'' ->> ''local'', ''false'') = ''true'' or public._entrega_paq_autobus(p_entrega) is not null then   -- AUTOBÚS CON HORARIO';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'AUTOBUS-HORARIO: cc_ia_pedido_revisar cambió'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) Candado de envíos: compuerta para «lo dejé en la central» (solo dentro de entrega_autobus_en_central).
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.shipments_guard()'::regprocedure);
  a text := '  IF r = ''driver'' AND OLD.driver_id = auth.uid() THEN';
  b text := '  -- 4 dic 2026 · AUTOBÚS CON HORARIO: el chofer dejó el paquete en la central de autobuses. SOLO dentro de
  -- entrega_autobus_en_central (marca para ESTE envío), solo a «en camino por autobús» y solo estado, guía, datos del proveedor e incidencia.
  IF coalesce(current_setting(''app.autobus_central'', true), '''') = OLD.id::text THEN
    IF OLD.status IN (''despachado'', ''out_for_delivery'', ''incident'') AND NEW.status = ''in_transit''
       AND (to_jsonb(NEW) - array[''status'', ''tracking_number'', ''provider_meta'', ''incident''])
           = (to_jsonb(OLD) - array[''status'', ''tracking_number'', ''provider_meta'', ''incident'']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION ''No autorizado: entrega en central fuera de contrato'';
  END IF;

' || a;
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 or position('app.rastreo_cierre' in v) = 0 then
    raise exception 'AUTOBUS-HORARIO: shipments_guard cambió'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) confirmar_entrega: el chofer no cierra como «entregado» un envío de autobús (lo dejó en la central, no con el cliente).
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.confirmar_entrega(uuid,text,text)'::regprocedure);
  a text := '  if not v_staff and s.status not in (''out_for_delivery'', ''incident'') then';
  b text := '  -- AUTOBÚS CON HORARIO (4 dic 2026): el chofer deja el paquete en la central (entrega_autobus_en_central); el cliente lo
  -- recoge en su terminal y el cierre lo hace Almacén/Dirección.
  if not v_staff and coalesce(s.provider_meta ->> ''autobus_central'', '''') = ''true'' then
    raise exception ''AUTOBUS_CENTRAL: este paquete se deja en la central de autobuses; usa «Lo dejé en la central»'';
  end if;
' || a;
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'AUTOBUS-HORARIO: confirmar_entrega cambió'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8) «Lo dejé en la central» (chofer asignado, o Almacén/Dirección) y captura/corrección de la guía (Almacén/Dirección).
-- ─────────────────────────────────────────────────────────────────────────────
create function public.entrega_autobus_en_central(p_shipment uuid, p_guia text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_uid uuid := auth.uid(); v_rol text; v_staff boolean; s public.shipments; v_guia text; v_folio text;
begin
  if v_uid is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  v_rol := public.auth_role();
  v_staff := v_rol in ('admin', 'warehouse', 'packing');
  select * into s from public.shipments where id = p_shipment for update;
  if not found then raise exception 'ENVIO_INEXISTENTE: ese envío no existe' using errcode = 'check_violation'; end if;
  if not (v_staff or (v_rol = 'driver' and coalesce(s.driver_id = v_uid, false))) then
    raise exception 'NO_AUTORIZADO: solo el chofer del envío, Almacén o Dirección' using errcode = 'insufficient_privilege'; end if;
  if coalesce(s.provider_meta ->> 'autobus_central', '') <> 'true' then
    raise exception 'AUTOBUS_NO_APLICA: este envío no se lleva a la central de autobuses' using errcode = 'check_violation'; end if;
  v_guia := nullif(upper(regexp_replace(coalesce(p_guia, ''), '\s+', '', 'g')), '');
  if v_guia is not null and v_guia !~ '^[A-Z0-9-]{4,30}$' then
    raise exception 'GUIA_INVALIDA: la guía lleva de 4 a 30 letras, números o guiones' using errcode = 'check_violation'; end if;
  if s.status in ('delivered', 'cancelado') then raise exception 'ENVIO_CERRADO: el envío ya está cerrado' using errcode = 'check_violation'; end if;
  select external_ref into v_folio from public.orders where id = s.order_id;

  -- Ya está en la central: solo Almacén/Dirección capturan o corrigen la guía del autobús.
  if s.status = 'in_transit' then
    if not v_staff then raise exception 'AUTOBUS_YA_EN_CENTRAL: ya quedó en la central; la guía la captura Almacén' using errcode = 'check_violation'; end if;
    if v_guia is null then raise exception 'GUIA_REQUERIDA: escribe la guía del autobús' using errcode = 'check_violation'; end if;
    update public.shipments set tracking_number = v_guia where id = s.id;
    perform public.log_audit('Guía de autobús capturada', 'shipments', coalesce(v_folio, s.order_id::text) || ': ' || v_guia,
                             case v_rol when 'admin' then 'Dirección' else 'Almacén' end);
    return jsonb_build_object('shipment_id', s.id, 'status', 'in_transit', 'guia', v_guia);
  end if;

  if not v_staff and s.status not in ('out_for_delivery', 'incident') then
    raise exception 'ESTADO_INVALIDO: confirma tu carga antes de dejarla en la central' using errcode = 'check_violation'; end if;
  if v_staff and s.status not in ('despachado', 'out_for_delivery', 'incident') then
    raise exception 'ESTADO_INVALIDO: primero dale salida con el chofer' using errcode = 'check_violation'; end if;

  perform set_config('app.autobus_central', s.id::text, true);
  update public.shipments
     set status = 'in_transit',
         tracking_number = coalesce(v_guia, tracking_number),
         provider_meta = coalesce(provider_meta, '{}'::jsonb) || jsonb_build_object('central_at', now(), 'central_por', v_uid),
         incident = case when incident is null then null else incident || jsonb_build_object('resolved', true) end
   where id = s.id;
  perform set_config('app.autobus_central', '', true);
  perform public.log_audit('Paquete dejado en la central de autobuses', 'shipments',
                           coalesce(v_folio, s.order_id::text) || ' · ' || coalesce(s.carrier, 'autobús') || coalesce(' · guía ' || coalesce(v_guia, s.tracking_number), ''),
                           case v_rol when 'admin' then 'Dirección' when 'driver' then 'Chofer' else 'Almacén' end);
  return jsonb_build_object('shipment_id', s.id, 'status', 'in_transit', 'guia', coalesce(v_guia, s.tracking_number));
end;
$function$;
alter function public.entrega_autobus_en_central(uuid, text) owner to postgres;
revoke all on function public.entrega_autobus_en_central(uuid, text) from public, anon;
grant execute on function public.entrega_autobus_en_central(uuid, text) to authenticated;
comment on function public.entrega_autobus_en_central(uuid, text) is 'AUTOBÚS CON HORARIO · el chofer (o Almacén/Dirección) deja el paquete en la central de autobuses (envío → in_transit, guía opcional); Almacén/Dirección capturan la guía después.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 9) Autoprueba.
-- ─────────────────────────────────────────────────────────────────────────────
do $t$
declare f jsonb; d date := date '2027-01-04'; v_msg text; v text; v_claims text := current_setting('request.jwt.claims', true);
begin
  -- fechas: autobús sale el día del horario y llega con el tránsito; local llega ese día.
  f := public._entrega_fechas_horario('foraneo_tns', d);
  if (f ->> 'salida')::date <> d or (f ->> 'llega_desde')::date < d or (f ->> 'llega_hasta')::date < (f ->> 'llega_desde')::date then
    raise exception 'AUTOBUS-HORARIO: fechas de autobús %', f; end if;
  f := public._entrega_fechas_horario('local_chofer', d);
  if f ? 'salida' or (f ->> 'llega_desde')::date <> d or (f ->> 'llega_hasta')::date <> d then raise exception 'AUTOBUS-HORARIO: fechas de local %', f; end if;
  if public._entrega_fechas_horario('foraneo_etn', null) is not null then raise exception 'AUTOBUS-HORARIO: sin fecha debe ser null'; end if;

  -- Sesión de prueba (entrega_opciones exige sesión; mismo recurso que _cc_actuar_como). Se restaura abajo.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  -- autobús sin horario: el servidor lo pide (si la paquetería está apagada, la regla de antes responde primero).
  begin
    perform public._entrega_normalizar('staff', 10000, null, '{"opcion":"foraneo_tns"}'::jsonb, now());
    raise exception 'AUTOBUS-HORARIO: autobús sin horario debió rechazarse';
  exception when check_violation then
    get stacked diagnostics v_msg = message_text;
    if v_msg not like 'HORARIO_REQUERIDO%' and v_msg not like 'ENTREGA_NO_DISPONIBLE%' then raise exception 'AUTOBUS-HORARIO: rechazo inesperado «%»', v_msg; end if;
    when insufficient_privilege then raise notice 'AUTOBUS-HORARIO: prueba de venta omitida (sin sesión de prueba)';
  end;
  -- horario inexistente: también se valida como local.
  begin
    perform public._entrega_normalizar('staff', 10000, null, '{"opcion":"foraneo_etn","horario":{"fecha":"2027-01-04","inicio":"03:00"}}'::jsonb, now());
    raise exception 'AUTOBUS-HORARIO: horario inexistente debió rechazarse';
  exception when check_violation then
    get stacked diagnostics v_msg = message_text;
    if v_msg not like 'HORARIO_%' and v_msg not like 'ENTREGA_NO_DISPONIBLE%' then raise exception 'AUTOBUS-HORARIO: rechazo inesperado «%»', v_msg; end if;
    when insufficient_privilege then null;
  end;
  -- DHL y recoger: sin horario, como antes.
  begin
    perform public._entrega_normalizar('staff', 10000, null, '{"opcion":"recoge"}'::jsonb, now());
  exception when check_violation then
    get stacked diagnostics v_msg = message_text;
    if v_msg like 'HORARIO_%' then raise exception 'AUTOBUS-HORARIO: recoger no debe pedir horario'; end if;
    when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);   -- sin sesión de nuevo

  -- las piezas quedaron parchadas
  v := pg_get_functiondef('public._entrega_normalizar(text,numeric,text,jsonb,timestamptz)'::regprocedure);
  if position('public._entrega_paq_autobus(o ->> ''id'') is not null then' in v) = 0 or position('_entrega_fechas_horario' in v) = 0 then
    raise exception 'AUTOBUS-HORARIO: _entrega_normalizar no quedó'; end if;
  if position('_entrega_fechas_horario' in pg_get_functiondef('public.entrega_horario_reprogramar(uuid,text,text,text)'::regprocedure)) = 0
     or position('''paqueteria'', o.shipping_meta -> ''entrega'' ->> ''paqueteria''' in pg_get_functiondef('public.entrega_horarios_agenda(date,date)'::regprocedure)) = 0
     or position('_entrega_paq_autobus(p_entrega)' in pg_get_functiondef('public.cc_ia_pedido_revisar(uuid,uuid,text,jsonb)'::regprocedure)) = 0
     or position('app.autobus_central' in pg_get_functiondef('public.shipments_guard()'::regprocedure)) = 0
     or position('AUTOBUS_CENTRAL' in pg_get_functiondef('public.confirmar_entrega(uuid,text,text)'::regprocedure)) = 0 then
    raise exception 'AUTOBUS-HORARIO: alguna pieza no quedó parchada'; end if;
  -- las rutas de venta reservan con lo que ya tenían (la entrega normalizada trae «horario»)
  if position('_entrega_normalizar' in pg_get_functiondef('public.entrega_salida_programar(uuid,date,jsonb,text)'::regprocedure)) = 0
     or position('entrega_horarios' in pg_get_functiondef('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure)) = 0
     or position('_entrega_aplicar' in pg_get_functiondef('public.venta_pos_a_envio(uuid,jsonb,jsonb,text)'::regprocedure)) = 0
     or position('insert into public.entrega_horarios' in pg_get_functiondef('public._entrega_aplicar(uuid,jsonb)'::regprocedure)) = 0 then
    raise exception 'AUTOBUS-HORARIO: alguna ruta de venta ya no reserva el horario'; end if;

  -- permisos
  if has_function_privilege('authenticated', 'public._entrega_fechas_horario(text,date)', 'execute')
     or has_function_privilege('authenticated', 'public._entrega_normalizar(text,numeric,text,jsonb,timestamptz)', 'execute')
     or not has_function_privilege('authenticated', 'public.entrega_autobus_en_central(uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.entrega_autobus_en_central(uuid,text)', 'execute') then
    raise exception 'AUTOBUS-HORARIO: permisos inesperados'; end if;
  -- sin sesión no se deja nada en la central
  begin
    perform public.entrega_autobus_en_central(gen_random_uuid(), null);
    raise exception 'AUTOBUS-HORARIO: sin sesión no debió responder';
  exception when insufficient_privilege then null;
  end;
end $t$;
