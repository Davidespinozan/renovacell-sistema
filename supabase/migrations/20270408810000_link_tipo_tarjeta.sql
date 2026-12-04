-- LIGA DE PAGO CON CRÉDITO O DÉBITO (4 dic 2026, Claudia: «cuando se hace el pedido y se indica pagar con liga, que indique
-- tarjeta de crédito o débito»). Igual que la terminal y Clip (20270408540000), la liga anota el tipo de tarjeta:
--   · al levantar el pedido con «Link de pago» (_venta_aplicar_cobro): queda en el pedido (shipping_meta.link_tarjeta),
--     junto a link_de. Es lo que dijo la vendedora ANTES de que pague.
--   · al marcar la liga pagada (link_pago_pagado, nuevo p_tarjeta opcional): quien la ve en el banco confirma el tipo REAL
--     y manda ese; si no lo manda, se usa el del pedido. Queda en la evidencia del cobro igual que la terminal
--     (canal=link;tarjeta=credito|debito;…), que es de donde se lee crédito (04) o débito (28).
--   · «Ya pagó un link» (forma tarjeta, canal link/link_clip) ya anotaba tarjeta= en _venta_aplicar_cobro y vender_pos:
--     solo cambia la pantalla, que ahora lo pide.
--   · links_pago_lista regresa tipo_tarjeta (el confirmado si ya se pagó; si no, el del pedido) para mostrarlo.
-- Solo funciones; no toca tablas. Rollback: la versión anterior de las tres funciones (20270408540000,
-- 20270408470000 y 20270408770000) y drop function link_pago_pagado(uuid, text, date, text).
CREATE OR REPLACE FUNCTION public._venta_aplicar_cobro(p_order uuid, p_cobro jsonb, p_op_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record; m record; v_forma text; v_monto numeric; v_ref text; v_vence date; v_motivo text; v_tipo text;
  v_res jsonb; v_metodo_pedido text; v_rec numeric; v_evid text; v_cuenta uuid; v_canal text; v_fecha date; v_link_de text; v_link_tarjeta text;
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
    -- CRÉDITO O DÉBITO (2 dic 2026, Claudia): con terminal o Clip se anota el tipo de tarjeta (forma 04/28 del SAT).
    if v_forma = 'tarjeta' and coalesce(p_cobro ->> 'tipo_tarjeta', '') in ('credito', 'debito') then v_evid := concat_ws(';', v_evid, 'tarjeta=' || (p_cobro ->> 'tipo_tarjeta')); end if;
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
    -- LIGA CON CRÉDITO O DÉBITO (4 dic 2026, Claudia): con qué tarjeta va a pagar la liga (lo dice quien levanta el pedido).
    -- Es el valor de antes del pago: al marcar la liga pagada se confirma con lo que se ve en el banco.
    v_link_tarjeta := case when p_cobro ->> 'tipo_tarjeta' in ('credito', 'debito') then p_cobro ->> 'tipo_tarjeta' end;
    if v_link_de is not null or v_link_tarjeta is not null then
      perform set_config('app.trusted', 'on', true);
      update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb)
             || case when v_link_de is not null then jsonb_build_object('link_de', v_link_de) else '{}'::jsonb end
             || case when v_link_tarjeta is not null then jsonb_build_object('link_tarjeta', v_link_tarjeta) else '{}'::jsonb end
       where id = p_order;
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

drop function if exists public.link_pago_pagado(uuid, text, date);
CREATE OR REPLACE FUNCTION public.link_pago_pagado(p_link uuid, p_referencia text DEFAULT NULL::text, p_fecha date DEFAULT NULL::date, p_tarjeta text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.pago_links; v_cobro jsonb; v_cuenta uuid; v_clip boolean; v_tarjeta text;
begin
  -- COBRO-U · también el vendedor de la venta.
  if not public._venta_puede_cobrar((select x.order_id from public.pago_links x where x.id = p_link)) then raise exception 'NO_AUTORIZADO: no puedes registrar el cobro de este link' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.pago_links where id = p_link for update;
  if not found or l.estado <> 'enviado' then raise exception 'LINK_NO_ENVIADO: solo se marca pagado un link ya enviado' using errcode = 'check_violation'; end if;
  if (select x.status from public.orders x where x.id = l.order_id) <> 'cancelled' and coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), 0) <= 0 then raise exception 'YA_PAGADO: ese pedido ya está pagado (¿lo cobró el chofer?); no se registra otra vez' using errcode = 'check_violation'; end if;
  if p_tarjeta is not null and p_tarjeta not in ('credito', 'debito') then raise exception 'TARJETA_INVALIDA: crédito o débito' using errcode = 'check_violation'; end if;
  -- A DÓNDE CAYÓ (28 nov 2026): un link de BanBajío cae en la cuenta de BanBajío. Si el saldo ya es menor que el link
  -- (otro abono entró antes), se registra solo lo que falta.
  -- LINK DE CLIP (2 dic 2026): un link de Clip lo deposita Clip en la cuenta principal; el de BanBajío cae en BanBajío.
  v_clip := coalesce(l.url, '') ~* '(^|[/.])clip\.mx';
  if v_clip then
    select id into v_cuenta from public.company_bank_accounts where active order by is_default desc, display_order limit 1;
  else
    select id into v_cuenta from public.company_bank_accounts where active and bank_name ilike '%baj%o%' order by display_order limit 1;
  end if;
  -- CRÉDITO O DÉBITO (4 dic 2026, Claudia): manda el que se vio en el banco; si no viene, el que dijo la vendedora en el pedido.
  v_tarjeta := coalesce(p_tarjeta, (select case when x.shipping_meta ->> 'link_tarjeta' in ('credito', 'debito') then x.shipping_meta ->> 'link_tarjeta' end
                                      from public.orders x where x.id = l.order_id));
  v_cobro := public.registrar_cobro(gen_random_uuid(), l.order_id, 'tarjeta',
    least(l.monto, coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), l.monto)), coalesce(p_fecha, public.hoy_local()),
    left(case when v_clip then 'Link Clip' else 'Link BanBajío' end || coalesce(' · ' || nullif(btrim(p_referencia), ''), ''), 200), v_cuenta,
    left(case when v_clip then 'canal=link_clip;' else 'canal=link;' end || coalesce('tarjeta=' || v_tarjeta || ';', '') || coalesce(l.url, ''), 500));
  update public.pago_links set estado = 'pagado', pagado_por = auth.uid(), pagado_at = now(), referencia = nullif(btrim(left(coalesce(p_referencia, ''), 200)), ''), cobro = v_cobro, updated_at = now()
   where id = l.id returning * into l;
  return public._lp_json(l) || jsonb_build_object('cobro', v_cobro, 'tipo_tarjeta', v_tarjeta);
end;
$function$;

revoke all on function public.link_pago_pagado(uuid, text, date, text) from public, anon;
grant execute on function public.link_pago_pagado(uuid, text, date, text) to authenticated;

-- LIGAS DE PAGO · igual que 20270408770000 (solo lo suyo) y además tipo_tarjeta: el confirmado en el cobro si ya se pagó;
-- si no, el que se eligió al levantar el pedido.
CREATE OR REPLACE FUNCTION public.links_pago_lista()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.auth_role() = any (array['pos', 'admin', 'billing'])) then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(public._lp_json(l) || jsonb_build_object('cliente', coalesce(c.full_name, p.full_name), 'vendedor', v.full_name,
                                     'es_mio', public._lp_vendedor(l.order_id) = auth.uid(), 'url_guardada', l.url,
                                     'tipo_tarjeta', case when l.estado = 'pagado' then substring(pe.evidence_ref from 'tarjeta=(credito|debito)')
                                                          when o.shipping_meta ->> 'link_tarjeta' in ('credito', 'debito') then o.shipping_meta ->> 'link_tarjeta' end)
                                   order by (l.estado in ('solicitado', 'enviado')) desc, l.created_at desc)
    from public.pago_links l join public.orders o on o.id = l.order_id left join public.customers c on c.id = o.customer_id
    left join public.profiles p on p.id = o.doctor_id left join public.profiles v on v.id = public._lp_vendedor(l.order_id)
    left join public.payment_entries pe on l.estado = 'pagado' and pe.id::text = l.cobro ->> 'entry_id'
   where (l.estado in ('solicitado', 'enviado') or l.updated_at > now() - interval '30 days')
     -- SOLO LO SUYO (4 dic 2026, David/Claudia): una vendedora ve las ligas de sus clientes (cartera) y de sus ventas;
     -- Dirección y Facturación ven todas.
     and (public.auth_role() <> 'pos' or public._lp_vendedor(l.order_id) = auth.uid()
          or (o.shipping_meta ->> 'seller_profile_id') = auth.uid()::text)), '[]'::jsonb);
end;
$function$;
