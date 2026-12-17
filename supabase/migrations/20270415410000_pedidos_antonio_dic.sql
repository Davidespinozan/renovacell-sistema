-- CORRECCIÓN ÚNICA (16 dic 2026, autorizada por David: «sí, pásalas»): 3 pedidos que Antonio capturó a clientes suyos (Odoo = Antonio Gallardo) cuando el
-- reparto del 28 nov los tenía en la cartera de otro vendedor. Mismo patrón que 20270408560000: el candado del vendedor
-- inmutable (CX-0c) se apaga solo dentro de esta transacción, para estos 3 folios con su vendedor esperado, y vuelve a
-- encenderse; el pedido guarda de quién era en shipping_meta.vendedor_corregido. Aplicada fuera de 9–18 h Culiacán.
-- La cartera de esos clientes ya se corrigió en 20270415400000_cartera_antonio_odoo.sql.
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
              'motivo', 'Cliente de Antonio; corrección autorizada por el dueño (16 dic 2026)'))
   where (o.external_ref, o.shipping_meta ->> 'seller') in (
           ('S361035', 'roberto@goldenplacenta.com'),
           ('S540747', 'alejandra@goldenplacenta.com'),
           ('S306649', 'alejandra@goldenplacenta.com'));
  get diagnostics v_n = row_count;

  alter table public.orders enable trigger orders_guard_trg;

  if v_n <> 3 then
    raise exception 'Se esperaban 3 pedidos y se corrigieron %', v_n;
  end if;
end $$;
