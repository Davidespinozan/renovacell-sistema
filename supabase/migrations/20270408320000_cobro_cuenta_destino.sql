-- ABONOS CON TRAZABILIDAD (28 nov 2026). «Confirmar pago» (todos los puntos de venta) ya aceptaba un monto menor (abono);
-- ahora guarda también A DÓNDE cayó el dinero: la cuenta de la empresa (payment_entries.bank_account_id, la valida
-- registrar_cobro) y el medio (caja, Clip, terminal, link, transferencia) en la evidencia. Un pedido con abono sigue
-- esperando el pago completo para pasar a Almacén (regla de siempre). Solo redefine la función.
CREATE OR REPLACE FUNCTION public._venta_aplicar_cobro(p_order uuid, p_cobro jsonb, p_op_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record; m record; v_forma text; v_monto numeric; v_ref text; v_vence date; v_motivo text; v_tipo text;
  v_res jsonb; v_metodo_pedido text; v_rec numeric; v_evid text; v_cuenta uuid; v_canal text;
begin
  if p_cobro is null or jsonb_typeof(p_cobro) <> 'object' or nullif(p_cobro ->> 'forma', '') is null then
    raise exception 'FORMA_PAGO_REQUERIDA: elige cómo paga el cliente' using errcode = 'check_violation';
  end if;
  if not public._venta_puede_cobrar(p_order) then
    raise exception 'NO_AUTORIZADO: no puedes cobrar este pedido' using errcode = 'insufficient_privilege';
  end if;
  v_forma := p_cobro ->> 'forma';
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: ese pedido está cancelado'; end if;
  select * into m from public.v_order_money where order_id = p_order;
  v_ref := nullif(btrim(left(coalesce(p_cobro ->> 'referencia', ''), 200)), '');
  v_motivo := nullif(btrim(left(coalesce(p_cobro ->> 'motivo', ''), 300)), '');

  if v_forma in ('efectivo', 'tarjeta', 'transferencia') then
    if coalesce(m.saldo, 0) <= 0 then raise exception 'YA_PAGADO: ese pedido ya está pagado'; end if;
    v_monto := coalesce(nullif(p_cobro ->> 'monto', '')::numeric, m.saldo);
    if v_monto <= 0 then raise exception 'MONTO_INVALIDO: el monto debe ser mayor a cero'; end if;
    -- REF-OPCIONAL (26 nov 2026, dueño): la referencia de la transferencia ya no es obligatoria.
    v_rec := nullif(p_cobro ->> 'recibido', '')::numeric;
    if v_forma = 'efectivo' and v_rec is not null then
      if v_rec < v_monto then raise exception 'EFECTIVO_INSUFICIENTE: recibido % para un cobro de %', v_rec, v_monto; end if;
      v_evid := format('recibido=%s;cambio=%s', v_rec, v_rec - v_monto);
    end if;
    -- A DÓNDE CAYÓ EL DINERO (28 nov 2026, dueño: «los abonos tienen que tener trazabilidad de a dónde cayó el dinero»):
    -- cuenta de la empresa (transferencia, terminal, link, Clip) o caja (efectivo), y por qué medio (canal).
    v_cuenta := nullif(p_cobro ->> 'cuenta', '')::uuid;
    v_canal := nullif(btrim(left(coalesce(p_cobro ->> 'canal', ''), 30)), '');
    if v_canal is not null and v_canal not in ('caja', 'clip', 'terminal', 'link', 'transferencia') then raise exception 'CANAL_INVALIDO' using errcode = 'check_violation'; end if;
    if v_forma = 'efectivo' then v_canal := coalesce(v_canal, 'caja'); end if;
    if v_canal is not null then v_evid := concat_ws(';', v_evid, 'canal=' || v_canal); end if;
    v_res := public.registrar_cobro(p_op_id, p_order, v_forma, round(v_monto, 2), null, v_ref, v_cuenta, v_evid);
    v_metodo_pedido := v_forma;
  elsif v_forma = 'credito' then
    v_vence := nullif(p_cobro ->> 'vence', '')::date;
    if v_vence is null then raise exception 'VENCIMIENTO_REQUERIDO: indica la fecha límite de pago'; end if;
    v_res := public.autorizar_credito(p_op_id, p_order, v_vence, coalesce(v_motivo, 'Crédito'));
    v_metodo_pedido := 'credito';
  elsif v_forma = 'al_recibir' then
    v_tipo := o.shipping_meta -> 'entrega' ->> 'tipo';
    if v_tipo is null or v_tipo not in ('local', 'recoge') then
      raise exception 'AL_RECIBIR_SOLO_LOCAL: pagar al recibir es para entrega con chofer o para recoger en sucursal; la paquetería no cobra'; end if;
    v_vence := greatest(public.hoy_local(), coalesce(nullif(o.shipping_meta -> 'entrega' ->> 'llega_hasta', '')::date, public.hoy_local()));
    v_res := public.autorizar_credito(p_op_id, p_order, v_vence,
               case when v_tipo = 'local' then 'Paga al recibir (cobra el chofer)' else 'Paga al recoger en sucursal' end);
    v_metodo_pedido := 'contra_entrega';
    -- AL-RECIBIR · cómo va a pagar al recibir (lo ve el chofer): efectivo, terminal o transferencia.
    if coalesce(p_cobro ->> 'con', '') in ('efectivo', 'tarjeta', 'transferencia') then
      perform set_config('app.trusted', 'on', true);
      update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('cobro_al_recibir', p_cobro ->> 'con') where id = p_order;
      perform set_config('app.trusted', '', true);
    end if;
  elsif v_forma = 'por_cobrar' then
    -- POR-COBRAR (26 nov 2026, dueño): se vende ahora y se cobra durante el día o cuando pague, SIN crédito.
    -- El pedido queda con saldo; se cobra en «Cobrar pedidos». No se libera a Almacén hasta que se pague.
    v_res := jsonb_build_object('status', 'pendiente', 'forma', 'por_cobrar');
    v_metodo_pedido := 'por_cobrar';
  elsif v_forma = 'link' then
    v_res := jsonb_build_object('status', 'pendiente', 'forma', 'link');
    v_metodo_pedido := 'link_tarjeta';
  else
    raise exception 'FORMA_PAGO_INVALIDA: %', v_forma using errcode = 'check_violation';
  end if;

  -- La forma elegida queda en el pedido (el estado de pago lo recalcula el libro, no esto).
  perform set_config('app.trusted', 'on', true);
  update public.orders set payment_method = v_metodo_pedido where id = p_order and payment_method is distinct from v_metodo_pedido;
  perform set_config('app.trusted', '', true);
  return coalesce(v_res, '{}'::jsonb) || jsonb_build_object('forma', v_forma, 'payment_method', v_metodo_pedido,
           'liberado', public.pedido_liberado_para_surtir(p_order));
end;
$function$;
