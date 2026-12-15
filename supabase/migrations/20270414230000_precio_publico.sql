-- PRECIO PÚBLICO (14 dic 2026, Claudia: «necesito poner precio público a un cliente, es necesario meter un pedido»).
--  · price_lists.precio_fijo: la lista manda su precio tal cual (sin escalones de mayoreo ni promociones).
--  · Lista «Público» (precio fijo). Su precio por producto se captura en Productos.
--  · customers.price_list_id: la ficha del cliente elige su lista; si tiene cuenta del portal, también su perfil.
--  · precio_de respeta la lista de precio fijo; crear_pedido / pedido_modificar / cc_cotizacion_crear toman la lista de la ficha.
alter table public.price_lists add column if not exists precio_fijo boolean not null default false;
insert into public.price_lists (id, name, is_default, sort, precio_fijo)
values ('00000000-0000-4000-c000-000000000002', 'Público', false, 1, true)
on conflict (id) do update set precio_fijo = true;

alter table public.customers add column if not exists price_list_id uuid references public.price_lists(id) on delete set null;

-- Qué lista tiene un cliente (para que la captura muestre el precio que se va a cobrar) sin leer la tabla de clientes.
create or replace function public.lista_precios_de(p_customer uuid, p_doctor uuid)
 returns uuid language sql stable security definer set search_path to 'public'
as $function$
  select case when public.auth_role() in ('admin', 'billing', 'pos', 'warehouse', 'packing', 'comm') then
    coalesce((select p.price_list_id from public.profiles p where p.id = p_doctor),
             (select c.price_list_id from public.customers c where c.id = p_customer),
             (select p.price_list_id from public.customers c join public.profiles p on p.id = c.profile_id where c.id = p_customer))
  end;
$function$;
revoke all on function public.lista_precios_de(uuid, uuid) from public, anon;
grant execute on function public.lista_precios_de(uuid, uuid) to authenticated, service_role;

-- Solo Dirección (admin) asigna la lista del cliente; se refleja en su cuenta del portal si la tiene.
create or replace function public.cliente_lista_precios(p_customer uuid, p_list uuid)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare c record; v_nombre text;
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección cambia la lista de precios de un cliente' using errcode = 'insufficient_privilege'; end if;
  select id, full_name as name, profile_id into c from public.customers where id = p_customer for update;
  if not found then raise exception 'CLIENTE_INEXISTENTE' using errcode = 'check_violation'; end if;
  if p_list is not null then
    select name into v_nombre from public.price_lists where id = p_list;
    if v_nombre is null then raise exception 'LISTA_INEXISTENTE' using errcode = 'check_violation'; end if;
  end if;
  update public.customers set price_list_id = p_list where id = p_customer;
  if c.profile_id is not null then update public.profiles set price_list_id = p_list where id = c.profile_id; end if;
  perform public.log_audit('Lista de precios del cliente', coalesce(c.name, p_customer::text), coalesce(v_nombre, 'Normal'), null);
  return jsonb_build_object('customer_id', p_customer, 'lista', p_list, 'nombre', coalesce(v_nombre, 'Normal'));
end;
$function$;
revoke all on function public.cliente_lista_precios(uuid, uuid) from public, anon;
grant execute on function public.cliente_lista_precios(uuid, uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.precio_de(p_product uuid, p_list uuid, p_qty integer, p_qty_volumen integer)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_claim_rol text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  v_rol_sesion text := coalesce(current_setting('role', true), '');
  v_base numeric; v_vol numeric; v_promo numeric;
begin
  if not (v_claim_rol = 'service_role' or (v_claim_rol = '' and v_rol_sesion not in ('authenticated', 'anon'))) then
    if public.auth_role() = any (array['admin', 'billing', 'pos', 'warehouse', 'packing', 'comm']) then
      null;
    elsif public.puede_ver_precio()
          and (p_list is null or p_list = (select p.price_list_id from public.profiles p where p.id = auth.uid())) then
      null;
    else
      raise exception 'PRECIO_NO_AUTORIZADO: no tienes acceso a este precio' using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- PRECIO PÚBLICO (14 dic 2026, Claudia): una lista de PRECIO FIJO manda tal cual (sin escalones ni promociones).
  -- Si el producto no tiene precio en esa lista, se cobra como a cualquier cliente.
  if p_list is not null and exists (select 1 from public.price_lists l where l.id = p_list and l.precio_fijo) then
    select pp.price into v_base from public.product_prices pp where pp.product_id = p_product and pp.list_id = p_list;
    if v_base is not null then return v_base; end if;
    p_list := null;
  end if;

  select coalesce(
           (select pp.price from public.product_prices pp where pp.product_id = p_product and pp.list_id = p_list),
           (select pr.price from public.products pr where pr.id = p_product))
    into v_base;
  -- MAYOREO-REGLAS · el escalón por volumen se busca con la cantidad que cuenta en el pedido (nunca menos que la real).
  select pv.price into v_vol from public.product_volume_prices pv
   where pv.product_id = p_product and pv.active and pv.min_quantity <= greatest(p_qty, coalesce(p_qty_volumen, p_qty))
   order by pv.min_quantity desc limit 1;
  -- PROMO-1 · la promoción vigente entra como un candidato más (con las piezas reales): nunca más que el precio normal.
  v_promo := public._promo_precio(p_product, p_list, p_qty);
  return (select min(x) from unnest(array[v_base, v_vol, v_promo]) x);
end;
$function$;

CREATE OR REPLACE FUNCTION public.crear_pedido(p_order_id uuid, p_folio text, p_doctor_id uuid, p_lines jsonb, p_shipping_meta jsonb DEFAULT NULL::jsonb, p_invoice_requested boolean DEFAULT false, p_customer_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ln jsonb; pid uuid; q int; up numeric; tot numeric := 0;
  list uuid; act boolean; out_items jsonb := '[]'::jsonb;
  v_cname text; v_cphone text; v_meta jsonb; v_folio text; v_intento int;
  v_cust uuid; v_cust_profile uuid;
  v_attr jsonb; v_placed text;
  v_vq jsonb := public._qty_volumen(p_lines); v_desc jsonb; v_pct numeric := 0; v_lista numeric;   -- DESCUENTOS (8 dic 2026)   -- MAYOREO-REGLAS · cantidad que cuenta para el volumen
begin
  if p_doctor_id is null and p_customer_id is null then
    raise exception 'FALTA_IDENTIDAD: el pedido requiere doctor_id o customer_id';
  end if;
  if not (
    (public.auth_role() = 'doctor' and p_doctor_id = auth.uid() and public.is_verified())
    or public.auth_role() = any (array['admin','pos'])
  ) then
    raise exception 'No autorizado';
  end if;
  -- CX-0b · CUENTA COMERCIAL del pedido, decidida en el servidor.
  --   Doctor (portal): SU cuenta, derivada de la identidad autenticada (_cc_chk_customer: customers.profile_id = auth.uid()
  --   y activa). p_customer_id solo se acepta si ES esa cuenta; cualquier otra (ajena, inexistente o inactiva) → el MISMO
  --   error genérico (no se puede sondear si una cuenta existe ni de quién es).
  --   ⇢ B2B-3 sustituye SOLO esta derivación por: cuenta seleccionada + membresía activa + permiso de compra.
  --   Personal (admin/pos): cualquier cuenta activa (facultad existente); si además hay comprador, la pareja debe ser
  --   coherente: la cuenta ligada a ese comprador, o una cuenta sin portal cuando el comprador no tiene cuenta ligada.
  if public.auth_role() = 'doctor' then
    v_cust := public._cc_chk_customer(auth.uid());
    if p_customer_id is not null and p_customer_id is distinct from v_cust then
      raise exception 'CUENTA_NO_AUTORIZADA: el pedido solo puede crearse para tu propia cuenta' using errcode = 'insufficient_privilege';
    end if;
    if v_cust is not null then
      select full_name, phone into v_cname, v_cphone from public.customers where id = v_cust;
    end if;
  else
    v_cust := p_customer_id;
    if v_cust is not null then
      select full_name, phone, profile_id into v_cname, v_cphone, v_cust_profile from public.customers where id = v_cust and active = true;
      if not found then raise exception 'CUSTOMER_INEXISTENTE: customer inexistente o inactivo'; end if;
      if p_doctor_id is not null
         and v_cust_profile is distinct from p_doctor_id
         and (v_cust_profile is not null or exists (select 1 from public.customers c where c.profile_id = p_doctor_id)) then
        raise exception 'PAR_INCONSISTENTE: el comprador y la cuenta comercial no corresponden';
      end if;
    end if;
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'El pedido no tiene renglones';
  end if;
  if exists (select 1 from public.orders where id = p_order_id) then
    return (select jsonb_build_object('order_id', o.id, 'total', o.total, 'folio', o.external_ref, 'idempotent', true)
            from public.orders o where o.id = p_order_id);
  end if;

  if p_doctor_id is not null then
    select price_list_id into list from public.profiles where id = p_doctor_id;
  end if;
  -- PRECIO PÚBLICO (14 dic 2026): la lista también puede venir de la ficha del cliente.
  if list is null and coalesce(v_cust, p_customer_id) is not null then
    select c.price_list_id into list from public.customers c where c.id = coalesce(v_cust, p_customer_id);
  end if;

  v_desc := public._descuento_normalizar(p_shipping_meta -> 'descuento', v_cust);
  v_pct := case when v_desc ->> 'estado' = 'aplicado' then (v_desc ->> 'pct')::numeric else 0 end;
  for ln in select * from jsonb_array_elements(p_lines) loop
    pid := nullif(ln ->> 'product_id','')::uuid;
    q   := (ln ->> 'qty')::int;
    if pid is null then raise exception 'Producto inválido'; end if;
    if q is null or q <= 0 then raise exception 'Cantidad inválida (debe ser > 0)'; end if;
    select active into act from public.products where id = pid;
    if not found then raise exception 'Producto % no existe', pid; end if;
    if act is not true then raise exception 'Producto % no está activo', pid; end if;
    up := public.precio_de(pid, list, q, coalesce((v_vq ->> pid::text)::int, q));   -- ← precio autorizado con CANTIDAD (volumen, reglas del pedido)
    if up is null then raise exception 'Producto % sin precio válido', pid; end if;
    v_lista := null;
    if v_pct > 0 then v_lista := up; up := round(up * (1 - v_pct / 100), 2); end if;
    tot := tot + up * q;
    out_items := out_items || jsonb_build_array(jsonb_build_object('product_id', pid, 'qty', q, 'unit_price', up, 'precio_lista', v_lista));
  end loop;

  -- CX-0b · el snapshot del cliente lo escribe SOLO el servidor (el que venga del navegador se descarta).
  -- CX-0c · lo mismo la ATRIBUCIÓN: seller / seller_profile_id / seller_origen / placed_by del navegador se descartan.
  v_meta := p_shipping_meta - 'customer' - 'seller' - 'seller_profile_id' - 'seller_origen' - 'placed_by' - 'descuento';
  if v_cust is not null then
    v_meta := jsonb_set(coalesce(v_meta, '{}'::jsonb), '{customer}', jsonb_build_object('id', v_cust, 'name', v_cname, 'phone', v_cphone), true);
  end if;
  -- CX-0c · D2: vendedor = cartera (el capturista NO es vendedor). Sin asignación válida o no resoluble → sin vendedor.
  v_attr := public._cx0c_atribucion(v_cust, p_doctor_id);
  v_meta := coalesce(v_meta, '{}'::jsonb) || case when v_attr ->> 'estado' = 'cartera'
      then jsonb_build_object('seller', v_attr ->> 'seller', 'seller_profile_id', v_attr ->> 'seller_profile_id', 'seller_origen', 'cartera')
      else jsonb_build_object('seller_origen', case when v_attr ->> 'estado' = 'no_resoluble' then 'no_resoluble' else 'sin_vendedor' end) end;
  -- CX-0c · D4/D5: capturista del SERVIDOR. «Checkout canónico (CC-6)» solo si el checkout canónico marcó ESTE pedido
  -- (app.cc_checkout_pedido = p_order_id, fijado por cc_checkout_confirmar justo antes y borrado justo después).
  if public.auth_role() = 'doctor' then
    v_placed := case when current_setting('app.cc_checkout_pedido', true) = p_order_id::text
                     then 'Checkout canónico (CC-6)' else 'Pedido directo del portal' end;
  elsif public.auth_role() = 'admin' then
    v_placed := 'Administración';
  else
    select coalesce(nullif(btrim(full_name), ''), 'Ventas') || ' (Ventas)' into v_placed from public.profiles where id = auth.uid();
  end if;
  v_meta := v_meta || jsonb_build_object('placed_by', coalesce(v_placed, 'Ventas'), 'placed_by_id', auth.uid());
  if v_desc is not null then v_meta := v_meta || jsonb_build_object('descuento', v_desc); end if;

  -- FOLIO: el del cliente solo si viene y no existe; si no, el del servidor (único, no reciclable).
  -- Ante una colisión CONCURRENTE (dos clientes con el mismo folio, o la secuencia alcanzando un folio
  -- histórico), el índice único lo detecta y se reintenta con folio del servidor: nunca un duplicado,
  -- nunca un pedido perdido.
  v_folio := nullif(btrim(coalesce(p_folio, '')), '');
  if v_folio is null or exists (select 1 from public.orders where external_ref = v_folio) then v_folio := public.siguiente_folio(); end if;
  for v_intento in 1..5 loop
    begin
      insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_method, payment_status, invoice_requested, shipping_meta)
      values (p_order_id, v_folio, p_doctor_id, v_cust, tot, 'MXN', 'pending_payment', 'contra_pedido', 'pending', coalesce(p_invoice_requested, false), v_meta);
      exit;
    exception when unique_violation then
      if v_intento = 5 then raise; end if;
      v_folio := public.siguiente_folio();
    end;
  end loop;

  insert into public.order_items (order_id, product_id, qty, unit_price, precio_lista)
  select p_order_id, (i->>'product_id')::uuid, (i->>'qty')::int, (i->>'unit_price')::numeric, nullif(i->>'precio_lista', '')::numeric
  from jsonb_array_elements(out_items) i;
  perform public._descuento_post(p_order_id, v_desc);

  return jsonb_build_object('order_id', p_order_id, 'folio', v_folio, 'total', tot, 'items', out_items);
end;
$function$;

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
    if o.shipping_meta -> 'descuento' ->> 'estado' = 'aplicado' and coalesce((o.shipping_meta -> 'descuento' ->> 'pct')::numeric, 0) > 0 then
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

CREATE OR REPLACE FUNCTION public.cc_cotizacion_crear(p_customer uuid, p_lineas jsonb, p_notas text DEFAULT NULL::text, p_conversation uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cu record; v_list uuid; l jsonb; pr record; q int; up numeric; v_lineas jsonb := '[]'::jsonb; v_sub numeric := 0; v_id uuid; r public.cotizaciones; v_vq jsonb;
begin
  perform public._cot_exige(p_customer);
  select id, profile_id, active into cu from public.customers where id = p_customer;
  if not cu.active then raise exception 'CLIENTE_INACTIVO' using errcode = 'check_violation'; end if;
  if p_conversation is not null and not (public._cc_puede_ver_conv(p_conversation)
       and exists (select 1 from public.cc_conversations c where c.id = p_conversation and (c.customer_id = p_customer or (c.profile_id is not null and c.profile_id = cu.profile_id)))) then
    raise exception 'CONVERSACION_AJENA: la conversación no es de este cliente' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 or jsonb_array_length(p_lineas) > 60 then raise exception 'LINEAS_INVALIDAS' using errcode = 'check_violation'; end if;
  v_list := coalesce((select p.price_list_id from public.profiles p where p.id = cu.profile_id),
                     (select c.price_list_id from public.customers c where c.id = cu.id));   -- PRECIO PÚBLICO
  v_vq := public._qty_volumen(p_lineas);   -- MAYOREO-REGLAS
  for l in select * from jsonb_array_elements(p_lineas) loop
    q := (l ->> 'qty')::int;
    if q is null or q < 1 or q > 999 then raise exception 'LINEAS_INVALIDAS: cantidad' using errcode = 'check_violation'; end if;
    select id, name, sku, price, active, sellable into pr from public.products where id = (l ->> 'product_id')::uuid;
    if not found or not coalesce(pr.active, false) or pr.sellable is false or pr.price is null then raise exception 'PRODUCTO_NO_DISPONIBLE: %', coalesce(pr.name, l ->> 'product_id') using errcode = 'check_violation'; end if;
    up := public.precio_de(pr.id, v_list, q, coalesce((v_vq ->> pr.id::text)::int, q));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('product_id', pr.id, 'nombre', pr.name, 'sku', pr.sku, 'qty', q, 'unit_price', up, 'precio_lista', pr.price, 'subtotal', round(up * q, 2)));
    v_sub := v_sub + round(up * q, 2);
  end loop;
  insert into public.cotizaciones (customer_id, conversation_id, seller_profile_id, vigente_hasta, lineas, subtotal, total, notas, created_by)
  values (p_customer, p_conversation, coalesce(public._cc_vendedor_de_cliente(p_customer), case when public.auth_role() = 'pos' or public._actua_como_vendedor() then auth.uid() end),
          now() + interval '7 days', v_lineas, v_sub, v_sub, nullif(btrim(coalesce(p_notas, '')), ''), auth.uid())
  returning * into r;
  return to_jsonb(r);
end;
$function$;
