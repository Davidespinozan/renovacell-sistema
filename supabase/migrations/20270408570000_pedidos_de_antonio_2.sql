-- CORRECCIÓN ÚNICA (2 dic 2026, autorizada por el dueño): 4 pedidos más de clientes de Antonio: S195763 (Magda Alejandra Cuevas,
-- capturado por Alejandra) y 3 que quedaron sin vendedor (Renato Vera, María de la Luz Gómez, Luis Clemente Gil). Igual que la
-- corrección anterior (20270408560000): quedaron capturados antes de que él pasara esos clientes a su cartera. El dueño pidió que sean de Antonio y que
-- Alejandra no aparezca como vendedora. La regla de vendedor inmutable (CX-0c) NO se abre: el candado se apaga solo dentro
-- de esta transacción, para estos 4 pedidos exactos, y vuelve a encenderse al terminar. La bitácora (orders_audit_trigger)
-- sigue registrando el cambio y el pedido guarda de quién era en shipping_meta.vendedor_corregido.
do $$
declare
  v_toño constant uuid := '130e5fe4-15d0-41a5-bdea-744dad5d8b49';
  v_n int;
begin
  alter table public.orders disable trigger orders_guard_trg;

  update public.orders o
     set shipping_meta = coalesce(o.shipping_meta, '{}'::jsonb)
       || jsonb_build_object(
            'seller', 'antonio@goldenplacenta.com',
            'seller_profile_id', v_toño::text,
            'seller_origen', 'cartera',
            'vendedor_corregido', jsonb_build_object(
              'antes', o.shipping_meta ->> 'seller',
              'fecha', now(),
              'motivo', 'Cliente de Antonio; corrección autorizada por el dueño (2 dic 2026)'))
   where o.external_ref in ('S195763','S220936','S583825','S055597')
     and coalesce(o.shipping_meta ->> 'seller', '') in ('alejandra@goldenplacenta.com', '');
  get diagnostics v_n = row_count;

  alter table public.orders enable trigger orders_guard_trg;

  if v_n <> 4 then
    raise exception 'Se esperaban 4 pedidos y se corrigieron %', v_n;
  end if;
end $$;
