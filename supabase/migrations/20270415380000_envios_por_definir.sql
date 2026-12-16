-- ============================================================================
-- 16 dic 2026 (Toño: «que les aparezcan en el Inicio esos pendientes por definir entregas»). Pedidos con la nota
-- abierta «Envío por definir» (No darle salida) para que el vendedor confirme fecha, domicilio y quién recibe.
-- Dirección y «Jefe de ventas» ven todos; cada vendedor, solo los suyos. Solo funciones; no toca tablas.
-- Rollback: drop function public.envios_por_definir();
-- ============================================================================
create or replace function public.envios_por_definir()
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare v_rol text := coalesce(public.auth_role(), ''); v_todos boolean;
begin
  if v_rol not in ('admin', 'billing', 'pos') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  v_todos := v_rol in ('admin', 'billing') or public.has_cap('jefe_ventas');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'order_id', o.id, 'folio', o.external_ref, 'desde', n.created_at, 'status', o.status,
             'entrega', o.shipping_meta -> 'entrega' ->> 'texto',
             'cliente', o.shipping_meta -> 'customer' ->> 'name',
             'vendedor', coalesce((select p.full_name from public.profiles p where p.id::text = o.shipping_meta ->> 'seller_profile_id'),
                                  (select p.full_name from public.profiles p where p.email = coalesce(o.shipping_meta ->> 'seller', public.order_vendor_email(o.id)) limit 1)),
             'esperando_mercancia', coalesce(jsonb_array_length(o.shipping_meta -> 'sobre_pedido'), 0) > 0)
           order by n.created_at)
      from public.orders o
      join lateral (select min(x.created_at) as created_at from public.order_notas x
                     where x.order_id = o.id and x.esperar and x.resuelta_at is null and x.texto ~* '^\s*env[ií]o por definir') n on n.created_at is not null
     where o.status in ('pending_payment', 'paid', 'picking', 'packed')
       and (v_todos or public._sec_c1_pos_ve_pedido(o.id))
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.envios_por_definir() from public, anon;
grant execute on function public.envios_por_definir() to authenticated;
