-- 11 dic 2026 · David «de la manera más pro»: la devolución de un cambio queda LIGADA a ese cambio.
--  · cambio_devoluciones (devolución → cambio; el caso Rocío se liga a su cambio).
--  · cambio_recibir: recibe lo que regresa de un cambio (misma regla que recibir_devolucion) y lo amarra al cambio,
--    en una sola transacción e idempotente por op_id.
--  · cambio_crear: Almacén no decide cobrar el envío (solo sin costo o cortesía).
-- stock_returns es append-only (auditoría): la liga vive en su propia tabla, también de solo inserción.
create table if not exists public.cambio_devoluciones (
  return_id uuid primary key references public.stock_returns(id) on delete restrict,
  cambio_id uuid not null references public.order_cambios(id) on delete restrict,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists cambio_devoluciones_cambio_idx on public.cambio_devoluciones (cambio_id);
alter table public.cambio_devoluciones enable row level security;
drop policy if exists cambio_devoluciones_leer on public.cambio_devoluciones;
create policy cambio_devoluciones_leer on public.cambio_devoluciones for select to authenticated
  using (public.auth_role() in ('admin', 'pos', 'billing', 'warehouse', 'packing'));
revoke insert, update, delete on public.cambio_devoluciones from authenticated, anon;

-- Caso Rocío (S527983): su devolución ya registrada se liga a su cambio.
insert into public.cambio_devoluciones (return_id, cambio_id, created_by)
select '6774e607-8dd9-4e66-8ed9-7d5f4acd86c5', '89bf34f5-ec8f-44d6-8080-c9aea1cb6326', null
 where exists (select 1 from public.stock_returns where id = '6774e607-8dd9-4e66-8ed9-7d5f4acd86c5')
   and exists (select 1 from public.order_cambios where id = '89bf34f5-ec8f-44d6-8080-c9aea1cb6326')
on conflict do nothing;

create or replace function public.cambio_recibir(p_op_id uuid, p_cambio uuid, p_lines jsonb, p_notes text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
  c record; v_folio text; v_res jsonb;
begin
  select id, order_id, regreso_paga into c from public.order_cambios where id = p_cambio;
  if not found then raise exception 'CAMBIO_INEXISTENTE: ese cambio de producto no existe' using errcode = 'check_violation'; end if;
  if c.regreso_paga = 'sin_regreso' then raise exception 'CAMBIO_SIN_REGRESO: en ese cambio el producto no regresa' using errcode = 'check_violation'; end if;
  select external_ref into v_folio from public.orders where id = c.order_id;
  v_res := public.recibir_devolucion(p_op_id, c.order_id, p_lines,
             coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Cambio de producto de ' || coalesce(v_folio, '')));
  insert into public.cambio_devoluciones (return_id, cambio_id) values (p_op_id, p_cambio) on conflict (return_id) do nothing;
  return v_res || jsonb_build_object('cambio_id', p_cambio);
end;
$function$;
revoke all on function public.cambio_recibir(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.cambio_recibir(uuid, uuid, jsonb, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cambio_crear(p_op_id uuid, p_order uuid, p_items jsonb, p_motivo text, p_regreso_paga text, p_flete numeric, p_cortesia boolean, p_junto_con uuid, p_nota text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); v_rol text := public.auth_role();
  o record; v_h_status text; v_h_ref text; v_h_cust uuid; v_h_meta jsonb; v_bad int; v_n int;
  v_c1 uuid := gen_random_uuid(); v_ref text; v_meta jsonb; v_ent jsonb; v_flete numeric; v_items jsonb; v_mot text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if exists (select 1 from public.order_cambios where id = p_op_id) then
    return (select jsonb_build_object('cambio_id', c.id, 'folio', r.external_ref, 'status', 'already_applied')
              from public.order_cambios c left join public.orders r on r.id = c.reenvio_id where c.id = p_op_id);
  end if;
  select id, status, external_ref, customer_id, doctor_id, currency, shipping_meta into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse') or (v_rol = 'pos' and (public._jefe_ventas() or (o.shipping_meta ->> 'seller_profile_id') = v_uid::text or (o.shipping_meta ->> 'placed_by_id') = v_uid::text))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o la vendedora del pedido abren un cambio' using errcode = 'insufficient_privilege';
  end if;
  if v_rol = 'warehouse' and not coalesce(p_cortesia, false) and coalesce(p_flete, 0) > 0 then
    raise exception 'COBRO_NO_PERMITIDO: el cobro del envío lo decide Ventas o Dirección; regístralo sin costo o pídeselo a la vendedora' using errcode = 'insufficient_privilege';
  end if;
  if o.shipping_meta ? 'complemento_de' then raise exception 'CAMBIO_SOBRE_COMPLEMENTO: abre el cambio en el pedido original' using errcode = 'check_violation'; end if;
  if o.status not in ('shipped', 'delivered', 'fulfilled') then
    raise exception 'CAMBIO_NO_PERMITIDO: el pedido todavía no sale (está %); si hay que cambiar algo, regrésalo a preparar', o.status using errcode = 'check_violation';
  end if;
  if v_mot is null then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia' using errcode = 'check_violation'; end if;
  if coalesce(p_regreso_paga, '') not in ('cliente', 'empresa', 'sin_regreso') then raise exception 'REGRESO_INVALIDO' using errcode = 'check_violation'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'PIEZAS_REQUERIDAS: elige qué se cambia' using errcode = 'check_violation'; end if;

  -- cada renglón: del pedido, cantidad > 0 y sin pasar lo pedido menos lo ya cambiado antes
  select count(*) into v_bad
    from jsonb_to_recordset(p_items) as i(order_item_id uuid, qty int)
    left join public.order_items oi on oi.id = i.order_item_id and oi.order_id = p_order
   where oi.id is null or coalesce(i.qty, 0) <= 0
      or i.qty + coalesce((select sum((e ->> 'qty')::int) from public.order_cambios c, jsonb_array_elements(c.items) e
                            where c.order_id = p_order and (e ->> 'order_item_id')::uuid = i.order_item_id), 0) > oi.qty;
  if v_bad > 0 then raise exception 'PIEZAS_INVALIDAS: una cantidad no es válida o pasa de lo que se vendió' using errcode = 'check_violation'; end if;

  select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'product_id', oi.product_id, 'producto', p.name, 'qty', i.qty) order by oi.created_at, oi.id)
    into v_items
    from jsonb_to_recordset(p_items) as i(order_item_id uuid, qty int)
    join public.order_items oi on oi.id = i.order_item_id join public.products p on p.id = oi.product_id;

  if p_junto_con is not null then
    select status, external_ref, customer_id, shipping_meta into v_h_status, v_h_ref, v_h_cust, v_h_meta from public.orders where id = p_junto_con;
    if not found or v_h_status in ('cancelled', 'draft') or v_h_cust is distinct from o.customer_id then
      raise exception 'JUNTO_CON_INVALIDO: debe ser un pedido vigente del mismo cliente' using errcode = 'check_violation';
    end if;
  end if;

  v_flete := case when coalesce(p_cortesia, false) then 0 else greatest(coalesce(p_flete, 0), 0) end;

  select count(*) into v_n from public.orders where shipping_meta ->> 'complemento_de' = p_order::text and shipping_meta ->> 'complemento_tipo' = 'cambio';
  v_ref := coalesce(o.external_ref, left(p_order::text, 8)) || '-C' || (v_n + 1);
  while exists (select 1 from public.orders where external_ref = v_ref) loop v_n := v_n + 1; v_ref := coalesce(o.external_ref, left(p_order::text, 8)) || '-C' || (v_n + 1); end loop;

  select coalesce(jsonb_object_agg(k, o.shipping_meta -> k), '{}'::jsonb) into v_meta
    from unnest(array['customer','seller','seller_profile_id','seller_origen','placed_by_id','placed_by','address','location_id','aviso_cliente','method']) k
   where o.shipping_meta ? k;
  v_ent := case when p_junto_con is not null then v_h_meta -> 'entrega' else o.shipping_meta -> 'entrega' end;
  if v_ent is not null then
    v_ent := (v_ent - 'extras' - 'extras_flete') || jsonb_build_object('flete', v_flete);
    if p_junto_con is null then v_ent := (v_ent - 'horario' - 'programada') || jsonb_build_object('salida', public.hoy_local()::text, 'llega_desde', null, 'llega_hasta', null); end if;
    v_meta := v_meta || jsonb_build_object('entrega', v_ent);
  end if;
  if p_junto_con is not null and v_h_meta ? 'address' then v_meta := v_meta || jsonb_build_object('address', v_h_meta -> 'address'); end if;
  v_meta := v_meta || jsonb_build_object('complemento_de', p_order, 'complemento_folio', o.external_ref, 'complemento_origen', p_order,
                                         'complemento_tipo', 'cambio', 'cambio_id', p_op_id)
                   || case when p_junto_con is not null then jsonb_build_object('junto_con', p_junto_con, 'junto_con_folio', v_h_ref) else '{}'::jsonb end;

  insert into public.order_cambios (id, order_id, reenvio_id, junto_con, items, motivo, regreso_paga, reenvio_cobro, flete, nota, created_by)
  values (p_op_id, p_order, null, p_junto_con, v_items, left(v_mot, 500), p_regreso_paga,
          case when coalesce(p_cortesia, false) then 'cortesia' when v_flete > 0 then 'cobrado' else 'gratis' end, v_flete,
          nullif(btrim(coalesce(p_nota, '')), ''), v_uid);

  insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_status, shipping_cost, shipping_meta, payment_method)
  values (v_c1, v_ref, o.doctor_id, o.customer_id, v_flete, coalesce(o.currency, 'MXN'),
          case when v_flete > 0 then 'pending_payment' else 'paid' end, case when v_flete > 0 then 'pending' else 'paid' end,
          v_flete, v_meta, case when v_flete > 0 then 'transferencia' else null end);
  insert into public.order_items (order_id, product_id, qty, unit_price)
  select v_c1, (e ->> 'product_id')::uuid, (e ->> 'qty')::int, 0 from jsonb_array_elements(v_items) e;
  update public.order_cambios set reenvio_id = v_c1 where id = p_op_id;

  -- 11 dic 2026 · Alberto: «no me salió nada». Almacén se entera de que va a regresar producto (lo recibe en
  -- Devoluciones) y, si Almacén lo registró, la vendedora y Dirección se enteran del reenvío.
  if v_rol <> 'warehouse' then
    perform public._cc_notificar('cambio_producto', null, null, array['warehouse'],
      'Cambio de producto de ' || coalesce(o.external_ref, '') || ': '
        || case when p_regreso_paga = 'sin_regreso' then 'el producto no regresa' else 'va a regresar producto, recíbelo en Devoluciones' end
        || '. Reenvío ' || v_ref || case when v_h_ref is not null then ' va en la misma caja que ' || v_h_ref else '' end || '.',
      'devoluciones', 'cambio:' || p_op_id::text);
  else
    perform public._cc_notificar('cambio_producto', null,
      case when (o.shipping_meta ->> 'seller_profile_id') ~ '^[0-9a-f-]{36}$' then array[(o.shipping_meta ->> 'seller_profile_id')::uuid] else null end,
      array['admin'],
      'Almacén registró un cambio de producto de ' || coalesce(o.external_ref, '') || ': reenvío ' || v_ref || ' sin costo'
        || case when v_flete > 0 then ' (envío por cobrar)' else '' end || '.',
      'mis_ventas', 'cambio:' || p_op_id::text);
  end if;

  perform public.log_audit('Cambio de producto', o.external_ref, jsonb_build_object('reenvio', v_ref, 'motivo', v_mot, 'flete', v_flete, 'junto_con', v_h_ref)::text, null);
  return jsonb_build_object('cambio_id', p_op_id, 'folio', v_ref, 'flete', v_flete, 'status', 'applied');
end;
$function$;
;

grant execute on function public.cambio_crear(uuid, uuid, jsonb, text, text, numeric, boolean, uuid, text) to authenticated, service_role;
