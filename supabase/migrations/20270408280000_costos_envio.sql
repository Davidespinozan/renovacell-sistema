-- ============================================================================
-- COSTOS DE ENVÍO (28 nov 2026, dueño: «una métrica importante: cuánto se tiene ingresado por envíos y cuánto se está
-- gastando de verdad; Almacén captura el precio exacto de la paquetería y con qué se pagó; con choferes, cuánto de
-- gasolina… no confiar solo en el chofer: Almacén y Dirección también lo capturan… todo trazable a bancos»).
--   · envio_costo_guardar: costo real de una guía (shipments.provider_cost) y con qué se pagó (provider_meta).
--   · gastos_envio (tabla NUEVA): gasolina, casetas, estacionamiento… quién lo capturó, cuándo, con qué se pagó
--     (cuenta de la empresa si se sabe; la tesorería la conciliará después). No se borra: se cancela con motivo.
--   · envios_resumen: cobrado al cliente por envío vs. pagado a paqueterías vs. gastos de ruta.
-- Tabla nueva y funciones; ninguna tabla existente cambia.
-- Rollback: drop function envios_resumen, gasto_envio_cancelar, gasto_envio_registrar, gastos_envio_lista,
--           envio_costo_guardar; drop table gastos_envio;
-- ============================================================================
create table public.gastos_envio (
  id            uuid primary key default gen_random_uuid(),
  fecha         date not null default public.hoy_local(),
  tipo          text not null check (tipo in ('gasolina', 'caseta', 'estacionamiento', 'mantenimiento', 'otro')),
  monto         numeric(12,2) not null check (monto > 0 and monto < 1000000),
  litros        numeric(8,2) check (litros is null or (litros > 0 and litros < 2000)),
  km            integer check (km is null or (km >= 0 and km < 10000000)),
  chofer_id     uuid references public.profiles(id),
  pagado_con    text check (pagado_con is null or pagado_con in ('tarjeta', 'efectivo', 'transferencia', 'reembolso')),
  cuenta_id     uuid references public.company_bank_accounts(id),
  nota          text check (nota is null or length(nota) <= 300),
  registrado_por uuid not null references public.profiles(id),
  created_at    timestamptz not null default now(),
  cancelado_at  timestamptz,
  cancelado_por uuid references public.profiles(id),
  cancelado_motivo text
);
create index gastos_envio_fecha_idx on public.gastos_envio (fecha);
alter table public.gastos_envio enable row level security;
create policy gastos_envio_leer on public.gastos_envio for select to authenticated
  using (public.auth_role() in ('admin', 'warehouse', 'packing') or (public.auth_role() = 'driver' and (chofer_id = auth.uid() or registrado_por = auth.uid())));
revoke insert, update, delete on public.gastos_envio from authenticated, anon;
grant select on public.gastos_envio to authenticated;

create or replace function public.gasto_envio_registrar(p_tipo text, p_monto numeric, p_fecha date default null, p_litros numeric default null,
  p_km integer default null, p_chofer uuid default null, p_pagado_con text default null, p_cuenta uuid default null, p_nota text default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_rol text := public.auth_role(); v_id uuid; v_chofer uuid := p_chofer;
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse', 'packing', 'driver') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_rol = 'driver' then v_chofer := auth.uid(); end if;   -- el chofer solo registra lo suyo
  if p_fecha is not null and (p_fecha > public.hoy_local() or p_fecha < public.hoy_local() - 120) then raise exception 'GASTO_FECHA: la fecha debe ser de los últimos 4 meses' using errcode = 'check_violation'; end if;
  insert into public.gastos_envio (fecha, tipo, monto, litros, km, chofer_id, pagado_con, cuenta_id, nota, registrado_por)
  values (coalesce(p_fecha, public.hoy_local()), p_tipo, round(p_monto, 2), p_litros, p_km, v_chofer, p_pagado_con, p_cuenta, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid())
  returning id into v_id;
  perform public.log_audit('Gasto de envío', p_tipo, jsonb_build_object('monto', p_monto, 'chofer', v_chofer, 'pagado_con', p_pagado_con)::text, null);
  return jsonb_build_object('id', v_id);
end;
$function$;

create or replace function public.gasto_envio_cancelar(p_id uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cancela' using errcode = 'check_violation'; end if;
  update public.gastos_envio set cancelado_at = now(), cancelado_por = auth.uid(), cancelado_motivo = btrim(p_motivo) where id = p_id and cancelado_at is null;
  if not found then raise exception 'GASTO_INEXISTENTE' using errcode = 'check_violation'; end if;
  perform public.log_audit('Gasto de envío cancelado', p_id::text, btrim(p_motivo), null);
  return jsonb_build_object('id', p_id);
end;
$function$;

create or replace function public.gastos_envio_lista(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_rol text := public.auth_role();
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse', 'packing', 'driver') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'fecha', g.fecha, 'tipo', g.tipo, 'monto', g.monto, 'litros', g.litros, 'km', g.km,
      'chofer', coalesce(pc.meta ->> 'name', pc.full_name), 'pagado_con', g.pagado_con, 'cuenta_id', g.cuenta_id, 'nota', g.nota,
      'registrado_por', coalesce(pr.meta ->> 'name', pr.full_name), 'created_at', g.created_at, 'cancelado', g.cancelado_at is not null, 'cancelado_motivo', g.cancelado_motivo)
      order by g.fecha desc, g.created_at desc)
    from public.gastos_envio g left join public.profiles pc on pc.id = g.chofer_id left join public.profiles pr on pr.id = g.registrado_por
   where g.fecha between p_desde and p_hasta
     and (v_rol <> 'driver' or g.chofer_id = auth.uid() or g.registrado_por = auth.uid())), '[]'::jsonb);
end;
$function$;

create or replace function public.envio_costo_guardar(p_shipment uuid, p_costo numeric, p_pagado_con text default null, p_cuenta uuid default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare s public.shipments;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if p_costo is null or p_costo < 0 or p_costo >= 1000000 then raise exception 'COSTO_INVALIDO: escribe lo que costó la guía' using errcode = 'check_violation'; end if;
  if p_pagado_con is not null and p_pagado_con not in ('tarjeta', 'efectivo', 'transferencia', 'credito_paqueteria') then raise exception 'PAGO_INVALIDO' using errcode = 'check_violation'; end if;
  select * into s from public.shipments where id = p_shipment for update;
  if not found then raise exception 'ENVIO_INEXISTENTE' using errcode = 'check_violation'; end if;
  update public.shipments set provider_cost = round(p_costo, 2),
         provider_meta = coalesce(provider_meta, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('costo_pagado_con', p_pagado_con, 'costo_cuenta_id', p_cuenta,
                         'costo_registrado_por', auth.uid(), 'costo_registrado_at', now()))
   where id = p_shipment;
  perform public.log_audit('Costo de guía', coalesce(s.tracking_number, p_shipment::text),
    jsonb_build_object('antes', s.provider_cost, 'ahora', round(p_costo, 2), 'pagado_con', p_pagado_con)::text, null);
  return jsonb_build_object('id', p_shipment, 'costo', round(p_costo, 2));
end;
$function$;

create or replace function public.envios_resumen(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v jsonb;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'packing', 'billing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select jsonb_build_object(
    'cobrado_envio', coalesce((select sum(o.shipping_cost) from public.orders o where o.status not in ('cancelled', 'draft')
                                 and (o.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0),
    'pedidos_con_envio', coalesce((select count(*) from public.orders o where o.status not in ('cancelled', 'draft') and coalesce(o.shipping_cost, 0) > 0
                                 and (o.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0),
    'guias', coalesce((select count(*) from public.shipments s where s.status <> 'cancelado' and s.tracking_number is not null
                                 and (s.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0),
    'guias_sin_costo', coalesce((select count(*) from public.shipments s where s.status <> 'cancelado' and s.tracking_number is not null and s.provider_cost is null
                                 and (s.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0),
    'pagado_paqueterias', coalesce((select sum(s.provider_cost) from public.shipments s where s.status <> 'cancelado'
                                 and (s.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0),
    'por_paqueteria', coalesce((select jsonb_agg(x) from (select coalesce(nullif(s.provider_meta ->> 'paqueteria', ''), s.provider, s.carrier, 'Otra') paqueteria,
                                 count(*) guias, sum(s.provider_cost) pagado from public.shipments s where s.status <> 'cancelado' and s.tracking_number is not null
                                 and (s.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta group by 1 order by 2 desc) x), '[]'::jsonb),
    'gastos_ruta', coalesce((select sum(g.monto) from public.gastos_envio g where g.cancelado_at is null and g.fecha between p_desde and p_hasta), 0),
    'gasolina', coalesce((select sum(g.monto) from public.gastos_envio g where g.cancelado_at is null and g.tipo = 'gasolina' and g.fecha between p_desde and p_hasta), 0),
    'entregas_locales', coalesce((select count(*) from public.shipments s where s.status = 'delivered' and s.driver_id is not null
                                 and (s.delivered_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta), 0)) into v;
  return v;
end;
$function$;

revoke all on function public.gasto_envio_registrar(text, numeric, date, numeric, integer, uuid, text, uuid, text) from public, anon;
revoke all on function public.gasto_envio_cancelar(uuid, text) from public, anon;
revoke all on function public.gastos_envio_lista(date, date) from public, anon;
revoke all on function public.envio_costo_guardar(uuid, numeric, text, uuid) from public, anon;
revoke all on function public.envios_resumen(date, date) from public, anon;
grant execute on function public.gasto_envio_registrar(text, numeric, date, numeric, integer, uuid, text, uuid, text) to authenticated;
grant execute on function public.gasto_envio_cancelar(uuid, text) to authenticated;
grant execute on function public.gastos_envio_lista(date, date) to authenticated;
grant execute on function public.envio_costo_guardar(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.envios_resumen(date, date) to authenticated;
