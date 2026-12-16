-- ============================================================================
-- 16 dic 2026 (Toño: «¿cómo se enteran los vendedores de que su pedido ya puede ser surtido, para que cambien la
-- entrega?»). Al dar de alta un lote de un producto que esperaban pedidos sobre pedido, además del aviso a Almacén
-- y Dirección, a CADA vendedor le llega el aviso de SU pedido (campana + celular). Si el pedido es «Envío por
-- definir» (nota «No darle salida» abierta), el aviso le dice que confirme la entrega y dé salida.
-- Solo funciones; no toca tablas.
-- Rollback: volver a aplicar _sobre_pedido_llego de 20270408000000.
-- ============================================================================
create or replace function public._sobre_pedido_llego()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_folios text; v_prod text; r record; v_seller uuid; v_hold boolean;
begin
  if new.product_id is null or coalesce(new.quantity, 0) <= 0 then return new; end if;
  select string_agg(o.external_ref, ', ' order by o.created_at) into v_folios
    from public.orders o
   where o.status in ('pending_payment', 'paid') and o.shipping_meta -> 'sobre_pedido' @> jsonb_build_array(jsonb_build_object('product_id', new.product_id));
  if v_folios is null then return new; end if;
  select name into v_prod from public.products where id = new.product_id;
  perform public._cc_notificar('sobre_pedido_llego', null, null, array['warehouse', 'packing', 'admin'],
    format('Llegó %s: ya se pueden surtir los pedidos sobre pedido %s', coalesce(v_prod, 'mercancía'), v_folios), 'g_pedidos', 'sobre_pedido:' || new.id::text);

  -- A cada vendedor, su pedido.
  for r in
    select o.id, o.external_ref, o.shipping_meta, o.status from public.orders o
     where o.status in ('pending_payment', 'paid') and o.shipping_meta -> 'sobre_pedido' @> jsonb_build_array(jsonb_build_object('product_id', new.product_id))
  loop
    begin
      v_seller := coalesce(nullif(r.shipping_meta ->> 'seller_profile_id', '')::uuid,
                           (select p.id from public.profiles p where p.email = coalesce(r.shipping_meta ->> 'seller', public.order_vendor_email(r.id)) and p.active limit 1));
      if v_seller is null then continue; end if;
      v_hold := exists (select 1 from public.order_notas n where n.order_id = r.id and n.esperar and n.resuelta_at is null);
      perform public._cc_notificar('sobre_pedido_llego_vendedor', null, array[v_seller], null,
        format('Llegó %s para tu pedido %s%s. %s', coalesce(v_prod, 'la mercancía'), coalesce(r.external_ref, ''),
               coalesce(' · ' || nullif(btrim(r.shipping_meta -> 'customer' ->> 'name'), ''), ''),
               case when v_hold then 'Confirma con el cliente la entrega y en Notas del pedido presiona «Ya se puede dar salida».'
                    when r.status = 'pending_payment' then 'En cuanto se confirme el pago, Almacén lo surte.'
                    else 'Almacén ya lo puede surtir.' end),
        'mis_ventas', 'sobre_pedido_vend:' || new.id::text || ':' || r.id::text);
    exception when others then
      raise warning 'aviso al vendedor no emitido: %', sqlerrm;
    end;
  end loop;
  return new;
exception when others then
  raise warning 'aviso sobre pedido no emitido: %', sqlerrm;
  return new;
end;
$function$;
