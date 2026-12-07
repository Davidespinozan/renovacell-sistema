-- NOTAS DEL PEDIDO (7 dic 2026, Roberto: «una manera de ponerle una nota a los pedidos para avisarle a Almacén algo, por
-- ejemplo que no le den salida porque van a aumentar el pedido»). Cualquiera del equipo que puede ver el pedido escribe
-- una nota; si marca «esperar», Almacén ve el pedido en rojo («No darle salida») hasta que alguien la marque resuelta.
-- Al escribirla le llega aviso con push a Almacén (warehouse, packing) y al vendedor del pedido si no la escribió él.
-- Las notas no se editan ni se borran (quedan como historial); solo se marcan resueltas.
-- Rollback: drop table public.order_notas cascade; drop function public._nota_pedido_aviso(); (y aviso_push_carga/cc_aviso_push
-- de la migración 20270408880000).
create table if not exists public.order_notas (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  texto text not null check (char_length(btrim(texto)) between 1 and 1000),
  esperar boolean not null default false,
  autor_id uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  resuelta_at timestamptz,
  resuelta_por uuid references public.profiles(id)
);
create index if not exists order_notas_order_idx on public.order_notas (order_id, created_at);
create index if not exists order_notas_abiertas_idx on public.order_notas (order_id) where resuelta_at is null;

alter table public.order_notas enable row level security;
-- Ver / escribir / resolver: equipo (no doctores) y solo en pedidos que ya puede ver (la consulta a orders pasa por su RLS).
drop policy if exists order_notas_ver on public.order_notas;
create policy order_notas_ver on public.order_notas for select to authenticated
  using (public.auth_role() not in ('', 'doctor') and exists (select 1 from public.orders o where o.id = order_notas.order_id));
drop policy if exists order_notas_crear on public.order_notas;
create policy order_notas_crear on public.order_notas for insert to authenticated
  with check (public.auth_role() not in ('', 'doctor') and autor_id = auth.uid() and resuelta_at is null and resuelta_por is null
              and exists (select 1 from public.orders o where o.id = order_notas.order_id));
drop policy if exists order_notas_resolver on public.order_notas;
create policy order_notas_resolver on public.order_notas for update to authenticated
  using (public.auth_role() not in ('', 'doctor') and exists (select 1 from public.orders o where o.id = order_notas.order_id))
  with check (resuelta_por = auth.uid());
revoke all on public.order_notas from anon, authenticated;
grant select, insert on public.order_notas to authenticated;
grant update (resuelta_at, resuelta_por) on public.order_notas to authenticated;

create or replace function public._nota_pedido_aviso() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_folio text; v_cliente text; v_seller uuid; v_autor text;
begin
  select o.external_ref, c.full_name, nullif(o.shipping_meta ->> 'seller_profile_id', '')::uuid
    into v_folio, v_cliente, v_seller
    from public.orders o left join public.customers c on c.id = o.customer_id where o.id = new.order_id;
  select coalesce(nullif(btrim(p.full_name), ''), p.email) into v_autor from public.profiles p where p.id = new.autor_id;
  perform public._cc_notificar('nota_pedido', null,
    case when v_seller is not null and v_seller is distinct from new.autor_id then array[v_seller] else null end,
    array['warehouse', 'packing'],
    format('%s%s%s: %s', case when new.esperar then 'NO DARLE SALIDA · ' else '' end, coalesce(v_folio, 'Pedido'),
           coalesce(' · ' || nullif(btrim(v_cliente), ''), ''), new.texto)
      || coalesce(' — ' || v_autor, ''),
    'surtido', 'nota_pedido:' || new.id::text);
  return new;
exception when others then
  raise warning 'aviso de nota de pedido no emitido: %', sqlerrm;
  return new;
end;
$$;
revoke all on function public._nota_pedido_aviso() from public, anon, authenticated;
drop trigger if exists trg_nota_pedido_aviso on public.order_notas;
create trigger trg_nota_pedido_aviso after insert on public.order_notas for each row execute function public._nota_pedido_aviso();

-- Push al teléfono con su título.
CREATE OR REPLACE FUNCTION public.aviso_push_carga(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n public.notifications; v_perfiles uuid[];
begin
  if not public._cc_es_service() then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select * into n from public.notifications where id = p_id;
  if not found then return null; end if;
  v_perfiles := coalesce(n.user_ids, '{}') || coalesce((select array_agg(p.id) from public.profiles p where p.active and p.role_id = any (coalesce(n.roles, '{}'))), '{}');
  if coalesce(array_length(v_perfiles, 1), 0) = 0 then return null; end if;
  return jsonb_build_object('perfiles', to_jsonb(v_perfiles), 'kind', n.kind, 'body', n.body, 'conversation_id', n.conversation_id,
    'title', case n.kind when 'handoff_asignado' then '🔔 Cliente esperando' when 'retoma' then '🔔 Tu cliente volvió a escribir'
                         when 'cliente_escribe' then '💬 Tu cliente está escribiendo' when 'handoff_escalado' then '⚠️ Cliente sin atender'
                         when 'handoff_sin_vendedor' then '⚠️ Solicitud sin vendedor' when 'handoff_aviso' then '⏰ Cliente esperando'
                         when 'senal_compra' then '🛒 Señal de compra' when 'verificacion_wa' then '🪪 Verificar a un cliente'
                         when 'link_pago' then '💳 Te piden link de pago' when 'error_app' then '⚠️ Error en la app'
                         when 'envio_chofer' then '🚚 Cambio de entrega' when 'envio_regreso' then '📦 Pedido regresó al almacén'
                         when 'efectivo_chofer' then '💵 Efectivo recibido' when 'pedido_entregado' then '✅ Pedido entregado' when 'nota_pedido' then '📝 Nota en un pedido' when 'difusion' then '📣 Renovacell' else 'Renovacell' end);
end;
$function$;

drop trigger if exists cc_aviso_push on public.notifications;
create trigger cc_aviso_push after insert on public.notifications for each row
  when (new.kind = any (array['handoff_asignado', 'handoff_aviso', 'handoff_escalado', 'handoff_sin_vendedor', 'retoma', 'cliente_escribe',
    'senal_compra', 'verificacion_wa', 'link_pago', 'error_app', 'envio_chofer', 'envio_regreso', 'efectivo_chofer', 'difusion', 'pedido_entregado',
    'nota_pedido']))
  execute function public._cc_aviso_push_tr();
