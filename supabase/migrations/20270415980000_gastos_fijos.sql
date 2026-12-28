-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- GASTOS FIJOS DEL MES · para que la utilidad deje de estar inflada (28 dic 2026)
--
--   El dato que lo justifica: en toda la historia de producción hay 6 gastos, $8,244.35, y los 6 son gasolina. No hay un
--   solo gasto de renta, nómina, luz, internet, contador, comisiones pagadas ni impuestos. No es que falte herramienta
--   —la captura es completa desde el 28 nov— es que nada le recuerda a Dirección que falta la renta de diciembre, y la
--   pantalla se ve igual de sana con 4 gastos que con 40.
--
--   · gastos_fijos             lo que se paga todos los meses (concepto, categoría, cuánto suele ser, qué día).
--   · expenses.gasto_fijo_id   qué gasto fijo cubrió ese gasto, para saber cuáles del mes ya están.
--   · gastos_fijos_lista()     cada fijo con lo capturado en el mes que se pida y si falta.
--   · gasto_fijo_guardar()     alta/edición/baja (solo Dirección).
--   El monto es lo que SUELE ser, no un cargo automático: nada se asienta sin que Dirección lo registre. Un gasto fijo
--   no genera movimientos por sí mismo; solo recuerda y prellena.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regclass('public.gastos_fijos') is not null then raise exception 'FIJOS: ya aplicada'; end if;
  if to_regclass('public.expenses') is null then raise exception 'FIJOS: falta expenses'; end if;
end $pre$;

create table public.gastos_fijos (
  id         uuid primary key default gen_random_uuid(),
  concepto   text not null check (length(btrim(concepto)) between 2 and 120),
  categoria  text not null default 'Otros',
  monto      numeric check (monto is null or (monto >= 0 and monto <= 10000000)),   -- lo que suele ser (puede variar)
  dia        smallint check (dia is null or (dia between 1 and 31)),                -- qué día del mes se paga
  nota       text check (nota is null or length(nota) <= 200),
  activo     boolean not null default true,
  orden      smallint not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);
create unique index uq_gastos_fijos_concepto on public.gastos_fijos (lower(btrim(concepto)));
comment on table public.gastos_fijos is 'Gastos fijos del mes (28 dic 2026): recuerdan y prellenan; no asientan nada solos.';
alter table public.gastos_fijos enable row level security;
revoke all on public.gastos_fijos from public, anon, authenticated;

alter table public.expenses add column if not exists gasto_fijo_id uuid references public.gastos_fijos(id);
create index if not exists ix_expenses_gasto_fijo on public.expenses (gasto_fijo_id) where gasto_fijo_id is not null;
comment on column public.expenses.gasto_fijo_id is 'Qué gasto fijo del mes cubrió este gasto.';

-- Cada fijo con lo que se lleva capturado en el mes de p_mes y si todavía falta.
create function public.gastos_fijos_lista(p_mes date default null) returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
declare v_desde date; v_hasta date;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  v_desde := date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Mazatlan')::date))::date;
  v_hasta := (v_desde + interval '1 month' - interval '1 day')::date;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', f.id, 'concepto', f.concepto, 'categoria', f.categoria, 'monto', f.monto, 'dia', f.dia,
             'nota', f.nota, 'activo', f.activo, 'orden', f.orden,
             'capturado', coalesce(g.total, 0), 'veces', coalesce(g.veces, 0), 'falta', coalesce(g.veces, 0) = 0)
           order by f.orden, f.dia nulls last, lower(f.concepto))
      from public.gastos_fijos f
      left join lateral (
        select sum(e.monto) total, count(*) veces from public.expenses e
         where e.gasto_fijo_id = f.id and e.cancelado_at is null and e.fecha between v_desde and v_hasta
      ) g on true
     where f.activo), '[]'::jsonb);
end;
$$;

-- Alta, edición y baja. Solo Dirección: es la que lleva los gastos (decisión del 28 dic 2026).
create function public.gasto_fijo_guardar(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as
$$
declare v_id uuid; r public.gastos_fijos%rowtype;
begin
  if auth.uid() is null or public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: los gastos fijos los lleva Dirección' using errcode = 'insufficient_privilege';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then raise exception 'FIJO_INVALIDO' using errcode = 'check_violation'; end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  if v_id is null then
    insert into public.gastos_fijos (concepto, categoria, monto, dia, nota, activo, orden, updated_by)
    values (btrim(p ->> 'concepto'), coalesce(nullif(p ->> 'categoria', ''), 'Otros'), nullif(p ->> 'monto', '')::numeric,
            nullif(p ->> 'dia', '')::smallint, nullif(btrim(coalesce(p ->> 'nota', '')), ''),
            coalesce((p ->> 'activo')::boolean, true), coalesce((p ->> 'orden')::smallint, 100), auth.uid())
    returning * into r;
  else
    select * into r from public.gastos_fijos where id = v_id for update;
    if not found then raise exception 'FIJO_INEXISTENTE' using errcode = 'check_violation'; end if;
    update public.gastos_fijos set
      concepto  = coalesce(nullif(btrim(p ->> 'concepto'), ''), r.concepto),
      categoria = coalesce(nullif(p ->> 'categoria', ''), r.categoria),
      monto     = case when p ? 'monto' then nullif(p ->> 'monto', '')::numeric else r.monto end,
      dia       = case when p ? 'dia' then nullif(p ->> 'dia', '')::smallint else r.dia end,
      nota      = case when p ? 'nota' then nullif(btrim(coalesce(p ->> 'nota', '')), '') else r.nota end,
      activo    = coalesce((p ->> 'activo')::boolean, r.activo),
      orden     = coalesce((p ->> 'orden')::smallint, r.orden),
      updated_at = now(), updated_by = auth.uid()
    where id = v_id returning * into r;
  end if;
  perform public.log_audit('Gasto fijo guardado', r.concepto, left(p::text, 500), 'Dirección');
  return jsonb_build_object('id', r.id, 'concepto', r.concepto, 'monto', r.monto, 'dia', r.dia, 'activo', r.activo);
end;
$$;

alter function public.gastos_fijos_lista(date) owner to postgres;
alter function public.gasto_fijo_guardar(jsonb) owner to postgres;
revoke all on function public.gastos_fijos_lista(date), public.gasto_fijo_guardar(jsonb) from public, anon;
grant execute on function public.gastos_fijos_lista(date), public.gasto_fijo_guardar(jsonb) to authenticated;

do $post$ begin
  if has_table_privilege('authenticated', 'public.gastos_fijos', 'select') then raise exception 'FIJOS: permisos inesperados'; end if;
  if has_function_privilege('anon', 'public.gastos_fijos_lista(date)', 'execute') then raise exception 'FIJOS: anon no debe'; end if;
end $post$;
