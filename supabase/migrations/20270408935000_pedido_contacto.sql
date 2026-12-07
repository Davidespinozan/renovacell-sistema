-- CONTACTO DEL CLIENTE EN ALMACÉN (7 dic 2026, Alberto: «en los datos de la persona debe salirme su número y su correo»).
-- Almacén no lee la tabla customers (RLS: solo Dirección/Ventas); esta función le da SOLO teléfono y correo del cliente de
-- un pedido, para la guía. Solo personal (Dirección, Ventas, Almacén, Empaque, Facturación). Rollback: drop function.
create or replace function public.pedido_contacto(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare o record; c record;
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'pos', 'warehouse', 'packing', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select id, customer_id, shipping_meta into o from public.orders where id = p_order;
  if not found then return null; end if;
  select phone, email into c from public.customers where id = coalesce(o.customer_id, nullif(o.shipping_meta -> 'customer' ->> 'id', '')::uuid);
  return jsonb_build_object(
    'telefono', coalesce(nullif(btrim(c.phone), ''), nullif(btrim(o.shipping_meta -> 'customer' ->> 'phone'), '')),
    'correo', nullif(btrim(c.email), ''));
end;
$$;
revoke all on function public.pedido_contacto(uuid) from public, anon;
grant execute on function public.pedido_contacto(uuid) to authenticated;
