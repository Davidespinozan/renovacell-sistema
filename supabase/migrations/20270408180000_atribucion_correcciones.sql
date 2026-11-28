-- ============================================================================
-- CORRECCIÓN DE ATRIBUCIÓN, CON RASTRO (28 nov 2026, dueño: «los que aparecen sin vendedor son de Antonio … ventas que se
-- generaron antes del arreglo, y otra se hizo desde el perfil de Claudia; el sistema debe reconocer que es venta de
-- Antonio hecha por Claudia. No queremos que ninguna aparezca sin vendedor; hay 4 que corregir»).
-- El vendedor de un pedido es INMUTABLE (CX-0c: nadie lo reescribe, ni Dirección) y así se queda. Esta tabla guarda una
-- corrección aparte —qué pedido, a qué vendedor, por qué, quién y cuándo— que la app aplica al mostrar y al calcular
-- comisiones. El pedido original no se toca; el capturista (placed_by) se conserva y se muestra como «vendió».
-- Solo Dirección corrige (función); el equipo lee. Tabla nueva (no altera ninguna existente).
-- Rollback: drop function public.corregir_atribucion(uuid, uuid, text); drop table public.pedido_atribucion_correcciones;
-- ============================================================================
create table public.pedido_atribucion_correcciones (
  order_id          uuid primary key references public.orders(id) on delete cascade,
  seller_profile_id uuid not null references public.profiles(id),
  motivo            text not null check (length(btrim(motivo)) >= 3),
  created_by        uuid references public.profiles(id),
  created_at        timestamptz not null default now()
);
alter table public.pedido_atribucion_correcciones enable row level security;
create policy atribucion_correcciones_leer on public.pedido_atribucion_correcciones for select to authenticated
  using (public.auth_role() in ('admin', 'billing', 'pos', 'warehouse', 'packing'));
revoke insert, update, delete on public.pedido_atribucion_correcciones from authenticated, anon;
grant select on public.pedido_atribucion_correcciones to authenticated;

create function public.corregir_atribucion(p_order uuid, p_seller uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare o public.orders; v_nombre text;
begin
  if auth.uid() is null or public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección corrige a quién pertenece una venta'; end if;
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then raise exception 'MOTIVO_REQUERIDO: escribe por qué se corrige'; end if;
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  select coalesce(nullif(meta ->> 'name', ''), full_name) into v_nombre from public.profiles where id = p_seller;
  if v_nombre is null then raise exception 'VENDEDOR_INEXISTENTE'; end if;
  insert into public.pedido_atribucion_correcciones (order_id, seller_profile_id, motivo, created_by)
  values (p_order, p_seller, btrim(p_motivo), auth.uid())
  on conflict (order_id) do update set seller_profile_id = excluded.seller_profile_id, motivo = excluded.motivo, created_by = excluded.created_by, created_at = now();
  perform public.log_audit('Venta atribuida', coalesce(o.external_ref, p_order::text),
    jsonb_build_object('vendedor', v_nombre, 'antes', coalesce(o.shipping_meta ->> 'seller', 'sin vendedor'), 'capturo', o.shipping_meta ->> 'placed_by', 'motivo', btrim(p_motivo))::text, null);
  return jsonb_build_object('order_id', p_order, 'vendedor', v_nombre);
end;
$function$;
revoke all on function public.corregir_atribucion(uuid, uuid, text) from public, anon;
grant execute on function public.corregir_atribucion(uuid, uuid, text) to authenticated, service_role;
comment on table public.pedido_atribucion_correcciones is 'Corrección de a quién pertenece una venta (el pedido no se modifica). La app la aplica al mostrar y en comisiones.';
