-- ============================================================================
-- REPARTIDOR: CUALQUIERA DEL EQUIPO (8 dic 2026, David/Alberto: «cualquiera del equipo debería tener las capacidades de
-- repartidor, incluso Claudia; cuando se saturan, cualquiera puede llevar»; Alberto: «si ella lo va a llevar, que salga
-- como chofer: ella también tiene que marcar entregado con evidencia, y si le pagan, darle el dinero a Claudia»).
--
-- · Capacidad nueva `repartidor` (profiles.meta.capabilities). Se prende a todo el equipo activo (no internas);
--   Dirección la puede quitar por persona en Equipo.
-- · Quien la tenga puede quedar asignado como chofer de un envío y, SOLO en los envíos donde él es el chofer
--   (driver_id = él), hace lo mismo que el chofer: confirmar carga, reportar incidencia, marcar entregado con evidencia,
--   registrar el cobro al entregar y la ubicación de la entrega. Ve el pedido de esa entrega (y nada más).
-- · El efectivo que cobre un repartidor que no es chofer entra a la caja del día (la recibe Dirección en su corte),
--   como cualquier cobro en efectivo de oficina; el «efectivo del chofer» sigue siendo solo de los choferes.
--
-- Parches en sitio (abortan si el ancla no está exactamente una vez). Rollback: volver a aplicar las definiciones
-- anteriores (pg_get_functiondef de hoy) y `drop function _es_repartidor, repartidores`.
-- ============================================================================

create or replace function public._es_repartidor(p_uid uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles p
                  where p.id = p_uid and p.active and not coalesce(p.interna, false)
                    and (p.role_id = 'driver' or (p.role_id in ('admin', 'warehouse', 'packing', 'pos', 'billing')
                                                   and coalesce(p.meta -> 'capabilities', '[]'::jsonb) ? 'repartidor')))
$$;
revoke all on function public._es_repartidor(uuid) from public, anon;
grant execute on function public._es_repartidor(uuid) to authenticated;

-- Lista para elegir chofer (Almacén/Dirección/Ventas no ven todos los perfiles por RLS).
create or replace function public.repartidores() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'warehouse', 'packing', 'pos', 'billing', 'driver') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', coalesce(nullif(btrim(p.full_name), ''), p.email),
                                                      'email', p.email, 'rol', p.role_id)
                                    order by (p.role_id <> 'driver'), coalesce(nullif(btrim(p.full_name), ''), p.email))
                     from public.profiles p where public._es_repartidor(p.id)), '[]'::jsonb);
end $$;
revoke all on function public.repartidores() from public, anon;
grant execute on function public.repartidores() to authenticated;

-- Capacidad prendida a todo el equipo activo (migración de confianza: profiles_guard la deja pasar con app.trusted).
select set_config('app.trusted', 'on', true);
update public.profiles p
   set meta = jsonb_set(coalesce(p.meta, '{}'::jsonb), '{capabilities}', coalesce(p.meta -> 'capabilities', '[]'::jsonb) || '["repartidor"]'::jsonb)
 where p.active and not coalesce(p.interna, false) and p.role_id in ('admin', 'warehouse', 'packing', 'pos', 'billing')
   and not (coalesce(p.meta -> 'capabilities', '[]'::jsonb) ? 'repartidor');
select set_config('app.trusted', '', true);

create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.registrar_cobro_entrega(uuid,uuid,text,numeric,text,text,text)'::regprocedure,
  'if public.auth_role() <> ''driver'' then raise exception ''NO_AUTORIZADO: solo el chofer registra el cobro al entregar''',
  'if not public._es_repartidor(auth.uid()) then raise exception ''NO_AUTORIZADO: solo quien lleva la entrega registra el cobro al entregar''');

select pg_temp._parchar('public.confirmar_entrega(uuid,text,text)'::regprocedure,
  'if not (v_staff or (v_rol = ''driver'' and coalesce(s.driver_id = v_uid, false))) then',
  'if not (v_staff or (public._es_repartidor(v_uid) and coalesce(s.driver_id = v_uid, false))) then');

select pg_temp._parchar('public.entrega_autobus_en_central(uuid,text)'::regprocedure,
  'if not (v_staff or (v_rol = ''driver'' and coalesce(s.driver_id = v_uid, false))) then',
  'if not (v_staff or (public._es_repartidor(v_uid) and coalesce(s.driver_id = v_uid, false))) then');

select pg_temp._parchar('public.entrega_sin_ubicacion(uuid,text)'::regprocedure,
  'if public.auth_role() <> ''driver'' then raise exception ''NO_AUTORIZADO: solo el chofer''',
  'if not public._es_repartidor(auth.uid()) then raise exception ''NO_AUTORIZADO: solo el chofer''');

do $$
declare v_sig regprocedure;
begin
  select p.oid::regprocedure into v_sig from pg_proc p where p.proname = 'chofer_ubicacion_registrar' and p.pronamespace = 'public'::regnamespace;
  perform pg_temp._parchar(v_sig,
    'if public.auth_role() <> ''driver'' then raise exception ''NO_AUTORIZADO: solo el chofer''',
    'if not public._es_repartidor(auth.uid()) then raise exception ''NO_AUTORIZADO: solo el chofer''');
end $$;

select pg_temp._parchar('public.shipments_guard()'::regprocedure,
  'IF r = ''driver'' AND OLD.driver_id = auth.uid() THEN',
  'IF OLD.driver_id = auth.uid() AND public._es_repartidor(auth.uid()) THEN');

select pg_temp._parchar('public.envio_cambiar_chofer(uuid,uuid)'::regprocedure,
  'from public.profiles where id = p_driver and role_id = ''driver'' and active;',
  'from public.profiles where id = p_driver and public._es_repartidor(id);');

-- Ver el pedido de la entrega que le toca (solo esa).
do $$
declare q text;
begin
  select pg_get_expr(polqual, polrelid) into q from pg_policy where polrelid = 'public.orders'::regclass and polname = 'orders_select_scoped';
  if q is null then raise exception 'orders_select_scoped no existe'; end if;
  if position('is_order_driver' in q) = 0 then
    execute format('alter policy orders_select_scoped on public.orders using ((%s) or public.is_order_driver(id))', q);
  end if;
  select pg_get_expr(polqual, polrelid) into q from pg_policy where polrelid = 'public.order_items'::regclass and polname = 'order_items_select_scoped';
  if q is null then raise exception 'order_items_select_scoped no existe'; end if;
  if position('((auth_role() = ''driver''::text) AND is_order_driver(order_id))' in q) > 0 then
    execute format('alter policy order_items_select_scoped on public.order_items using (%s)',
      replace(q, '((auth_role() = ''driver''::text) AND is_order_driver(order_id))', 'is_order_driver(order_id)'));
  else
    execute format('alter policy order_items_select_scoped on public.order_items using ((%s) or public.is_order_driver(order_id))', q);
  end if;
end $$;
