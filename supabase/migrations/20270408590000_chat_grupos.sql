-- GRUPOS DEL EQUIPO «como WhatsApp» (3 dic 2026, Alberto: «queremos empezar a usarlo como si fuera whats; tenemos grupos
-- en whats»; David: opción 2). Hasta hoy el chat del equipo solo tenía directos y grupos POR ÁREA (los ve quien tiene ese
-- puesto). Ahora además hay grupos con nombre y personas elegidas: area = 'miembros' y SOLO los integrantes (member_ids)
-- los ven, reciben sus avisos y pueden escribir; ni Dirección los ve si no está dentro (como un grupo de WhatsApp).
-- Cualquier integrante puede renombrar y agregar o sacar personas; cada quien puede salirse; Dirección puede eliminarlo.
-- Solo funciones (sin ALTER de tablas): las altas y cambios van por RPC SECURITY DEFINER; la tabla no se abre.

create or replace function public.can_access_conversation(cid uuid)
returns boolean language sql stable security definer set search_path to 'public' as $function$
  SELECT public.auth_role() <> 'doctor' AND EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = cid AND (
      (c.kind = 'dm' AND auth.uid() = ANY (c.member_ids))
      OR (c.kind = 'group' AND c.area = 'miembros' AND auth.uid() = ANY (c.member_ids))   -- grupo con personas elegidas
      OR (c.kind = 'group' AND c.area IS DISTINCT FROM 'miembros' AND (
        public.auth_role() = 'admin'                                  -- Dirección ve todos los grupos por área
        OR c.area IS NULL                                             -- 'Todos'
        OR public.auth_role() = c.area                                -- grupo de tu área
        OR (c.area = 'warehouse' AND public.auth_role() = 'packing')  -- empaque ⊂ almacén
        OR (c.area = 'admin' AND public.auth_role() = ANY (ARRAY['billing','comm']))
      ))
    )
  );
$function$;

create or replace function public._equipo_destinatarios(p_conv uuid, p_excluir uuid)
returns uuid[] language sql stable security definer set search_path to 'public' as $function$
  select coalesce(array_agg(p.id), '{}')
    from public.conversations c
    join public.profiles p on p.active and p.role_id <> 'doctor' and p.id is distinct from p_excluir
   where c.id = p_conv and (
     (c.kind = 'dm' and p.id = any (c.member_ids))
     or (c.kind = 'group' and c.area = 'miembros' and p.id = any (c.member_ids))
     or (c.kind = 'group' and c.area is distinct from 'miembros' and (
       p.role_id = 'admin' or c.area is null or p.role_id = c.area
       or (c.area = 'warehouse' and p.role_id = 'packing')
       or (c.area = 'admin' and p.role_id = any (array['billing', 'comm'])))));
$function$;

-- Solo personas activas del equipo (sin doctores), sin repetir.
create or replace function public._chat_grupo_limpiar(p_ids uuid[])
returns uuid[] language sql stable security definer set search_path to 'public' as $function$
  select coalesce(array_agg(distinct p.id), '{}')
    from public.profiles p
   where p.id = any (coalesce(p_ids, '{}')) and p.active and p.role_id <> 'doctor';
$function$;

create or replace function public._chat_grupo_titulo(p_titulo text)
returns text language plpgsql immutable as $function$
declare t text := btrim(regexp_replace(coalesce(p_titulo, ''), '\s+', ' ', 'g'));
begin
  if t = '' then raise exception 'GRUPO_SIN_NOMBRE: ponle nombre al grupo' using errcode = 'check_violation'; end if;
  return left(t, 60);
end;
$function$;

create or replace function public.chat_grupo_crear(p_titulo text, p_miembros uuid[])
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); v_id uuid := gen_random_uuid(); v_miembros uuid[];
begin
  if v_me is null or coalesce(public.auth_role(), 'doctor') = 'doctor' then raise exception 'No autorizado' using errcode = 'insufficient_privilege'; end if;
  v_miembros := public._chat_grupo_limpiar(array_append(coalesce(p_miembros, '{}'), v_me));
  if not (v_me = any (v_miembros)) then raise exception 'No autorizado' using errcode = 'insufficient_privilege'; end if;
  if cardinality(v_miembros) < 2 then raise exception 'GRUPO_SIN_PERSONAS: elige al menos a una persona del equipo' using errcode = 'check_violation'; end if;
  insert into public.conversations (id, kind, title, area, member_ids)
  values (v_id, 'group', public._chat_grupo_titulo(p_titulo), 'miembros', v_miembros);
  return v_id;
end;
$function$;

create or replace function public.chat_grupo_editar(p_conv uuid, p_titulo text default null, p_agregar uuid[] default '{}', p_quitar uuid[] default '{}')
returns uuid[] language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); c public.conversations; v_nuevos uuid[]; v_miembros uuid[];
begin
  select * into c from public.conversations where id = p_conv for update;
  if not found or c.kind <> 'group' or c.area is distinct from 'miembros' then raise exception 'GRUPO_NO_ENCONTRADO' using errcode = 'no_data_found'; end if;
  if v_me is null or not (v_me = any (c.member_ids)) or coalesce(public.auth_role(), 'doctor') = 'doctor' then
    raise exception 'No autorizado: solo los integrantes cambian el grupo' using errcode = 'insufficient_privilege'; end if;
  if v_me = any (coalesce(p_quitar, '{}')) then raise exception 'Para salirte usa «Salir del grupo»' using errcode = 'check_violation'; end if;
  v_nuevos := public._chat_grupo_limpiar(coalesce(p_agregar, '{}'));
  select coalesce(array_agg(distinct x), '{}') into v_miembros
    from unnest(c.member_ids || v_nuevos) x
   where not (x = any (coalesce(p_quitar, '{}')));
  if cardinality(v_miembros) < 2 then raise exception 'GRUPO_SIN_PERSONAS: el grupo necesita al menos a otra persona' using errcode = 'check_violation'; end if;
  update public.conversations
     set member_ids = v_miembros,
         title = case when p_titulo is null then title else public._chat_grupo_titulo(p_titulo) end
   where id = p_conv;
  return v_miembros;
end;
$function$;

create or replace function public.chat_grupo_salir(p_conv uuid)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_me uuid := auth.uid(); c public.conversations; v_resto uuid[];
begin
  select * into c from public.conversations where id = p_conv for update;
  if not found or c.kind <> 'group' or c.area is distinct from 'miembros' then raise exception 'GRUPO_NO_ENCONTRADO' using errcode = 'no_data_found'; end if;
  if v_me is null or not (v_me = any (c.member_ids)) then raise exception 'No estás en este grupo' using errcode = 'insufficient_privilege'; end if;
  v_resto := array_remove(c.member_ids, v_me);
  if cardinality(v_resto) = 0 then delete from public.conversations where id = p_conv;   -- el último en salir lo cierra
  else update public.conversations set member_ids = v_resto where id = p_conv; end if;
end;
$function$;

revoke all on function public._chat_grupo_limpiar(uuid[]) from public, anon, authenticated;
revoke all on function public.chat_grupo_crear(text, uuid[]) from public, anon;
revoke all on function public.chat_grupo_editar(uuid, text, uuid[], uuid[]) from public, anon;
revoke all on function public.chat_grupo_salir(uuid) from public, anon;
grant execute on function public.chat_grupo_crear(text, uuid[]) to authenticated, service_role;
grant execute on function public.chat_grupo_editar(uuid, text, uuid[], uuid[]) to authenticated, service_role;
grant execute on function public.chat_grupo_salir(uuid) to authenticated, service_role;
