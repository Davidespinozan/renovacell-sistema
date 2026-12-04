-- ENTREGAS PARCIALES (4 dic 2026, Alberto: «hay producto que se manda antes y otro después»; cuando hay FALTANTES y en
-- TODOS los métodos de entrega). Decisiones del dueño: se factura TODO el pedido desde la primera salida; el segundo envío
-- (lo que faltaba) NO se le cobra al cliente.
--
-- Modelo: Almacén prepara lo que hay («Preparar lo que hay»). El pedido original sale con eso (y se factura completo).
-- Lo que falta pasa a un PEDIDO COMPLEMENTO «<folio>-2» del mismo cliente y vendedor, por $0, ya liberado, con la misma
-- forma de entrega, marcado «sobre pedido» (Esperando mercancía) — así el chofer, la sucursal, la paquetería, las guías
-- y los avisos funcionan igual que en cualquier pedido. El complemento NO se factura, no cuenta como venta ni comisión,
-- y su costo de inventario se le atribuye al pedido original.
--   · orders.shipping_meta.complemento_de = id del pedido original (raíz); complemento_folio = su folio.
--   · orders.shipping_meta.parcial (en el pedido que salió incompleto) = {complemento, folio, faltan:[{order_item_id, product_id, faltan}]}.
-- Solo funciones: sin ALTER de tablas ni índices.

create or replace function public._es_complemento(p_order uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select o.shipping_meta ? 'complemento_de' from public.orders o where o.id = p_order), false);
$$;
revoke all on function public._es_complemento(uuid) from public, anon;
grant execute on function public._es_complemento(uuid) to authenticated;

-- Cancela un complemento que todavía no se prepara (lo usan Regresar a preparar y Cancelar pedido del original).
create or replace function public._complemento_cancelar(p_comp uuid, p_motivo text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare c record;
begin
  select id, status, external_ref into c from public.orders where id = p_comp for update;
  if not found or c.status = 'cancelled' then return; end if;
  if c.status not in ('draft', 'pending_payment', 'paid', 'picking') then
    raise exception 'COMPLEMENTO_YA_PREPARADO: lo que faltaba (%) ya se preparó o ya salió; primero regrésalo o cancélalo', c.external_ref;
  end if;
  perform public._w1_trusted(true);
  update public.orders set status = 'cancelled' where id = p_comp;
  perform public._w1_trusted(false);
  insert into public.order_cancellations (order_id, op_id, prior_status, reason, cancelled_by, actor_role, money_signal, refund_review, return_id)
  values (p_comp, gen_random_uuid(), c.status, left(coalesce(nullif(btrim(p_motivo), ''), 'Complemento cancelado'), 300), auth.uid(),
          coalesce(nullif(public.auth_role(), ''), 'sistema'), null, 'no_aplica', null);
end;
$$;
revoke all on function public._complemento_cancelar(uuid, text) from public, anon, authenticated;

-- PREPARAR LO QUE HAY: surte en parte (cada renglón ≤ lo pedido; al menos una pieza y al menos un renglón incompleto),
-- el pedido queda «preparado» con lo que sale y lo que falta se va a su complemento.
create or replace function public.surtir_parcial(p_op_id uuid, p_order uuid, p_allocations jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_ord record; a record; v_bad int; v_items int; v_total int;
  v_root uuid; v_root_ref text; v_n int; v_comp uuid := gen_random_uuid(); v_ref text;
  v_meta jsonb; v_ent jsonb; v_faltan jsonb; v_sobre jsonb; v_piezas_faltan int;
begin
  if not (public.auth_role() = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: sin permiso para surtir';
  end if;
  v_req := jsonb_build_object('order', p_order, 'allocations', p_allocations, 'parcial', true);
  v_prev := public._w1_op_begin(p_op_id, 'surtido', v_req);
  if v_prev is not null then return v_prev; end if;

  select id, status, external_ref, customer_id, doctor_id, currency, shipping_meta into v_ord from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if v_ord.status = 'cancelled' or exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'PEDIDO_CANCELADO: no se surte un pedido cancelado';
  end if;
  if v_ord.status in ('packed','shipped','delivered','fulfilled') then
    raise exception 'PEDIDO_YA_SURTIDO: el pedido ya está %', v_ord.status;
  end if;
  if not public.pedido_liberado_para_surtir(p_order) then
    raise exception 'PEDIDO_NO_LIBERADO: el pedido no tiene cobro suficiente ni crédito autorizado';
  end if;
  if v_ord.status not in ('pending_payment','paid','picking') then
    raise exception 'PEDIDO_NO_SURTIBLE: el pedido está %', v_ord.status;
  end if;
  if coalesce(v_ord.shipping_meta ->> 'channel', '') = 'pos' then
    raise exception 'PEDIDO_NO_SURTIBLE: una venta de mostrador no se surte en partes';
  end if;
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then raise exception 'ASIGNACIONES_REQUERIDAS'; end if;
  select count(*) into v_items from public.order_items where order_id = p_order;
  if v_items = 0 then raise exception 'PEDIDO_SIN_RENGLONES: no hay nada que surtir'; end if;

  for a in
    select x.order_item_id, x.lot_id, x.qty, oi.product_id as item_product, l.product_id as lot_product, l.expiry_date
      from jsonb_to_recordset(p_allocations) as x(order_item_id uuid, lot_id uuid, qty int)
      left join public.order_items oi on oi.id = x.order_item_id and oi.order_id = p_order
      left join public.lots l on l.id = x.lot_id
  loop
    if a.item_product is null then raise exception 'ASIGNACION_INVALIDA: el renglón % no pertenece al pedido', a.order_item_id; end if;
    if a.qty is null or a.qty <= 0 then raise exception 'CANTIDAD_INVALIDA: cada asignación debe ser mayor a cero'; end if;
    if a.lot_product is null then raise exception 'LOTE_INEXISTENTE: %', a.lot_id; end if;
    if a.lot_product <> a.item_product then raise exception 'LOTE_DE_OTRO_PRODUCTO: el lote % no es del producto del renglón', a.lot_id; end if;
    if public.lote_caducado(a.expiry_date) then raise exception 'LOTE_CADUCADO: el lote % caducó el %', a.lot_id, a.expiry_date; end if;
  end loop;

  -- cobertura PARCIAL: ningún renglón pasa de lo pedido; sale al menos una pieza y falta al menos una
  select count(*) filter (where coalesce(s.s, 0) > oi.qty), coalesce(sum(least(coalesce(s.s, 0), oi.qty)), 0),
         coalesce(sum(oi.qty - least(coalesce(s.s, 0), oi.qty)), 0)
    into v_bad, v_total, v_piezas_faltan
    from public.order_items oi
    left join (select x.order_item_id, sum(x.qty) s from jsonb_to_recordset(p_allocations) as x(order_item_id uuid, lot_id uuid, qty int) group by 1) s
      on s.order_item_id = oi.id
   where oi.order_id = p_order;
  if v_bad > 0 then raise exception 'ASIGNACION_EXCEDE: un renglón lleva más piezas de las pedidas'; end if;
  if v_total = 0 then raise exception 'NADA_QUE_PREPARAR: no hay existencia de ningún producto del pedido'; end if;
  if v_piezas_faltan = 0 then raise exception 'PEDIDO_COMPLETO: alcanza para todo; prepáralo normal'; end if;

  perform 1 from public.lots
   where id in (select x.lot_id from jsonb_to_recordset(p_allocations) as x(order_item_id uuid, lot_id uuid, qty int))
   order by id for update;

  for a in select x.order_item_id, x.lot_id, x.qty from jsonb_to_recordset(p_allocations) as x(order_item_id uuid, lot_id uuid, qty int) loop
    update public.lots set quantity = quantity - a.qty where id = a.lot_id and quantity - a.qty >= public.custody_held(a.lot_id);
    if not found then
      if exists (select 1 from public.lots l where l.id = a.lot_id and l.quantity >= a.qty) then
        raise exception 'CUSTODIA_EN_PODER: el lote % tiene % unidades en custodia', a.lot_id, public.custody_held(a.lot_id);
      end if;
      raise exception 'INVENTARIO_INSUFICIENTE: el lote % no alcanza', a.lot_id;
    end if;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id)
    values (a.lot_id, -a.qty, 'surtido', coalesce(v_ord.external_ref, p_order::text), v_uid, p_op_id, p_order, a.order_item_id);
  end loop;

  -- lo que falta por renglón
  select coalesce(jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'product_id', oi.product_id, 'faltan', oi.qty - coalesce(s.s, 0)) order by oi.created_at, oi.id), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('product_id', oi.product_id, 'faltan', oi.qty - coalesce(s.s, 0))), '[]'::jsonb)
    into v_faltan, v_sobre
    from public.order_items oi
    left join (select x.order_item_id, sum(x.qty) s from jsonb_to_recordset(p_allocations) as x(order_item_id uuid, lot_id uuid, qty int) group by 1) s
      on s.order_item_id = oi.id
   where oi.order_id = p_order and oi.qty - coalesce(s.s, 0) > 0;

  -- el complemento: mismo cliente, vendedor y entrega; $0; ya liberado; esperando mercancía
  v_root := coalesce((v_ord.shipping_meta ->> 'complemento_de')::uuid, p_order);
  select external_ref into v_root_ref from public.orders where id = v_root;
  select count(*) into v_n from public.orders where shipping_meta ->> 'complemento_de' = v_root::text;
  v_ref := coalesce(v_root_ref, left(v_root::text, 8)) || '-' || (v_n + 2);
  while exists (select 1 from public.orders where external_ref = v_ref) loop v_n := v_n + 1; v_ref := coalesce(v_root_ref, left(v_root::text, 8)) || '-' || (v_n + 2); end loop;

  select coalesce(jsonb_object_agg(k, v_ord.shipping_meta -> k), '{}'::jsonb) into v_meta
    from unnest(array['customer','seller','seller_profile_id','seller_origen','placed_by_id','placed_by','address','location_id','aviso_cliente']) k
   where v_ord.shipping_meta ? k;
  v_ent := v_ord.shipping_meta -> 'entrega';
  if v_ent is not null then
    v_ent := (v_ent - 'extras' - 'extras_flete' - 'horario' - 'programada')
             || jsonb_build_object('flete', 0, 'salida', public.hoy_local()::text, 'llega_desde', null, 'llega_hasta', null);
    v_meta := v_meta || jsonb_build_object('entrega', v_ent);
  end if;
  v_meta := v_meta || jsonb_build_object('complemento_de', v_root, 'complemento_folio', v_root_ref, 'complemento_origen', p_order,
                                         'sobre_pedido', v_sobre);

  insert into public.orders (id, external_ref, doctor_id, customer_id, total, currency, status, payment_status, shipping_cost, shipping_meta)
  values (v_comp, v_ref, v_ord.doctor_id, v_ord.customer_id, 0, coalesce(v_ord.currency, 'MXN'), 'paid', 'paid', 0, v_meta);
  insert into public.order_items (order_id, product_id, qty, unit_price)
  select v_comp, (f ->> 'product_id')::uuid, (f ->> 'faltan')::int, 0 from jsonb_array_elements(v_faltan) f;

  -- el original queda preparado con lo que salió
  perform public._w1_trusted(true);
  update public.orders set status = 'packed',
         shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('parcial', jsonb_build_object('complemento', v_comp, 'folio', v_ref, 'faltan', v_faltan, 'at', now()))
   where id = p_order;
  perform public._w1_trusted(false);
  update public.order_items oi set lot_id = f.lot_id
    from (select distinct on ((e.j ->> 'order_item_id')::uuid) (e.j ->> 'order_item_id')::uuid as order_item_id, (e.j ->> 'lot_id')::uuid as lot_id
            from jsonb_array_elements(p_allocations) with ordinality as e(j, n) order by (e.j ->> 'order_item_id')::uuid, e.n) f
   where oi.id = f.order_item_id;

  begin
    perform public.log_audit('Preparado incompleto', coalesce(v_ord.external_ref, p_order::text),
      format('Salió lo que había; faltan %s pieza(s) en %s', v_piezas_faltan, v_ref),
      coalesce((select nullif(btrim(full_name), '') from public.profiles where id = v_uid), 'Almacén'));
    perform public._cc_notificar('pedido_parcial', null,
      case when (v_ord.shipping_meta ->> 'seller_profile_id') ~ '^[0-9a-f-]{36}$' then array[(v_ord.shipping_meta ->> 'seller_profile_id')::uuid] end,
      array['admin','warehouse'],
      format('%s salió incompleto: faltan %s pieza(s). Lo que falta quedó en %s y se envía sin costo cuando llegue.', v_ord.external_ref, v_piezas_faltan, v_ref),
      'surtido', 'pedido_parcial:' || p_order::text || ':' || v_comp::text);
  exception when others then raise warning 'PARCIAL: aviso/bitácora fallaron para % (%)', v_ord.external_ref, sqlerrm;
  end;

  v_res := jsonb_build_object('status', 'applied', 'order_id', p_order, 'order_status', 'packed', 'complemento', v_comp,
             'complemento_folio', v_ref, 'piezas', v_total, 'faltan', v_piezas_faltan);
  return public._w1_op_finish(p_op_id, 'surtido', v_req, v_res);
end;
$function$;
revoke all on function public.surtir_parcial(uuid, uuid, jsonb) from public, anon;
grant execute on function public.surtir_parcial(uuid, uuid, jsonb) to authenticated;


-- liberado: el complemento
CREATE OR REPLACE FUNCTION public.pedido_liberado_para_surtir(p_order uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((
    select (m.cobrado_neto >= m.total and m.total > 0) or m.credito_autorizado
      from public.v_order_money m where m.order_id = p_order
  ), false)
  -- ENTREGAS PARCIALES: el complemento ($0) ya está pagado con su pedido original.
  or exists (select 1 from public.orders o where o.id = p_order and o.shipping_meta ? 'complemento_de' and o.status <> 'cancelled');
$function$;


-- CFDI: el complemento no se factura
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

  select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'sku', p.sku, 'nombre', p.name, 'qty', i.qty, 'unit_price', i.unit_price,
           'clave_prod_serv', f.clave_prod_serv, 'clave_unidad', f.clave_unidad, 'objeto_imp', f.objeto_imp, 'tratamiento_iva', f.tratamiento_iva,
           'iva_tasa', f.iva_tasa, 'descripcion_fiscal', f.descripcion_fiscal, 'validado', coalesce(f.validado, false)) order by i.created_at, i.id), '[]'::jsonb),
         coalesce(sum(i.qty * i.unit_price), 0)
    into v_lineas, v_suma
    from public.order_items i join public.products p on p.id = i.product_id left join public.product_fiscal f on f.product_id = i.product_id
   where i.order_id = d.order_id;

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

  select coalesce(jsonb_agg(jsonb_build_object('method', m, 'amount', a) order by a desc), '[]'::jsonb) into v_cobros
    from (select e.method m, sum(case when e.direction = 'in' then e.amount else -e.amount end) a
            from public.payment_entries e where e.order_id = d.order_id and e.refund_id is null group by e.method) t where a > 0;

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
    'faltantes', to_jsonb(v_falta), 'listo', coalesce(array_length(v_falta, 1), 0) = 0);
end;
$function$;


-- aviso con guía: lo que va y lo que falta; total del complemento
CREATE OR REPLACE FUNCTION public._wa_aviso_pedido_tr()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_paq text; v_guia text; v_link text; v_n int; v_conv uuid; v_txt text; i int; v_wa text; v_pl text; v_cust uuid; v_tel text; v_nom text; v_params text[]; v_envio text; c public.customers;
begin
  begin
    v_pl := case new.plantilla when 'pedido_recibido' then 'aviso_pedido_recibido' when 'pago_recibido' then 'aviso_pago_confirmado'
                               when 'pedido_enviado' then 'aviso_pedido_enviado' when 'pedido_entregado' then 'aviso_pedido_entregado' end;
    if v_pl is null or new.order_id is null then return new; end if;
    -- PRIMER AVISO = LA GUÍA (4 dic 2026, Toño: «que no se moleste tanto al usuario; que el primer mensaje sea cuando su
    -- pedido ya tiene guía, con la información de su compra y de dónde puede rastrearlo»). «Recibimos su pedido» y
    -- «confirmamos su pago» ya no salen por WhatsApp (el correo sigue igual).
    if new.plantilla in ('pedido_recibido', 'pago_recibido') then return new; end if;
    -- Si lo recoge en sucursal no «va en camino con nuestro repartidor» (eso le llegaba a quien pasaba a recoger).
    if new.plantilla = 'pedido_enviado' and coalesce(new.payload ->> 'metodo', '') = 'recoge' then return new; end if;
    -- ENVÍO + FACTURA (30 nov 2026, Toño: «una vez que se genera la guía y esté cobrado el pedido o hecho a crédito», la guía
    -- y el enlace para que facturen ellos mismos). Con la plantilla aprobada y el pedido pagado o con crédito vigente, sale la
    -- versión con enlace; el enlace firmado lo pone difusion-wa al enviar (marcador autofactura:<pedido>).
    v_paq := btrim(regexp_replace(coalesce(new.payload ->> 'paqueteria', ''), '\s*\(T1\)', '', 'i'));
    v_guia := nullif(btrim(coalesce(new.payload ->> 'rastreo', '')), '');
    v_link := case when v_guia is null then null
                   when v_paq ~* 'dhl' then 'https://www.dhl.com/mx-es/home/rastreo.html?tracking-id=' || v_guia
                   when v_paq ~* 'estafeta' then 'https://www.estafeta.com/Herramientas/Rastreo?guias=' || v_guia end;
    if v_pl = 'aviso_pedido_enviado' and v_link is not null
       and exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_pedido_guia' and activa) then
      v_pl := 'aviso_pedido_guia';
    elsif v_pl = 'aviso_pedido_enviado'
       and exists (select 1 from public.cc_wa_plantillas where nombre = 'aviso_envio_factura' and activa)
       and exists (select 1 from public.orders o where o.id = new.order_id
                    and (o.payment_status = 'paid'
                         or exists (select 1 from public.credit_grants g where g.order_id = o.id and g.revoked_at is null))) then
      v_pl := 'aviso_envio_factura';
    end if;
    if not exists (select 1 from public.cc_wa_plantillas where nombre = v_pl and activa) then return new; end if;
    v_cust := coalesce(new.customer_id, (select x.id from public.customers x where new.profile_id is not null and x.profile_id = new.profile_id limit 1));
    if v_cust is null then return new; end if;
    v_tel := public._difwa_tel(v_cust);
    if v_tel is null then return new; end if;
    select * into c from public.customers where id = v_cust;
    v_nom := public._difwa_saludo(c);
    v_envio := case when v_guia is not null
                    then 'con ' || coalesce(nullif(case when v_paq ~* '^(dhl|estafeta)$' then upper(v_paq) else v_paq end, ''), 'paquetería') || ', guía ' || v_guia
                    else 'con nuestro repartidor' end;
    v_params := case v_pl
      when 'aviso_pedido_recibido' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), to_char(coalesce((new.payload ->> 'total')::numeric, 0), 'FM$999,999,990.00')]
      when 'aviso_pedido_enviado' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio]
      when 'aviso_pedido_guia' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio,
        -- ENTREGAS PARCIALES: lo que va en ESTE envío y, si salió incompleto, lo que falta (va sin costo cuando llegue)
        coalesce((select left(regexp_replace(string_agg(trim(to_char(i.qty - coalesce((select sum((f ->> 'faltan')::numeric) from jsonb_array_elements(o.shipping_meta -> 'parcial' -> 'faltan') f where (f ->> 'order_item_id')::uuid = i.id), 0), 'FM999990.##')) || ' ' || p.name, ', ' order by p.name)
                      filter (where i.qty - coalesce((select sum((f ->> 'faltan')::numeric) from jsonb_array_elements(o.shipping_meta -> 'parcial' -> 'faltan') f where (f ->> 'order_item_id')::uuid = i.id), 0) > 0)
                    || coalesce('. Falta por enviar (sin costo, en cuanto llegue): ' || (select string_agg(trim(to_char((f ->> 'faltan')::numeric, 'FM999990.##')) || ' ' || p2.name, ', ')
                         from public.orders o2 cross join lateral jsonb_array_elements(o2.shipping_meta -> 'parcial' -> 'faltan') f join public.products p2 on p2.id = (f ->> 'product_id')::uuid
                         where o2.id = new.order_id), ''), '\s+', ' ', 'g'), 400)
                    from public.order_items i join public.products p on p.id = i.product_id join public.orders o on o.id = i.order_id where i.order_id = new.order_id), 'sus productos'),
        (select case when o.shipping_meta ? 'complemento_de' then 'incluido en su pedido ' || coalesce(o.shipping_meta ->> 'complemento_folio', '')
                     else to_char(coalesce(o.total, 0), 'FM$999,999,990.00') end from public.orders o where o.id = new.order_id), v_link]
      when 'aviso_envio_factura' then array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido'), v_envio, 'autofactura:' || new.order_id::text]
      else array[v_nom, coalesce(new.payload ->> 'folio', 'su pedido')] end;
    insert into public.cc_wa_avisos (event_key, customer_id, destino, plantilla, parametros, titulo)
    values ('wa:' || new.event_key, v_cust, v_tel, v_pl, v_params, left((select etiqueta from public.cc_wa_plantillas where nombre = v_pl) || ' ' || coalesce(new.payload ->> 'folio', ''), 120))
    on conflict (event_key) do nothing;
    get diagnostics v_n = row_count;
    -- EN LA CONVERSACIÓN (28 nov 2026, dueño: «a los clientes les llega por WhatsApp y se ve en la trazabilidad de la venta,
    -- pero no dentro de la conversación»). Se deja una nota del sistema con el texto que recibió; no se vuelve a enviar
    -- (actor 'system' con marca «aviso:», que ninguna salida manda) ni reasigna nada. Solo si ya tiene conversación abierta.
    if v_n > 0 then
      begin
        select w.wa_id into v_wa from public.cc_wa_contactos w
         where right(w.wa_id, 10) = right(regexp_replace(v_tel, '\D', '', 'g'), 10)
         order by w.ultimo_entrante_at desc nulls last limit 1;
        select cv.id into v_conv from public.cc_conversations cv join public.cc_wa_contactos w on w.wa_id = v_wa
         where cv.estado = 'abierta' and ((w.profile_id is not null and cv.profile_id = w.profile_id) or (w.visitor_id is not null and cv.visitor_id = w.visitor_id))
         order by cv.updated_at desc nulls last limit 1;
        if v_conv is not null then
          select cuerpo into v_txt from public.cc_wa_plantillas where nombre = v_pl;
          for i in 1 .. coalesce(array_length(v_params, 1), 0) loop
            v_txt := replace(v_txt, '{{' || i || '}}', case when v_params[i] like 'autofactura:%' then '(enlace para facturar)' else coalesce(v_params[i], '') end);
          end loop;
          perform public.cc_enviar_mensaje(v_conv, 'system', null, null, 'aviso:' || new.event_key, left('Aviso automático por WhatsApp · ' || v_txt, 4000));
        end if;
      exception when others then raise warning 'WA-AVISO-CONV: no se reflejó en la conversación (%)', sqlerrm;
      end;
    end if;
  exception when others then
    raise warning 'WA-AVISO: no se encoló (%): el correo sigue', sqlerrm;   -- un aviso nunca tumba el pedido
  end;
  return new;
end;
$function$;


-- KPI: el complemento no es venta
CREATE OR REPLACE FUNCTION public._kpi_ventas(p_desde date, p_hasta date)
 RETURNS TABLE(order_id uuid, total numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id, coalesce(o.total, 0)
    from public.orders o
   where o.status is not null
     and o.status not in ('cancelled', 'draft')
     and not (coalesce(o.shipping_meta, '{}'::jsonb) ? 'complemento_de')   -- ENTREGAS PARCIALES: el complemento no es otra venta
     and (p_desde is null or o.created_at >= public._kpi_inicio(p_desde))
     and (p_hasta is null or o.created_at <  public._kpi_inicio(p_hasta + 1))
$function$;


-- KPI resultado: costo del complemento al pedido original
CREATE OR REPLACE FUNCTION public.kpi_resultado(p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ventas numeric; v_dev numeric; v_netas numeric;
  v_vendidas numeric; v_salidas numeric; v_sin_costo numeric; v_sin_surtir numeric;
  v_costo numeric; v_gastos numeric; v_mermas numeric; v_merma_sin numeric;
  v_ok boolean; v_ok_neta boolean; v_bruta numeric; v_neta numeric; v_pct int;
begin
  if public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: costo y utilidad son de Dirección';
  end if;
  if p_desde is not null and p_hasta is not null and p_hasta < p_desde then
    raise exception 'PERIODO_INVALIDO: el periodo termina antes de empezar';
  end if;

  select coalesce(sum(v.total), 0) into v_ventas from public._kpi_ventas(p_desde, p_hasta) v;

  select coalesce(sum(r.monto), 0) into v_dev
    from public.refunds r
   where r.order_id in (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v);
  v_netas := v_ventas - v_dev;

  -- Por pedido: lo vendido contra lo que realmente salió del almacén.
  with ventas as (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v),
  vendidas as (
    select oi.order_id, sum(oi.qty)::numeric as qty
      from public.order_items oi join ventas v on v.order_id = oi.order_id
     where oi.product_id is not null
     group by oi.order_id
  ),
  mov as (
    select v.order_id,   -- ENTREGAS PARCIALES: las salidas del complemento cuentan para su pedido original
           coalesce(sum(-m.change) filter (where (m.reason in ('surtido', 'venta') and m.change < 0) or (m.reason = 'ajuste' and m.order_item_id is not null)), 0)::numeric as salidas,
           coalesce(sum(case when m.reason = 'ajuste' then -m.change else abs(m.change) end) filter (where m.unit_cost is null), 0)::numeric as sin_costo,
           coalesce(sum(-m.change * m.unit_cost), 0) as costo   -- salida suma, regreso resta; NULL no aporta
      from public.inventory_movements m join public.orders om on om.id = m.order_id
      join ventas v on v.order_id = coalesce((om.shipping_meta ->> 'complemento_de')::uuid, m.order_id)
     where ((m.reason in ('surtido', 'venta') and m.change < 0)
        or (m.reason in ('cancelacion', 'devolucion') and m.change > 0)
        or (m.reason = 'ajuste' and m.order_item_id is not null))   -- REGRESO A PREPARAR: deshace la salida
     group by v.order_id
  )
  select coalesce(sum(coalesce(vd.qty, 0)), 0),
         coalesce(sum(coalesce(mv.salidas, 0)), 0),
         coalesce(sum(coalesce(mv.sin_costo, 0)), 0),
         coalesce(sum(greatest(coalesce(vd.qty, 0) - coalesce(mv.salidas, 0), 0)), 0),
         coalesce(sum(coalesce(mv.costo, 0)), 0)
    into v_vendidas, v_salidas, v_sin_costo, v_sin_surtir, v_costo
    from ventas v
    left join vendidas vd on vd.order_id = v.order_id
    left join mov mv on mv.order_id = v.order_id;

  select coalesce(sum(g.monto), 0) into v_gastos
    from public.expenses g
   where g.cancelado_at is null and (p_desde is null or g.fecha >= p_desde) and (p_hasta is null or g.fecha <= p_hasta);   -- cancelados no cuentan

  select coalesce(sum(-m.change * m.unit_cost), 0),
         coalesce(sum(-m.change) filter (where m.unit_cost is null), 0)
    into v_mermas, v_merma_sin
    from public.inventory_movements m
   where m.reason = 'merma' and m.change < 0
     and (p_desde is null or m.created_at >= public._kpi_inicio(p_desde))
     and (p_hasta is null or m.created_at <  public._kpi_inicio(p_hasta + 1));

  v_ok      := v_sin_costo = 0 and v_sin_surtir = 0;
  v_ok_neta := v_ok and v_merma_sin = 0;
  v_bruta   := case when v_ok then v_netas - v_costo end;
  v_neta    := case when v_ok_neta then v_netas - v_costo - v_gastos - v_mermas end;
  -- Cobertura: unidades vendidas cuyo costo se conoce. Nunca dice 100 si no es confiable.
  v_pct := case when v_vendidas <= 0 then 100
                else floor(100 * greatest(v_vendidas - v_sin_surtir - v_sin_costo, 0) / v_vendidas)::int end;
  if not v_ok then v_pct := least(v_pct, 99); end if;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'ventas', v_ventas,
    'devoluciones', v_dev,
    'ventas_netas', v_netas,
    'unidades_vendidas', v_vendidas,
    'unidades_sin_costo', v_sin_costo,
    'unidades_sin_surtir', v_sin_surtir,
    'cobertura_pct', v_pct,
    'costo_confiable', v_ok,
    'costo_ventas_conocido', v_costo,
    'costo_ventas', case when v_ok then v_costo end,
    'utilidad_bruta', v_bruta,
    'margen_bruto_pct', case when v_ok and v_netas > 0 then round(100 * v_bruta / v_netas, 1) end,
    'gastos', v_gastos,
    'mermas_conocidas', v_mermas,
    'merma_unidades_sin_costo', v_merma_sin,
    'utilidad_neta_confiable', v_ok_neta,
    'utilidad_neta', v_neta,
    'margen_neto_pct', case when v_ok_neta and v_netas > 0 then round(100 * v_neta / v_netas, 1) end);
end;
$function$;


-- conciliación C3 con parciales
CREATE OR REPLACE FUNCTION public.conciliar_inventario()
 RETURNS TABLE(check_id text, severidad text, entidad text, entidad_id uuid, detalle text, esperado numeric, obtenido numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.auth_role() <> 'admin' then raise exception 'NO_AUTORIZADO: solo Dirección'; end if;
  return query
  -- C1: existencia del lote = Σ kardex
  select 'C1_lote_kardex', 'error', 'lot', l.id, l.lot_code, coalesce(m.s, 0)::numeric, l.quantity::numeric
    from public.lots l
    left join (select lot_id, sum(change) s from public.inventory_movements group by 1) m on m.lot_id = l.id
   where l.quantity <> coalesce(m.s, 0)
  union all
  -- C2: acumulado de compra = Σ recepciones de orden − correcciones
  select 'C2_compra_acumulado', 'error', 'replenishment', r.id, r.status,
         (coalesce(rc.s, 0) - coalesce(cc.s, 0))::numeric, r.received_qty::numeric
    from public.replenishments r
    left join (select replenishment_id, sum(qty) s from public.purchase_receipts where kind = 'orden' group by 1) rc
           on rc.replenishment_id = r.id
    left join (select pr.replenishment_id, sum(-m.change) s
                 from public.inventory_movements m join public.purchase_receipts pr on pr.id = m.receipt_id
                where m.reason = 'correccion_recepcion' and pr.kind = 'orden' group by 1) cc
           on cc.replenishment_id = r.id
   where r.received_qty <> coalesce(rc.s, 0) - coalesce(cc.s, 0)
  union all
  -- C3: todo renglón de un pedido surtido/entregado tiene exactamente sus salidas
  select 'C3_renglon_salidas', 'error', 'order_item', oi.id, o.external_ref, oi.qty::numeric, coalesce(s.s, 0)::numeric
    from public.order_items oi join public.orders o on o.id = oi.order_id
    left join (select m.order_item_id, sum(-m.change) s from public.inventory_movements m
                where (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null)) group by 1) s on s.order_item_id = oi.id
   where o.status in ('packed','shipped','delivered','fulfilled')
     -- ENTREGAS PARCIALES: lo que se pasó al complemento no sale de este pedido
     and oi.qty - coalesce((select sum((f ->> 'faltan')::int) from jsonb_array_elements(o.shipping_meta -> 'parcial' -> 'faltan') f where (f ->> 'order_item_id')::uuid = oi.id), 0) <> coalesce(s.s, 0)
  union all
  -- C4: disposición vendible ⇔ exactamente su reingreso; merma ⇔ ninguno
  select 'C4_disposicion_movimiento', 'error', 'return_line', rl.id, coalesce(rl.disposition, 'pendiente'),
         (case when rl.disposition = 'vendible' then rl.qty else 0 end)::numeric, coalesce(mm.s, 0)::numeric
    from public.stock_return_lines rl
    left join (select return_line_id, sum(change) s from public.inventory_movements
                where return_line_id is not null group by 1) mm on mm.return_line_id = rl.id
   where coalesce(mm.s, 0) <> case when rl.disposition = 'vendible' then rl.qty else 0 end
  union all
  -- C5: devuelto ≤ surtido por pedido + lote
  select 'C5_devuelto_excede', 'error', 'order', x.order_id, x.lot_id::text, x.salido::numeric, x.devuelto::numeric
    from (select rl.order_id, rl.lot_id, sum(rl.qty) devuelto,
                 (select coalesce(sum(-m.change), 0) from public.inventory_movements m
                   where m.order_id = rl.order_id and m.lot_id = rl.lot_id and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))) salido
            from public.stock_return_lines rl group by 1, 2) x
   where x.devuelto > x.salido
  union all
  -- C6: pendientes físicos (stock físico esperado = lote + esto)
  select 'C6_pendiente_fisico', 'info', 'return_line', rl.id,
         case when rl.inspection is null then 'reingreso por confirmar (Almacén)' else 'disposición pendiente (Dirección)' end,
         rl.qty::numeric, null::numeric
    from public.stock_return_lines rl where rl.disposition is null
  union all
  -- C7 (alerta W2): cancelado con evidencia de pago sin marca de reembolso
  select 'C7_pago_tras_cancelar', 'alerta', 'order', o.id, o.external_ref, null::numeric, null::numeric
    from public.orders o left join public.order_cancellations c on c.order_id = o.id
   where o.status = 'cancelled'
     and (o.payment_status = 'paid' or (o.shipping_meta -> 'transfer' -> 'review' ->> 'status') = 'confirmed'
          or o.stripe_payment_id is not null)
     and coalesce(c.refund_review, 'no_aplica') = 'no_aplica'
  union all
  -- C8: caducados con existencia (no vendibles)
  select 'C8_caducado_en_stock', 'info', 'lot', l.id, l.lot_code || ' · caducó ' || l.expiry_date, null::numeric, l.quantity::numeric
    from public.lots l where public.lote_caducado(l.expiry_date) and l.quantity > 0
  union all
  -- C9 (D-06): bajas de almacén de los últimos 30 días, para revisión de Dirección
  select 'C9_baja_almacen', 'info', 'movement', m.id, m.reason || ' · ' || coalesce(m.reference, ''), null::numeric, m.change::numeric
    from public.inventory_movements m
   where m.reason in ('merma','ajuste') and m.change < 0 and m.created_at >= now() - interval '30 days';
end;
$function$;


-- regresar a preparar: cancela el complemento
create or replace function public.regresar_a_preparar(p_order uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public.auth_role();
  v_ord record; r record;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_ref text; v_nuevo text; v_piezas int := 0; v_attempt text; v_quien text; v_op uuid := gen_random_uuid(); v_ord_meta jsonb;
begin
  if not (v_rol = any (array['admin','warehouse','packing'])) then
    raise exception 'NO_AUTORIZADO: solo Almacén o Dirección regresan un pedido a preparar';
  end if;
  if length(v_motivo) < 3 then
    raise exception 'MOTIVO_REQUERIDO: escribe por qué lo regresas';
  end if;

  select id, status, payment_status, external_ref into v_ord from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  select coalesce(shipping_meta, '{}'::jsonb) into v_ord_meta from public.orders where id = p_order;
  if v_ord.status <> 'packed' then
    raise exception 'PEDIDO_NO_EMPACADO: solo se regresa un pedido preparado que no ha salido (está %)', v_ord.status;
  end if;
  if exists (select 1 from public.order_cancellations where order_id = p_order) then
    raise exception 'PEDIDO_CANCELADO: el pedido está cancelado';
  end if;

  select status into v_attempt from public.shipping_attempts
   where order_id = p_order and status in ('pending','succeeded','unknown_requires_reconciliation') limit 1;
  if found then
    raise exception 'GUIA_ACTIVA: el pedido ya tiene guía de paquetería; primero hay que anularla';
  end if;
  if exists (select 1 from public.shipments s
              where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado'
                and (s.dispatched_at is not null or s.status in ('despachado','in_transit','out_for_delivery','delivered','incident')
                     or nullif(btrim(coalesce(s.tracking_number, '')), '') is not null)) then
    raise exception 'YA_SALIO: el pedido ya salió o ya tiene guía; no se puede regresar a preparar';
  end if;

  -- ENTREGAS PARCIALES: si salió incompleto, su complemento (lo que faltaba) se cancela si aún no se prepara
  if v_ord_meta ? 'parcial' then
    perform public._complemento_cancelar((v_ord_meta -> 'parcial' ->> 'complemento')::uuid, 'Se regresó a preparar el pedido original: ' || v_motivo);
    perform public._w1_trusted(true);
    update public.orders set shipping_meta = shipping_meta - 'parcial' where id = p_order;
    perform public._w1_trusted(false);
  end if;

  v_ref := 'Regreso a preparar ' || coalesce(v_ord.external_ref, p_order::text) || ': ' || left(v_motivo, 200);

  -- lotes en orden determinista (mismo orden que surtir_pedido: evita deadlocks)
  perform 1 from public.lots where id in (select m.lot_id from public.inventory_movements m where m.order_id = p_order)
   order by id for update;

  for r in
    select m.lot_id, m.order_item_id, sum(-m.change)::int as neto
      from public.inventory_movements m
     where m.order_id = p_order
       and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
     group by m.lot_id, m.order_item_id
    having sum(-m.change) > 0
     order by m.lot_id
  loop
    update public.lots set quantity = quantity + r.neto where id = r.lot_id;
    insert into public.inventory_movements (lot_id, change, reason, reference, created_by, op_id, order_id, order_item_id)
    values (r.lot_id, r.neto, 'ajuste', v_ref, v_uid, v_op, p_order, r.order_item_id);
    v_piezas := v_piezas + r.neto;
  end loop;

  -- asignación a chofer que todavía no sale: se cancela (se vuelve a asignar al empacar de nuevo)
  update public.shipments set status = 'cancelado'
   where order_id = p_order and dispatched_at is null and coalesce(status, '') not in ('cancelado','despachado','in_transit','out_for_delivery','delivered','incident');

  v_nuevo := case when v_ord.payment_status = 'paid' then 'paid' else 'pending_payment' end;
  perform public._w1_trusted(true);
  update public.orders set status = v_nuevo where id = p_order;
  perform public._w1_trusted(false);
  update public.order_items set lot_id = null where order_id = p_order;

  begin
    delete from public.notifications
     where body = format('Pedido %s surtido · por empacar', v_ord.external_ref) and roles @> array['warehouse'];
  exception when others then raise warning 'REGRESO: no se limpió el aviso de % (%)', v_ord.external_ref, sqlerrm;
  end;

  select coalesce(nullif(btrim(full_name), ''), case v_rol when 'admin' then 'Dirección' else 'Almacén' end)
    into v_quien from public.profiles where id = v_uid;
  v_quien := coalesce(v_quien, case v_rol when 'admin' then 'Dirección' else 'Almacén' end);
  begin
    perform public.log_audit('Regresado a preparar', coalesce(v_ord.external_ref, p_order::text), 'Motivo: ' || v_motivo, v_quien);
    perform public._cc_notificar('regreso_preparar', null, null, array['admin','warehouse'],
      v_quien || ' regresó el pedido ' || coalesce(v_ord.external_ref, '') || ' a «Por preparar». Motivo: «' || left(v_motivo, 160) || '»',
      'surtido', 'regreso_preparar:' || p_order::text || ':' || extract(epoch from now())::bigint::text);
  exception when others then raise warning 'REGRESO: aviso/bitácora fallaron para % (%)', v_ord.external_ref, sqlerrm;
  end;

  -- cada movimiento del kardex pertenece a una operación registrada (op_id NOT NULL + FK diferida)
  perform public._w1_op_finish(v_op, 'ajuste', jsonb_build_object('order', p_order, 'regreso_a_preparar', true, 'motivo', v_motivo),
    jsonb_build_object('status', 'applied', 'order_id', p_order, 'order_status', v_nuevo, 'piezas', v_piezas));
  return jsonb_build_object('order_id', p_order, 'folio', v_ord.external_ref, 'status', v_nuevo, 'piezas', v_piezas);
end;
$function$;

revoke all on function public.regresar_a_preparar(uuid, text) from public, anon;
grant execute on function public.regresar_a_preparar(uuid, text) to authenticated;


-- cancelar: complemento
CREATE OR REPLACE FUNCTION public.cancelar_pedido(p_op_id uuid, p_order uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := public.auth_role(); v_uid uuid := auth.uid();
  v_req jsonb; v_prev jsonb; v_res jsonb;
  v_o record; v_c record; v_money text; v_review text; v_ret uuid; v_attempt text;
  v_cobrado numeric; v_liberado boolean;
begin
  if not (v_role = any (array['admin','billing','doctor'])) then
    raise exception 'NO_AUTORIZADO: tu rol no cancela pedidos';
  end if;
  v_req := jsonb_build_object('order', p_order, 'reason', p_reason);
  v_prev := public._w1_op_begin(p_op_id, 'cancelacion', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into v_o from public.orders where id = p_order for update;
  if not found or (v_role = 'doctor' and v_o.doctor_id is distinct from v_uid) then
    raise exception 'PEDIDO_INEXISTENTE';
  end if;

  -- Ya cancelado ⇒ CERO efecto adicional (idempotencia natural por pedido).
  select * into v_c from public.order_cancellations where order_id = p_order;
  if found then
    v_res := jsonb_build_object('status', 'already_cancelled', 'order_id', p_order, 'prior_status', v_c.prior_status,
               'refund_review', v_c.refund_review, 'return_id', v_c.return_id);
    return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
  end if;
  if v_o.status = 'cancelled' then
    v_res := jsonb_build_object('status', 'already_cancelled', 'order_id', p_order);
    return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
  end if;

  if v_o.status in ('shipped','delivered','fulfilled') then
    raise exception 'USAR_DEVOLUCION: el pedido ya salió o se entregó (%); registra una devolución', v_o.status;
  end if;
  if v_o.status not in ('draft','pending_payment','paid','picking','packed') then
    raise exception 'ESTADO_INVALIDO: %', v_o.status;
  end if;
  -- BLOQUE1 · factura vigente: primero se cancela el CFDI (Facturación → Cancelar CFDI), luego el pedido.
  if coalesce(v_o.invoice_meta -> 'cancel' ->> 'status', '') <> 'cancelada'
     and (exists (select 1 from public.fiscal_documents fd where fd.order_id = p_order and fd.kind = 'ingreso'
                   and fd.status in ('timbrado','en_proceso','incierto'))
          or (v_o.invoice_meta ->> 'status' = 'timbrada' and coalesce(v_o.invoice_meta ->> 'simulated', 'false') <> 'true')) then
    raise exception 'CFDI_VIGENTE: el pedido % tiene factura vigente. Primero cancela la factura en Facturación (Cancelar CFDI) y después el pedido',
      coalesce(v_o.external_ref, p_order::text) using errcode = 'check_violation';
  end if;

  -- W2 · fuente canónica del dinero: el LIBRO y las declaraciones (sin shipping_meta).
  select cobrado_neto, liberado into v_cobrado, v_liberado from public.v_order_money where order_id = p_order;
  v_money := case
    when v_o.payment_status = 'paid' or coalesce(v_cobrado, 0) > 0 then 'pago_registrado'
    when exists (select 1 from public.payment_claims c where c.order_id = p_order and c.status = 'reportado')
      then 'pago_reportado_en_revision'
    when v_o.stripe_payment_id is not null then 'stripe'
    else null end;

  if v_o.status in ('draft','pending_payment') and v_money is null and not coalesce(v_liberado, false) then
    null;  -- antes de pagar y sin liberar: doctor (su pedido) o staff autorizado (admin/billing)
  elsif v_role <> 'admin' then
    raise exception 'CANCELACION_REQUIERE_DIRECCION: pedido % (%)%: solo Dirección puede cancelarlo',
      coalesce(v_o.external_ref, p_order::text), v_o.status,
      case when v_money is not null then ' con evidencia de pago'
           when coalesce(v_liberado, false) then ' con crédito autorizado' else '' end;
  end if;
  if v_role <> 'doctor' and nullif(btrim(p_reason), '') is null then
    raise exception 'MOTIVO_REQUERIDO: la cancelación requiere motivo';
  end if;
  v_review := case when v_money is not null then 'pendiente_revision' else 'no_aplica' end;
  -- ENTREGAS PARCIALES: al cancelar el original se cancela también lo que faltaba (si no se ha preparado)
  if coalesce(v_o.shipping_meta, '{}'::jsonb) ? 'parcial' then
    perform public._complemento_cancelar((v_o.shipping_meta -> 'parcial' ->> 'complemento')::uuid, 'Se canceló el pedido original: ' || coalesce(nullif(btrim(p_reason), ''), 'sin motivo'));
  end if;

  if v_o.status = 'packed' then
    select status into v_attempt from public.shipping_attempts
     where order_id = p_order and status in ('pending','succeeded','unknown_requires_reconciliation') limit 1;
    if found then
      raise exception 'GUIA_ACTIVA: el pedido tiene una guía en estado %; %', v_attempt,
        case when v_attempt = 'unknown_requires_reconciliation' then 'requiere reconciliación con la paquetería antes de cancelar'
             when v_attempt = 'pending' then 'hay una guía en proceso'
             else 'Dirección debe registrar su anulación manual antes de cancelar' end;
    end if;
    if exists (select 1 from public.shipments
                where order_id = p_order
                  and (dispatched_at is not null or status in ('despachado','out_for_delivery','delivered','incident'))) then
      raise exception 'USAR_DEVOLUCION: el pedido ya salió con el chofer/paquetería';
    end if;

    -- REGRESO A PREPARAR (4 dic 2026): lo que se regresó con «Regresar a Preparar» (ajuste ligado al renglón) ya volvió al lote;
    -- solo se devuelve lo que sigue fuera (neto).
    if exists (select 1 from public.inventory_movements m where m.order_id = p_order and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
                group by m.order_item_id, m.lot_id having sum(-m.change) > 0) then
      v_ret := gen_random_uuid();
      insert into public.stock_returns (id, order_id, origin, notes, created_by)
      values (v_ret, p_order, 'cancelacion', btrim(p_reason), v_uid);
      insert into public.stock_return_lines (return_id, order_id, order_item_id, product_id, lot_id, qty)
      select v_ret, p_order, m.order_item_id, l.product_id, m.lot_id, sum(-m.change)
        from public.inventory_movements m join public.lots l on l.id = m.lot_id
       where m.order_id = p_order and (m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))
       group by m.order_item_id, l.product_id, m.lot_id
      having sum(-m.change) > 0;
    end if;

    update public.shipments set status = 'cancelado'
     where order_id = p_order and dispatched_at is null
       and coalesce(status, '') not in ('despachado','out_for_delivery','delivered','incident');
  end if;

  perform public._w1_trusted(true);
  update public.orders set status = 'cancelled' where id = p_order;
  perform public._w1_trusted(false);

  insert into public.order_cancellations (order_id, op_id, prior_status, reason, cancelled_by, actor_role,
                                          money_signal, refund_review, return_id)
  values (p_order, p_op_id, v_o.status, nullif(btrim(p_reason), ''), v_uid, v_role, v_money, v_review, v_ret);

  v_res := jsonb_build_object('status', 'applied', 'order_id', p_order, 'prior_status', v_o.status,
             'refund_review', v_review, 'money_signal', v_money, 'return_id', v_ret,
             'reingreso_pendiente', v_ret is not null, 'cobrado_neto', coalesce(v_cobrado, 0));
  return public._w1_op_finish(p_op_id, 'cancelacion', v_req, v_res);
end;
$function$;


-- CRM: el complemento no mueve el embudo
CREATE OR REPLACE FUNCTION public._crm_tr_pedido()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_table_name = 'orders' and coalesce(new.shipping_meta, '{}'::jsonb) ? 'complemento_de' then return new; end if;   -- el complemento no es otra venta
  begin
    if tg_table_name = 'orders' then perform public._crm_pedido(new.id); else perform public._crm_pedido(new.order_id); end if;   -- pedido / cobro / crédito
  exception when others then raise warning 'CRM: pedido: %', sqlerrm;
  end;
  return new;
end;
$function$;

