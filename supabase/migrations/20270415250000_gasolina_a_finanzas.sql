-- GASOLINA Y GASTOS DE RUTA A FINANZAS (15 dic 2026, David: «registraron la gasolina pero no saben a dónde se fue el gasto
-- porque en Finanzas no sale»). Los gastos de ruta (gasolina, casetas, estacionamiento, mantenimiento) se guardaban solo en
-- «Costos de envío» (gastos_envio); Finanzas lee `expenses`. Ahora cada gasto de ruta crea su gasto en Finanzas
-- (categoría Logística) y cancelar uno cancela el otro.
alter table public.expenses add column if not exists gasto_envio_id uuid unique references public.gastos_envio(id) on delete set null;

create or replace function public._gasto_envio_a_finanzas()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_chofer text; v_tipo text;
begin
  if tg_op = 'INSERT' then
    select full_name into v_chofer from public.profiles where id = new.chofer_id;
    v_tipo := case new.tipo when 'gasolina' then 'Gasolina' when 'caseta' then 'Caseta' when 'estacionamiento' then 'Estacionamiento'
                            when 'mantenimiento' then 'Mantenimiento de vehículo' else 'Gasto de ruta' end;
    insert into public.expenses (fecha, categoria, concepto, monto, created_by, pagado_con, cuenta_id, gasto_envio_id, cancelado_at, cancelado_motivo)
    values (new.fecha, 'Logística',
            left(v_tipo || coalesce(' · ' || v_chofer, '') || case when new.litros is not null then ' · ' || new.litros || ' L' else '' end
                 || case when new.pagado_con = 'reembolso' then ' · se le reembolsa al chofer' else '' end
                 || coalesce(' · ' || nullif(btrim(new.nota), ''), '') || ' (Costos de envío)', 300),
            new.monto, (select id from auth.users where id = new.registrado_por),
            case when new.pagado_con in ('efectivo', 'tarjeta', 'transferencia') then new.pagado_con end,
            new.cuenta_id, new.id, new.cancelado_at, new.cancelado_motivo);
  elsif new.cancelado_at is not null and old.cancelado_at is null then
    update public.expenses set cancelado_at = new.cancelado_at, cancelado_por = new.cancelado_por,
           cancelado_motivo = coalesce(new.cancelado_motivo, 'Cancelado en Costos de envío')
     where gasto_envio_id = new.id and cancelado_at is null;
  end if;
  return new;
end;
$function$;
drop trigger if exists gasto_envio_a_finanzas on public.gastos_envio;
create trigger gasto_envio_a_finanzas after insert or update of cancelado_at on public.gastos_envio
  for each row execute function public._gasto_envio_a_finanzas();

-- Cancelar el gasto desde Finanzas también lo cancela en Costos de envío (no cuenta dos veces ni queda vivo en uno solo).
create or replace function public._finanzas_a_gasto_envio()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.gasto_envio_id is not null and new.cancelado_at is not null and old.cancelado_at is null then
    update public.gastos_envio set cancelado_at = new.cancelado_at, cancelado_por = new.cancelado_por,
           cancelado_motivo = coalesce(new.cancelado_motivo, 'Cancelado en Finanzas')
     where id = new.gasto_envio_id and cancelado_at is null;
  end if;
  return new;
end;
$function$;
drop trigger if exists finanzas_a_gasto_envio on public.expenses;
create trigger finanzas_a_gasto_envio after update of cancelado_at on public.expenses
  for each row execute function public._finanzas_a_gasto_envio();

-- Los que ya estaban registrados (sin duplicar si se vuelve a correr).
insert into public.expenses (fecha, categoria, concepto, monto, created_by, pagado_con, cuenta_id, gasto_envio_id, cancelado_at, cancelado_motivo, created_at)
select g.fecha, 'Logística',
       left(case g.tipo when 'gasolina' then 'Gasolina' when 'caseta' then 'Caseta' when 'estacionamiento' then 'Estacionamiento'
                        when 'mantenimiento' then 'Mantenimiento de vehículo' else 'Gasto de ruta' end
            || coalesce(' · ' || c.full_name, '') || case when g.litros is not null then ' · ' || g.litros || ' L' else '' end
            || case when g.pagado_con = 'reembolso' then ' · se le reembolsa al chofer' else '' end
            || coalesce(' · ' || nullif(btrim(g.nota), ''), '') || ' (Costos de envío)', 300),
       g.monto, (select id from auth.users where id = g.registrado_por),
       case when g.pagado_con in ('efectivo', 'tarjeta', 'transferencia') then g.pagado_con end,
       g.cuenta_id, g.id, g.cancelado_at, g.cancelado_motivo, g.created_at
  from public.gastos_envio g left join public.profiles c on c.id = g.chofer_id
 where not exists (select 1 from public.expenses e where e.gasto_envio_id = g.id);
