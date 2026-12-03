-- CORRECCIÓN ÚNICA (2 dic 2026, autorizada por el dueño): 5 pedidos de clientes de Antonio quedaron capturados a nombre de
-- Alejandra (o sin vendedor) antes de que él pasara esos clientes a su cartera. El dueño pidió que sean de Antonio y que
-- Alejandra no aparezca como vendedora. La regla de vendedor inmutable (CX-0c) NO se abre: el candado se apaga solo dentro
-- de esta transacción, para estos 5 pedidos exactos, y vuelve a encenderse al terminar. La bitácora (orders_audit_trigger)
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
   where o.external_ref in ('S833814','S884386','S627475','S322097','S410770')
     and coalesce(o.shipping_meta ->> 'seller', '') in ('alejandra@goldenplacenta.com', '');
  get diagnostics v_n = row_count;

  alter table public.orders enable trigger orders_guard_trg;

  if v_n <> 5 then
    raise exception 'Se esperaban 5 pedidos y se corrigieron %', v_n;
  end if;
end $$;
