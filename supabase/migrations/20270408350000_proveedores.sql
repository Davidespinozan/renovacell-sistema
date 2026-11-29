-- ============================================================================
-- CATÁLOGO DE PROVEEDORES (28 nov 2026, dueño: «la factura trae proveedor pero el sistema no guarda proveedores»).
--   · proveedores (NUEVA): RFC, nombre, contacto, teléfono, correo, banco, CLABE, días de crédito, notas.
--   · compras.proveedor_id y replenishments.proveedor_id (columnas NUEVAS, nulas): cada compra queda ligada.
--   · Alta AUTOMÁTICA: al registrar una compra con factura el proveedor se reconoce por su RFC (o se da de alta);
--     una compra sin factura se liga por nombre. Lo hace un disparador, así ningún camino de compra se queda fuera.
--   · proveedores_lista(): compras, total comprado, pagado y saldo por pagar de cada uno. proveedor_guardar(): editar.
-- Fuera de horario (19:15 Culiacán). Rollback: drop triggers/functions; alter table … drop column proveedor_id; drop table proveedores.
-- ============================================================================
create table public.proveedores (
  id            uuid primary key default gen_random_uuid(),
  rfc           text check (rfc is null or rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  nombre        text not null check (length(btrim(nombre)) >= 2),
  contacto      text, telefono text, correo text, banco text,
  clabe         text check (clabe is null or clabe ~ '^[0-9]{18}$'),
  dias_credito  integer check (dias_credito is null or (dias_credito >= 0 and dias_credito <= 365)),
  notas         text,
  activo        boolean not null default true,
  created_at    timestamptz not null default now(),
  created_by    uuid references public.profiles(id)
);
create unique index proveedores_rfc_un on public.proveedores (rfc) where rfc is not null;
create unique index proveedores_nombre_sin_rfc on public.proveedores (lower(btrim(nombre))) where rfc is null;
alter table public.proveedores enable row level security;
create policy proveedores_leer on public.proveedores for select to authenticated using (public.auth_role() in ('admin', 'billing', 'warehouse', 'packing'));
revoke insert, update, delete on public.proveedores from authenticated, anon;
grant select on public.proveedores to authenticated;

alter table public.compras add column proveedor_id uuid references public.proveedores(id);
alter table public.replenishments add column proveedor_id uuid references public.proveedores(id);

-- Encuentra (o da de alta) al proveedor por RFC; sin RFC, por nombre.
create or replace function public._proveedor_de(p_rfc text, p_nombre text)
 returns uuid language plpgsql security definer set search_path to 'public'
as $function$
declare v uuid; v_rfc text := nullif(upper(btrim(coalesce(p_rfc, ''))), ''); v_nom text := nullif(btrim(coalesce(p_nombre, '')), '');
begin
  if v_rfc is not null and v_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' then v_rfc := null; end if;
  if v_rfc is not null then
    select id into v from public.proveedores where rfc = v_rfc;
    if v is null then insert into public.proveedores (rfc, nombre) values (v_rfc, coalesce(v_nom, v_rfc)) on conflict do nothing returning id into v;
      if v is null then select id into v from public.proveedores where rfc = v_rfc; end if; end if;
    return v;
  end if;
  if v_nom is null or length(v_nom) < 2 then return null; end if;
  select id into v from public.proveedores where lower(btrim(nombre)) = lower(v_nom) order by (rfc is not null) desc limit 1;
  if v is null then insert into public.proveedores (nombre) values (v_nom) on conflict do nothing returning id into v;
    if v is null then select id into v from public.proveedores where rfc is null and lower(btrim(nombre)) = lower(v_nom); end if; end if;
  return v;
end;
$function$;

create or replace function public._compras_proveedor_tr() returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if new.proveedor_id is null then new.proveedor_id := public._proveedor_de(new.proveedor_rfc, new.proveedor); end if;
  return new;
end;
$function$;
create trigger compras_proveedor before insert or update of proveedor, proveedor_rfc on public.compras for each row execute function public._compras_proveedor_tr();

create or replace function public._replenishments_proveedor_tr() returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if new.proveedor_id is null then
    new.proveedor_id := coalesce((select c.proveedor_id from public.compras c where c.id = new.compra_id), public._proveedor_de(null, new.supplier));
  end if;
  return new;
end;
$function$;
create trigger replenishments_proveedor before insert or update of supplier, compra_id on public.replenishments for each row execute function public._replenishments_proveedor_tr();

-- Ligar lo que ya existe (3 con RFC + los que solo tienen nombre).
update public.compras set proveedor_id = public._proveedor_de(proveedor_rfc, proveedor) where proveedor_id is null;
update public.replenishments r set proveedor_id = coalesce((select c.proveedor_id from public.compras c where c.id = r.compra_id), public._proveedor_de(null, r.supplier)) where proveedor_id is null and (r.compra_id is not null or r.supplier is not null);

create or replace function public.proveedores_lista()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing', 'warehouse', 'packing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(x order by x.comprado desc, x.nombre) from (
    select p.id, p.rfc, p.nombre, p.contacto, p.telefono, p.correo, p.banco, p.clabe, p.dias_credito, p.notas, p.activo,
      (select count(*) from public.compras c where c.proveedor_id = p.id) + (select count(*) from public.replenishments r where r.proveedor_id = p.id and r.compra_id is null) compras,
      coalesce((select sum(c.total) from public.compras c where c.proveedor_id = p.id), 0)
        + coalesce((select sum(r.qty * r.unit_cost) from public.replenishments r where r.proveedor_id = p.id and r.compra_id is null), 0) comprado,
      coalesce((select sum(pp.monto) from public.pagos_proveedor pp join public.replenishments r on r.id = pp.replenishment_id where r.proveedor_id = p.id), 0) pagado,
      greatest((select max(c.created_at) from public.compras c where c.proveedor_id = p.id), (select max(r.created_at) from public.replenishments r where r.proveedor_id = p.id)) ultima,
      (select jsonb_agg(jsonb_build_object('producto', z.product_name, 'costo', z.unit_cost, 'fecha', z.created_at) order by z.created_at desc)
         from (select distinct on (r.product_id) r.product_name, r.unit_cost, r.created_at from public.replenishments r where r.proveedor_id = p.id order by r.product_id, r.created_at desc) z) productos
    from public.proveedores p) x), '[]'::jsonb);
end;
$function$;

create or replace function public.proveedor_guardar(p_id uuid, p_datos jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v uuid; v_rfc text := nullif(upper(btrim(coalesce(p_datos ->> 'rfc', ''))), ''); v_nom text := nullif(btrim(coalesce(p_datos ->> 'nombre', '')), '');
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing', 'warehouse') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if v_nom is null then raise exception 'NOMBRE_REQUERIDO: escribe el nombre del proveedor' using errcode = 'check_violation'; end if;
  if v_rfc is not null and v_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' then raise exception 'RFC_INVALIDO: revisa el RFC' using errcode = 'check_violation'; end if;
  if nullif(btrim(coalesce(p_datos ->> 'clabe', '')), '') is not null and btrim(p_datos ->> 'clabe') !~ '^[0-9]{18}$' then raise exception 'CLABE_INVALIDA: la CLABE tiene 18 dígitos' using errcode = 'check_violation'; end if;
  if p_id is null then
    insert into public.proveedores (rfc, nombre, contacto, telefono, correo, banco, clabe, dias_credito, notas, created_by)
    values (v_rfc, v_nom, nullif(btrim(p_datos ->> 'contacto'), ''), nullif(btrim(p_datos ->> 'telefono'), ''), nullif(lower(btrim(p_datos ->> 'correo')), ''),
            nullif(btrim(p_datos ->> 'banco'), ''), nullif(btrim(p_datos ->> 'clabe'), ''), nullif(p_datos ->> 'dias_credito', '')::int, nullif(btrim(p_datos ->> 'notas'), ''), auth.uid())
    returning id into v;
  else
    update public.proveedores set rfc = v_rfc, nombre = v_nom, contacto = nullif(btrim(p_datos ->> 'contacto'), ''), telefono = nullif(btrim(p_datos ->> 'telefono'), ''),
      correo = nullif(lower(btrim(p_datos ->> 'correo')), ''), banco = nullif(btrim(p_datos ->> 'banco'), ''), clabe = nullif(btrim(p_datos ->> 'clabe'), ''),
      dias_credito = nullif(p_datos ->> 'dias_credito', '')::int, notas = nullif(btrim(p_datos ->> 'notas'), ''),
      activo = coalesce((p_datos ->> 'activo')::boolean, activo)
     where id = p_id returning id into v;
    if v is null then raise exception 'PROVEEDOR_INEXISTENTE' using errcode = 'check_violation'; end if;
  end if;
  perform public.log_audit('Proveedor guardado', v_nom, coalesce(v_rfc, 'sin RFC'), null);
  return jsonb_build_object('id', v);
end;
$function$;
revoke all on function public.proveedores_lista() from public, anon;
revoke all on function public.proveedor_guardar(uuid, jsonb) from public, anon;
revoke all on function public._proveedor_de(text, text) from public, anon, authenticated;
grant execute on function public.proveedores_lista() to authenticated;
grant execute on function public.proveedor_guardar(uuid, jsonb) to authenticated;
