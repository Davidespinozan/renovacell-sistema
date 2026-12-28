-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- RECETA DEL EMPAQUE · lo que lleva adentro cada hielera (28 dic 2026, David: «¿pues tú qué recomiendas más pro?»)
--
--   Lo más pro no es pedir más datos, es pedir los mínimos y reconciliar con el conteo. Capturar cuántos geles van en
--   cada pedido es más exacto en el papel, pero con ~400 guías al mes se termina dejando vacío y el dato sale PEOR que
--   una buena estimación. Así lo resuelve cualquier operación seria: cada empaque tiene su receta (una hielera lleva
--   normalmente N geles de tal gramaje), al elegirlo se descuenta la receta completa sin teclear nada, y el conteo
--   físico es la verdad que corrige la diferencia.
--
--   Quien empaca no pierde el control fino: los geles le salen PRELLENADOS con la receta y solo corrige si ese pedido
--   llevó otra cosa. Cero captura cuando es lo normal, exactitud cuando no lo es.
--
--   · empaque_receta            qué insumos lleva un empaque, además de sí mismo (la hielera ya va por empaques.insumo_id)
--   · empaques_lista()          ahora entrega la receta, para prellenar al elegir el empaque
--   · empaque_receta_guardar()  Dirección o Almacén definen la receta de un empaque
--   · insumo_consumo_pedido()   si no le pasan geles, aplica la receta del empaque
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regclass('public.empaque_receta') is not null then raise exception 'RECETA: ya aplicada'; end if;
  if to_regclass('public.insumos') is null or to_regclass('public.empaques') is null then raise exception 'RECETA: faltan insumos o empaques'; end if;
end $pre$;

create table public.empaque_receta (
  empaque_id uuid not null references public.empaques(id) on delete cascade,
  insumo_id  uuid not null references public.insumos(id),
  cantidad   numeric not null check (cantidad > 0 and cantidad <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  primary key (empaque_id, insumo_id)
);
comment on table public.empaque_receta is 'Lo que lleva adentro cada empaque (geles, etc.) para descontarlo sin capturarlo en cada pedido.';
alter table public.empaque_receta enable row level security;
revoke all on public.empaque_receta from public, anon, authenticated;

-- La lista que lee Empaque al hacer la guía, ahora con la receta de cada empaque.
create or replace function public.empaques_lista(p_todos boolean default false) returns jsonb
  language sql stable security definer set search_path = public as
$$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'tipo', e.tipo, 'largo_cm', e.largo_cm, 'ancho_cm', e.ancho_cm, 'alto_cm', e.alto_cm,
                                               'peso_kg', e.peso_kg, 'nota', e.nota, 'frecuente', e.frecuente, 'activo', e.activo, 'orden', e.orden,
                                               'receta', coalesce((select jsonb_object_agg(r.insumo_id::text, r.cantidad)
                                                                     from public.empaque_receta r join public.insumos i on i.id = r.insumo_id
                                                                    where r.empaque_id = e.id and i.activo and i.control = 'pieza'), '{}'::jsonb))
                            order by e.activo desc, e.frecuente desc, e.orden, lower(e.nombre)), '[]'::jsonb)
    from public.empaques e
   where auth.uid() is not null and public.auth_role() in ('admin', 'warehouse', 'packing', 'pos', 'billing', 'comm')
     and (e.activo or coalesce(p_todos, false))
$$;

-- Definir la receta de un empaque. p_lineas: {"<insumo_id>": cantidad}. Una cantidad en 0 o ausente quita el renglón.
create function public.empaque_receta_guardar(p_empaque uuid, p_lineas jsonb) returns jsonb
  language plpgsql security definer set search_path = public as
$$
declare v_rol text := public.auth_role(); k text; v numeric; v_n int := 0;
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse') then
    raise exception 'NO_AUTORIZADO: la receta del empaque la definen Dirección o Almacén' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.empaques where id = p_empaque) then raise exception 'EMPAQUE_INEXISTENTE' using errcode = 'check_violation'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'object' then raise exception 'RECETA_INVALIDA' using errcode = 'check_violation'; end if;
  delete from public.empaque_receta where empaque_id = p_empaque;
  for k, v in select key, (value #>> '{}')::numeric from jsonb_each(p_lineas) loop
    if v is not null and v > 0 then
      if not exists (select 1 from public.insumos where id = k::uuid and control = 'pieza') then
        raise exception 'INSUMO_NO_SE_CUENTA: en la receta solo van insumos que se cuentan por pieza' using errcode = 'check_violation';
      end if;
      insert into public.empaque_receta (empaque_id, insumo_id, cantidad, updated_by) values (p_empaque, k::uuid, v, auth.uid());
      v_n := v_n + 1;
    end if;
  end loop;
  perform public.log_audit('Receta de empaque', (select nombre from public.empaques where id = p_empaque), v_n::text || ' renglones',
                           case when v_rol = 'admin' then 'Dirección' else 'Almacén' end);
  return jsonb_build_object('empaque_id', p_empaque, 'renglones', v_n);
end;
$$;

-- El consumo: si quien empaca no capturó geles, se aplica la receta del empaque (que para eso está).
create or replace function public.insumo_consumo_pedido(p_order uuid, p_empaque uuid default null, p_geles jsonb default '{}'::jsonb)
  returns jsonb language plpgsql security definer set search_path = public as
$$
declare v_rol text := public.auth_role(); v_insumo uuid; k text; v numeric; i public.insumos%rowtype; v_hecho jsonb := '[]'::jsonb; v_usa jsonb;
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

  -- lo que va adentro: lo capturado, y si no se capturó nada, la receta del empaque
  v_usa := case when p_geles is not null and jsonb_typeof(p_geles) = 'object' and p_geles <> '{}'::jsonb then p_geles
                when p_empaque is not null then coalesce((select jsonb_object_agg(r.insumo_id::text, r.cantidad)
                                                            from public.empaque_receta r where r.empaque_id = p_empaque), '{}'::jsonb)
                else '{}'::jsonb end;
  if jsonb_typeof(v_usa) = 'object' then
    for k, v in select key, (value #>> '{}')::numeric from jsonb_each(v_usa) loop
      if v is not null and v > 0 and v <= 1000 then
        select * into i from public.insumos where id = k::uuid and control = 'pieza';
        if found then v_hecho := v_hecho || public._insumo_salida_pedido(i.id, v, p_order); end if;
      end if;
    end loop;
  end if;
  return jsonb_build_object('descontado', v_hecho);
end;
$$;

alter function public.empaques_lista(boolean) owner to postgres;
alter function public.empaque_receta_guardar(uuid, jsonb) owner to postgres;
alter function public.insumo_consumo_pedido(uuid, uuid, jsonb) owner to postgres;
revoke all on function public.empaque_receta_guardar(uuid, jsonb) from public, anon;
grant execute on function public.empaque_receta_guardar(uuid, jsonb) to authenticated;

do $post$ begin
  if has_table_privilege('authenticated', 'public.empaque_receta', 'select') then raise exception 'RECETA: permisos inesperados'; end if;
  if position('receta' in pg_get_functiondef(to_regprocedure('public.empaques_lista(boolean)'))) = 0 then raise exception 'RECETA: empaques_lista no la entrega'; end if;
end $post$;
