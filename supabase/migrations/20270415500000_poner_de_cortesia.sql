-- PONER DE CORTESÍA (18 dic 2026, Toño: «el golden placenta serum va de cortesía al igual que el costo de envío, solo pagó el
-- stoplip, pero no me deja modificarlo»). El pedido ya había salido y «Modificar pedido» solo vive antes de Almacén.
-- Aquí no cambian productos ni cantidades ni inventario: solo el dinero. Solo Dirección, con motivo, y nunca si ya hay
-- factura, link de pago abierto, pago por revisar o si lo cobrado supera el nuevo total. La lista que llega es la completa:
-- lo que se desmarca vuelve a su precio. Solo funciones (sin tocar tablas).
create or replace function public.pedido_cortesia(p_order uuid, p_productos uuid[], p_envio boolean, p_motivo text, p_quitar_descuento boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  o public.orders; i record; v_motivo text := btrim(coalesce(p_motivo, '')); v_prods uuid[] := coalesce(p_productos, '{}');
  v_prev jsonb; v_desc jsonb; v_pct numeric := 0; v_base numeric; v_nuevo_precio numeric; v_lista numeric; v_antes numeric; v_despues numeric := 0;
  v_envio_antes numeric; v_envio numeric; v_envio_normal numeric; v_total numeric; v_cobrado numeric; v_meta jsonb; v_ent jsonb;
  v_nombre text; v_txt text; v_estado text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if public.auth_role() is distinct from 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección puede poner una cortesía en un pedido' using errcode = 'insufficient_privilege'; end if;
  if length(v_motivo) < 5 or length(v_motivo) > 300 then raise exception 'MOTIVO_REQUERIDO: escribe por qué va de cortesía' using errcode = 'check_violation'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe'; end if;
  if o.status in ('cancelled', 'draft') then raise exception 'CORTESIA_NO_SE_PUEDE: el pedido está cancelado' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
    raise exception 'CORTESIA_NO_SE_PUEDE: el pedido ya tiene factura; primero hay que cancelarla' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.pago_links l where l.order_id = p_order and l.estado = 'solicitado') then
    raise exception 'CORTESIA_NO_SE_PUEDE: tiene un link de pago abierto; cancélalo primero porque el monto cambia' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.payment_claims c where c.order_id = p_order and c.resolved_at is null) then
    raise exception 'CORTESIA_NO_SE_PUEDE: hay un pago del cliente por revisar; revísalo primero' using errcode = 'check_violation'; end if;
  v_desc := o.shipping_meta -> 'descuento';
  if v_desc ->> 'estado' = 'pendiente' then raise exception 'CORTESIA_NO_SE_PUEDE: tiene un descuento por aprobar; resuélvelo primero' using errcode = 'check_violation'; end if;
  if exists (select 1 from unnest(v_prods) x where not exists (select 1 from public.order_items oi where oi.order_id = p_order and oi.product_id = x)) then
    raise exception 'CORTESIA_INVALIDA: un producto marcado no está en el pedido' using errcode = 'check_violation'; end if;
  if p_quitar_descuento and not (v_desc ->> 'tipo' = 'especial' and v_desc ->> 'estado' = 'aplicado' and jsonb_typeof(v_desc -> 'productos') is distinct from 'array') then
    raise exception 'CORTESIA_INVALIDA: ese descuento no se puede quitar aquí' using errcode = 'check_violation'; end if;
  if v_desc ->> 'estado' = 'aplicado' and not coalesce(p_quitar_descuento, false) then v_pct := coalesce((v_desc ->> 'pct')::numeric, 0); end if;
  v_prev := coalesce(o.shipping_meta -> 'cortesia', '{}'::jsonb);
  select coalesce(sum(qty * unit_price), 0) into v_antes from public.order_items where order_id = p_order;

  perform set_config('app.trusted', 'on', true);
  for i in select id, product_id, qty, unit_price, precio_lista from public.order_items where order_id = p_order and unit_price is not null loop
    v_base := coalesce(i.precio_lista, i.unit_price); v_nuevo_precio := i.unit_price; v_lista := i.precio_lista;
    if i.product_id = any (v_prods) then v_nuevo_precio := 0; v_lista := v_base;
    elsif coalesce(v_prev -> 'productos', '[]'::jsonb) ? i.product_id::text or coalesce(p_quitar_descuento, false) then
      if v_pct > 0 and public._descuento_aplica_a(v_desc, i.product_id) then v_nuevo_precio := round(v_base * (1 - v_pct / 100), 2); v_lista := v_base;
      else v_nuevo_precio := v_base; v_lista := null; end if;
    end if;
    update public.order_items set unit_price = v_nuevo_precio, precio_lista = v_lista where id = i.id and (unit_price, precio_lista) is distinct from (v_nuevo_precio, v_lista);
    v_despues := v_despues + i.qty * v_nuevo_precio;
  end loop;

  v_envio_antes := coalesce(o.shipping_cost, 0);
  v_envio_normal := case when coalesce((v_prev ->> 'envio')::boolean, false) then coalesce((v_prev ->> 'envio_normal')::numeric, v_envio_antes) else v_envio_antes end;
  v_envio := case when coalesce(p_envio, false) then 0 else v_envio_normal end;
  v_total := round(coalesce(o.total, 0) - v_antes + v_despues - v_envio_antes + v_envio, 2);
  if v_total <= 0 then raise exception 'CORTESIA_INVALIDA: deja al menos un producto que sí se cobre' using errcode = 'check_violation'; end if;
  select coalesce(cobrado_neto, 0) into v_cobrado from public.v_order_money where order_id = p_order;
  if coalesce(v_cobrado, 0) > v_total then
    raise exception 'CORTESIA_NO_SE_PUEDE: el cliente ya pagó % y el nuevo total sería %; primero registra el reembolso', to_char(v_cobrado, 'FM$999,999,990.00'), to_char(v_total, 'FM$999,999,990.00') using errcode = 'check_violation'; end if;

  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  v_meta := coalesce(o.shipping_meta, '{}'::jsonb) - 'cortesia';
  if coalesce(p_quitar_descuento, false) then v_meta := v_meta - 'descuento'; end if;
  v_ent := v_meta -> 'entrega';
  if v_ent is not null and v_envio is distinct from v_envio_antes then
    v_ent := v_ent || jsonb_build_object('flete', v_envio);
    if v_envio = 0 then v_ent := v_ent || jsonb_build_object('motivo', coalesce(nullif(v_ent ->> 'motivo', ''), 'Envío de cortesía'));
    elsif v_ent ->> 'motivo' = 'Envío de cortesía' then v_ent := v_ent - 'motivo'; end if;
    v_meta := v_meta || jsonb_build_object('entrega', v_ent);
  end if;
  if cardinality(v_prods) > 0 or coalesce(p_envio, false) then
    v_meta := v_meta || jsonb_build_object('cortesia', jsonb_build_object('productos', to_jsonb(v_prods), 'envio', coalesce(p_envio, false), 'envio_normal', v_envio_normal,
                                           'motivo', v_motivo, 'por', auth.uid(), 'por_nombre', v_nombre, 'at', now()));
  end if;
  update public.orders set total = v_total, shipping_cost = v_envio, shipping_meta = v_meta where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
  v_estado := public._w2_recalc_payment_status(p_order);

  select string_agg(x, ', ') into v_txt from (
    select p.name as x from public.products p where p.id = any (v_prods) union all select 'el envío' where coalesce(p_envio, false)) t;
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (p_order, left(case when v_txt is null then 'Se quitó la cortesía' else 'De cortesía: ' || v_txt end || case when coalesce(p_quitar_descuento, false) then '. Se quitó el descuento de ' || (v_desc ->> 'pct') || ' %' else '' end
          || '. El total pasó de ' || to_char(o.total, 'FM$999,999,990.00') || ' a ' || to_char(v_total, 'FM$999,999,990.00') || '. Motivo: ' || v_motivo, 1000), auth.uid(), v_nombre);
  perform public.log_audit('Cortesía en el pedido', coalesce(o.external_ref, p_order::text),
    jsonb_build_object('motivo', v_motivo, 'de_cortesia', v_txt, 'quito_descuento', coalesce(p_quitar_descuento, false), 'descuento_antes', v_desc,
                       'total_antes', o.total, 'total', v_total, 'envio_antes', v_envio_antes, 'envio', v_envio)::text, null);
  return jsonb_build_object('folio', o.external_ref, 'total_antes', o.total, 'total', v_total, 'envio', v_envio, 'estado_pago', v_estado);
end $$;
revoke all on function public.pedido_cortesia(uuid, uuid[], boolean, text, boolean) from public, anon;
grant execute on function public.pedido_cortesia(uuid, uuid[], boolean, text, boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.pedido_modificar(p_order uuid, p_lines jsonb, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_list uuid; v_vq jsonb; ln jsonb; pid uuid; q int; up numeric; v_prev numeric;
  v_sub numeric := 0; v_items jsonb := '[]'::jsonb; v_antes jsonb; v_ent jsonb; v_flete numeric; v_extras numeric; v_nuevo_flete numeric;
  v_cp text; o2 jsonb; v_total numeric; v_motivo text := nullif(btrim(coalesce(p_motivo, '')), ''); v_estado text; v_vistos uuid[] := '{}';
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe'; end if;
  if not (v_rol = 'admin' or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección o la vendedora del pedido lo pueden modificar';
  end if;
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se modifica el pedido'; end if;
  if length(v_motivo) > 300 then raise exception 'MOTIVO_REQUERIDO: el motivo es demasiado largo'; end if;

  -- Cuándo se puede (nada ha salido de Almacén ni está en un proceso que dependa del contenido).
  if o.status in ('cancelled', 'draft') then raise exception 'PEDIDO_NO_MODIFICABLE: el pedido está cancelado'; end if;
  if o.status in ('packed', 'shipped', 'delivered', 'fulfilled') then raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya se preparó o ya salió de Almacén'; end if;
  if coalesce(o.shipping_meta ->> 'channel', '') = 'pos' then raise exception 'PEDIDO_NO_MODIFICABLE: una venta de mostrador ya se entregó; usa Devolver / Corregir'; end if;
  if exists (select 1 from public.inventory_movements m where m.order_id = p_order) or exists (select 1 from public.order_items i where i.order_id = p_order and i.lot_id is not null) then
    raise exception 'PEDIDO_NO_MODIFICABLE: Almacén ya sacó producto de inventario para este pedido';
  end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya tiene guía o envío';
  end if;
  if exists (select 1 from public.pago_links l where l.order_id = p_order and l.estado = 'solicitado') then
    raise exception 'PEDIDO_NO_MODIFICABLE: tiene un link de pago con tarjeta abierto; cancélalo primero (el monto cambiaría)';
  end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
    raise exception 'PEDIDO_NO_MODIFICABLE: la factura de este pedido ya se timbró o se está timbrando';
  end if;

  -- Renglones nuevos: mismas reglas que crear_pedido.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'PEDIDO_SIN_RENGLONES: el pedido debe tener al menos un producto'; end if;
  if jsonb_array_length(p_lines) > 100 then raise exception 'PEDIDO_INVALIDO: demasiados renglones'; end if;
  if o.doctor_id is not null then select price_list_id into v_list from public.profiles where id = o.doctor_id; end if;
  if v_list is null and o.customer_id is not null then select c.price_list_id into v_list from public.customers c where c.id = o.customer_id; end if;   -- PRECIO PÚBLICO
  v_vq := public._qty_volumen(p_lines);
  select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'qty', i.qty, 'unit_price', i.unit_price) order by i.created_at, i.id), '[]'::jsonb), coalesce(sum(i.qty * i.unit_price), 0)
    into v_antes, v_prev from public.order_items i where i.order_id = p_order;
  for ln in select * from jsonb_array_elements(p_lines) loop
    pid := nullif(ln ->> 'product_id', '')::uuid;
    q := (ln ->> 'qty')::int;
    if pid is null then raise exception 'PEDIDO_INVALIDO: producto inválido'; end if;
    if pid = any (v_vistos) then raise exception 'PEDIDO_INVALIDO: un producto aparece dos veces; junta sus cantidades'; end if;
    v_vistos := v_vistos || pid;
    if q is null or q <= 0 or q > 100000 then raise exception 'PEDIDO_INVALIDO: cantidad inválida'; end if;
    if not exists (select 1 from public.products where id = pid and active) then raise exception 'PRODUCTO_INACTIVO: un producto no existe o ya no está activo'; end if;
    up := public.precio_de(pid, v_list, q, coalesce((v_vq ->> pid::text)::int, q));
    if up is null then raise exception 'PRODUCTO_SIN_PRECIO: un producto no tiene precio autorizado'; end if;
    -- Lo que ya estaba en el pedido nunca sube de precio.
    select least(up, min(coalesce(i.precio_lista, i.unit_price))) into up from public.order_items i where i.order_id = p_order and i.product_id = pid and i.unit_price is not null having count(*) > 0;
    if up is null then up := public.precio_de(pid, v_list, q, coalesce((v_vq ->> pid::text)::int, q)); end if;
    -- DESCUENTOS (8 dic 2026): el descuento ya aplicado se vuelve a aplicar sobre el precio normal.
    -- CORTESÍA (18 dic 2026): lo que Dirección puso de cortesía sigue en $0 al modificar el pedido.
    if coalesce(o.shipping_meta -> 'cortesia' -> 'productos', '[]'::jsonb) ? pid::text then
      v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', pid, 'qty', q, 'unit_price', 0, 'precio_lista', up));
    elsif o.shipping_meta -> 'descuento' ->> 'estado' = 'aplicado' and coalesce((o.shipping_meta -> 'descuento' ->> 'pct')::numeric, 0) > 0 and public._descuento_aplica_a(o.shipping_meta -> 'descuento', pid) then
      v_sub := v_sub + round(up * (1 - (o.shipping_meta -> 'descuento' ->> 'pct')::numeric / 100), 2) * q;
      v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', pid, 'qty', q, 'unit_price', round(up * (1 - (o.shipping_meta -> 'descuento' ->> 'pct')::numeric / 100), 2), 'precio_lista', up));
    else
      v_sub := v_sub + up * q;
      v_items := v_items || jsonb_build_array(jsonb_build_object('product_id', pid, 'qty', q, 'unit_price', up));
    end if;
  end loop;

  -- Envío: el de la regla se recalcula con el nuevo importe; un ajuste manual o una cotización de paquetería se respetan.
  v_ent := o.shipping_meta -> 'entrega';
  v_flete := coalesce(o.shipping_cost, 0);
  v_extras := coalesce((v_ent ->> 'extras_flete')::numeric, 0);
  v_nuevo_flete := v_flete;
  if v_ent is not null and v_ent ? 'opcion' and not (v_ent ? 'servicio') and not (v_ent ? 'motivo')
     and (v_ent ->> 'flete') is not null and (v_ent ->> 'flete_regla') is not null and (v_ent ->> 'flete')::numeric = (v_ent ->> 'flete_regla')::numeric then
    v_cp := nullif(btrim(coalesce(o.shipping_meta -> 'address' ->> 'cp', v_ent ->> 'cp', '')), '');
    begin
      select x into o2 from jsonb_array_elements(public.entrega_opciones('staff', v_sub, v_cp, now()) -> 'opciones') x where x ->> 'id' = v_ent ->> 'opcion';
    exception when others then o2 := null;
    end;
    if o2 is not null and (o2 ->> 'flete') is not null then
      v_nuevo_flete := (o2 ->> 'flete')::numeric + v_extras;
      v_ent := v_ent || jsonb_build_object('flete', (o2 ->> 'flete')::numeric, 'flete_regla', (o2 ->> 'flete')::numeric, 'subtotal', v_sub);
    end if;
  end if;
  v_total := v_sub + v_nuevo_flete;

  -- Escribir: renglones, total, envío y «sobre pedido» recalculado.
  perform set_config('app.trusted', 'on', true);
  delete from public.order_items where order_id = p_order;
  insert into public.order_items (order_id, product_id, qty, unit_price, precio_lista)
  select p_order, (x ->> 'product_id')::uuid, (x ->> 'qty')::int, (x ->> 'unit_price')::numeric, nullif(x ->> 'precio_lista', '')::numeric from jsonb_array_elements(v_items) x;
  update public.orders
     set total = v_total, shipping_cost = v_nuevo_flete,
         shipping_meta = (coalesce(shipping_meta, '{}'::jsonb) - 'sobre_pedido') || case when v_ent is not null then jsonb_build_object('entrega', v_ent) else '{}'::jsonb end
   where id = p_order;
  perform set_config('app.trusted', '', true);
  perform public._sobre_pedido_marcar(p_order);
  v_estado := public._w2_recalc_payment_status(p_order);

  perform public.log_audit('Pedido modificado', coalesce(o.external_ref, p_order::text),
    jsonb_build_object('motivo', v_motivo, 'antes', jsonb_build_object('renglones', v_antes, 'subtotal', v_prev, 'envio', v_flete, 'total', o.total),
                       'despues', jsonb_build_object('renglones', v_items, 'subtotal', v_sub, 'envio', v_nuevo_flete, 'total', v_total), 'estado_pago', v_estado)::text, null);
  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'total_antes', o.total, 'total', v_total, 'subtotal', v_sub, 'envio', v_nuevo_flete,
                            'envio_antes', v_flete, 'estado_pago', v_estado);
end;
$function$;
