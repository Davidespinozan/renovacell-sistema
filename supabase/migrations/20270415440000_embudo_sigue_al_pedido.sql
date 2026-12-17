-- EMBUDO DE VENTAS · las ventas corregidas a Antonio también son suyas en el embudo (16 dic 2026, David: «¿ya no hay
-- ninguna venta de su cartera que le aparezca en el sistema a alguien más?»).
--   Las correcciones de vendedor del 2 dic (20270408560000 / 20270408570000) y del 16 dic (20270415410000) cambiaron el
--   vendedor del PEDIDO, pero la oportunidad «ganado» que el embudo crea por cada pedido (_crm_pedido) guardó al vendedor
--   de ese momento, y _crm_reacomodar solo mueve oportunidades abiertas. En «Embudo de ventas» 7 ventas seguían a nombre
--   de Alejandra ($167,400.18), 1 de Roberto ($6,750) y 4 sin vendedor ($35,000), todas de pedidos que ya son de Antonio.
--   Aquí la oportunidad toma el vendedor de su pedido, solo para esos 12 folios y solo si el pedido ya es de Antonio.
--   No cambia etapa ni monto; queda un renglón en el historial de la oportunidad. No toca pedidos ni comisiones.
--   Regla para la próxima corrección de vendedor de un pedido: corregir también crm_oportunidades.seller_profile_id.
-- Rollback: crm_oportunidad_eventos (motivo de abajo) dice de quién era cada una.
do $$
declare
  v_toño constant uuid := '130e5fe4-15d0-41a5-bdea-744dad5d8b49';
  v_n int;
begin
  create temp table _op on commit drop as
    select x.id, x.etapa, x.seller_profile_id as anterior
      from public.crm_oportunidades x
      join public.orders o on o.id = x.order_id
     where o.external_ref in ('S220936','S055597','S583825','S410770','S833814','S195763','S884386','S627475','S322097',
                              'S361035','S540747','S306649')
       and o.shipping_meta ->> 'seller_profile_id' = v_toño::text
       and x.seller_profile_id is distinct from v_toño;
  select count(*) into v_n from _op;
  if v_n <> 12 then
    raise exception 'EMBUDO: se esperaban 12 oportunidades y hay %; revisar antes de aplicar', v_n;
  end if;

  update public.crm_oportunidades x set seller_profile_id = v_toño, updated_at = now() from _op m where x.id = m.id;
  insert into public.crm_oportunidad_eventos (oportunidad_id, etapa_anterior, etapa_nueva, motivo, automatico, actor)
    select m.id, m.etapa, m.etapa,
           'Vendedor corregido: el pedido es de Antonio (antes ' || coalesce((select coalesce(p.meta ->> 'name', p.full_name) from public.profiles p where p.id = m.anterior), 'sin vendedor') || ')',
           true, null
      from _op m;

  if exists (select 1 from public.crm_oportunidades x join public.orders o on o.id = x.order_id
              where o.shipping_meta ->> 'seller_profile_id' = v_toño::text and x.seller_profile_id is distinct from v_toño) then
    raise exception 'EMBUDO: quedan oportunidades de pedidos de Antonio a nombre de otro';
  end if;
end $$;
