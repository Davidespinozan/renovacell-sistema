-- URGENTE (4 dic 2026): «El pedido NO se creó. record "new" has no field ""». El trigger del CRM también corre en
-- cobros y créditos, cuyo NEW no tiene shipping_meta; PL/pgSQL no corta el AND y leía new.shipping_meta. Se separa la
-- revisión del complemento (solo en orders) con IF anidado y lectura por jsonb.
create or replace function public._crm_tr_pedido()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_table_name = 'orders' then
    if coalesce(to_jsonb(new) -> 'shipping_meta', '{}'::jsonb) ? 'complemento_de' then return new; end if;   -- el complemento no es otra venta
  end if;
  begin
    if tg_table_name = 'orders' then perform public._crm_pedido((to_jsonb(new) ->> 'id')::uuid); else perform public._crm_pedido((to_jsonb(new) ->> 'order_id')::uuid); end if;   -- pedido / cobro / crédito
  exception when others then raise warning 'CRM: pedido: %', sqlerrm;
  end;
  return new;
end;
$function$;
