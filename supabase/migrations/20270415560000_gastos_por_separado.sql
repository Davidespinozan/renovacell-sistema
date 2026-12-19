-- GASTOS POR SEPARADO (16 dic 2026, Claudia: «que yo pueda subir las facturas de las paqueterías y registrar ese pago:
-- DHL, Estafeta, Logística Adaptable, T1; y la gasolina por separado de Manuel y de Roberto»).
-- 1) Un gasto guarda a quién se le pagó, sus archivos (factura y comprobante) y si todavía se debe.
-- 2) Cada gasto de ruta dice de QUIÉN es (cualquiera del equipo, no solo choferes) y se puede poner después.
alter table public.expenses
  add column if not exists pagado_a text check (pagado_a is null or length(pagado_a) between 2 and 80),
  add column if not exists factura_uuid text,
  add column if not exists persona_id uuid,
  add column if not exists archivos jsonb not null default '[]'::jsonb,
  add column if not exists por_pagar boolean not null default false,
  add column if not exists pagado_el date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'expenses_persona_id_fkey') then
    alter table public.expenses add constraint expenses_persona_id_fkey foreign key (persona_id) references public.profiles(id);
  end if;
end $$;
create unique index if not exists uq_expenses_factura_uuid on public.expenses (upper(factura_uuid)) where factura_uuid is not null and cancelado_at is null;

-- Un renglón de archivo válido: existe en el bucket privado y trae nombre.
create or replace function public._gasto_archivos(p jsonb) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare a jsonb; v jsonb := '[]'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return v; end if;
  if jsonb_array_length(p) > 10 then raise exception 'ARCHIVOS_LIMITE: son máximo 10 archivos por gasto' using errcode = 'check_violation'; end if;
  for a in select * from jsonb_array_elements(p) loop
    if coalesce(a ->> 'path', '') !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|xml|jpg|png)$'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'compras' and o.name = a ->> 'path') then
      raise exception 'ARCHIVO_INVALIDO: el archivo no se subió bien, vuelve a elegirlo' using errcode = 'check_violation'; end if;
    v := v || jsonb_build_array(jsonb_build_object('path', a ->> 'path', 'nombre', left(coalesce(nullif(btrim(a ->> 'nombre'), ''), 'Archivo'), 80), 'at', now(), 'por', auth.uid()));
  end loop;
  return v;
end $$;
revoke all on function public._gasto_archivos(jsonb) from public, anon, authenticated;

create or replace function public._gasto_pago_valido(p_con text, p_cuenta uuid, p_fecha date) returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if p_con is null or p_con not in ('efectivo', 'tarjeta', 'transferencia') then raise exception 'FORMA_INVALIDA: elige con qué se pagó' using errcode = 'check_violation'; end if;
  if p_con <> 'efectivo' and (p_cuenta is null or not exists (select 1 from public.company_bank_accounts where id = p_cuenta)) then
    raise exception 'CUENTA_REQUERIDA: elige de qué cuenta o tarjeta salió el pago' using errcode = 'check_violation'; end if;
  if p_fecha is null or p_fecha > public.hoy_local() then raise exception 'FECHA_INVALIDA: revisa la fecha de pago' using errcode = 'check_violation'; end if;
end $$;
revoke all on function public._gasto_pago_valido(text, uuid, date) from public, anon, authenticated;

-- Factura de un gasto (paquetería u otro) con su pago. p_id lo genera la pantalla: repetir el mismo envío no duplica.
create or replace function public.gasto_factura_registrar(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_a text := nullif(btrim(coalesce(p ->> 'pagado_a', '')), ''); v_monto numeric; v_iva numeric; v_fecha date; v_uuid text; v_folio text;
  v_debe boolean := coalesce((p ->> 'por_pagar')::boolean, false); v_con text := nullif(p ->> 'pagado_con', ''); v_cuenta uuid := nullif(p ->> 'cuenta_id', '')::uuid;
  v_el date; v_arch jsonb; v_concepto text; v_otro public.expenses;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  if p_id is null then raise exception 'ID_REQUERIDO' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.expenses where id = p_id and created_by = auth.uid()) then return jsonb_build_object('id', p_id, 'repetido', true); end if;
  if v_a is null or length(v_a) not between 2 and 80 then raise exception 'A_QUIEN: elige de quién es la factura' using errcode = 'check_violation'; end if;
  begin
    v_monto := round((p ->> 'monto')::numeric, 2); v_iva := round(nullif(p ->> 'iva', '')::numeric, 2);
    v_fecha := (p ->> 'fecha')::date; v_el := nullif(p ->> 'pagado_el', '')::date;
  exception when others then raise exception 'DATOS_INVALIDOS: revisa el total y las fechas' using errcode = 'check_violation'; end;
  if v_monto is null or v_monto <= 0 or v_monto >= 10000000 then raise exception 'MONTO_INVALIDO: escribe el total de la factura' using errcode = 'check_violation'; end if;
  if v_iva is not null and (v_iva < 0 or v_iva >= v_monto) then raise exception 'IVA_INVALIDO: el IVA no puede ser mayor que el total' using errcode = 'check_violation'; end if;
  if v_fecha is null or v_fecha > public.hoy_local() + 1 or v_fecha < public.hoy_local() - 730 then raise exception 'FECHA_INVALIDA: revisa la fecha de la factura' using errcode = 'check_violation'; end if;
  v_uuid := upper(nullif(btrim(coalesce(p ->> 'uuid', '')), ''));
  if v_uuid is not null and v_uuid !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then v_uuid := null; end if;
  v_folio := nullif(left(btrim(coalesce(p ->> 'folio', '')), 80), '');
  select * into v_otro from public.expenses e where e.cancelado_at is null
     and ((v_uuid is not null and upper(e.factura_uuid) = v_uuid)
          or (v_folio is not null and lower(e.pagado_a) = lower(v_a) and lower(e.factura) = lower(v_folio) and (v_uuid is null or e.factura_uuid is null))) limit 1;
  if v_otro.id is not null then
    raise exception 'FACTURA_DUPLICADA: esa factura ya está registrada (%, $%, del %)', coalesce(v_otro.pagado_a, v_otro.concepto), to_char(v_otro.monto, 'FM999,999,990.00'), to_char(v_otro.fecha, 'DD/MM/YYYY') using errcode = 'unique_violation'; end if;
  if v_uuid is not null and exists (select 1 from public.compras c where upper(c.factura_uuid) = v_uuid) then
    raise exception 'FACTURA_DUPLICADA: esa factura ya está registrada como compra de producto' using errcode = 'unique_violation'; end if;
  if v_debe then v_con := null; v_cuenta := null; v_el := null;
  else
    v_el := coalesce(v_el, public.hoy_local());
    if v_con = 'efectivo' then v_cuenta := null; end if;
    perform public._gasto_pago_valido(v_con, v_cuenta, v_el);
  end if;
  v_arch := public._gasto_archivos(p -> 'archivos');
  v_concepto := left(coalesce(nullif(btrim(coalesce(p ->> 'concepto', '')), ''), 'Paquetería ' || v_a), 300);
  insert into public.expenses (id, fecha, categoria, concepto, monto, created_by, iva, pagado_con, cuenta_id, factura, factura_uuid, pagado_a, archivos, por_pagar, pagado_el)
  values (p_id, v_fecha, 'Logística', v_concepto, v_monto, auth.uid(), v_iva, v_con, v_cuenta, v_folio, v_uuid, v_a, v_arch, v_debe, v_el);
  perform public.log_audit('Factura de gasto registrada', v_a, jsonb_build_object('folio', v_folio, 'monto', v_monto, 'por_pagar', v_debe)::text, 'Finanzas');
  return jsonb_build_object('id', p_id);
end $$;

create or replace function public.gasto_pagar(p_id uuid, p_fecha date, p_pagado_con text, p_cuenta uuid, p_archivos jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare g public.expenses; v_arch jsonb;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  perform public._gasto_pago_valido(p_pagado_con, p_cuenta, p_fecha);
  v_arch := public._gasto_archivos(p_archivos);
  update public.expenses set por_pagar = false, pagado_con = p_pagado_con, cuenta_id = case when p_pagado_con = 'efectivo' then null else p_cuenta end,
         pagado_el = p_fecha, archivos = archivos || v_arch
   where id = p_id and por_pagar and cancelado_at is null returning * into g;
  if g.id is null then raise exception 'GASTO_NO_PENDIENTE: ese gasto ya está pagado o cancelado' using errcode = 'check_violation'; end if;
  perform public.log_audit('Gasto pagado', coalesce(g.pagado_a, g.concepto), jsonb_build_object('monto', g.monto, 'con', p_pagado_con, 'fecha', p_fecha)::text, 'Finanzas');
  return jsonb_build_object('id', p_id);
end $$;

-- Agregar después la factura o el comprobante a un gasto ya registrado.
create or replace function public.gasto_archivo_agregar(p_id uuid, p_archivos jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v jsonb; v_arch jsonb;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  v_arch := public._gasto_archivos(p_archivos);
  if jsonb_array_length(v_arch) = 0 then raise exception 'ARCHIVO_INVALIDO: elige un archivo' using errcode = 'check_violation'; end if;
  update public.expenses set archivos = archivos || v_arch where id = p_id and cancelado_at is null returning archivos into v;
  if v is null then raise exception 'GASTO_INEXISTENTE: ese gasto ya no está vigente' using errcode = 'check_violation'; end if;
  return v;
end $$;

-- A quién se le puede anotar la gasolina: todo el equipo activo, choferes primero (sin cuentas internas).
create or replace function public._gasto_persona_ok(p uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles x where x.id = p and x.active and x.role_id in ('driver', 'pos', 'warehouse', 'packing', 'admin', 'billing')
                   and (not coalesce(x.interna, false) or public._es_interna())) $$;
revoke all on function public._gasto_persona_ok(uuid) from public, anon, authenticated;

create or replace function public.gasto_personas() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', coalesce(nullif(btrim(x.meta ->> 'name'), ''), nullif(btrim(x.full_name), ''), 'Sin nombre'), 'rol', x.role_id)
                     order by (x.role_id <> 'driver'), (x.role_id <> 'pos'), coalesce(x.meta ->> 'name', x.full_name))
                     from public.profiles x where public._gasto_persona_ok(x.id)), '[]'::jsonb);
end $$;

-- El concepto que se ve en Finanzas sale de una sola función (alta y cambio de persona).
create or replace function public._gasto_envio_concepto(g public.gastos_envio) returns text
language sql stable security definer set search_path to 'public' as $$
  select left(case g.tipo when 'gasolina' then 'Gasolina' when 'caseta' then 'Caseta' when 'estacionamiento' then 'Estacionamiento'
                          when 'mantenimiento' then 'Mantenimiento de vehículo' else 'Gasto de ruta' end
              || coalesce(' · ' || (select coalesce(nullif(btrim(p.meta ->> 'name'), ''), p.full_name) from public.profiles p where p.id = g.chofer_id), '')
              || case when g.litros is not null then ' · ' || g.litros || ' L' else '' end
              || case when g.pagado_con = 'reembolso' then ' · se le reembolsa' else '' end
              || coalesce(' · ' || nullif(btrim(g.nota), ''), '') || ' (Costos de envío)', 300) $$;
revoke all on function public._gasto_envio_concepto(public.gastos_envio) from public, anon, authenticated;

create or replace function public._gasto_envio_a_finanzas() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.expenses (fecha, categoria, concepto, monto, created_by, pagado_con, cuenta_id, gasto_envio_id, persona_id, cancelado_at, cancelado_motivo)
    values (new.fecha, 'Logística', public._gasto_envio_concepto(new), new.monto, (select id from auth.users where id = new.registrado_por),
            case when new.pagado_con in ('efectivo', 'tarjeta', 'transferencia') then new.pagado_con end,
            new.cuenta_id, new.id, new.chofer_id, new.cancelado_at, new.cancelado_motivo);
    return new;
  end if;
  if new.chofer_id is distinct from old.chofer_id then
    update public.expenses set persona_id = new.chofer_id, concepto = public._gasto_envio_concepto(new) where gasto_envio_id = new.id;
  end if;
  if new.cancelado_at is not null and old.cancelado_at is null then
    update public.expenses set cancelado_at = new.cancelado_at, cancelado_por = new.cancelado_por,
           cancelado_motivo = coalesce(new.cancelado_motivo, 'Cancelado en Costos de envío')
     where gasto_envio_id = new.id and cancelado_at is null;
  end if;
  return new;
end $$;
drop trigger if exists gasto_envio_a_finanzas on public.gastos_envio;
create trigger gasto_envio_a_finanzas after insert or update of cancelado_at, chofer_id on public.gastos_envio
  for each row execute function public._gasto_envio_a_finanzas();

create or replace function public.gasto_envio_persona(p_id uuid, p_persona uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare g public.gastos_envio;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if p_persona is null or not public._gasto_persona_ok(p_persona) then raise exception 'PERSONA_INVALIDA: elige a alguien del equipo' using errcode = 'check_violation'; end if;
  update public.gastos_envio set chofer_id = p_persona where id = p_id and cancelado_at is null returning * into g;
  if g.id is null then raise exception 'GASTO_INEXISTENTE: ese gasto ya está cancelado' using errcode = 'check_violation'; end if;
  perform public.log_audit('Gasto de envío: de quién es', g.tipo, jsonb_build_object('gasto', p_id, 'persona', p_persona)::text, null);
  return jsonb_build_object('id', p_id);
end $$;

-- Alta: la gasolina lleva nombre, y si ya hay uno igual (mismo tipo, monto y fecha) avisa antes de duplicarlo.
drop function if exists public.gasto_envio_registrar(text, numeric, date, numeric, integer, uuid, text, uuid, text);
create or replace function public.gasto_envio_registrar(p_tipo text, p_monto numeric, p_fecha date default null, p_litros numeric default null, p_km integer default null,
  p_chofer uuid default null, p_pagado_con text default null, p_cuenta uuid default null, p_nota text default null, p_aun_asi boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_rol text := public.auth_role(); v_id uuid; v_chofer uuid := p_chofer; v_fecha date := coalesce(p_fecha, public.hoy_local()); v_otro text;
begin
  if auth.uid() is null or v_rol not in ('admin', 'warehouse', 'packing', 'driver') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_rol = 'driver' then v_chofer := auth.uid(); end if;   -- el chofer solo registra lo suyo
  if v_chofer is not null and v_rol <> 'driver' and not public._gasto_persona_ok(v_chofer) then raise exception 'PERSONA_INVALIDA: elige a alguien del equipo' using errcode = 'check_violation'; end if;
  if p_tipo = 'gasolina' and v_chofer is null then raise exception 'PERSONA_REQUERIDA: elige de quién es la gasolina' using errcode = 'check_violation'; end if;
  if v_fecha > public.hoy_local() or v_fecha < public.hoy_local() - 120 then raise exception 'GASTO_FECHA: la fecha debe ser de los últimos 4 meses' using errcode = 'check_violation'; end if;
  if not coalesce(p_aun_asi, false) then
    select coalesce(nullif(btrim(p.meta ->> 'name'), ''), p.full_name, 'alguien del equipo') into v_otro
      from public.gastos_envio g left join public.profiles p on p.id = g.registrado_por
     where g.cancelado_at is null and g.tipo = p_tipo and g.monto = round(p_monto, 2) and g.fecha = v_fecha limit 1;
    if found then raise exception 'GASTO_REPETIDO: ya hay uno igual de ese día por la misma cantidad, lo registró %', v_otro using errcode = 'unique_violation'; end if;
  end if;
  insert into public.gastos_envio (fecha, tipo, monto, litros, km, chofer_id, pagado_con, cuenta_id, nota, registrado_por)
  values (v_fecha, p_tipo, round(p_monto, 2), p_litros, p_km, v_chofer, p_pagado_con, p_cuenta, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid())
  returning id into v_id;
  perform public.log_audit('Gasto de envío', p_tipo, jsonb_build_object('monto', p_monto, 'persona', v_chofer, 'pagado_con', p_pagado_con)::text, null);
  return jsonb_build_object('id', v_id);
end $$;

do $$ declare f text; begin
  foreach f in array array['gasto_factura_registrar(uuid,jsonb)', 'gasto_pagar(uuid,date,text,uuid,jsonb)', 'gasto_archivo_agregar(uuid,jsonb)', 'gasto_personas()',
      'gasto_envio_persona(uuid,uuid)', 'gasto_envio_registrar(text,numeric,date,numeric,integer,uuid,text,uuid,text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Los que ya estaban: la persona de Costos de envío también en Finanzas.
update public.expenses e set persona_id = g.chofer_id from public.gastos_envio g where g.id = e.gasto_envio_id and g.chofer_id is not null and e.persona_id is null;
notify pgrst, 'reload schema';
