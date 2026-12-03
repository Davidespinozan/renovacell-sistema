-- ============================================================================
-- CAMBIAR UNA VENTA DE MOSTRADOR A ENVÍO (3 dic 2026). Una vendedora cobró en Punto de Venta a Juan Carlos Gallardo y
-- dejó la opción por omisión «Se lo lleva ahora»: la venta quedó como de mostrador (entregada, pagada y con el producto
-- ya descontado de inventario), pero en realidad se manda por DHL. No había forma de corregirlo: «Modificar pedido» solo
-- cambia productos y rechaza a propósito las ventas de mostrador, y la entrega de un pedido se fija una sola vez al crearlo.
--
-- `venta_pos_a_envio(pedido, eleccion, domicilio, motivo)` convierte UNA venta de mostrador en un pedido con entrega,
-- con las MISMAS piezas con que se crea un pedido con entrega (crear_pedido_con_entrega):
--   · la opción se valida con `_entrega_normalizar('staff', …)` (opciones del servidor, flete de la regla o ajuste con
--     motivo, horario del chofer, salida programada) y se aplica con `_entrega_aplicar` (flete al total, reserva del
--     horario, `shipping_meta.entrega`);
--   · foráneo y local exigen calle y C.P. de 5 dígitos (`_cc_chk_direccion_snapshot`); el domicilio queda en
--     `shipping_meta.address`, de donde lo leen la guía y el chofer.
-- Estado: el producto YA salió de inventario (renglones con lote y movimientos de la venta), así que no se vuelve a surtir:
--   el pedido pasa a 'packed' (Preparado) y aparece en Almacén → Empaque para generar la guía, asignar chofer o dejarlo
--   listo para recoger. `channel` deja de ser 'pos' (los pedidos de Ventas no llevan canal) y se guarda
--   `canal_original = 'pos'` y `a_envio` {fecha, quién, motivo}. El folio POS-… se conserva.
-- Dinero: si el envío cuesta, el total sube por el flete y el estado de pago se recalcula con el libro
--   (`_w2_recalc_payment_status`): la diferencia queda por cobrar.
-- Cuándo se puede: venta de mostrador (channel 'pos'), sin entrega registrada, no cancelada, sin guía ni envío vigente,
--   sin devolución de producto, sin solicitud de cancelación pendiente, sin link de pago abierto y sin factura timbrada
--   o timbrándose (el total cambia).
-- Quién: Dirección, o Ventas/Caja (rol pos) sobre las ventas que ya puede ver (misma regla que pedido_modificar).
-- Rastro: bitácora con la entrega, el domicilio, el flete, el total antes/después, quién y por qué.
-- Solo crea una función (sin tablas ni índices). Rollback: drop function public.venta_pos_a_envio(uuid, jsonb, jsonb, text);
-- ============================================================================
do $pre$ begin
  if to_regprocedure('public.venta_pos_a_envio(uuid, jsonb, jsonb, text)') is not null then raise exception 'VENTA-POS-A-ENVIO: ya aplicada'; end if;
  if to_regprocedure('public._entrega_normalizar(text, numeric, text, jsonb, timestamptz)') is null or to_regprocedure('public._entrega_aplicar(uuid, jsonb)') is null
     or to_regprocedure('public.entrega_opciones(text, numeric, text, timestamptz)') is null or to_regprocedure('public._cc_chk_direccion_snapshot(jsonb)') is null
     or to_regprocedure('public._w2_recalc_payment_status(uuid)') is null or to_regprocedure('public._sec_c1_pos_ve_pedido(uuid)') is null
     or to_regprocedure('public.log_audit(text, text, text, text)') is null or to_regclass('public.stock_returns') is null
     or to_regclass('public.order_cancel_requests') is null or to_regclass('public.pago_links') is null then
    raise exception 'VENTA-POS-A-ENVIO: faltan piezas previas (entrega, domicilio, dinero, visibilidad, devoluciones, cancelaciones o links)';
  end if;
end $pre$;

create function public.venta_pos_a_envio(p_order uuid, p_eleccion jsonb, p_address jsonb, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_sub numeric; v_tipo text; v_dir jsonb; v_cp text; v_eleccion jsonb; v_ent jsonb; v_meta jsonb; v_estado text;
  v_trusted text := coalesce(current_setting('app.trusted', true), ''); v_purge text := coalesce(current_setting('renovacell.purge', true), '');
  v_total numeric; v_flete numeric;
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: esa venta no existe'; end if;
  if not (v_rol = 'admin' or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección o quien hizo la venta la puede cambiar a envío';
  end if;
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia a envío'; end if;
  if length(v_motivo) > 300 then raise exception 'MOTIVO_REQUERIDO: el motivo es demasiado largo'; end if;

  -- Cuándo se puede.
  if coalesce(o.shipping_meta ->> 'channel', '') <> 'pos' then raise exception 'NO_ES_MOSTRADOR: solo una venta de mostrador se cambia a envío'; end if;
  if o.status in ('cancelled', 'draft') then raise exception 'VENTA_NO_CAMBIABLE: la venta está cancelada'; end if;
  if o.status is distinct from 'delivered' then raise exception 'VENTA_NO_CAMBIABLE: la venta ya no está como entregada en mostrador'; end if;
  if o.shipping_meta ? 'entrega' then raise exception 'ENTREGA_YA_FIJADA: la entrega de esta venta ya quedó registrada'; end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'VENTA_NO_CAMBIABLE: la venta ya tiene guía o envío';
  end if;
  if exists (select 1 from public.stock_returns r where r.order_id = p_order) then
    raise exception 'VENTA_NO_CAMBIABLE: la venta tiene una devolución de producto registrada';
  end if;
  if exists (select 1 from public.order_cancel_requests c where c.order_id = p_order and c.status = 'pendiente') then
    raise exception 'VENTA_NO_CAMBIABLE: la venta tiene una cancelación por resolver';
  end if;
  if exists (select 1 from public.pago_links l where l.order_id = p_order and l.estado = 'solicitado') then
    raise exception 'VENTA_NO_CAMBIABLE: tiene un link de pago con tarjeta abierto; cancélalo primero (el monto cambiaría)';
  end if;
  if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
    raise exception 'VENTA_NO_CAMBIABLE: la factura de esta venta ya se timbró o se está timbrando';
  end if;

  -- Entrega: mismas reglas que crear_pedido_con_entrega (personal). Los envíos extra no aplican aquí.
  if p_eleccion is null or jsonb_typeof(p_eleccion) <> 'object' then raise exception 'ENTREGA_REQUERIDA: elige cómo se entrega' using errcode = 'check_violation'; end if;
  v_eleccion := p_eleccion - 'extras';
  select coalesce(sum(i.qty * i.unit_price), 0) into v_sub from public.order_items i where i.order_id = p_order;
  v_tipo := (select x ->> 'tipo' from jsonb_array_elements(public.entrega_opciones('staff', v_sub, null, now()) -> 'opciones') x where x ->> 'id' = v_eleccion ->> 'opcion');
  if v_tipo is null then raise exception 'ENTREGA_INVALIDA: opción de entrega desconocida' using errcode = 'check_violation'; end if;
  if v_tipo = 'mostrador' then raise exception 'ENTREGA_INVALIDA: elige un envío o recoger en sucursal' using errcode = 'check_violation'; end if;
  v_dir := public._cc_chk_direccion_snapshot(p_address);
  v_cp := nullif(btrim(coalesce(v_dir -> 'address' ->> 'cp', '')), '');
  if v_tipo in ('foraneo', 'local') and (v_dir is null or coalesce(v_cp, '') !~ '^[0-9]{5}$') then
    raise exception 'ENTREGA_SIN_DIRECCION: ese tipo de entrega necesita calle y código postal de 5 dígitos' using errcode = 'check_violation';
  end if;
  v_ent := public._entrega_normalizar('staff', v_sub, v_cp, v_eleccion, now());

  -- Escribir: deja de ser mostrador y queda Preparado (el producto ya salió de inventario; no se vuelve a surtir).
  -- La venta de mostrador nace 'delivered' (estado terminal): el regreso a 'packed' es la corrección administrativa
  -- prevista por orders_estado_terminal (renovacell.purge, solo en esta transacción).
  v_meta := (coalesce(o.shipping_meta, '{}'::jsonb) - 'channel')
            || jsonb_build_object('canal_original', 'pos',
                                  'a_envio', jsonb_build_object('at', now(), 'por', auth.uid(), 'motivo', v_motivo))
            || case when v_dir is not null then jsonb_build_object('address', v_dir -> 'address') else '{}'::jsonb end;
  perform set_config('app.trusted', 'on', true);
  perform set_config('renovacell.purge', 'on', true);
  update public.orders set status = 'packed', shipping_meta = v_meta where id = p_order;
  perform set_config('renovacell.purge', v_purge, true);
  perform set_config('app.trusted', v_trusted, true);
  perform public._entrega_aplicar(p_order, v_ent);   -- flete al total, reserva del horario, shipping_meta.entrega
  v_estado := public._w2_recalc_payment_status(p_order);
  select total, coalesce(shipping_cost, 0) into v_total, v_flete from public.orders where id = p_order;

  perform public.log_audit('Venta de mostrador cambiada a envío', coalesce(o.external_ref, p_order::text),
    jsonb_build_object('motivo', v_motivo, 'entrega', jsonb_build_object('opcion', v_ent ->> 'opcion', 'tipo', v_ent ->> 'tipo', 'paqueteria', v_ent ->> 'paqueteria', 'texto', v_ent ->> 'texto'),
                       'domicilio', v_dir -> 'address', 'envio', v_flete, 'total_antes', o.total, 'total', v_total,
                       'estado_pago_antes', o.payment_status, 'estado_pago', v_estado)::text, null);
  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'total_antes', o.total, 'total', v_total, 'envio', v_flete,
                            'estado_pago', v_estado, 'entrega', v_ent);
end;
$function$;

alter function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) owner to postgres;
revoke all on function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) to authenticated, service_role;
comment on function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) is 'Convierte una venta de mostrador (canal pos) en pedido con entrega: valida y aplica la entrega como crear_pedido_con_entrega, guarda el domicilio, la deja Preparada para Almacén (sin volver a surtir), suma el flete y recalcula el pago. Dirección y quien hizo la venta.';

-- Autoprueba: existe, es SECURITY DEFINER con search_path fijo, solo la API autenticada la ejecuta y sin sesión no hace nada.
do $t$
declare v_msg text;
begin
  if not exists (select 1 from pg_proc where oid = 'public.venta_pos_a_envio(uuid, jsonb, jsonb, text)'::regprocedure and prosecdef
                 and coalesce(array_to_string(proconfig, ','), '') like '%search_path=public%') then
    raise exception 'VENTA-POS-A-ENVIO: la función no quedó SECURITY DEFINER con search_path public';
  end if;
  if not has_function_privilege('authenticated', 'public.venta_pos_a_envio(uuid, jsonb, jsonb, text)', 'execute')
     or has_function_privilege('anon', 'public.venta_pos_a_envio(uuid, jsonb, jsonb, text)', 'execute') then
    raise exception 'VENTA-POS-A-ENVIO: permisos inesperados';
  end if;
  if has_function_privilege('authenticated', 'public._entrega_normalizar(text,numeric,text,jsonb,timestamptz)', 'execute') then
    raise exception 'VENTA-POS-A-ENVIO: _entrega_normalizar quedó expuesta a la API';
  end if;
  begin
    perform public.venta_pos_a_envio(gen_random_uuid(), '{"opcion":"x"}'::jsonb, null, 'prueba');
    raise exception 'VENTA-POS-A-ENVIO: sin sesión no debió pasar';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg not like 'NO_AUTORIZADO%' and v_msg not like 'CUENTA_SUSPENDIDA%' then raise exception 'VENTA-POS-A-ENVIO: sin sesión respondió «%»', v_msg; end if;
  end;
end $t$;
