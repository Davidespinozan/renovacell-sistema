-- ============================================================================
-- AUTOBÚS SOLO CON CIUDAD (4 dic 2026). Roberto (Ventas): «A una cliente le quiero agregar entrega por Norte de Sinaloa,
-- pero como no doy de alta toda la dirección no me deja, y me quita mucho tiempo. Por Norte de Sinaloa no necesitamos
-- código postal ni calle ni número; la ciudad sí, para que sepan a cuál va». Confirmado por el dueño: en las paqueterías
-- de AUTOBÚS (ETN, Unidos de Sinaloa, Norte de Sinaloa: opciones foraneo_etn / foraneo_tus / foraneo_tns de la
-- migración PAQ-AUTOBÚS) el paquete se recoge en la TERMINAL de la ciudad destino: basta CIUDAD (+ estado, Sinaloa por
-- omisión), QUIÉN RECOGE y su TELÉFONO. DHL, Estafeta y el chofer local siguen exigiendo el domicilio completo.
-- Añadido por el dueño: la ciudad se sugiere de las que ya se usaron (sin lista fija que mantener).
--
--   · Forma guardada (orders.shipping_meta.address, la misma llave que leen guía, Almacén, remisión y Ventas):
--       {"tipo": "terminal", "ocurre": true, "paqueteria": "tns", "line1": "Recoge en terminal Norte de Sinaloa",
--        "city": "Los Mochis", "state": "Sinaloa", "recibe": "Ana López", "phone": "6681234567"}
--     Sin "cp" (no hay). "line1" lleva un texto legible para que lo que ya imprime «calle, ciudad» no quede vacío.
--     Ciudad y estado se guardan NORMALIZADOS (espacios, mayúscula inicial, «de/del/la/los…» en minúscula) para que las
--     sugerencias salgan limpias; el teléfono, solo 10 dígitos (se aceptan espacios, guiones y +52).
--   · Zona local: la entrega local es por C.P. (entrega_config: rango 80000–80299 + «Otros C.P. locales»), que es la
--     ciudad de Culiacán. Sin C.P. se decide por ciudad: una terminal en «Culiacán» (con o sin acento, «Culiacán
--     Rosales») se rechaza (ENTREGA_TERMINAL_LOCAL: es entrega local o recoger en sucursal), para doctor y personal.
--     Con C.P. local la regla de antes no cambia (al doctor: ZONA_LOCAL).
--   · entrega_opciones: las opciones de autobús ya no piden domicilio (sin REQUIERE_DIRECCION); flete y fechas iguales
--     (regla foránea: gratis desde el mínimo; si no, el costo foráneo).
--   · Mismo trato en TODAS las puertas: crear_pedido_con_entrega (Ventas y doctor directo), cc_checkout_revisar (portal
--     del doctor: el snapshot de dirección puede ser la terminal), venta_pos_a_envio (Caja → envío) y
--     pedido_cambiar_entrega (la terminal viaja en p_entrega.terminal; si el pedido ya tenía terminal, se conserva).
--     Si con autobús se manda un domicilio COMPLETO (calle + C.P.), se acepta como antes.
--   · Entrega preferida del cliente: customers.entrega_preferida_destino (la terminal) + cliente_entrega_preferida_detalle /
--     cliente_entrega_preferida_guardar_destino; la de solo opción (cliente_entrega_preferida_guardar) limpia la terminal
--     cuando la opción deja de ser de autobús.
--   · entrega_ciudades_terminal(paquetería): ciudades ya usadas (pedidos con terminal + preferidas), sin repetir
--     (sin distinguir mayúsculas ni acentos), las más usadas primero (y las de esa paquetería antes). Solo ciudad,
--     estado y cuántas veces: ningún dato de clientes.
--
-- Rollback (en este orden): restaurar las cinco funciones parchadas con su definición previa (entrega_opciones:
-- 20270407870000 + 20270407860000; crear_pedido_con_entrega: 20270408000000; venta_pos_a_envio: 20270408640000;
-- pedido_cambiar_entrega: 20270408670000; cc_checkout_revisar: 20270111120000 + 20270314120000;
-- cliente_entrega_preferida_guardar: 20270407990000), luego
--   drop function public.entrega_ciudades_terminal(text), public.cliente_entrega_preferida_detalle(uuid),
--     public.cliente_entrega_preferida_guardar_destino(uuid, text, jsonb), public._entrega_destino_terminal(jsonb, text),
--     public._entrega_usa_terminal(jsonb), public._entrega_paq_autobus(text), public._entrega_ciudad_normal(text),
--     public._entrega_ciudad_clave(text), public._entrega_telefono_10(text);
--   alter table public.customers drop column entrega_preferida_destino;
-- Los pedidos ya guardados con terminal conservan su forma (se leen igual; la guía se registra a mano).
-- ============================================================================

do $pre$ begin
  if to_regprocedure('public._entrega_destino_terminal(jsonb, text)') is not null then raise exception 'AUTOBUS-CIUDAD: ya aplicada'; end if;
  if to_regprocedure('public.entrega_opciones(text, numeric, text, timestamptz)') is null
     or to_regprocedure('public.crear_pedido_con_entrega(uuid, text, uuid, jsonb, jsonb, boolean, uuid, jsonb, jsonb)') is null
     or to_regprocedure('public.venta_pos_a_envio(uuid, jsonb, jsonb, text)') is null
     or to_regprocedure('public.pedido_cambiar_entrega(uuid, jsonb, text)') is null
     or to_regprocedure('public.cc_checkout_revisar(uuid, uuid, jsonb, jsonb)') is null
     or to_regprocedure('public.cliente_entrega_preferida_guardar(uuid, text)') is null
     or to_regprocedure('public._cc_chk_direccion_snapshot(jsonb)') is null then
    raise exception 'AUTOBUS-CIUDAD: faltan piezas previas (entrega, paq-autobús, cambio de entrega, venta a envío, checkout o preferida)';
  end if;
  if position('foraneo_tns' in pg_get_functiondef('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure)) = 0 then
    raise exception 'AUTOBUS-CIUDAD: entrega_opciones aún no trae las paqueterías de autobús (20270407870000)';
  end if;
end $pre$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Piezas: normalizar ciudad / clave sin acentos / teléfono / qué opción es de autobús / destino «terminal».
-- ─────────────────────────────────────────────────────────────────────────────
-- «  los   MOCHIS, » → «Los Mochis»; «villa DE ahome» → «Villa de Ahome». Vacío → null.
create function public._entrega_ciudad_normal(p text) returns text
  language plpgsql immutable set search_path = public as
$$
declare v text; w text; ws text[]; out text[] := '{}'; i int := 0;
begin
  v := regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g');
  v := btrim(regexp_replace(v, '[[:space:],.;:]+$', ''));
  if v = '' then return null; end if;
  ws := regexp_split_to_array(left(v, 80), ' ');
  foreach w in array ws loop
    i := i + 1;
    if i > 1 and lower(w) in ('de', 'del', 'la', 'las', 'los', 'el', 'y') then out := out || lower(w);
    else out := out || (upper(left(w, 1)) || lower(substr(w, 2))); end if;
  end loop;
  return array_to_string(out, ' ');
end;
$$;

-- Clave para comparar sin mayúsculas ni acentos: «Guamúchil» = «guamuchil».
create function public._entrega_ciudad_clave(p text) returns text
  language sql immutable set search_path = public as
$$ select nullif(btrim(regexp_replace(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüñàèìòùâêîôû', 'aeiouunaeiouaeiou'), '[^a-z0-9 ]', '', 'g'), '\s+', ' ', 'g')), '') $$;

-- Teléfono de 10 dígitos (acepta espacios, guiones, paréntesis y +52 / +521). Null si no son 10.
create function public._entrega_telefono_10(p text) returns text
  language plpgsql immutable set search_path = public as
$$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 13 and left(d, 3) = '521' then d := substr(d, 4);
  elsif length(d) = 12 and left(d, 2) = '52' then d := substr(d, 3); end if;
  return case when d ~ '^[0-9]{10}$' then d end;
end;
$$;

-- Paquetería de autobús de una opción (null si no lo es).
create function public._entrega_paq_autobus(p_opcion text) returns text
  language sql immutable as
$$ select case p_opcion when 'foraneo_etn' then 'etn' when 'foraneo_tus' then 'tus' when 'foraneo_tns' then 'tns' end $$;

-- ¿Con autobús este destino va como terminal? Sí si ya viene marcado como terminal o si NO es un domicilio completo
-- (calle + C.P. de 5 dígitos). Un domicilio completo se sigue aceptando como antes.
create function public._entrega_usa_terminal(p jsonb) returns boolean
  language sql immutable set search_path = public as
$$ select p is null or jsonb_typeof(p) <> 'object' or coalesce(p ->> 'tipo', '') = 'terminal' or coalesce(p ->> 'ocurre', '') = 'true'
          or public._cc_chk_direccion_snapshot(p) is null or coalesce(nullif(btrim(p ->> 'cp'), ''), '') !~ '^[0-9]{5}$' $$;

-- Valida y arma el destino «recoge en terminal». Acepta city|ciudad, state|estado, recibe|contacto|nombre, phone|telefono.
create function public._entrega_destino_terminal(p jsonb, p_paq text) returns jsonb
  language plpgsql immutable set search_path = public as
$$
declare v_ciudad text; v_estado text; v_recibe text; v_tel text; v_nombre_paq text;
begin
  if p_paq not in ('etn', 'tus', 'tns') then raise exception 'ENTREGA_INVALIDA: solo las paqueterías de autobús se recogen en terminal' using errcode = 'check_violation'; end if;
  v_nombre_paq := case p_paq when 'etn' then 'ETN' when 'tus' then 'Unidos de Sinaloa' else 'Norte de Sinaloa' end;
  if p is not null and jsonb_typeof(p) <> 'object' then p := null; end if;
  v_ciudad := public._entrega_ciudad_normal(coalesce(nullif(btrim(p ->> 'city'), ''), p ->> 'ciudad'));
  v_estado := coalesce(public._entrega_ciudad_normal(coalesce(nullif(btrim(p ->> 'state'), ''), p ->> 'estado')), 'Sinaloa');
  v_recibe := nullif(btrim(regexp_replace(left(coalesce(nullif(btrim(p ->> 'recibe'), ''), nullif(btrim(p ->> 'contacto'), ''), p ->> 'nombre', ''), 120), '\s+', ' ', 'g')), '');
  v_tel := public._entrega_telefono_10(coalesce(nullif(btrim(p ->> 'phone'), ''), p ->> 'telefono'));
  if v_ciudad is null or length(v_ciudad) < 2 then
    raise exception 'ENTREGA_TERMINAL_CIUDAD: escribe la ciudad de la terminal donde se recoge' using errcode = 'check_violation'; end if;
  if public._entrega_ciudad_clave(v_ciudad) ~ '^culiacan( |$)' then
    raise exception 'ENTREGA_TERMINAL_LOCAL: Culiacán es entrega local: elige chofer o recoger en sucursal' using errcode = 'check_violation'; end if;
  if v_recibe is null or length(v_recibe) < 2 then
    raise exception 'ENTREGA_TERMINAL_NOMBRE: escribe quién recoge el paquete en la terminal' using errcode = 'check_violation'; end if;
  if v_tel is null then
    raise exception 'ENTREGA_TERMINAL_TELEFONO: el teléfono de quien recoge debe tener 10 dígitos' using errcode = 'check_violation'; end if;
  return jsonb_build_object('tipo', 'terminal', 'ocurre', true, 'paqueteria', p_paq, 'line1', 'Recoge en terminal ' || v_nombre_paq,
                            'city', v_ciudad, 'state', v_estado, 'recibe', v_recibe, 'phone', v_tel);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) entrega_opciones: las tres de autobús se ofrecen sin domicilio (con C.P. local, al doctor sigue ZONA_LOCAL).
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure);
  x text; pat text; n int;
begin
  foreach x in array array['etn', 'tus', 'tns'] loop
    pat := '(''foraneo_' || x || ''', ''foraneo'', ''' || x || ''', c_for,\s*)'
        || 'case when not v_doc then true when not v_dir then false else not v_local end,(\s*)'
        || 'case when v_doc and not v_dir then ''REQUIERE_DIRECCION'' when v_doc and v_local then ''ZONA_LOCAL'' end,';
    select count(*) into n from regexp_matches(v, pat, 'g');
    if n <> 1 then raise exception 'AUTOBUS-CIUDAD: entrega_opciones cambió en foraneo_% (% coincidencias)', x, n; end if;
    v := regexp_replace(v, pat, '\1not (v_doc and v_local),   -- AUTOBÚS SOLO CIUDAD (4 dic 2026): sin domicilio se recoge en terminal\2case when v_doc and v_local then ''ZONA_LOCAL'' end,');
  end loop;
  execute v;
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) crear_pedido_con_entrega (Ventas y doctor directo): con autobús, la terminal en lugar del domicilio.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.crear_pedido_con_entrega(uuid,text,uuid,jsonb,jsonb,boolean,uuid,jsonb,jsonb)'::regprocedure);
  a text := '  if v_tipo in (''foraneo'', ''local'') and (public._cc_chk_direccion_snapshot(p_shipping_meta -> ''address'') is null or v_cp !~ ''^[0-9]{5}$'') then';
  b text := '  -- AUTOBÚS SOLO CIUDAD (4 dic 2026): ETN / Unidos / Norte de Sinaloa se recogen en la terminal: ciudad, quién recoge y teléfono.
  if public._entrega_paq_autobus(p_entrega ->> ''opcion'') is not null and public._entrega_usa_terminal(p_shipping_meta -> ''address'') then
    p_shipping_meta := coalesce(p_shipping_meta, ''{}''::jsonb)
      || jsonb_build_object(''address'', public._entrega_destino_terminal(p_shipping_meta -> ''address'', public._entrega_paq_autobus(p_entrega ->> ''opcion'')));
    v_cp := null;
  elsif v_tipo in (''foraneo'', ''local'') and (public._cc_chk_direccion_snapshot(p_shipping_meta -> ''address'') is null or v_cp !~ ''^[0-9]{5}$'') then';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 or position('_entrega_extras' in v) = 0 or position('_sobre_pedido_marcar' in v) = 0 then
    raise exception 'AUTOBUS-CIUDAD: crear_pedido_con_entrega cambió; revisar el parche'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) venta_pos_a_envio (Caja → envío): igual.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.venta_pos_a_envio(uuid,jsonb,jsonb,text)'::regprocedure);
  a text := '  if v_tipo in (''foraneo'', ''local'') and (v_dir is null or coalesce(v_cp, '''') !~ ''^[0-9]{5}$'') then';
  b text := '  -- AUTOBÚS SOLO CIUDAD (4 dic 2026): con autobús basta la terminal (ciudad, quién recoge y teléfono).
  if public._entrega_paq_autobus(v_eleccion ->> ''opcion'') is not null and public._entrega_usa_terminal(p_address) then
    v_dir := jsonb_build_object(''address'', public._entrega_destino_terminal(p_address, public._entrega_paq_autobus(v_eleccion ->> ''opcion'')));
    v_cp := null;
  elsif v_tipo in (''foraneo'', ''local'') and (v_dir is null or coalesce(v_cp, '''') !~ ''^[0-9]{5}$'') then';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 or position('v_dir := public._cc_chk_direccion_snapshot(p_address);' in v) = 0 then
    raise exception 'AUTOBUS-CIUDAD: venta_pos_a_envio cambió; revisar el parche'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) pedido_cambiar_entrega: la terminal llega en p_entrega.terminal (o se conserva la que ya tenía el pedido) y se
--    escribe en shipping_meta.address junto con la entrega.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure);
  a text := '  if v_tipo in (''foraneo'', ''local'') and (public._cc_chk_direccion_snapshot(o.shipping_meta -> ''address'') is null or coalesce(v_cp, '''') !~ ''^[0-9]{5}$'') then';
  b text := '  -- AUTOBÚS SOLO CIUDAD (4 dic 2026): con autobús, la terminal nueva (p_entrega.terminal) o la que ya tenía el pedido.
  if public._entrega_paq_autobus(p_entrega ->> ''opcion'') is not null
     and ((p_entrega ? ''terminal'' and jsonb_typeof(p_entrega -> ''terminal'') = ''object'') or public._entrega_usa_terminal(o.shipping_meta -> ''address'')) then
    o.shipping_meta := coalesce(o.shipping_meta, ''{}''::jsonb) || jsonb_build_object(''address'', public._entrega_destino_terminal(
      case when jsonb_typeof(p_entrega -> ''terminal'') = ''object'' then p_entrega -> ''terminal'' else o.shipping_meta -> ''address'' end,
      public._entrega_paq_autobus(p_entrega ->> ''opcion'')));
    v_cp := null;
  elsif v_tipo in (''foraneo'', ''local'') and (public._cc_chk_direccion_snapshot(o.shipping_meta -> ''address'') is null or coalesce(v_cp, '''') !~ ''^[0-9]{5}$'') then';
  a2 text := 'shipping_meta = coalesce(shipping_meta, ''{}''::jsonb) || jsonb_build_object(''entrega'', v_ent)';
  b2 text := 'shipping_meta = coalesce(shipping_meta, ''{}''::jsonb) || jsonb_build_object(''entrega'', v_ent)'
          || ' || case when coalesce(o.shipping_meta -> ''address'' ->> ''tipo'', '''') = ''terminal'' then jsonb_build_object(''address'', o.shipping_meta -> ''address'') else ''{}''::jsonb end   -- AUTOBÚS SOLO CIUDAD';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 or (length(v) - length(replace(v, a2, ''))) / length(a2) <> 1 then
    raise exception 'AUTOBUS-CIUDAD: pedido_cambiar_entrega cambió; revisar el parche'; end if;
  execute replace(replace(v, a, b), a2, b2);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) cc_checkout_revisar (portal del doctor): el snapshot de dirección puede ser la terminal cuando elige autobús.
--    Un dato que falta se reporta como problema de la revisión (no como error), igual que la entrega.
-- ─────────────────────────────────────────────────────────────────────────────
do $patch$
declare v text := pg_get_functiondef('public.cc_checkout_revisar(uuid,uuid,jsonb,jsonb)'::regprocedure);
  a text := '              else public._cc_chk_direccion(v_uid, p_location_id) end;';
  b text := a || '
  -- AUTOBÚS SOLO CIUDAD (4 dic 2026): con ETN / Unidos / Norte de Sinaloa basta la terminal (ciudad, quién recoge y teléfono).
  if p_location_id is null and p_direccion is not null and public._entrega_paq_autobus(p_entrega ->> ''opcion'') is not null
     and public._entrega_usa_terminal(p_direccion) then
    begin
      dir := jsonb_build_object(''location_id'', null, ''address'', public._entrega_destino_terminal(p_direccion, public._entrega_paq_autobus(p_entrega ->> ''opcion'')),
                                ''nombre'', null, ''contacto'', null);
    exception when check_violation then
      get stacked diagnostics v_msg = message_text;
      dir := null; problemas := problemas || to_jsonb(split_part(v_msg, '':'', 1));
    end;
  end if;';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 or position('v_msg text' in v) = 0 or position('problemas := prep -> ''problemas'';' in v) = 0 then
    raise exception 'AUTOBUS-CIUDAD: cc_checkout_revisar cambió; revisar el parche'; end if;
  execute replace(v, a, b);
end $patch$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) Entrega preferida con terminal.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.customers add column entrega_preferida_destino jsonb;
alter table public.customers add constraint ck_customers_entrega_preferida_destino
  check (entrega_preferida_destino is null or (jsonb_typeof(entrega_preferida_destino) = 'object' and entrega_preferida_destino ->> 'tipo' = 'terminal'));
comment on column public.customers.entrega_preferida_destino is 'AUTOBÚS SOLO CIUDAD · terminal preferida (ciudad, estado, quién recoge, teléfono) cuando la entrega preferida es de autobús';

-- La de solo opción (pantallas de antes) limpia la terminal si la opción deja de ser de autobús.
create or replace function public.cliente_entrega_preferida_guardar(p_customer uuid, p_opcion text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_op text := nullif(btrim(coalesce(p_opcion, '')), '');
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing', 'pos') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_op is not null and v_op !~ '^[a-z_]{3,40}$' then raise exception 'OPCION_INVALIDA' using errcode = 'check_violation'; end if;
  update public.customers set entrega_preferida = v_op,
         entrega_preferida_destino = case when public._entrega_paq_autobus(v_op) is not null then entrega_preferida_destino end,   -- AUTOBÚS SOLO CIUDAD
         updated_at = now() where id = p_customer;
  if not found then raise exception 'CLIENTE_INEXISTENTE'; end if;
  return v_op;
end;
$function$;

create function public.cliente_entrega_preferida_detalle(p_customer uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object('opcion', c.entrega_preferida,
                            'destino', case when public._entrega_paq_autobus(c.entrega_preferida) is not null then c.entrega_preferida_destino end)
    from public.customers c
   where c.id = p_customer and public.auth_role() in ('admin', 'billing', 'pos');
$function$;

create function public.cliente_entrega_preferida_guardar_destino(p_customer uuid, p_opcion text, p_destino jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_op text := nullif(btrim(coalesce(p_opcion, '')), ''); v_paq text; v_dest jsonb;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing', 'pos') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_op is not null and v_op !~ '^[a-z_]{3,40}$' then raise exception 'OPCION_INVALIDA' using errcode = 'check_violation'; end if;
  v_paq := public._entrega_paq_autobus(v_op);
  if v_paq is not null and p_destino is not null and jsonb_typeof(p_destino) = 'object' then
    v_dest := public._entrega_destino_terminal(p_destino, v_paq);   -- mismas reglas que al vender (ciudad, Culiacán, nombre, teléfono)
  end if;
  update public.customers set entrega_preferida = v_op, entrega_preferida_destino = v_dest, updated_at = now() where id = p_customer;
  if not found then raise exception 'CLIENTE_INEXISTENTE'; end if;
  return jsonb_build_object('opcion', v_op, 'destino', v_dest);
end;
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8) Ciudades sugeridas para la terminal: las ya usadas, sin repetir, las más usadas primero.
-- ─────────────────────────────────────────────────────────────────────────────
create function public.entrega_ciudades_terminal(p_paqueteria text default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare r jsonb;
begin
  if auth.uid() is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  with u as (
    select o.shipping_meta -> 'address' ->> 'city' as ciudad, o.shipping_meta -> 'address' ->> 'state' as estado, o.shipping_meta -> 'address' ->> 'paqueteria' as paq
      from public.orders o where o.shipping_meta -> 'address' ->> 'tipo' = 'terminal'
    union all
    select c.entrega_preferida_destino ->> 'city', c.entrega_preferida_destino ->> 'state', c.entrega_preferida_destino ->> 'paqueteria'
      from public.customers c where c.entrega_preferida_destino ->> 'tipo' = 'terminal'
  ), n as (
    select public._entrega_ciudad_normal(ciudad) as ciudad, coalesce(public._entrega_ciudad_normal(estado), 'Sinaloa') as estado, paq from u
  ), g as (
    select public._entrega_ciudad_clave(ciudad) as kc, public._entrega_ciudad_clave(estado) as ke,
           mode() within group (order by ciudad) as ciudad, mode() within group (order by estado) as estado,
           count(*) as usos, count(*) filter (where p_paqueteria is not null and paq = p_paqueteria) as usos_paq
      from n where ciudad is not null and public._entrega_ciudad_clave(ciudad) is not null
     group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('ciudad', ciudad, 'estado', estado, 'usos', usos) order by usos_paq desc, usos desc, kc), '[]'::jsonb)
    into r from (select * from g order by usos_paq desc, usos desc, kc limit 60) t;
  return r;
end;
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 9) Permisos: las piezas internas no se exponen; las tres de la API solo con sesión.
-- ─────────────────────────────────────────────────────────────────────────────
alter function public._entrega_ciudad_normal(text) owner to postgres;
alter function public._entrega_ciudad_clave(text) owner to postgres;
alter function public._entrega_telefono_10(text) owner to postgres;
alter function public._entrega_paq_autobus(text) owner to postgres;
alter function public._entrega_usa_terminal(jsonb) owner to postgres;
alter function public._entrega_destino_terminal(jsonb, text) owner to postgres;
alter function public.cliente_entrega_preferida_detalle(uuid) owner to postgres;
alter function public.cliente_entrega_preferida_guardar_destino(uuid, text, jsonb) owner to postgres;
alter function public.entrega_ciudades_terminal(text) owner to postgres;
revoke all on function public._entrega_ciudad_normal(text), public._entrega_ciudad_clave(text), public._entrega_telefono_10(text),
  public._entrega_paq_autobus(text), public._entrega_usa_terminal(jsonb), public._entrega_destino_terminal(jsonb, text) from public, anon, authenticated;
revoke all on function public.cliente_entrega_preferida_detalle(uuid), public.cliente_entrega_preferida_guardar_destino(uuid, text, jsonb),
  public.entrega_ciudades_terminal(text) from public, anon;
grant execute on function public.cliente_entrega_preferida_detalle(uuid), public.cliente_entrega_preferida_guardar_destino(uuid, text, jsonb),
  public.entrega_ciudades_terminal(text) to authenticated, service_role;
comment on function public.entrega_ciudades_terminal(text) is 'AUTOBÚS SOLO CIUDAD · ciudades de terminal ya usadas (pedidos y preferidas), sin repetir, más usadas primero; solo ciudad, estado y usos.';
comment on function public._entrega_destino_terminal(jsonb, text) is 'AUTOBÚS SOLO CIUDAD · valida y arma shipping_meta.address «recoge en terminal» (ciudad, estado, recibe, teléfono de 10 dígitos; Culiacán no).';

-- ─────────────────────────────────────────────────────────────────────────────
-- 10) Autoprueba.
-- ─────────────────────────────────────────────────────────────────────────────
do $t$
declare d jsonb; v_msg text; f text;
begin
  -- normalizar / clave / teléfono
  if public._entrega_ciudad_normal('  los   MOCHIS, ') <> 'Los Mochis' or public._entrega_ciudad_normal('villa DE ahome') <> 'Villa de Ahome'
     or public._entrega_ciudad_normal('   ') is not null or public._entrega_ciudad_normal('el fuerte') <> 'El Fuerte' then
    raise exception 'AUTOBUS-CIUDAD: _entrega_ciudad_normal no normaliza como se espera'; end if;
  if public._entrega_ciudad_clave('Guamúchil') <> public._entrega_ciudad_clave('guamuchil') or public._entrega_ciudad_clave('Culiacán Rosales') <> 'culiacan rosales' then
    raise exception 'AUTOBUS-CIUDAD: _entrega_ciudad_clave no ignora acentos/mayúsculas'; end if;
  if public._entrega_telefono_10('668-123 45 67') <> '6681234567' or public._entrega_telefono_10('+52 1 668 123 4567') <> '6681234567'
     or public._entrega_telefono_10('123') is not null then
    raise exception 'AUTOBUS-CIUDAD: _entrega_telefono_10 no normaliza'; end if;
  if public._entrega_paq_autobus('foraneo_tns') <> 'tns' or public._entrega_paq_autobus('foraneo_dhl') is not null then
    raise exception 'AUTOBUS-CIUDAD: _entrega_paq_autobus'; end if;
  if public._entrega_usa_terminal('{"line1":"Calle 1 #2","cp":"81200","city":"Los Mochis"}'::jsonb) or not public._entrega_usa_terminal('{"city":"Los Mochis"}'::jsonb)
     or not public._entrega_usa_terminal(null) then
    raise exception 'AUTOBUS-CIUDAD: _entrega_usa_terminal'; end if;
  -- destino terminal válido
  d := public._entrega_destino_terminal('{"ciudad":"los mochis","recibe":"Ana López","telefono":"668 123 4567"}'::jsonb, 'tns');
  if d ->> 'tipo' <> 'terminal' or d ->> 'city' <> 'Los Mochis' or d ->> 'state' <> 'Sinaloa' or d ->> 'phone' <> '6681234567'
     or d ->> 'recibe' <> 'Ana López' or d ->> 'line1' <> 'Recoge en terminal Norte de Sinaloa' or d ? 'cp' or (d ->> 'ocurre')::boolean is not true then
    raise exception 'AUTOBUS-CIUDAD: _entrega_destino_terminal armó %', d; end if;
  -- rechazos
  foreach f in array array['{"recibe":"Ana","phone":"6681234567"}', '{"city":"Culiacán","recibe":"Ana","phone":"6681234567"}',
                           '{"city":"Guasave","phone":"6681234567"}', '{"city":"Guasave","recibe":"Ana","phone":"12345"}'] loop
    begin
      perform public._entrega_destino_terminal(f::jsonb, 'etn');
      raise exception 'AUTOBUS-CIUDAD: debió rechazar %', f;
    exception when check_violation then
      get stacked diagnostics v_msg = message_text;
      if v_msg not like 'ENTREGA_TERMINAL_%' then raise exception 'AUTOBUS-CIUDAD: rechazo inesperado «%»', v_msg; end if;
    end;
  end loop;
  -- las funciones quedaron parchadas
  if position('not (v_doc and v_local),   -- AUTOBÚS SOLO CIUDAD' in pg_get_functiondef('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure)) = 0
     or (select count(*) from regexp_matches(pg_get_functiondef('public.entrega_opciones(text,numeric,text,timestamptz)'::regprocedure), 'AUTOBÚS SOLO CIUDAD \(4 dic', 'g')) <> 3 then
    raise exception 'AUTOBUS-CIUDAD: entrega_opciones no quedó'; end if;
  if position('_entrega_destino_terminal' in pg_get_functiondef('public.crear_pedido_con_entrega(uuid,text,uuid,jsonb,jsonb,boolean,uuid,jsonb,jsonb)'::regprocedure)) = 0
     or position('_entrega_destino_terminal' in pg_get_functiondef('public.venta_pos_a_envio(uuid,jsonb,jsonb,text)'::regprocedure)) = 0
     or position('_entrega_destino_terminal' in pg_get_functiondef('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure)) = 0
     or position('_entrega_destino_terminal' in pg_get_functiondef('public.cc_checkout_revisar(uuid,uuid,jsonb,jsonb)'::regprocedure)) = 0 then
    raise exception 'AUTOBUS-CIUDAD: alguna puerta de entrega no quedó parchada'; end if;
  -- permisos
  if has_function_privilege('authenticated', 'public._entrega_destino_terminal(jsonb,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.entrega_ciudades_terminal(text)', 'execute')
     or has_function_privilege('anon', 'public.entrega_ciudades_terminal(text)', 'execute')
     or has_function_privilege('anon', 'public.cliente_entrega_preferida_guardar_destino(uuid,text,jsonb)', 'execute') then
    raise exception 'AUTOBUS-CIUDAD: permisos inesperados'; end if;
  -- sin sesión no hay sugerencias
  begin
    perform public.entrega_ciudades_terminal(null);
    raise exception 'AUTOBUS-CIUDAD: sin sesión no debió responder';
  exception when insufficient_privilege then null;
  end;
end $t$;
