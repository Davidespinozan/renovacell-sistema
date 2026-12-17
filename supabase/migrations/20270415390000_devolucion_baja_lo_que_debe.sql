-- ============================================================================
-- 16 dic 2026 (David/Toño · S372839 Michelle López: mandaron 3 Saxenda, se quedó 1 y regresó 2; debía $15,000).
-- DEVOLUCIÓN QUE BAJA LO QUE DEBE: cuando Almacén registra la devolución de un pedido que NO está facturado y lo
-- cobrado no pasa del nuevo total, se le quita al pedido lo que regresó (cantidad del renglón y total, con el mismo
-- descuento que tuvo) y queda una nota. Si ya se pagó de más o está facturado, no se toca: sigue el reembolso de
-- Dirección. El regreso de un CAMBIO de producto no ajusta (cambio_recibir lo marca).
-- Solo funciones; no toca tablas.
-- Rollback: volver a aplicar recibir_devolucion / cambio_recibir / cfdi_preparar previos y drop _devolucion_ajustar_venta.
-- ============================================================================
create or replace function public._devolucion_ajustar_venta(p_return uuid)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  o public.orders; r record; v_item public.order_items; v_items numeric; v_factor numeric; v_cobrado numeric;
  v_red numeric := 0; v_txt text := ''; v_nuevo numeric; v_trusted text := coalesce(current_setting('app.trusted', true), ''); v_nombre text;
begin
  select x.* into o from public.orders x join public.stock_returns s on s.order_id = x.id where s.id = p_return for update of x;
  if not found then return null; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = o.id and f.status = 'timbrado') then
    return jsonb_build_object('ajustado', false, 'motivo', 'facturado');
  end if;
  select coalesce(sum(qty * unit_price), 0) into v_items from public.order_items where order_id = o.id and qty > 0;
  if v_items <= 0 then return jsonb_build_object('ajustado', false, 'motivo', 'sin_renglones'); end if;
  v_factor := least(1, greatest(0, (coalesce(o.total, 0) - coalesce(o.shipping_cost, 0)) / v_items));
  -- 1) cuánto se quita
  for r in select l.product_id, sum(l.qty)::int as q, min(l.order_item_id::text)::uuid as item
             from public.stock_return_lines l where l.return_id = p_return group by l.product_id loop
    select * into v_item from public.order_items i
     where i.order_id = o.id and (i.id = r.item or (r.item is null and i.product_id = r.product_id)) and i.qty > 0
     order by (i.id = r.item) desc, i.qty desc limit 1;
    if v_item.id is null then return jsonb_build_object('ajustado', false, 'motivo', 'renglon_no_encontrado'); end if;
    v_red := v_red + round(least(r.q, v_item.qty) * coalesce(v_item.unit_price, 0) * v_factor, 2);
  end loop;
  v_nuevo := greatest(coalesce(o.total, 0) - v_red, 0);
  select coalesce(cobrado_neto, 0) into v_cobrado from public.v_order_money where order_id = o.id;
  if v_cobrado > v_nuevo then return jsonb_build_object('ajustado', false, 'motivo', 'ya_pagado'); end if;
  if v_red <= 0 then return jsonb_build_object('ajustado', false, 'motivo', 'sin_importe'); end if;
  -- 2) se aplica
  for r in select l.product_id, sum(l.qty)::int as q, min(l.order_item_id::text)::uuid as item, p.name
             from public.stock_return_lines l left join public.products p on p.id = l.product_id
            where l.return_id = p_return group by l.product_id, p.name loop
    select * into v_item from public.order_items i
     where i.order_id = o.id and (i.id = r.item or (r.item is null and i.product_id = r.product_id)) and i.qty > 0
     order by (i.id = r.item) desc, i.qty desc limit 1;
    update public.order_items set qty = greatest(qty - r.q, 0) where id = v_item.id;
    v_txt := v_txt || case when v_txt = '' then '' else ', ' end || least(r.q, v_item.qty) || ' × ' || coalesce(r.name, 'producto');
  end loop;
  perform set_config('app.trusted', 'on', true);
  update public.orders set total = v_nuevo where id = o.id;
  perform set_config('app.trusted', v_trusted, true);
  perform public._w2_recalc_payment_status(o.id);
  select full_name into v_nombre from public.profiles where id = auth.uid();
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (o.id, left('Devolución: el cliente regresó ' || v_txt || '. Se le quitó ' || to_char(v_red, 'FM$999,999,990.00')
          || ' del pedido; ahora el total es ' || to_char(v_nuevo, 'FM$999,999,990.00') || '.', 1000), auth.uid(), v_nombre);
  begin
    perform public.log_audit('Devolución ajusta la venta', coalesce(o.external_ref, o.id::text),
      v_txt || ' · ' || o.total || ' → ' || v_nuevo, 'Almacén');
  exception when others then null; end;
  return jsonb_build_object('ajustado', true, 'quitado', v_red, 'total', v_nuevo, 'texto', v_txt);
end;
$function$;
revoke all on function public._devolucion_ajustar_venta(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.recibir_devolucion(p_op_id uuid, p_order uuid, p_lines jsonb, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_o record; r record; v_out int; v_prev_ret int; v_item uuid; v_n int := 0; v_q int := 0;
  v_ajuste jsonb;
begin
  if not (public.auth_role() = any (array['admin','warehouse'])) then
    raise exception 'NO_AUTORIZADO: sin permiso para recibir devoluciones';
  end if;
  v_req := jsonb_build_object('order', p_order, 'lines', p_lines, 'notes', p_notes);
  v_prev := public._w1_op_begin(p_op_id, 'recepcion_devolucion', v_req);
  if v_prev is not null then return v_prev; end if;

  select id, status into v_o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: no hay devolución sin pedido previo'; end if;
  if v_o.status = 'cancelled' or exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'DEVOLUCION_NO_PERMITIDA: el pedido está cancelado';
  end if;
  if v_o.status not in ('shipped','delivered','fulfilled') then
    raise exception 'DEVOLUCION_NO_PERMITIDA: el pedido está % %', v_o.status,
      case when v_o.status = 'packed' then ' (si no ha salido, cancélalo)' else '' end;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'RENGLONES_REQUERIDOS';
  end if;

  for r in select x.lot_id, x.qty, x.inspection from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text) loop
    if r.qty is null or r.qty <= 0 then raise exception 'CANTIDAD_INVALIDA: cada renglón debe ser mayor a cero'; end if;
    if r.inspection is null or r.inspection not in ('ok','dañado') then
      raise exception 'INSPECCION_REQUERIDA: indica ok o dañado por renglón';
    end if;
    if r.lot_id is null or not exists (select 1 from public.lots where id = r.lot_id) then raise exception 'LOTE_INEXISTENTE'; end if;
  end loop;

  for r in select x.lot_id, sum(x.qty) as q from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text) group by x.lot_id loop
    select coalesce(sum(-m.change), 0) into v_out from public.inventory_movements m
     where m.order_id = p_order and m.lot_id = r.lot_id and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null));
    if v_out = 0 then raise exception 'LOTE_NO_SURTIDO_EN_PEDIDO: el lote % no salió en este pedido', r.lot_id; end if;
    select coalesce(sum(qty), 0) into v_prev_ret from public.stock_return_lines where order_id = p_order and lot_id = r.lot_id;
    if r.q + v_prev_ret > v_out then
      raise exception 'DEVOLUCION_EXCEDE_SURTIDO: lote %: surtido %, ya devuelto %, solicitado %', r.lot_id, v_out, v_prev_ret, r.q;
    end if;
  end loop;

  insert into public.stock_returns (id, order_id, origin, notes, created_by)
  values (p_op_id, p_order, 'devolucion', nullif(btrim(p_notes), ''), v_uid);

  for r in
    select x.lot_id, x.qty, x.inspection, x.notes, l.product_id, l.expiry_date
      from jsonb_to_recordset(p_lines) as x(lot_id uuid, qty int, inspection text, notes text)
      join public.lots l on l.id = x.lot_id
  loop
    select case when count(distinct m.order_item_id) = 1 then min(m.order_item_id::text)::uuid end into v_item
      from public.inventory_movements m
     where m.order_id = p_order and m.lot_id = r.lot_id and m.reason in ('surtido','venta');
    insert into public.stock_return_lines (return_id, order_id, order_item_id, product_id, lot_id, qty,
                                           inspection, inspected_by, inspected_at, notes)
    values (p_op_id, p_order, v_item, r.product_id, r.lot_id, r.qty,
            case when public.lote_caducado(r.expiry_date) then 'caducado' else r.inspection end,
            v_uid, now(), nullif(btrim(r.notes), ''));
    v_n := v_n + 1; v_q := v_q + r.qty;
  end loop;

  -- DEVOLUCIÓN QUE BAJA LO QUE DEBE (16 dic 2026): pedido sin pagar y sin factura → se le quita lo que regresó.
  -- No aplica al regreso de un cambio de producto (ese no es devolución de venta).
  if coalesce(current_setting('app.devolucion_de_cambio', true), '') <> 'on' then
    v_ajuste := public._devolucion_ajustar_venta(p_op_id);
  end if;
  v_res := jsonb_build_object('status', 'applied', 'return_id', p_op_id, 'order_id', p_order, 'renglones', v_n, 'cantidad', v_q, 'ajuste', v_ajuste);
  return public._w1_op_finish(p_op_id, 'recepcion_devolucion', v_req, v_res);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cambio_recibir(p_op_id uuid, p_cambio uuid, p_lines jsonb, p_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c record; v_folio text; v_res jsonb;
begin
  select id, order_id, regreso_paga into c from public.order_cambios where id = p_cambio;
  if not found then raise exception 'CAMBIO_INEXISTENTE: ese cambio de producto no existe' using errcode = 'check_violation'; end if;
  if c.regreso_paga = 'sin_regreso' then raise exception 'CAMBIO_SIN_REGRESO: en ese cambio el producto no regresa' using errcode = 'check_violation'; end if;
  select external_ref into v_folio from public.orders where id = c.order_id;
  perform set_config('app.devolucion_de_cambio', 'on', true);
  v_res := public.recibir_devolucion(p_op_id, c.order_id, p_lines,
             coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Cambio de producto de ' || coalesce(v_folio, '')));
  perform set_config('app.devolucion_de_cambio', '', true);
  insert into public.cambio_devoluciones (return_id, cambio_id) values (p_op_id, p_cambio) on conflict (return_id) do nothing;
  return v_res || jsonb_build_object('cambio_id', p_cambio);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cfdi_preparar(p_doc uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.fiscal_documents; o record; cs record; env public.fiscal_concepto_envio; v_falta text[] := '{}'; v_lineas jsonb; v_cobros jsonb; v_suma numeric;
begin
  if not public._cfdi_vendedor_doc(p_doc) then perform public._pf_autorizar(); end if;   -- Ventas: sus pedidos
  select * into d from public.fiscal_documents where id = p_doc;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE' using errcode = 'check_violation'; end if;
  select x.id, x.external_ref, x.status, x.payment_status, x.total, coalesce(x.shipping_cost, 0) shipping_cost, coalesce(x.currency, 'MXN') currency into o
    from public.orders x where x.id = d.order_id;
  select razon_social, rfc, regimen_fiscal, cp into cs from public.company_settings where id = 'default';
  select * into env from public.fiscal_concepto_envio where id = 'envio';

  select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', i.qty, 'unit_price', i.unit_price, 'precio_lista', i.precio_lista,
           'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
           'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by i.created_at, i.id), '[]'::jsonb),
         coalesce(sum(i.qty * i.unit_price), 0)
    into v_lineas, v_suma
    from public.order_items i join public.products p on p.id = i.product_id left join public.product_fiscal f on f.product_id = i.product_id
   where i.order_id = d.order_id and i.qty > 0;   -- DEVOLUCIÓN (16 dic 2026): renglón devuelto completo no se factura

  -- FACTURAR EN PARTES (28 nov 2026): una parte factura SOLO sus renglones (cantidad e importe propios) y su parte del envío.
  if d.parte is not null then
    select coalesce(jsonb_agg(jsonb_build_object('product_id', pl.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', pl.qty,
             'unit_price', round(pl.importe / pl.qty, 6), 'importe', pl.importe,
             'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
             'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by pl.ord), '[]'::jsonb),
           coalesce(sum(pl.importe), 0)
      into v_lineas, v_suma
      from (select (x ->> 'product_id')::uuid product_id, (x ->> 'qty')::numeric qty, (x ->> 'importe')::numeric importe, ord
              from jsonb_array_elements(d.parte -> 'lineas') with ordinality t(x, ord)) pl
      join public.products p on p.id = pl.product_id left join public.product_fiscal f on f.product_id = pl.product_id;
    v_falta := v_falta || public._cfdi_partes_errores(d.order_id);
    o.total := (d.parte ->> 'total')::numeric;
    o.shipping_cost := coalesce((d.parte ->> 'envio')::numeric, 0);
  end if;

  -- CORREGIR Y VOLVER A TIMBRAR: cada cobro trae su tipo de tarjeta (crédito 04 / débito 28) si se anotó al cobrar.
  v_cobros := public._cfdi_cobros(d.order_id);

  if d.status <> 'pendiente' then v_falta := v_falta || ('La solicitud está en estado ' || d.status || '.'); end if;
  if o.status = 'cancelled' then v_falta := v_falta || 'El pedido está cancelado.'::text; end if;
  if o.payment_status <> 'paid' then v_falta := v_falta || 'El pedido debe estar pagado.'::text; end if;
  -- SOBRE PEDIDO (dueño, 26 nov 2026): no se factura hasta recibir la mercancía y surtir el pedido.
  -- ENTREGAS PARCIALES: el complemento no se factura; el pedido original ya incluye todo.
  if public._es_complemento(d.order_id) then v_falta := v_falta || 'Es el envío de lo que faltaba de otro pedido: se factura en el pedido original.'::text; end if;
  if public._pedido_esperando_mercancia(d.order_id) then v_falta := v_falta || 'Pedido sobre pedido: se factura cuando llegue la mercancía y se surta.'::text; end if;
  if nullif(btrim(coalesce(cs.rfc, '')), '') is null or nullif(btrim(coalesce(cs.razon_social, '')), '') is null
     or nullif(btrim(coalesce(cs.regimen_fiscal, '')), '') is null or coalesce(cs.cp, '') !~ '^[0-9]{5}$' then
    v_falta := v_falta || 'Faltan datos fiscales del emisor (Configuración): RFC, razón social, régimen o CP.'::text;
  end if;
  v_falta := v_falta || coalesce((select array_agg(x.nombre || ': falta ' || array_to_string(x.faltantes, ', ') order by x.nombre) from public.pedido_fiscalmente_listo(d.order_id) x), '{}');
  if o.shipping_cost > 0 and not coalesce(env.validado, false) then
    v_falta := v_falta || 'Envío: configura y valida su clave SAT en Revisión fiscal.'::text;
  end if;
  if abs(v_suma + o.shipping_cost - o.total) > 0.005 then
    v_falta := v_falta || ('El total del pedido (' || o.total || ') no cuadra con sus renglones más el envío (' || (v_suma + o.shipping_cost) || '): revísalo antes de facturar.');
  end if;

  return jsonb_build_object('doc_id', d.id, 'status', d.status, 'receiver', d.receiver,
    'order', jsonb_build_object('id', o.id, 'folio', o.external_ref, 'status', o.status, 'payment_status', o.payment_status, 'total', o.total, 'shipping_cost', o.shipping_cost, 'currency', o.currency),
    'lineas', v_lineas,
    'envio', case when o.shipping_cost > 0 and env.id is not null then jsonb_build_object('clave_prod_serv', env.clave_prod_serv, 'clave_unidad', env.clave_unidad,
               'objeto_imp', env.objeto_imp, 'tratamiento_iva', env.tratamiento_iva, 'iva_tasa', env.iva_tasa, 'descripcion_fiscal', env.descripcion_fiscal, 'validado', env.validado) end,
    'cobros', v_cobros,
    'emisor', jsonb_build_object('rfc', upper(btrim(coalesce(cs.rfc, ''))), 'razon_social', cs.razon_social, 'regimen_fiscal', cs.regimen_fiscal, 'cp', cs.cp),
    'parte', d.parte,
    -- CORREGIR Y VOLVER A TIMBRAR: la forma/método que Facturación fijó al corregir (null = se toma de los cobros).
    'forma_pago', d.forma_pago, 'metodo_pago', d.metodo_pago,
    'faltantes', to_jsonb(v_falta), 'listo', coalesce(array_length(v_falta, 1), 0) = 0);
end;
$function$;
