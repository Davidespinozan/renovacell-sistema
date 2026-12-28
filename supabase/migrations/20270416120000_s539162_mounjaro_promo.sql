-- S539162 (28 dic 2026, Claudia): el MOUNJARO Vial 2.5 mg estaba en promoción a $1,500 y se capturó a $1,650; la clienta
-- pagó $5,050 (ya con la promo) y el pedido quedó en $5,200 con «pago parcial». Se corrige el precio del renglón y el total;
-- el estado de pago se recalcula (queda pagado). Solo si el pedido sigue exactamente como estaba.
do $$
declare v_id uuid; v_st text;
begin
  select o.id into v_id from public.orders o
   where o.external_ref = 'S539162' and o.total = 5200 and coalesce(o.shipping_cost, 0) = 0;
  if v_id is null then raise exception 'S539162: el pedido ya no está como se revisó (total 5200)'; end if;
  perform public._w1_trusted(true);
  update public.order_items set unit_price = 1500 where id = 'acede758-9f6a-4ed5-bb2c-0e9dad283e9c' and order_id = v_id and unit_price = 1650 and qty = 1;
  if not found then raise exception 'S539162: el renglón de Mounjaro no está a 1650'; end if;
  update public.orders set total = 5050 where id = v_id;
  v_st := public._w2_recalc_payment_status(v_id);
  perform public._w1_trusted(false);
  if v_st <> 'paid' then raise exception 'S539162: el pago quedó en %', v_st; end if;
  perform public.log_audit('Precio corregido', 'S539162', 'MOUNJARO Vial 2.5 mg $1,650 → $1,500 (estaba en promoción; Claudia, 28 dic). Total $5,200 → $5,050; pagado.', 'Sistema');
end $$;
