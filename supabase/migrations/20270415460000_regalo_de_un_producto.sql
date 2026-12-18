-- REGALO DE UN PRODUCTO (18 dic 2026): «necesito meter un producto que va de cortesía; en descuentos le pongo 99 % pero llega
-- hasta 50». El descuento especial ahora puede ir SOLO a ciertos productos (shipping_meta.descuento.productos = [product_id…]);
-- con lista de productos llega hasta 100 % (regalo: renglón en $0, la factura lo omite), sin lista sigue igual (1–50 % a todo).
-- Mismas reglas de siempre: motivo obligatorio; lo pone Dirección = aplicado; lo pide Ventas = Dirección lo aprueba.
-- Solo funciones (sin tocar tablas).

create or replace function public._descuento_aplica_a(p_desc jsonb, p_pid uuid)
returns boolean language sql immutable set search_path to 'public' as $$
  select p_desc is not null and (
    jsonb_typeof(p_desc -> 'productos') is distinct from 'array'
    or jsonb_array_length(p_desc -> 'productos') = 0
    or (p_desc -> 'productos') ? p_pid::text)
$$;


CREATE OR REPLACE FUNCTION public._descuento_normalizar(p_req jsonb, p_cust uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_rol text := public.auth_role(); v_tipo text := p_req ->> 'tipo'; v_pct numeric; v_motivo text; c public.cortesias_cliente; v_nombre text; v_prods jsonb; v_max numeric;
begin
  if p_req is null or jsonb_typeof(p_req) <> 'object' or v_rol not in ('admin', 'pos') then return null; end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  if v_tipo = 'empleado' then
    if p_cust is null or not exists (select 1 from public.customers where id = p_cust and coalesce((meta ->> 'empleado')::boolean, false)) then
      raise exception 'DESCUENTO_INVALIDO: ese cliente no está marcado como empleado' using errcode = 'check_violation'; end if;
    return jsonb_build_object('tipo', 'empleado', 'pct', public._descuento_empleado_pct(), 'motivo', 'Descuento de empleado', 'estado', 'aplicado',
                              'por', auth.uid(), 'por_nombre', v_nombre, 'at', now());
  elsif v_tipo = 'cortesia' then
    select * into c from public.cortesias_cliente where id = nullif(p_req ->> 'cortesia_id', '')::uuid;
    if not found or c.customer_id is distinct from p_cust or c.estado <> 'vigente' then
      raise exception 'DESCUENTO_INVALIDO: esa cortesía ya no está disponible para este cliente' using errcode = 'check_violation'; end if;
    return jsonb_build_object('tipo', 'cortesia', 'pct', c.pct, 'motivo', c.motivo, 'estado', 'aplicado', 'cortesia_id', c.id,
                              'por', auth.uid(), 'por_nombre', v_nombre, 'at', now());
  elsif v_tipo = 'especial' then
    v_pct := round(nullif(p_req ->> 'pct', '')::numeric, 2);
    v_motivo := left(btrim(coalesce(p_req ->> 'motivo', '')), 300);
    if jsonb_typeof(p_req -> 'productos') = 'array' then
      select jsonb_agg(distinct x::uuid::text) into v_prods from jsonb_array_elements_text(p_req -> 'productos') x;
      if v_prods is null then raise exception 'DESCUENTO_INVALIDO: marca qué producto va de regalo' using errcode = 'check_violation'; end if;
    end if;
    v_max := case when v_prods is null then 50 else 100 end;
    if v_pct is null or v_pct <= 0 or v_pct > v_max then
      raise exception 'DESCUENTO_INVALIDO: el descuento va de 1 a % %%', v_max using errcode = 'check_violation'; end if;
    if length(v_motivo) < 5 then raise exception 'DESCUENTO_SIN_MOTIVO: escribe por qué se hace el descuento' using errcode = 'check_violation'; end if;
    return jsonb_build_object('tipo', 'especial', 'pct', v_pct, 'motivo', v_motivo) || case when v_prods is not null then jsonb_build_object('productos', v_prods) else '{}'::jsonb end || jsonb_build_object( 'estado', case when v_rol = 'admin' then 'aplicado' else 'pendiente' end,
                              'por', auth.uid(), 'por_nombre', v_nombre, 'at', now())
           || case when v_rol = 'admin' then jsonb_build_object('aprobado_por', v_nombre) else '{}'::jsonb end;
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public._descuento_post(p_order uuid, p_desc jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record;
begin
  if p_desc is null then return; end if;
  if p_desc ->> 'tipo' = 'cortesia' then
    update public.cortesias_cliente set estado = 'usada', order_id = p_order, usada_at = now()
     where id = (p_desc ->> 'cortesia_id')::uuid and estado = 'vigente';
  end if;
  if p_desc ->> 'estado' = 'pendiente' then
    select external_ref, total, coalesce(shipping_meta -> 'customer' ->> 'name', 'cliente') cliente into o from public.orders where id = p_order;
    perform public._cc_notificar('descuento_solicitado', null, null, array['admin'],
      coalesce(p_desc ->> 'por_nombre', 'Ventas') || case when jsonb_typeof(p_desc -> 'productos') = 'array' and (p_desc ->> 'pct')::numeric >= 100
        then ' pide dar de regalo ' || (select string_agg(p.name, ', ') from public.products p where (p_desc -> 'productos') ? p.id::text) || ' en '
        else ' pide ' || (p_desc ->> 'pct') || ' % de descuento en ' end || coalesce(o.external_ref, 'un pedido')
        || ' de ' || o.cliente || ' ($' || to_char(o.total, 'FM999,999,990') || '): ' || left(p_desc ->> 'motivo', 140),
      'inicio', 'descuento:' || p_order::text);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.descuento_resolver(p_order uuid, p_aprobar boolean, p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.orders; v_desc jsonb; v_pct numeric; v_nombre text; v_dif numeric; v_vend uuid;
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección aprueba descuentos' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  v_desc := o.shipping_meta -> 'descuento';
  if v_desc is null or v_desc ->> 'estado' <> 'pendiente' then
    return jsonb_build_object('status', 'already_applied', 'estado', v_desc ->> 'estado'); end if;
  if o.status = 'cancelled' then
    raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya no se puede cambiar (%)', o.status using errcode = 'check_violation'; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
    raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya tiene factura' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  v_pct := (v_desc ->> 'pct')::numeric;
  perform set_config('app.trusted', 'on', true);
  if p_aprobar then
    select coalesce(sum(i.qty * (i.unit_price - round(i.unit_price * (1 - v_pct / 100), 2))), 0) into v_dif
      from public.order_items i where i.order_id = p_order and i.precio_lista is null and i.unit_price is not null and public._descuento_aplica_a(v_desc, i.product_id);
    update public.order_items set precio_lista = unit_price, unit_price = round(unit_price * (1 - v_pct / 100), 2)
     where order_id = p_order and precio_lista is null and unit_price is not null and public._descuento_aplica_a(v_desc, product_id);
    update public.orders set total = total - v_dif,
           shipping_meta = jsonb_set(shipping_meta, '{descuento}', v_desc || jsonb_build_object('estado', 'aplicado', 'aprobado_por', v_nombre, 'aprobado_at', now())
                                                   || case when nullif(btrim(p_nota), '') is not null then jsonb_build_object('nota', left(btrim(p_nota), 300)) else '{}'::jsonb end)
     where id = p_order;
  else
    update public.orders set shipping_meta = jsonb_set(shipping_meta, '{descuento}', v_desc || jsonb_build_object('estado', 'rechazado', 'rechazado_por', v_nombre, 'rechazado_at', now())
                                                   || case when nullif(btrim(p_nota), '') is not null then jsonb_build_object('nota', left(btrim(p_nota), 300)) else '{}'::jsonb end)
     where id = p_order;
  end if;
  perform set_config('app.trusted', '', true);
  perform public._w2_recalc_payment_status(p_order);
  v_vend := nullif(v_desc ->> 'por', '')::uuid;
  if v_vend is not null then
    perform public._cc_notificar('descuento_resuelto', null, array[v_vend], null,
      case when p_aprobar then 'Dirección aprobó ' || case when jsonb_typeof(v_desc -> 'productos') = 'array' and v_pct >= 100 then 'el regalo' else 'el ' || (v_desc ->> 'pct') || ' % de descuento' end || ' de ' || coalesce(o.external_ref, 'tu pedido') || '. Ya puedes cobrarlo.'
           else 'Dirección no aprobó el descuento de ' || coalesce(o.external_ref, 'tu pedido') || coalesce(': ' || nullif(btrim(p_nota), ''), '') || '. Se cobra a precio normal.' end,
      'mis_ventas', 'descuento_resuelto:' || p_order::text);
  end if;
  perform public.log_audit(case when p_aprobar then 'Descuento aprobado' else 'Descuento rechazado' end, coalesce(o.external_ref, p_order::text),
    jsonb_build_object('pct', v_pct, 'motivo', v_desc ->> 'motivo', 'nota', p_nota)::text, null);
  return jsonb_build_object('status', 'applied', 'estado', case when p_aprobar then 'aplicado' else 'rechazado' end,
                            'total', (select total from public.orders where id = p_order));
end $function$;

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
    if v_pct > 0 and public._descuento_aplica_a(v_desc, pid) then v_lista := up; up := round(up * (1 - v_pct / 100), 2); end if;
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

CREATE OR REPLACE FUNCTION public.vender_pos(p_order_id uuid, p_folio text, p_total numeric, p_payment_method text, p_doctor_id uuid, p_shipping_meta jsonb, p_lines jsonb, p_allocations jsonb, p_invoice_requested boolean DEFAULT false, p_invoice_meta jsonb DEFAULT NULL::jsonb, p_customer_id uuid DEFAULT NULL::uuid, p_efectivo_recibido numeric DEFAULT NULL::numeric, p_custody_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_desc jsonb; v_pct numeric := 0;   -- DESCUENTOS
  v_vq jsonb;   -- MAYOREO-REGLAS · cantidad que cuenta para el volumen (pedido completo)
  v_list uuid;  -- PRECIO PÚBLICO (14 dic 2026): lista del cliente (ficha o perfil)
  v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb;
  a record; ln record; v_nlines int; qty int; pid uuid; up numeric; tot numeric := 0;
  v_items uuid[] := '{}'; v_item uuid; v_bad int;
  v_cname text; v_cphone text; v_meta jsonb; v_metodo text;
  v_cus record; v_falta record;
  v_cust_profile uuid;
  v_attr jsonb; v_cajero_email text;
  v_inv jsonb;
  v_cred_vence date; v_cred_motivo text; v_cobro_ref text; v_cuenta_caja uuid; v_canal_caja text;   -- COBRO-U
begin
  if not (public.auth_role() = any (array['admin','pos']) or (p_custody_id is not null and public._evento_es_miembro(p_custody_id, auth.uid()))) then
    raise exception 'No autorizado';
  end if;
  v_req := jsonb_build_object('folio', p_folio, 'total', p_total, 'payment_method', p_payment_method,
             'doctor', p_doctor_id, 'shipping_meta', p_shipping_meta, 'lines', p_lines, 'allocations', p_allocations,
             'invoice_requested', p_invoice_requested, 'invoice_meta', p_invoice_meta, 'customer', p_customer_id,
             'custody', p_custody_id);
  v_prev := public._w1_op_begin(p_order_id, 'venta_pos', v_req);
  if v_prev is not null then return true; end if;  -- ya aplicada: éxito idempotente

  -- SEC-C4-FISCAL-2 · el receptor fiscal lo valida y lo normaliza el SERVIDOR, aquí: después de la idempotencia y ANTES
  -- de cualquier escritura (pedido, inventario, custodia, cobro). Se persiste solo {receiver:{6 campos}}; cualquier otra
  -- clave (status, uuid, fechas de timbrado…) se rechaza. Sin factura solicitada, lo recibido se ignora (v_inv NULL).
  -- La huella de idempotencia (v_req) sigue calculándose sobre la ENTRADA recibida: los reintentos no cambian.
  v_inv := public._fiscal_entrada_pos(p_invoice_requested, p_invoice_meta);

  if p_customer_id is not null then
    select full_name, phone, profile_id into v_cname, v_cphone, v_cust_profile from public.customers where id = p_customer_id and active = true;
    if not found then raise exception 'CUSTOMER_INEXISTENTE: customer inexistente o inactivo'; end if;
  end if;
  -- CX-0b · comprador opcional (NULL = mostrador / cuenta histórica sin portal). Si viene, debe ser un comprador real
  -- (perfil doctor) y la pareja con la cuenta debe ser coherente: la cuenta ligada a ese comprador, o una cuenta sin
  -- portal cuando el comprador no tiene cuenta ligada. Misma regla que crear_pedido (personal).
  --   ⇢ B2B-3: la coherencia pasa a ser membresía activa del comprador en la cuenta con permiso de compra.
  if p_doctor_id is not null then
    if not exists (select 1 from public.profiles where id = p_doctor_id and role_id = 'doctor') then
      raise exception 'COMPRADOR_INVALIDO: el comprador indicado no es válido';
    end if;
    if p_customer_id is not null
       and v_cust_profile is distinct from p_doctor_id
       and (v_cust_profile is not null or exists (select 1 from public.customers c where c.profile_id = p_doctor_id)) then
      raise exception 'PAR_INCONSISTENTE: el comprador y la cuenta comercial no corresponden';
    end if;
  end if;
  if exists (select 1 from public.orders where id = p_order_id) then
    raise exception 'PEDIDO_EXISTENTE: el id % ya pertenece a otro pedido', p_order_id;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'VENTA_SIN_RENGLONES';
  end if;
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'ASIGNACIONES_REQUERIDAS';
  end if;
  v_nlines := jsonb_array_length(p_lines);
  v_vq := public._qty_volumen(p_lines);
  -- DESCUENTOS (8 dic 2026) · el servidor valida la petición; el especial de Ventas queda pendiente.
  v_desc := public._descuento_normalizar(p_shipping_meta -> 'descuento', p_customer_id);
  v_pct := case when v_desc ->> 'estado' = 'aplicado' then (v_desc ->> 'pct')::numeric else 0 end;
  v_metodo := case when p_payment_method in ('efectivo','tarjeta','transferencia','stripe','credito','por_cobrar') then p_payment_method else 'otro' end;
  -- COBRO-U · transferencia con su referencia; crédito con fecha límite (el producto sale y queda por cobrar).
  v_cobro_ref := nullif(btrim(left(coalesce(p_shipping_meta -> 'cobro' ->> 'referencia', ''), 200)), '');
  -- REF-OPCIONAL (26 nov 2026, dueño): la referencia de la transferencia ya no es obligatoria.
  if v_metodo = 'credito' then
    v_cred_vence := nullif(p_shipping_meta -> 'cobro' ->> 'vence', '')::date;
    if v_cred_vence is null then raise exception 'VENCIMIENTO_REQUERIDO: indica la fecha límite de pago'; end if;
    if v_cred_vence < public.hoy_local() then raise exception 'VENCIMIENTO_PASADO: la fecha límite no puede ser anterior a hoy'; end if;
    if v_cred_vence > public.hoy_local() + 180 then raise exception 'VENCIMIENTO_LEJANO: el crédito es de máximo 180 días'; end if;
    v_cred_motivo := coalesce(nullif(btrim(left(coalesce(p_shipping_meta -> 'cobro' ->> 'motivo', ''), 300)), ''), 'Crédito en mostrador');
  end if;

  v_list := public.lista_precios_de(p_customer_id, p_doctor_id);   -- PRECIO PÚBLICO
  for ln in select value as j, ordinality as n from jsonb_array_elements(p_lines) with ordinality loop
    pid := nullif(ln.j ->> 'product_id', '')::uuid; qty := (ln.j ->> 'qty')::int;
    if pid is null then raise exception 'Producto inválido'; end if;
    if qty is null or qty <= 0 then raise exception 'Cantidad inválida'; end if;
    up := public.precio_de(pid, v_list, qty, coalesce((v_vq ->> pid::text)::int, qty));
    if up is null then raise exception 'Producto % sin precio válido', pid; end if;
    if v_pct > 0 and public._descuento_aplica_a(v_desc, pid) then up := round(up * (1 - v_pct / 100), 2); end if;
    tot := tot + up * qty;
  end loop;

  for a in
    select x.line_index, x.lot_id, x.qty, l.product_id as lot_product, l.expiry_date,
           nullif(p_lines -> x.line_index ->> 'product_id', '')::uuid as line_product
      from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int)
      left join public.lots l on l.id = x.lot_id
  loop
    if a.line_index is null or a.line_index < 0 or a.line_index >= v_nlines then
      raise exception 'ASIGNACION_INVALIDA: renglón % inexistente', a.line_index;
    end if;
    if a.qty is null or a.qty <= 0 then raise exception 'CANTIDAD_INVALIDA: cada asignación debe ser mayor a cero'; end if;
    if a.lot_product is null then raise exception 'LOTE_INEXISTENTE: %', a.lot_id; end if;
    if a.lot_product <> a.line_product then raise exception 'LOTE_DE_OTRO_PRODUCTO: el lote % no es del producto del renglón', a.lot_id; end if;
    if public.lote_caducado(a.expiry_date) then raise exception 'LOTE_CADUCADO: el lote % caducó el %', a.lot_id, a.expiry_date; end if;
  end loop;
  select count(*) into v_bad
    from generate_series(0, v_nlines - 1) g(i)
    left join (select x.line_index, sum(x.qty) s from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int)
                group by 1) s on s.line_index = g.i
   where coalesce(s.s, 0) <> (p_lines -> g.i ->> 'qty')::int;
  if v_bad > 0 then raise exception 'ASIGNACION_INCOMPLETA: % renglón(es) no cuadran con la cantidad vendida', v_bad; end if;

  -- W2-C · VENTA DESDE CUSTODIA. Todo lo anterior (precio del servidor, lote vigente,
  -- asignaciones completas) ya se validó igual que en mostrador; aquí solo se añade lo
  -- propio de la custodia. El cerrojo de la custodia serializa dos ventas simultáneas
  -- del mismo saldo.
  if p_custody_id is not null then
    select * into v_cus from public.custodies where id = p_custody_id for update;
    if not found then raise exception 'CUSTODIA_INEXISTENTE'; end if;
    if v_cus.status <> 'abierta' then raise exception 'CUSTODIA_CERRADA: esa custodia ya se cerró'; end if;
    -- SEC-C2b · comparación NULL-safe: con titular "tercero" (holder_user_id NULL) la igualdad daba NULL y CUALQUIER pos
    -- vendía de esa custodia. Vende Dirección o el titular-usuario; correo, teléfono, cartera, Odoo o customers.profile_id NO autorizan.
    if not (public.auth_role() = 'admin' or coalesce(v_cus.holder_user_id = v_uid, false) or public._evento_es_miembro(v_cus.id, v_uid)) then
      raise exception 'NO_AUTORIZADO: solo el equipo del evento (o Dirección) vende de esa custodia';
    end if;
    -- Cada lote asignado tiene que estar EN PODER de esa custodia, y alcanzar.
    -- Se agrega por lote: una venta puede partir un renglón en dos lotes y dos
    -- renglones pueden tocar el mismo lote.
    select x.lot_id, sum(x.qty)::int as pedido, public.custody_held_en(p_custody_id, x.lot_id) as en_poder
      into v_falta
      from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int)
     group by x.lot_id
    having sum(x.qty) > public.custody_held_en(p_custody_id, x.lot_id)
     limit 1;
    if found then
      raise exception 'CUSTODIA_SALDO_INSUFICIENTE: del lote % tienes % y la venta pide %',
        v_falta.lot_id, v_falta.en_poder, v_falta.pedido;
    end if;
  end if;

  if v_desc ->> 'estado' = 'pendiente' and v_metodo <> 'credito' then v_metodo := 'por_cobrar'; end if;
  if p_efectivo_recibido is not null and v_metodo = 'efectivo' and p_efectivo_recibido < tot then
    raise exception 'EFECTIVO_INSUFICIENTE: recibido % para un total de %', p_efectivo_recibido, tot;
  end if;

  -- CX-0b · el snapshot del cliente lo escribe SOLO el servidor (el que venga del navegador se descarta).
  -- CX-0c · la atribución también: el seller que mande la caja se ignora; placed_by no aplica en mostrador.
  v_meta := p_shipping_meta - 'customer' - 'seller' - 'seller_profile_id' - 'seller_origen' - 'placed_by';
  v_meta := v_meta - 'cobro' - 'descuento';
  if v_desc is not null then v_meta := coalesce(v_meta, '{}'::jsonb) || jsonb_build_object('descuento', v_desc); end if;   -- COBRO-U · los datos del cobro van al libro, no al pedido
  -- CX-0c · D3: 1) vendedor de cartera válido; 2) sin asignación → cajero AUTENTICADO; 3) no resoluble → sin vendedor
  -- (nunca se usa al cajero para encubrir una relación comercial incierta). Mostrador sin cuenta ni comprador → cajero.
  if p_customer_id is null and p_doctor_id is null then
    v_attr := jsonb_build_object('estado', 'sin_asignacion');
  else
    v_attr := public._cx0c_atribucion(p_customer_id, p_doctor_id);
  end if;
  select email into v_cajero_email from public.profiles where id = v_uid;
  v_meta := coalesce(v_meta, '{}'::jsonb) || case v_attr ->> 'estado'
      when 'cartera' then jsonb_build_object('seller', v_attr ->> 'seller', 'seller_profile_id', v_attr ->> 'seller_profile_id', 'seller_origen', 'cartera')
      when 'sin_asignacion' then jsonb_build_object('seller', v_cajero_email, 'seller_profile_id', v_uid, 'seller_origen', 'pos_cajero')
      else jsonb_build_object('seller_origen', 'no_resoluble') end;
  if p_customer_id is not null then
    v_meta := jsonb_set(coalesce(v_meta, '{}'::jsonb), '{customer}', jsonb_build_object('id', p_customer_id, 'name', v_cname, 'phone', v_cphone), true);
  end if;

  -- El POS cobra al momento: payment_status='paid' queda respaldado por el asiento de abajo.
  insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_method, payment_status, invoice_requested, invoice_meta, shipping_meta)
  values (p_order_id, p_folio, p_doctor_id, p_customer_id, tot, 'MXN', 'delivered', case when v_metodo = 'por_cobrar' then 'por_cobrar' else p_payment_method end, case when v_metodo in ('credito', 'por_cobrar') then 'pending' else 'paid' end, coalesce(p_invoice_requested, false), v_inv, v_meta);

  for ln in select value as j, ordinality as n from jsonb_array_elements(p_lines) with ordinality loop
    pid := (ln.j ->> 'product_id')::uuid; qty := (ln.j ->> 'qty')::int;
    up := public.precio_de(pid, v_list, qty, coalesce((v_vq ->> pid::text)::int, qty));
    insert into public.order_items (order_id, product_id, lot_id, qty, unit_price, precio_lista)
    values (p_order_id, pid,
            (select (e.j ->> 'lot_id')::uuid from jsonb_array_elements(p_allocations) with ordinality as e(j, k)
              where (e.j ->> 'line_index')::int = ln.n - 1 order by e.k limit 1),
            qty, case when v_pct > 0 and public._descuento_aplica_a(v_desc, pid) then round(up * (1 - v_pct / 100), 2) else up end, case when v_pct > 0 and public._descuento_aplica_a(v_desc, pid) then up end)
    returning id into v_item;
    v_items := v_items || v_item;
  end loop;

  perform 1 from public.lots
   where id in (select x.lot_id from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int))
   order by id for update;

  -- W2-C: el libro de custodia se escribe ANTES del descuento. Así `custody_held` ya
  -- refleja que esas unidades dejaron de estar en poder del tenedor y el descuento de
  -- abajo usa EXACTAMENTE la misma condición que una venta de mostrador: una sola
  -- semántica de disponibilidad, sin excepciones ni banderas.
  if p_custody_id is not null then
    insert into public.custody_lines (id, custody_id, kind, product_id, lot_id, qty, held_delta,
                                      unit_price, order_id, order_item_id, actor, actor_role, op_id)
    select gen_random_uuid(), p_custody_id, 'venta', l.product_id, x.lot_id, x.qty, -x.qty,
           (select oi.unit_price from public.order_items oi where oi.id = v_items[x.line_index + 1]),
           p_order_id, v_items[x.line_index + 1], v_uid, coalesce(public.auth_role(), ''), p_order_id
      from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int)
      join public.lots l on l.id = x.lot_id;
  end if;

  for a in select x.line_index, x.lot_id, x.qty from jsonb_to_recordset(p_allocations) as x(line_index int, lot_id uuid, qty int) loop
    -- W2-C · W2-X1: se descuenta contra la DISPONIBILIDAD (propio − en custodia).
    update public.lots set quantity = quantity - a.qty
     where id = a.lot_id and quantity - a.qty >= public.custody_held(a.lot_id);
    if not found then
      if exists (select 1 from public.lots l where l.id = a.lot_id and l.quantity >= a.qty) then
        raise exception 'CUSTODIA_EN_PODER: el lote % tiene % unidades en custodia; disponibles %',
          a.lot_id, public.custody_held(a.lot_id),
          (select l.quantity - public.custody_held(l.id) from public.lots l where l.id = a.lot_id);
      end if;
      raise exception 'Inventario insuficiente en el lote %', a.lot_id;
    end if;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id)
    values (a.lot_id, -a.qty, 'venta', p_folio, v_uid, p_order_id, p_order_id, v_items[a.line_index + 1]);
  end loop;

  -- W2 · F-1: el cobro de mostrador nace como ASIENTO en el libro, en esta misma
  -- transacción. El efectivo recibido queda como evidencia para el corte de caja.
  if v_metodo = 'credito' then
    -- COBRO-U · venta a crédito: sin asiento; el crédito queda en el libro de créditos y Dirección recibe aviso.
    insert into public.credit_grants (id, order_id, due_date, reason, granted_by)
    values (md5(p_order_id::text || ':credito')::uuid, p_order_id, v_cred_vence, v_cred_motivo, v_uid);
    begin
      perform public._cc_notificar('credito_vendedor', null, null, array['admin'],
        format('Crédito en mostrador por %s · venta %s · %s · paga a más tardar el %s',
               coalesce((select nullif(btrim(full_name), '') from public.profiles where id = v_uid), 'un vendedor'),
               coalesce(p_folio, 'sin folio'), to_char(tot, 'FM$999,999,990.00'), to_char(v_cred_vence, 'DD/MM/YYYY')),
        'av_fin', 'credito:' || p_order_id::text);
    exception when others then raise warning 'aviso de crédito no emitido: %', sqlerrm;
    end;
  elsif v_metodo = 'por_cobrar' then
    -- POR-COBRAR (26 nov 2026, dueño): el producto sale y la venta queda por cobrar (sin asiento y sin crédito);
    -- se cobra después en «Cobrar pedidos», el mismo día o cuando pague.
    null;
  else
  -- CAJA CON CUENTA Y MEDIO (2 dic 2026): el mostrador también guarda a qué cuenta cayó y por qué medio
  -- (terminal, Clip, link, transferencia o caja), igual que los pedidos. Antes solo quedaba «tarjeta».
  v_cuenta_caja := nullif(p_shipping_meta -> 'cobro' ->> 'cuenta', '')::uuid;
  if v_cuenta_caja is not null and not exists (select 1 from public.company_bank_accounts where id = v_cuenta_caja and active) then
    raise exception 'CUENTA_INVALIDA: la cuenta bancaria no existe o está inactiva';
  end if;
  v_canal_caja := nullif(btrim(left(coalesce(p_shipping_meta -> 'cobro' ->> 'canal', ''), 30)), '');
  if v_canal_caja is not null and v_canal_caja not in ('caja', 'clip', 'terminal', 'link', 'link_clip', 'transferencia') then
    raise exception 'CANAL_INVALIDO' using errcode = 'check_violation';
  end if;
  if v_metodo = 'efectivo' then v_canal_caja := coalesce(v_canal_caja, 'caja'); v_cuenta_caja := null; end if;
  perform public._w2_asiento(gen_random_uuid(), p_order_id, 'in', v_metodo, tot, public.hoy_local(),
    null, null, v_cobro_ref, v_cuenta_caja,
    nullif(concat_ws(';',
      case when v_metodo = 'efectivo' and p_efectivo_recibido is not null
           then format('recibido=%s;cambio=%s', p_efectivo_recibido, p_efectivo_recibido - tot) end,
      case when v_canal_caja is not null then 'canal=' || v_canal_caja end,
      case when v_metodo = 'tarjeta' and coalesce(p_shipping_meta -> 'cobro' ->> 'tipo_tarjeta', '') in ('credito', 'debito') then 'tarjeta=' || (p_shipping_meta -> 'cobro' ->> 'tipo_tarjeta') end), ''));
  end if;

  perform public._descuento_post(p_order_id, v_desc);
  perform public._w1_op_finish(p_order_id, 'venta_pos', v_req,
    jsonb_build_object('status', 'applied', 'order_id', p_order_id, 'total', tot));
  return true;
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
    if o.shipping_meta -> 'descuento' ->> 'estado' = 'aplicado' and coalesce((o.shipping_meta -> 'descuento' ->> 'pct')::numeric, 0) > 0 and public._descuento_aplica_a(o.shipping_meta -> 'descuento', pid) then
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
