-- ============================================================================
-- ASISTENTE DEL EQUIPO · HISTORIAL (10 dic 2026, David: «debería de tener historial»). Cada pregunta guarda a qué plática
-- pertenece y cada persona puede leer SOLO sus propias pláticas (Dirección sigue leyendo todo, como antes).
-- Rollback: drop policy ia_eq_consultas_propias; alter table ia_eq_consultas drop column conversacion.
-- ============================================================================
alter table public.ia_eq_consultas add column if not exists conversacion uuid;

-- Lo anterior: una plática por persona y día.
with g as (
  select profile_id, (created_at at time zone 'America/Mazatlan')::date d, gen_random_uuid() c
    from public.ia_eq_consultas where conversacion is null group by 1, 2
)
update public.ia_eq_consultas q set conversacion = g.c
  from g where q.conversacion is null and q.profile_id = g.profile_id and (q.created_at at time zone 'America/Mazatlan')::date = g.d;

create index if not exists ia_eq_consultas_persona_idx on public.ia_eq_consultas (profile_id, created_at desc);

drop policy if exists ia_eq_consultas_propias on public.ia_eq_consultas;
create policy ia_eq_consultas_propias on public.ia_eq_consultas for select using (profile_id = auth.uid());
grant select on public.ia_eq_consultas to authenticated;
