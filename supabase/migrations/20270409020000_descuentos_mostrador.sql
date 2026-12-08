-- ============================================================================
-- DESCUENTOS EN CAJA DE MOSTRADOR (8 dic 2026, continuación de 20270408990000_descuentos).
-- vender_pos acepta la misma petición `shipping_meta.descuento` que crear_pedido:
-- · Empleado y cortesía vigente: se aplican al momento (precio_lista = normal, unit_price = rebajado).
-- · Especial de Dirección: se aplica al momento. Especial de Ventas: el producto sale (mostrador entrega al momento) pero
--   la venta queda POR COBRAR, con el descuento pendiente; cuando Dirección lo aprueba baja el total y se cobra.
-- Parches en sitio (abortan si el ancla no está exactamente una vez).
-- ============================================================================

create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

-- 1. variables
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '  v_vq jsonb;   -- MAYOREO-REGLAS',
  '  v_desc jsonb; v_pct numeric := 0;   -- DESCUENTOS
  v_vq jsonb;   -- MAYOREO-REGLAS');

select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '  v_vq := public._qty_volumen(p_lines);',
  '  v_vq := public._qty_volumen(p_lines);
  -- DESCUENTOS (8 dic 2026) · el servidor valida la petición; el especial de Ventas queda pendiente.
  v_desc := public._descuento_normalizar(p_shipping_meta -> ''descuento'', p_customer_id);
  v_pct := case when v_desc ->> ''estado'' = ''aplicado'' then (v_desc ->> ''pct'')::numeric else 0 end;');
-- 2. total con descuento
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '    if up is null then raise exception ''Producto % sin precio válido'', pid; end if;
    tot := tot + up * qty;',
  '    if up is null then raise exception ''Producto % sin precio válido'', pid; end if;
    if v_pct > 0 then up := round(up * (1 - v_pct / 100), 2); end if;
    tot := tot + up * qty;');

-- 3. especial pendiente: sale el producto, se cobra después
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '  if p_efectivo_recibido is not null and v_metodo = ''efectivo'' and p_efectivo_recibido < tot then',
  '  if v_desc ->> ''estado'' = ''pendiente'' and v_metodo <> ''credito'' then v_metodo := ''por_cobrar''; end if;
  if p_efectivo_recibido is not null and v_metodo = ''efectivo'' and p_efectivo_recibido < tot then');

-- 4. el pedido guarda el descuento validado (nunca el del navegador)
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '  v_meta := v_meta - ''cobro'';',
  '  v_meta := v_meta - ''cobro'' - ''descuento'';
  if v_desc is not null then v_meta := coalesce(v_meta, ''{}''::jsonb) || jsonb_build_object(''descuento'', v_desc); end if;');
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  'values (p_order_id, p_folio, p_doctor_id, p_customer_id, tot, ''MXN'', ''delivered'', p_payment_method,',
  'values (p_order_id, p_folio, p_doctor_id, p_customer_id, tot, ''MXN'', ''delivered'', case when v_metodo = ''por_cobrar'' then ''por_cobrar'' else p_payment_method end,');

-- 5. renglones con precio normal y precio cobrado
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '    pid := (ln.j ->> ''product_id'')::uuid; qty := (ln.j ->> ''qty'')::int;
    insert into public.order_items (order_id, product_id, lot_id, qty, unit_price)',
  '    pid := (ln.j ->> ''product_id'')::uuid; qty := (ln.j ->> ''qty'')::int;
    up := public.precio_de(pid, null, qty, coalesce((v_vq ->> pid::text)::int, qty));
    insert into public.order_items (order_id, product_id, lot_id, qty, unit_price, precio_lista)');
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '            qty, public.precio_de(pid, null, qty, coalesce((v_vq ->> pid::text)::int, qty)))
    returning id into v_item;',
  '            qty, case when v_pct > 0 then round(up * (1 - v_pct / 100), 2) else up end, case when v_pct > 0 then up end)
    returning id into v_item;');

-- 6. custodia (eventos): la línea lleva el precio cobrado
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '           public.precio_de(l.product_id, null, (p_lines -> x.line_index ->> ''qty'')::int, coalesce((v_vq ->> l.product_id::text)::int, (p_lines -> x.line_index ->> ''qty'')::int)),
           p_order_id, v_items[x.line_index + 1],',
  '           (select oi.unit_price from public.order_items oi where oi.id = v_items[x.line_index + 1]),
           p_order_id, v_items[x.line_index + 1],');

-- 7. cortesía usada / aviso a Dirección
select pg_temp._parchar('public.vender_pos(uuid,text,numeric,text,uuid,jsonb,jsonb,jsonb,boolean,jsonb,uuid,numeric,uuid)'::regprocedure,
  '  perform public._w1_op_finish(p_order_id, ''venta_pos'', v_req,',
  '  perform public._descuento_post(p_order_id, v_desc);
  perform public._w1_op_finish(p_order_id, ''venta_pos'', v_req,');

-- 8. aprobar un descuento de mostrador: la venta ya se entregó (status delivered) pero sigue sin cobrarse, así que el
--    precio todavía se puede ajustar. Sigue prohibido en cancelados y con factura.
select pg_temp._parchar('public.descuento_resolver(uuid,boolean,text)'::regprocedure,
  '  if o.status in (''cancelled'', ''packed'', ''shipped'', ''delivered'', ''fulfilled'') then',
  '  if o.status = ''cancelled'' then');
