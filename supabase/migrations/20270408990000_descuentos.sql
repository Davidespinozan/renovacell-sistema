-- ============================================================================
-- DESCUENTOS (8 dic 2026, Toño: «a la hora de la venta, una casilla por porcentaje al final, 5 o 10 % al total; que se
-- justifique la razón y se solicite aprobación como en las devoluciones. Los empleados tienen 10 %; a clientes que les
-- fallamos o que queremos que regresen, 10 % en su siguiente compra»).
--
-- Tres formas, todas decididas en el SERVIDOR (lo que mande el navegador solo es la petición):
--   · especial  : % al total con motivo. Dirección → se aplica al crear. Ventas → queda «pendiente» a precio normal; no
--                 se puede cobrar ni dar crédito hasta que Dirección lo apruebe (descuento_resolver) o lo rechace.
--   · empleado  : cliente marcado como empleado (customers.meta.empleado) → 10 % automático, sin aprobación.
--   · cortesia  : cortesía guardada en la ficha del cliente (cortesias_cliente, ya aprobada) → se usa UNA vez.
-- El descuento se guarda por renglón: order_items.precio_lista (precio normal) y unit_price (lo que se cobra). Así el
-- total, el cobro, las comisiones (sobre lo cobrado) y los reportes no cambian; la factura manda el precio normal con el
-- descuento aparte (cfdi_preparar entrega precio_lista).
-- Rollback: volver a aplicar las definiciones anteriores de crear_pedido, crear_pedido_con_entrega_y_cobro,
-- pedido_modificar, cfdi_preparar, _w2_asiento y autorizar_credito; drop de lo nuevo.
-- ============================================================================

alter table public.order_items add column if not exists precio_lista numeric;
comment on column public.order_items.precio_lista is 'Precio normal antes del descuento (null = sin descuento). unit_price es lo que se cobra.';

create table if not exists public.cortesias_cliente (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  pct numeric not null check (pct > 0 and pct <= 50),
  motivo text not null check (length(btrim(motivo)) >= 5),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'vigente', 'usada', 'rechazada', 'cancelada')),
  solicitada_por uuid references auth.users(id) on delete set null,
  solicitada_nombre text,
  resuelta_por uuid references auth.users(id) on delete set null,
  resuelta_at timestamptz,
  order_id uuid references public.orders(id) on delete set null,
  usada_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cortesias_cliente_customer on public.cortesias_cliente (customer_id, estado);
alter table public.cortesias_cliente enable row level security;
revoke all on public.cortesias_cliente from anon, authenticated;   -- solo por las funciones de abajo

create or replace function public._descuento_empleado_pct() returns numeric language sql immutable as $$ select 10::numeric $$;

-- Normaliza la petición de descuento del navegador. Devuelve null (sin descuento) o el objeto que se guarda en el pedido.
create or replace function public._descuento_normalizar(p_req jsonb, p_cust uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_rol text := public.auth_role(); v_tipo text := p_req ->> 'tipo'; v_pct numeric; v_motivo text; c public.cortesias_cliente; v_nombre text;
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
    if v_pct is null or v_pct <= 0 or v_pct > 50 then raise exception 'DESCUENTO_INVALIDO: el descuento va de 1 a 50 %%' using errcode = 'check_violation'; end if;
    if length(v_motivo) < 5 then raise exception 'DESCUENTO_SIN_MOTIVO: escribe por qué se hace el descuento' using errcode = 'check_violation'; end if;
    return jsonb_build_object('tipo', 'especial', 'pct', v_pct, 'motivo', v_motivo, 'estado', case when v_rol = 'admin' then 'aplicado' else 'pendiente' end,
                              'por', auth.uid(), 'por_nombre', v_nombre, 'at', now())
           || case when v_rol = 'admin' then jsonb_build_object('aprobado_por', v_nombre) else '{}'::jsonb end;
  end if;
  return null;
end $$;
revoke all on function public._descuento_normalizar(jsonb, uuid) from public, anon, authenticated;

-- Después de crear el pedido: la cortesía queda usada; la solicitud pendiente avisa a Dirección.
create or replace function public._descuento_post(p_order uuid, p_desc jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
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
      coalesce(p_desc ->> 'por_nombre', 'Ventas') || ' pide ' || (p_desc ->> 'pct') || ' % de descuento en ' || coalesce(o.external_ref, 'un pedido')
        || ' de ' || o.cliente || ' ($' || to_char(o.total, 'FM999,999,990') || '): ' || left(p_desc ->> 'motivo', 140),
      'inicio', 'descuento:' || p_order::text);
  end if;
end $$;
revoke all on function public._descuento_post(uuid, jsonb) from public, anon, authenticated;

-- ── crear_pedido: aplica el descuento por renglón ───────────────────────────────────────────────────────────
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces: %', p_fn, n, left(p_ancla, 80); end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  'v_vq jsonb := public._qty_volumen(p_lines);',
  'v_vq jsonb := public._qty_volumen(p_lines); v_desc jsonb; v_pct numeric := 0; v_lista numeric;   -- DESCUENTOS (8 dic 2026)');
select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  '  for ln in select * from jsonb_array_elements(p_lines) loop',
  '  v_desc := public._descuento_normalizar(p_shipping_meta -> ''descuento'', v_cust);
  v_pct := case when v_desc ->> ''estado'' = ''aplicado'' then (v_desc ->> ''pct'')::numeric else 0 end;
  for ln in select * from jsonb_array_elements(p_lines) loop');
select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  '    tot := tot + up * q;
    out_items := out_items || jsonb_build_array(jsonb_build_object(''product_id'', pid, ''qty'', q, ''unit_price'', up));',
  '    v_lista := null;
    if v_pct > 0 then v_lista := up; up := round(up * (1 - v_pct / 100), 2); end if;
    tot := tot + up * q;
    out_items := out_items || jsonb_build_array(jsonb_build_object(''product_id'', pid, ''qty'', q, ''unit_price'', up, ''precio_lista'', v_lista));');
select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  'v_meta := p_shipping_meta - ''customer'' - ''seller'' - ''seller_profile_id'' - ''seller_origen'' - ''placed_by'';',
  'v_meta := p_shipping_meta - ''customer'' - ''seller'' - ''seller_profile_id'' - ''seller_origen'' - ''placed_by'' - ''descuento'';');
select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  '  v_meta := v_meta || jsonb_build_object(''placed_by'', coalesce(v_placed, ''Ventas''), ''placed_by_id'', auth.uid());',
  '  v_meta := v_meta || jsonb_build_object(''placed_by'', coalesce(v_placed, ''Ventas''), ''placed_by_id'', auth.uid());
  if v_desc is not null then v_meta := v_meta || jsonb_build_object(''descuento'', v_desc); end if;');
select pg_temp._parchar('public.crear_pedido(uuid,text,uuid,jsonb,jsonb,boolean,uuid)'::regprocedure,
  '  insert into public.order_items (order_id, product_id, qty, unit_price)
  select p_order_id, (i->>''product_id'')::uuid, (i->>''qty'')::int, (i->>''unit_price'')::numeric
  from jsonb_array_elements(out_items) i;',
  '  insert into public.order_items (order_id, product_id, qty, unit_price, precio_lista)
  select p_order_id, (i->>''product_id'')::uuid, (i->>''qty'')::int, (i->>''unit_price'')::numeric, nullif(i->>''precio_lista'', '''')::numeric
  from jsonb_array_elements(out_items) i;
  perform public._descuento_post(p_order_id, v_desc);');

-- ── con cobro: si el descuento espera aprobación, no se cobra todavía ─────────────────────────────────────────
select pg_temp._parchar('public.crear_pedido_con_entrega_y_cobro(uuid,text,uuid,jsonb,jsonb,boolean,uuid,jsonb,jsonb,jsonb)'::regprocedure,
  '  c := public._venta_aplicar_cobro(p_order_id, p_cobro, md5(p_order_id::text || '':cobro'')::uuid);',
  '  if exists (select 1 from public.orders where id = p_order_id and shipping_meta -> ''descuento'' ->> ''estado'' = ''pendiente'') then
    c := jsonb_build_object(''status'', ''descuento_pendiente'');   -- DESCUENTOS: se cobra cuando Dirección lo apruebe
  else
    c := public._venta_aplicar_cobro(p_order_id, p_cobro, md5(p_order_id::text || '':cobro'')::uuid);
  end if;');

-- ── ningún cobro ni crédito mientras el descuento espera aprobación ───────────────────────────────────────────
select pg_temp._parchar('public._w2_asiento(uuid,uuid,text,text,numeric,date,uuid,uuid,text,uuid,text,uuid,text)'::regprocedure,
  '  if p_amount is null or p_amount <= 0 then raise exception ''MONTO_INVALIDO: el monto debe ser mayor a cero''; end if;',
  '  if p_amount is null or p_amount <= 0 then raise exception ''MONTO_INVALIDO: el monto debe ser mayor a cero''; end if;
  if p_direction = ''in'' and p_order is not null and p_reversal_of is null
     and exists (select 1 from public.orders where id = p_order and shipping_meta -> ''descuento'' ->> ''estado'' = ''pendiente'') then
    raise exception ''DESCUENTO_PENDIENTE: el descuento de este pedido espera la aprobación de Dirección; cóbralo cuando se apruebe'' using errcode = ''check_violation'';
  end if;');
select pg_temp._parchar('public.autorizar_credito(uuid,uuid,date,text)'::regprocedure,
  '  if nullif(btrim(p_motivo), '''') is null then raise exception ''MOTIVO_REQUERIDO: el crédito requiere motivo''; end if;',
  '  if nullif(btrim(p_motivo), '''') is null then raise exception ''MOTIVO_REQUERIDO: el crédito requiere motivo''; end if;
  if exists (select 1 from public.orders where id = p_order and shipping_meta -> ''descuento'' ->> ''estado'' = ''pendiente'') then
    raise exception ''DESCUENTO_PENDIENTE: el descuento de este pedido espera la aprobación de Dirección'' using errcode = ''check_violation'';
  end if;');

-- ── modificar pedido: respeta el descuento aplicado ───────────────────────────────────────────────────────────
select pg_temp._parchar('public.pedido_modificar(uuid,jsonb,text)'::regprocedure,
  'select least(up, min(i.unit_price)) into up from public.order_items i where i.order_id = p_order and i.product_id = pid and i.unit_price is not null having count(*) > 0;',
  'select least(up, min(coalesce(i.precio_lista, i.unit_price))) into up from public.order_items i where i.order_id = p_order and i.product_id = pid and i.unit_price is not null having count(*) > 0;');
select pg_temp._parchar('public.pedido_modificar(uuid,jsonb,text)'::regprocedure,
  '    v_sub := v_sub + up * q;
    v_items := v_items || jsonb_build_array(jsonb_build_object(''product_id'', pid, ''qty'', q, ''unit_price'', up));',
  '    -- DESCUENTOS (8 dic 2026): el descuento ya aplicado se vuelve a aplicar sobre el precio normal.
    if o.shipping_meta -> ''descuento'' ->> ''estado'' = ''aplicado'' and coalesce((o.shipping_meta -> ''descuento'' ->> ''pct'')::numeric, 0) > 0 then
      v_sub := v_sub + round(up * (1 - (o.shipping_meta -> ''descuento'' ->> ''pct'')::numeric / 100), 2) * q;
      v_items := v_items || jsonb_build_array(jsonb_build_object(''product_id'', pid, ''qty'', q, ''unit_price'', round(up * (1 - (o.shipping_meta -> ''descuento'' ->> ''pct'')::numeric / 100), 2), ''precio_lista'', up));
    else
      v_sub := v_sub + up * q;
      v_items := v_items || jsonb_build_array(jsonb_build_object(''product_id'', pid, ''qty'', q, ''unit_price'', up));
    end if;');
select pg_temp._parchar('public.pedido_modificar(uuid,jsonb,text)'::regprocedure,
  '  insert into public.order_items (order_id, product_id, qty, unit_price)
  select p_order, (x ->> ''product_id'')::uuid, (x ->> ''qty'')::int, (x ->> ''unit_price'')::numeric from jsonb_array_elements(v_items) x;',
  '  insert into public.order_items (order_id, product_id, qty, unit_price, precio_lista)
  select p_order, (x ->> ''product_id'')::uuid, (x ->> ''qty'')::int, (x ->> ''unit_price'')::numeric, nullif(x ->> ''precio_lista'', '''')::numeric from jsonb_array_elements(v_items) x;');

-- ── factura: el precio normal viaja para mandar el descuento aparte ──────────────────────────────────────────
select pg_temp._parchar('public.cfdi_preparar(uuid)'::regprocedure,
  '''qty'', i.qty, ''unit_price'', i.unit_price,',
  '''qty'', i.qty, ''unit_price'', i.unit_price, ''precio_lista'', i.precio_lista,');

-- ── Dirección aprueba o rechaza el descuento especial ────────────────────────────────────────────────────────
create or replace function public.descuento_resolver(p_order uuid, p_aprobar boolean, p_nota text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare o public.orders; v_desc jsonb; v_pct numeric; v_nombre text; v_dif numeric; v_vend uuid;
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección aprueba descuentos' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  v_desc := o.shipping_meta -> 'descuento';
  if v_desc is null or v_desc ->> 'estado' <> 'pendiente' then
    return jsonb_build_object('status', 'already_applied', 'estado', v_desc ->> 'estado'); end if;
  if o.status in ('cancelled', 'packed', 'shipped', 'delivered', 'fulfilled') then
    raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya no se puede cambiar (%)', o.status using errcode = 'check_violation'; end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
    raise exception 'PEDIDO_NO_MODIFICABLE: el pedido ya tiene factura' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  v_pct := (v_desc ->> 'pct')::numeric;
  perform set_config('app.trusted', 'on', true);
  if p_aprobar then
    select coalesce(sum(i.qty * (i.unit_price - round(i.unit_price * (1 - v_pct / 100), 2))), 0) into v_dif
      from public.order_items i where i.order_id = p_order and i.precio_lista is null and i.unit_price is not null;
    update public.order_items set precio_lista = unit_price, unit_price = round(unit_price * (1 - v_pct / 100), 2)
     where order_id = p_order and precio_lista is null and unit_price is not null;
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
      case when p_aprobar then 'Dirección aprobó el ' || (v_desc ->> 'pct') || ' % de descuento de ' || coalesce(o.external_ref, 'tu pedido') || '. Ya puedes cobrarlo.'
           else 'Dirección no aprobó el descuento de ' || coalesce(o.external_ref, 'tu pedido') || coalesce(': ' || nullif(btrim(p_nota), ''), '') || '. Se cobra a precio normal.' end,
      'mis_ventas', 'descuento_resuelto:' || p_order::text);
  end if;
  perform public.log_audit(case when p_aprobar then 'Descuento aprobado' else 'Descuento rechazado' end, coalesce(o.external_ref, p_order::text),
    jsonb_build_object('pct', v_pct, 'motivo', v_desc ->> 'motivo', 'nota', p_nota)::text, null);
  return jsonb_build_object('status', 'applied', 'estado', case when p_aprobar then 'aplicado' else 'rechazado' end,
                            'total', (select total from public.orders where id = p_order));
end $$;
revoke all on function public.descuento_resolver(uuid, boolean, text) from public, anon;
grant execute on function public.descuento_resolver(uuid, boolean, text) to authenticated;

-- ── Empleado (Dirección marca al cliente) ────────────────────────────────────────────────────────────────────
create or replace function public.cliente_empleado(p_customer uuid, p_empleado boolean) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección marca empleados' using errcode = 'insufficient_privilege'; end if;
  update public.customers set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{empleado}', to_jsonb(coalesce(p_empleado, false)), true) where id = p_customer;
  if not found then raise exception 'CLIENTE_INEXISTENTE' using errcode = 'check_violation'; end if;
  return jsonb_build_object('status', 'applied', 'empleado', coalesce(p_empleado, false), 'pct', public._descuento_empleado_pct());
end $$;
revoke all on function public.cliente_empleado(uuid, boolean) from public, anon;
grant execute on function public.cliente_empleado(uuid, boolean) to authenticated;

-- ── Cortesías para la siguiente compra ───────────────────────────────────────────────────────────────────────
create or replace function public.cortesia_otorgar(p_customer uuid, p_pct numeric, p_motivo text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_rol text := public.auth_role(); r public.cortesias_cliente; v_nombre text; v_cliente text;
begin
  if v_rol not in ('admin', 'pos') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if p_pct is null or p_pct <= 0 or p_pct > 50 then raise exception 'DESCUENTO_INVALIDO: la cortesía va de 1 a 50 %%' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'DESCUENTO_SIN_MOTIVO: escribe por qué se da la cortesía' using errcode = 'check_violation'; end if;
  select full_name into v_cliente from public.customers where id = p_customer and active;
  if not found then raise exception 'CLIENTE_INEXISTENTE' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(full_name), ''), email) into v_nombre from public.profiles where id = auth.uid();
  insert into public.cortesias_cliente (customer_id, pct, motivo, estado, solicitada_por, solicitada_nombre, resuelta_por, resuelta_at)
  values (p_customer, round(p_pct, 2), left(btrim(p_motivo), 300), case when v_rol = 'admin' then 'vigente' else 'pendiente' end, auth.uid(), v_nombre,
          case when v_rol = 'admin' then auth.uid() end, case when v_rol = 'admin' then now() end)
  returning * into r;
  if v_rol <> 'admin' then
    perform public._cc_notificar('cortesia_solicitada', null, null, array['admin'],
      coalesce(v_nombre, 'Ventas') || ' pide una cortesía de ' || r.pct || ' % para la siguiente compra de ' || coalesce(v_cliente, 'un cliente') || ': ' || left(r.motivo, 140),
      'inicio', 'cortesia:' || r.id::text);
  end if;
  return jsonb_build_object('status', 'applied', 'id', r.id, 'estado', r.estado);
end $$;
revoke all on function public.cortesia_otorgar(uuid, numeric, text) from public, anon;
grant execute on function public.cortesia_otorgar(uuid, numeric, text) to authenticated;

create or replace function public.cortesia_resolver(p_id uuid, p_aprobar boolean) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r public.cortesias_cliente; v_cliente text;
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.cortesias_cliente where id = p_id for update;
  if not found then raise exception 'CORTESIA_INEXISTENTE' using errcode = 'check_violation'; end if;
  if r.estado = 'pendiente' then
    update public.cortesias_cliente set estado = case when p_aprobar then 'vigente' else 'rechazada' end, resuelta_por = auth.uid(), resuelta_at = now() where id = p_id;
  elsif r.estado = 'vigente' and not p_aprobar then
    update public.cortesias_cliente set estado = 'cancelada', resuelta_por = auth.uid(), resuelta_at = now() where id = p_id;
  else
    return jsonb_build_object('status', 'already_applied', 'estado', r.estado);
  end if;
  select full_name into v_cliente from public.customers where id = r.customer_id;
  if r.solicitada_por is not null and r.solicitada_por <> auth.uid() then
    perform public._cc_notificar('cortesia_resuelta', null, array[r.solicitada_por], null,
      case when p_aprobar then 'Dirección aprobó la cortesía de ' || r.pct || ' % para ' || coalesce(v_cliente, 'tu cliente') || ': se aplica en su siguiente compra.'
           else 'Dirección no aprobó la cortesía para ' || coalesce(v_cliente, 'tu cliente') || '.' end,
      'clientes', 'cortesia_resuelta:' || p_id::text);
  end if;
  return jsonb_build_object('status', 'applied', 'estado', (select estado from public.cortesias_cliente where id = p_id));
end $$;
revoke all on function public.cortesia_resolver(uuid, boolean) from public, anon;
grant execute on function public.cortesia_resolver(uuid, boolean) to authenticated;

-- Lo que aplica a un cliente al vender (y lo pendiente, para Dirección).
create or replace function public.descuentos_cliente(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() not in ('admin', 'pos', 'billing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'empleado', coalesce((select (meta ->> 'empleado')::boolean from public.customers where id = p_customer), false),
    'empleado_pct', public._descuento_empleado_pct(),
    'cortesias', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'pct', c.pct, 'motivo', c.motivo, 'estado', c.estado, 'solicitada_nombre', c.solicitada_nombre, 'created_at', c.created_at) order by c.created_at)
                             from public.cortesias_cliente c where c.customer_id = p_customer and c.estado in ('pendiente', 'vigente')), '[]'::jsonb));
end $$;
revoke all on function public.descuentos_cliente(uuid) from public, anon;
grant execute on function public.descuentos_cliente(uuid) to authenticated;

create or replace function public.cortesias_pendientes() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'customer_id', c.customer_id, 'cliente', cu.full_name, 'pct', c.pct, 'motivo', c.motivo,
                                                       'solicitada_nombre', c.solicitada_nombre, 'created_at', c.created_at) order by c.created_at)
                     from public.cortesias_cliente c join public.customers cu on cu.id = c.customer_id where c.estado = 'pendiente'), '[]'::jsonb);
end $$;
revoke all on function public.cortesias_pendientes() from public, anon;
grant execute on function public.cortesias_pendientes() to authenticated;
