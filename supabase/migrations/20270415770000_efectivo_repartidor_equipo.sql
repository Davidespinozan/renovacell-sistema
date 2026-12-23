-- EFECTIVO DEL REPARTIDOR DEL EQUIPO (22 dic 2026, Claudia: «hoy fue a entregar Alberto, entrega local, le pagaron en
-- efectivo y a él no le marcaba el $$, el sistema no indicó nada; en otra ocasión pasó lo mismo con Roberto»).
-- Causa: «Efectivo que traes» y la lista «Efectivo de choferes» solo veían role_id = 'driver'. El cobro al entregar de
-- Almacén/Ventas (Lo llevo yo) se registraba bien, pero contaba directo en la caja del día como si ya estuviera en la
-- oficina, y nadie veía que el repartidor lo traía.
-- Ahora ese efectivo sigue el modelo del chofer: lo trae el repartidor hasta que Dirección/Facturación lo RECIBE (corte de
-- alcance 'ruta' por persona); la caja del día lo suma cuando se recibe. Solo desde el 22 dic (lo anterior ya se entregó).
alter table public.cash_closings drop constraint ck_cierre_alcance;
alter table public.cash_closings add constraint ck_cierre_alcance check (alcance = any (array['dia', 'cajero', 'ruta']));
alter table public.cash_closings drop constraint ck_cierre_cajero;
alter table public.cash_closings add constraint ck_cierre_cajero check ((alcance in ('cajero', 'ruta')) = (cajero is not null));

create or replace function public._ruta_desde_corte() returns timestamptz language sql immutable as $$ select timestamptz '2026-12-22 00:00:00-07' $$;

-- ¿Es efectivo cobrado al entregar por alguien del equipo (no chofer) y aún sujeto al modelo «lo trae el repartidor»?
create or replace function public._es_efectivo_ruta_equipo(p_method text, p_actor_role text, p_notes text, p_at timestamptz)
returns boolean language sql immutable as $$
  select p_method = 'efectivo' and p_actor_role is distinct from 'driver' and coalesce(p_notes, '') like 'Cobro al entregar%'
     and p_at >= public._ruta_desde_corte()
$$;

create or replace function public._ruta_desde(p_cajero uuid) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare v_cola public.cash_closings; v_anulado public.cash_closings;
begin
  v_cola := public._w2_corte_cola('ruta', p_cajero);
  if v_cola.id is null then return public._ruta_desde_corte(); end if;
  if v_cola.voids_closing_id is not null then
    select * into v_anulado from public.cash_closings where id = v_cola.voids_closing_id;
    return v_anulado.corte_desde;
  end if;
  return v_cola.corte_hasta;
end $$;

create or replace function public._ruta_efectivo(p_desde timestamptz, p_hasta timestamptz, p_cajero uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case when e.direction = 'in' then e.amount else -e.amount end), 0)
    from public.payment_entries e
   where e.recorded_by = p_cajero and e.created_at > p_desde and e.created_at <= p_hasta
     and public._es_efectivo_ruta_equipo(e.method, e.actor_role, e.notes, e.created_at)
$$;

-- Tramo de la caja: el efectivo de ruta del equipo NO cuenta hasta que se recibe (corte 'ruta').
create or replace function public._w2_efectivo_tramo(p_desde timestamptz, p_hasta timestamptz, p_alcance text, p_cajero uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((
    select sum(case when e.direction = 'in' then e.amount else -e.amount end)
      from public.payment_entries e
     where e.method = 'efectivo'
       and e.created_at >  p_desde
       and e.created_at <= p_hasta
       and not public._es_efectivo_ruta_equipo(e.method, e.actor_role, e.notes, e.created_at)   -- 22 dic 2026
       and (case when p_alcance = 'dia' then e.actor_role is distinct from 'driver'          -- BLOQUE1
                 else e.recorded_by is not distinct from p_cajero end)), 0)
  + case when p_alcance = 'dia' then coalesce((
    select sum(c.contado)
      from public.cash_closings c
      left join public.profiles pr on pr.id = c.cajero
     where ((c.alcance = 'cajero' and pr.role_id = 'driver') or c.alcance = 'ruta')
       and c.voids_closing_id is null
       and c.corte_hasta >  p_desde
       and c.corte_hasta <= p_hasta
       and not exists (select 1 from public.cash_closings v where v.voids_closing_id = c.id)), 0)
    else 0 end
$$;

create or replace function public.efectivo_choferes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.auth_role() = any (array['admin','billing'])) then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'nombre') from (
      select jsonb_build_object('driver_id', p.id, 'nombre', coalesce(nullif(btrim(p.full_name), ''), p.email),
               'pendiente', public._w2_efectivo_tramo(d.desde, clock_timestamp(), 'cajero', p.id),
               'cobros', (select count(*) from public.payment_entries e where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = p.id and e.created_at > d.desde),
               'desde', d.desde,
               'detalle', coalesce((select jsonb_agg(jsonb_build_object('folio', coalesce(o.external_ref, ''), 'cliente', coalesce((select nullif(btrim(cu.full_name), '') from public.customers cu where cu.id = o.customer_id), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = o.doctor_id), ''), 'monto', e.amount, 'at', e.created_at) order by e.created_at)
                                      from public.payment_entries e left join public.orders o on o.id = e.order_id
                                     where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = p.id and e.created_at > d.desde), '[]'::jsonb)) as x
        from public.profiles p
        cross join lateral (select public._w2_corte_desde(public.hoy_local(), 'cajero', p.id) as desde) d
       where p.role_id = 'driver' and p.active and not coalesce(p.interna, false)
      union all
      -- 22 dic 2026 · repartidor del equipo (Almacén, Ventas, Dirección) que cobró en efectivo al entregar
      select jsonb_build_object('driver_id', p.id, 'nombre', coalesce(nullif(btrim(p.full_name), ''), p.email),
               'pendiente', public._ruta_efectivo(d.desde, clock_timestamp(), p.id),
               'cobros', (select count(*) from public.payment_entries e where e.recorded_by = p.id and e.direction = 'in' and e.created_at > d.desde and public._es_efectivo_ruta_equipo(e.method, e.actor_role, e.notes, e.created_at)),
               'desde', d.desde, 'equipo', true,
               'detalle', coalesce((select jsonb_agg(jsonb_build_object('folio', coalesce(o.external_ref, ''), 'cliente', coalesce((select nullif(btrim(cu.full_name), '') from public.customers cu where cu.id = o.customer_id), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = o.doctor_id), ''), 'monto', e.amount, 'at', e.created_at) order by e.created_at)
                                      from public.payment_entries e left join public.orders o on o.id = e.order_id
                                     where e.recorded_by = p.id and e.direction = 'in' and e.created_at > d.desde and public._es_efectivo_ruta_equipo(e.method, e.actor_role, e.notes, e.created_at)), '[]'::jsonb))
        from public.profiles p
        cross join lateral (select public._ruta_desde(p.id) as desde) d
       where p.role_id <> 'driver' and p.active
         and public._ruta_efectivo(d.desde, clock_timestamp(), p.id) <> 0) s), '[]'::jsonb);
end $$;

create or replace function public.mi_efectivo_chofer() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_desde timestamptz; v_ult public.cash_closings; v_alc text;
begin
  if v_uid is null or public.auth_role() is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  v_alc := case when public.auth_role() = 'driver' then 'cajero' else 'ruta' end;   -- 22 dic 2026 · repartidor del equipo
  v_desde := case when v_alc = 'cajero' then public._w2_corte_desde(public.hoy_local(), 'cajero', v_uid) else public._ruta_desde(v_uid) end;
  v_ult := public._w2_corte_cola(v_alc, v_uid);
  return jsonb_build_object(
    'pendiente', case when v_alc = 'cajero' then public._w2_efectivo_tramo(v_desde, clock_timestamp(), 'cajero', v_uid) else public._ruta_efectivo(v_desde, clock_timestamp(), v_uid) end,
    'desde', v_desde,
    'ultima_entrega', case when v_ult.id is not null and v_ult.voids_closing_id is null then jsonb_build_object('at', v_ult.corte_hasta, 'contado', v_ult.contado) end,
    'cobros', coalesce((select jsonb_agg(jsonb_build_object('folio', coalesce(o.external_ref, ''), 'cliente', coalesce((select nullif(btrim(cu.full_name), '') from public.customers cu where cu.id = o.customer_id), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = o.doctor_id), ''), 'monto', e.amount, 'at', e.created_at) order by e.created_at)
                          from public.payment_entries e left join public.orders o on o.id = e.order_id
                         where e.method = 'efectivo' and e.direction = 'in' and e.recorded_by = v_uid and e.created_at > v_desde
                           and (v_alc = 'cajero' or public._es_efectivo_ruta_equipo(e.method, e.actor_role, e.notes, e.created_at))), '[]'::jsonb));
end $$;

create or replace function public.recibir_efectivo_chofer(p_op_id uuid, p_driver uuid, p_contado numeric, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_res jsonb; v_nombre text; v_rol text; v_req jsonb; v_prev jsonb; v_cola public.cash_closings;
        v_desde timestamptz; v_hasta timestamptz; v_esp numeric; v_dif numeric; v_id uuid := gen_random_uuid();
begin
  if not (public.auth_role() = any (array['admin','billing'])) then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación reciben el efectivo' using errcode = 'insufficient_privilege'; end if;
  select coalesce(nullif(btrim(full_name), ''), email), role_id into v_nombre, v_rol from public.profiles where id = p_driver;
  if v_nombre is null then raise exception 'CHOFER_INEXISTENTE: no se encontró a esa persona' using errcode = 'check_violation'; end if;
  if v_rol = 'driver' then
    v_res := public.registrar_corte_caja(p_op_id, public.hoy_local(), 'cajero', 0, p_contado, p_motivo, p_driver);
  else
    -- 22 dic 2026 · repartidor del equipo: corte 'ruta' de SU cobro al entregar
    v_req := jsonb_build_object('alcance', 'ruta', 'cajero', p_driver, 'contado', p_contado, 'motivo', p_motivo);
    v_prev := public._w2_op_begin(p_op_id, 'corte_caja', v_req);
    if v_prev is not null then return v_prev; end if;
    if p_contado is null or p_contado < 0 then raise exception 'MONTO_INVALIDO'; end if;
    perform pg_advisory_xact_lock(hashtext('w2_corte:ruta:' || p_driver::text));
    v_hasta := clock_timestamp();
    v_cola := public._w2_corte_cola('ruta', p_driver);
    v_desde := public._ruta_desde(p_driver);
    if v_desde >= v_hasta then raise exception 'TRAMO_VACIO: ya se recibió todo' using errcode = 'check_violation'; end if;
    v_esp := public._ruta_efectivo(v_desde, v_hasta, p_driver);
    v_dif := p_contado - v_esp;
    if abs(v_dif) > 0 and nullif(btrim(p_motivo), '') is null then
      raise exception 'MOTIVO_REQUERIDO: hay una diferencia de %; explica por qué', v_dif;
    end if;
    perform public._w2_trusted(true);
    insert into public.cash_closings (id, fecha, alcance, esperado, fondo, contado, diferencia, motivo, usuario, created_by, op_id, cajero, corte_desde, corte_hasta, prev_closing_id)
    values (v_id, public.hoy_local(), 'ruta', v_esp, 0, p_contado, v_dif, nullif(btrim(p_motivo), ''), coalesce(public.auth_role(), ''), auth.uid(), p_op_id, p_driver, v_desde, v_hasta, v_cola.id);
    perform public._w2_trusted(false);
    v_res := public._w2_op_finish(p_op_id, 'corte_caja', v_req, jsonb_build_object('status', 'applied', 'closing_id', v_id, 'esperado', v_esp, 'contado', p_contado, 'diferencia', v_dif, 'desde', v_desde, 'hasta', v_hasta));
  end if;
  if v_res->>'status' = 'applied' then
    perform public._cc_notificar('efectivo_chofer', null, array[p_driver], null,
      format('La oficina recibió tu efectivo: %s.', to_char(p_contado, 'FM$999,999,990.00')), 'driver_home',
      'efectivo_recibido:' || (v_res->>'closing_id'));
  end if;
  return v_res;
end $$;
