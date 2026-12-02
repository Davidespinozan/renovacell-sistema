-- ============================================================================
-- COBRO: FECHA DEL PAGO + CLIP (2 dic 2026, Claudia):
--   · «¿Cuándo pagó?»: el cobro guarda la fecha en que pagó el cliente (fecha valor del libro; nunca futura).
--   · Canal nuevo link_clip (link de pago de Clip ya pagado → cuenta principal, la que recibe los depósitos de Clip).
--   · «Link de pago» para pagar después recuerda si será de BanBajío o de Clip (shipping_meta.link_de).
--   · link_pago_pagado: un link con dominio clip.mx cae en la cuenta principal como «Link Clip».
-- Solo funciones (sin ALTER de tablas). Rollback: volver a las definiciones de 20270408320000 y 20270408340000.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._venta_aplicar_cobro(p_order uuid, p_cobro jsonb, p_op_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record; m record; v_forma text; v_monto numeric; v_ref text; v_vence date; v_motivo text; v_tipo text;
  v_res jsonb; v_metodo_pedido text; v_rec numeric; v_evid text; v_cuenta uuid; v_canal text; v_fecha date; v_link_de text;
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
    if v_canal is not null and v_canal not in ('caja', 'clip', 'terminal', 'link', 'link_clip', 'transferencia') then raise exception 'CANAL_INVALIDO' using errcode = 'check_violation'; end if;
    if v_forma = 'efectivo' then v_canal := coalesce(v_canal, 'caja'); end if;
    if v_canal is not null then v_evid := concat_ws(';', v_evid, 'canal=' || v_canal); end if;
    -- FECHA DEL PAGO (2 dic 2026, Claudia): cuándo pagó el cliente (el libro rechaza fechas futuras). Vacío = hoy.
    v_fecha := nullif(p_cobro ->> 'fecha', '')::date;
    v_res := public.registrar_cobro(p_op_id, p_order, v_forma, round(v_monto, 2), v_fecha, v_ref, v_cuenta, v_evid);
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
    -- LINK DE CLIP (2 dic 2026, Claudia): de quién será el link (BanBajío o Clip); lo ve quien lo saca.
    v_link_de := case when p_cobro ->> 'link_de' in ('banbajio', 'clip') then p_cobro ->> 'link_de' end;
    if v_link_de is not null then
      perform set_config('app.trusted', 'on', true);
      update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('link_de', v_link_de) where id = p_order;
      perform set_config('app.trusted', '', true);
    end if;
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

CREATE OR REPLACE FUNCTION public.link_pago_pagado(p_link uuid, p_referencia text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.pago_links; v_cobro jsonb; v_cuenta uuid; v_clip boolean;
begin
  -- COBRO-U · también el vendedor de la venta.
  if not public._venta_puede_cobrar((select x.order_id from public.pago_links x where x.id = p_link)) then raise exception 'NO_AUTORIZADO: no puedes registrar el cobro de este link' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.pago_links where id = p_link for update;
  if not found or l.estado <> 'enviado' then raise exception 'LINK_NO_ENVIADO: solo se marca pagado un link ya enviado' using errcode = 'check_violation'; end if;
  if (select x.status from public.orders x where x.id = l.order_id) <> 'cancelled' and coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), 0) <= 0 then raise exception 'YA_PAGADO: ese pedido ya está pagado (¿lo cobró el chofer?); no se registra otra vez' using errcode = 'check_violation'; end if;
  -- A DÓNDE CAYÓ (28 nov 2026): un link de BanBajío cae en la cuenta de BanBajío. Si el saldo ya es menor que el link
  -- (otro abono entró antes), se registra solo lo que falta.
  -- LINK DE CLIP (2 dic 2026): un link de Clip lo deposita Clip en la cuenta principal; el de BanBajío cae en BanBajío.
  v_clip := coalesce(l.url, '') ~* '(^|[/.])clip\.mx';
  if v_clip then
    select id into v_cuenta from public.company_bank_accounts where active order by is_default desc, display_order limit 1;
  else
    select id into v_cuenta from public.company_bank_accounts where active and bank_name ilike '%baj%o%' order by display_order limit 1;
  end if;
  v_cobro := public.registrar_cobro(gen_random_uuid(), l.order_id, 'tarjeta',
    least(l.monto, coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), l.monto)), public.hoy_local(),
    left(case when v_clip then 'Link Clip' else 'Link BanBajío' end || coalesce(' · ' || nullif(btrim(p_referencia), ''), ''), 200), v_cuenta, left(case when v_clip then 'canal=link_clip;' else 'canal=link;' end || coalesce(l.url, ''), 500));
  update public.pago_links set estado = 'pagado', pagado_por = auth.uid(), pagado_at = now(), referencia = nullif(btrim(left(coalesce(p_referencia, ''), 200)), ''), cobro = v_cobro, updated_at = now()
   where id = l.id returning * into l;
  return public._lp_json(l) || jsonb_build_object('cobro', v_cobro);
end;
$function$;
