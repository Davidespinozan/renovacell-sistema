-- VARIOS A LA CENTRAL, TAMBIÉN AL CAMBIAR (18 dic 2026, Roberto, S330931): la pantalla decía «ya va a la central · súmalo» pero al
-- guardar el servidor contestaba «ese horario ya está ocupado». La regla del 7 dic (Toño: los envíos a la central comparten horario)
-- solo vivía al levantar la venta. Ahora también al cambiar la entrega, agendar la salida y reprogramar el horario.
-- Una entrega a domicilio sigue sin poder usar un horario ocupado. Solo funciones.
CREATE OR REPLACE FUNCTION public.entrega_horario_reprogramar(p_order uuid, p_fecha text, p_inicio text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_rol text := public.auth_role(); o record; v_hor jsonb; v_trusted text := coalesce(current_setting('app.trusted', true), ''); v_motivo text; v_ant jsonb; v_cupo smallint;
begin
  if v_rol not in ('admin', 'warehouse') then raise exception 'NO_AUTORIZADO: solo Dirección o Almacén reprograman una entrega' using errcode = 'insufficient_privilege'; end if;
  v_motivo := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia el horario' using errcode = 'check_violation'; end if;
  select id, status, external_ref, shipping_meta into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido ya está % y no se reprograma', o.status using errcode = 'check_violation'; end if;
  if coalesce(o.shipping_meta -> 'entrega' ->> 'paqueteria', '') <> 'chofer' and public._entrega_paq_autobus(o.shipping_meta -> 'entrega' ->> 'opcion') is null then   -- AUTOBÚS CON HORARIO
    raise exception 'HORARIO_NO_APLICA: solo las entregas por chofer (locales o a la central de autobuses) llevan horario' using errcode = 'check_violation'; end if;
  v_ant := o.shipping_meta -> 'entrega' -> 'horario';
  -- la validación no estricta ignora el cupo del propio pedido: se libera antes de validar
  update public.entrega_horarios set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Reprogramado: ' || v_motivo where order_id = p_order and estado = 'reservado';
  v_hor := public._entrega_horario_validar_central(p_fecha, p_inicio, now(), false, public._entrega_paq_autobus(o.shipping_meta -> 'entrega' ->> 'opcion') is not null);
  perform pg_advisory_xact_lock(hashtext('entrega_horario'), hashtext((v_hor ->> 'fecha') || ' ' || (v_hor ->> 'inicio')));
  select horario_cupo into v_cupo from public.entrega_config where id = 1;
  if not (public._entrega_paq_autobus(o.shipping_meta -> 'entrega' ->> 'opcion') is not null and public._entrega_horario_central((v_hor ->> 'fecha')::date, (v_hor ->> 'inicio')::time)) and public._entrega_horario_ocupados((v_hor ->> 'fecha')::date, (v_hor ->> 'inicio')::time) >= v_cupo then
    raise exception 'HORARIO_OCUPADO: ese horario de entrega ya está ocupado; elige otro' using errcode = 'check_violation';
  end if;
  insert into public.entrega_horarios (order_id, fecha, inicio, fin, created_by) values (p_order, (v_hor ->> 'fecha')::date, (v_hor ->> 'inicio')::time, (v_hor ->> 'fin')::time, auth.uid());
  perform set_config('app.trusted', 'on', true);
  update public.orders
     set shipping_meta = jsonb_set(shipping_meta, '{entrega}', (shipping_meta -> 'entrega') || public._entrega_fechas_horario(shipping_meta -> 'entrega' ->> 'opcion', (v_hor ->> 'fecha')::date) || jsonb_build_object('horario', v_hor,
                                                                                                                  'reprogramado', jsonb_build_object('anterior', v_ant, 'motivo', v_motivo, 'por', auth.uid(), 'at', now())))
   where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
  perform public.log_audit('Horario de entrega reprogramado', 'orders', coalesce(o.external_ref, p_order::text) || ': ' || coalesce(v_ant ->> 'fecha', '?') || ' ' || coalesce(v_ant ->> 'inicio', '?') || ' → ' || (v_hor ->> 'fecha') || ' ' || (v_hor ->> 'inicio') || ' · ' || v_motivo,
                           case when v_rol = 'admin' then 'Dirección' else 'Almacén' end);
  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'horario', v_hor, 'anterior', v_ant);
end;
$function$;

CREATE OR REPLACE FUNCTION public.entrega_salida_programar(p_order uuid, p_salida date, p_horario jsonb DEFAULT NULL::jsonb, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_rol text := public.auth_role(); o record; e jsonb; v_new jsonb; v_motivo text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
        v_corr int; v_f date; v_i time; v_fin time; v_cupo smallint;
begin
  if v_rol not in ('admin', 'warehouse', 'pos') then raise exception 'NO_AUTORIZADO: solo el personal agenda la salida' using errcode = 'insufficient_privilege'; end if;
  v_motivo := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se agenda o cambia la salida' using errcode = 'check_violation'; end if;
  select id, status, external_ref, customer_id, shipping_meta into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if v_rol = 'pos' and not coalesce(public._sec_c1_pos_ve_pedido(p_order) or (o.customer_id is not null and public._cc_vendedor_de_cliente(o.customer_id) = auth.uid()), false) then   -- coalesce: sin vendedor asignado NO es "sí"
    raise exception 'NO_AUTORIZADO: ese pedido es de otro vendedor' using errcode = 'insufficient_privilege';
  end if;
  if o.status not in ('draft', 'pending_payment', 'paid', 'picking') then raise exception 'PEDIDO_EN_CAMINO: el pedido ya está % y su salida no se cambia', o.status using errcode = 'check_violation'; end if;
  e := o.shipping_meta -> 'entrega';
  if e is null then raise exception 'SIN_ENTREGA: el pedido no tiene entrega registrada' using errcode = 'check_violation'; end if;

  -- el horario del chofer reservado se libera antes de validar el nuevo
  update public.entrega_horarios set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Salida reprogramada: ' || v_motivo where order_id = p_order and estado = 'reservado';
  v_new := public._entrega_normalizar('staff', coalesce((e ->> 'subtotal')::numeric, 0), e ->> 'cp',
             jsonb_build_object('opcion', e ->> 'opcion', 'salida_programada', p_salida::text, 'horario', p_horario, 'motivo', coalesce(e ->> 'ajuste_motivo', v_motivo)), now());
  -- el precio NO cambia: se conserva el flete del pedido; el servicio de paquetería se conserva y su fecha se corre
  v_new := v_new || jsonb_strip_nulls(jsonb_build_object('flete', e -> 'flete', 'flete_regla', e -> 'flete_regla', 'ajuste_motivo', e -> 'ajuste_motivo', 'bajo_minimo', e -> 'bajo_minimo'));
  if e ? 'servicio' then
    v_corr := (v_new ->> 'salida')::date - (e ->> 'salida')::date;
    v_new := v_new || jsonb_build_object('servicio', (e -> 'servicio') || jsonb_build_object('llega_fecha', ((e -> 'servicio' ->> 'llega_fecha')::date + v_corr)::text)
                         || case when e -> 'servicio' ? 'llega_at' then jsonb_build_object('llega_at', to_char((e -> 'servicio' ->> 'llega_at')::timestamp + make_interval(days => v_corr), 'YYYY-MM-DD"T"HH24:MI:SS')) else '{}'::jsonb end,
                       'llega_desde', ((e -> 'servicio' ->> 'llega_fecha')::date + v_corr)::text, 'llega_hasta', ((e -> 'servicio' ->> 'llega_fecha')::date + v_corr)::text);
  end if;
  if v_new ? 'horario' then
    v_f := (v_new -> 'horario' ->> 'fecha')::date; v_i := (v_new -> 'horario' ->> 'inicio')::time; v_fin := (v_new -> 'horario' ->> 'fin')::time;
    perform pg_advisory_xact_lock(hashtext('entrega_horario'), hashtext(v_f::text || ' ' || v_i::text));
    select horario_cupo into v_cupo from public.entrega_config where id = 1;
    if not (public._entrega_paq_autobus(v_new ->> 'opcion') is not null and public._entrega_horario_central(v_f, v_i)) and public._entrega_horario_ocupados(v_f, v_i) >= v_cupo then raise exception 'HORARIO_OCUPADO: ese horario de entrega ya está ocupado; elige otro' using errcode = 'check_violation'; end if;
    insert into public.entrega_horarios (order_id, fecha, inicio, fin, created_by) values (p_order, v_f, v_i, v_fin, auth.uid());
  end if;
  v_new := v_new || jsonb_build_object('reprogramado', jsonb_build_object('salida_anterior', e -> 'salida', 'motivo', v_motivo, 'por', auth.uid(), 'at', now()));
  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = jsonb_set(shipping_meta, '{entrega}', v_new) where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
  perform public.log_audit('Salida del pedido agendada', 'orders', coalesce(o.external_ref, p_order::text) || ': ' || coalesce(e ->> 'salida', '?') || ' → ' || (v_new ->> 'salida') || ' · ' || v_motivo,
                           case v_rol when 'admin' then 'Dirección' when 'warehouse' then 'Almacén' else 'Ventas' end);
  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'entrega', v_new);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pedido_cambiar_entrega(p_order uuid, p_entrega jsonb, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  v_ant jsonb; v_ent jsonb; v_sub numeric; v_cp text; v_tipo text; v_extras_flete numeric; v_costo numeric; v_total numeric;
  v_f date; v_i time; v_fin time; v_cupo smallint; v_estado text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse') or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o la vendedora del pedido cambian la entrega' using errcode = 'insufficient_privilege';
  end if;
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia la entrega' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'draft') then raise exception 'PEDIDO_CERRADO: el pedido está cancelado' using errcode = 'check_violation'; end if;
  if o.status in ('shipped', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido ya salió o ya se entregó' using errcode = 'check_violation'; end if;
  if coalesce(o.shipping_meta ->> 'channel', '') = 'pos' then raise exception 'PEDIDO_CERRADO: es venta de mostrador; usa «Cambiar a envío»' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'ENTREGA_CON_GUIA: el pedido ya tiene guía o salida registrada; anúlala primero' using errcode = 'check_violation';
  end if;

  v_ant := o.shipping_meta -> 'entrega';
  select coalesce(sum(i.qty * i.unit_price), 0) into v_sub from public.order_items i where i.order_id = p_order and i.unit_price is not null;
  v_cp := nullif(btrim(coalesce(o.shipping_meta -> 'address' ->> 'cp', '')), '');
  v_tipo := (select x ->> 'tipo' from jsonb_array_elements(public.entrega_opciones('staff', v_sub, v_cp, now()) -> 'opciones') x where x ->> 'id' = p_entrega ->> 'opcion');
  if v_tipo is null then raise exception 'ENTREGA_INVALIDA: opción de entrega desconocida' using errcode = 'check_violation'; end if;
  if v_tipo = 'mostrador' then raise exception 'ENTREGA_INVALIDA: para que lo recoja usa «Recoger en sucursal»' using errcode = 'check_violation'; end if;
  -- AUTOBÚS SOLO CIUDAD (4 dic 2026): con autobús, la terminal nueva (p_entrega.terminal) o la que ya tenía el pedido.
  if public._entrega_paq_autobus(p_entrega ->> 'opcion') is not null
     and ((p_entrega ? 'terminal' and jsonb_typeof(p_entrega -> 'terminal') = 'object') or public._entrega_usa_terminal(o.shipping_meta -> 'address')) then
    o.shipping_meta := coalesce(o.shipping_meta, '{}'::jsonb) || jsonb_build_object('address', public._entrega_destino_terminal(
      case when jsonb_typeof(p_entrega -> 'terminal') = 'object' then p_entrega -> 'terminal' else o.shipping_meta -> 'address' end,
      public._entrega_paq_autobus(p_entrega ->> 'opcion')));
    v_cp := null;
  elsif v_tipo in ('foraneo', 'local') and (public._cc_chk_direccion_snapshot(o.shipping_meta -> 'address') is null or coalesce(v_cp, '') !~ '^[0-9]{5}$') then
    raise exception 'ENTREGA_SIN_DIRECCION: el pedido no tiene domicilio con código postal; para enviarlo hay que capturar el domicilio' using errcode = 'check_violation';
  end if;

  -- El horario propio se suelta ANTES de validar el nuevo: si se queda en el mismo, no cuenta contra sí mismo (si algo falla, se revierte).
  update public.entrega_horarios set estado = 'liberado', liberado_at = now(), motivo_liberacion = 'Cambio de entrega: ' || v_motivo
   where order_id = p_order and estado = 'reservado';
  v_ent := public._entrega_normalizar('staff', v_sub, v_cp, p_entrega, now());
  -- Los envíos extra (otros paquetes foráneos del mismo pedido) se conservan tal cual.
  if v_ant ? 'extras' then v_ent := v_ent || jsonb_build_object('extras', v_ant -> 'extras', 'extras_flete', v_ant -> 'extras_flete'); end if;
  v_extras_flete := coalesce((v_ent ->> 'extras_flete')::numeric, 0);
  v_costo := (v_ent ->> 'flete')::numeric + v_extras_flete;
  -- COMPLEMENTO (10 dic 2026, Alberto): el «-2» de una entrega parcial o el «-C<n>» de un cambio ya trae su envío
  -- decidido (normalmente $0, «ya va incluido»); cambiar cómo sale NO vuelve a cobrar flete: se conserva el de antes.
  if o.shipping_meta ? 'complemento_de' then
    v_costo := coalesce(o.shipping_cost, 0);
    v_ent := v_ent || jsonb_build_object('flete', v_costo - v_extras_flete, 'flete_conservado', true);
  end if;
  v_total := v_sub + v_costo;

  -- Si cambia el monto, lo que ya depende del monto lo impide (igual que Modificar pedido).
  if v_total <> coalesce(o.total, 0) then
    if exists (select 1 from public.pago_links l where l.order_id = p_order and l.estado = 'solicitado') then
      raise exception 'ENTREGA_CAMBIA_MONTO: tiene un link de pago con tarjeta abierto y el envío cambia el total; cancélalo primero' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.fiscal_documents f where f.order_id = p_order and f.status in ('en_proceso', 'incierto', 'timbrado')) then
      raise exception 'ENTREGA_CAMBIA_MONTO: la factura ya se timbró y el envío cambiaría el total; deja el mismo costo de envío' using errcode = 'check_violation';
    end if;
  end if;

  -- Si la nueva es con chofer, se aparta el horario (mismo candado y cupo que al levantar).
  if v_ent ? 'horario' then
    v_f := (v_ent -> 'horario' ->> 'fecha')::date; v_i := (v_ent -> 'horario' ->> 'inicio')::time; v_fin := (v_ent -> 'horario' ->> 'fin')::time;
    perform pg_advisory_xact_lock(hashtext('entrega_horario'), hashtext(v_f::text || ' ' || v_i::text));
    select horario_cupo into v_cupo from public.entrega_config where id = 1;
    if not (public._entrega_paq_autobus(v_ent ->> 'opcion') is not null and public._entrega_horario_central(v_f, v_i)) and public._entrega_horario_ocupados(v_f, v_i) >= v_cupo then
      raise exception 'HORARIO_OCUPADO: ese horario de entrega ya está ocupado; elige otro' using errcode = 'check_violation';
    end if;
    insert into public.entrega_horarios (order_id, fecha, inicio, fin, created_by) values (p_order, v_f, v_i, v_fin, auth.uid());
  end if;

  v_ent := v_ent || jsonb_build_object('cambio', jsonb_build_object('anterior', jsonb_build_object('opcion', v_ant ->> 'opcion', 'texto', v_ant ->> 'texto', 'horario', v_ant -> 'horario',
                                                                       'salida', v_ant ->> 'salida', 'flete', v_ant -> 'flete'),
                                                                       'motivo', v_motivo, 'por', auth.uid(), 'at', now()));
  perform set_config('app.trusted', 'on', true);
  update public.orders
     set shipping_cost = v_costo, total = v_total,
         shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('entrega', v_ent) || case when coalesce(o.shipping_meta -> 'address' ->> 'tipo', '') = 'terminal' then jsonb_build_object('address', o.shipping_meta -> 'address') else '{}'::jsonb end   -- AUTOBÚS SOLO CIUDAD
   where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
  v_estado := public._w2_recalc_payment_status(p_order);

  perform public.log_audit('Entrega cambiada', coalesce(o.external_ref, p_order::text),
    coalesce(v_ant ->> 'texto', 'sin entrega') || coalesce(' ' || (v_ant -> 'horario' ->> 'fecha') || ' ' || (v_ant -> 'horario' ->> 'inicio'), '')
    || ' → ' || (v_ent ->> 'texto') || coalesce(' ' || (v_ent -> 'horario' ->> 'fecha') || ' ' || (v_ent -> 'horario' ->> 'inicio'), '')
    || ' · envío ' || coalesce(o.shipping_cost, 0)::text || ' → ' || v_costo::text || ' · ' || v_motivo,
    case v_rol when 'admin' then 'Dirección' when 'warehouse' then 'Almacén' else 'Ventas' end);
  perform public._cc_notificar('entrega_cambiada', null, null, array['admin', 'warehouse'],
    'Cambió la entrega del pedido ' || coalesce(o.external_ref, '') || ': ' || coalesce(v_ant ->> 'texto', '—') || ' → ' || (v_ent ->> 'texto')
    || coalesce(' (' || to_char((v_ent -> 'horario' ->> 'fecha')::date, 'DD/MM') || ' ' || (v_ent -> 'horario' ->> 'inicio') || ')', ''),
    'surtido', 'entrega_cambio:' || p_order::text || ':' || extract(epoch from now())::bigint::text);

  return jsonb_build_object('order_id', p_order, 'folio', o.external_ref, 'entrega', v_ent, 'envio_antes', coalesce(o.shipping_cost, 0), 'envio', v_costo,
                            'total_antes', o.total, 'total', v_total, 'estado_pago', v_estado);
end;
$function$;
