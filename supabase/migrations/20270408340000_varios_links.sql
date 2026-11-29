-- ============================================================================
-- VARIOS LINKS DE PAGO POR PEDIDO (28 nov 2026, dueño: «los clientes suelen pagar en partes; incluso pueden solicitar
-- varios links de pago»). Se quita el «un link abierto por pedido» y el equipo crea cada link con SU monto
-- (link_pago_nuevo: ≤ lo que falta). El cliente desde su portal sigue pidiendo uno a la vez (_lp_solicitar). Al marcar
-- pagado, el cobro cae en la cuenta de BanBajío (canal=link) y nunca rebasa lo que falta.
-- Fuera de horario (19:00 Culiacán): se quita un índice; lo demás son funciones.
-- Rollback: create unique index pago_links_un_activo on pago_links(order_id) where estado in ('solicitado','enviado');
--           drop function link_pago_nuevo(uuid, numeric); y la versión anterior de link_pago_pagado.
-- ============================================================================
drop index if exists public.pago_links_un_activo;
create index if not exists pago_links_pedido_activo on public.pago_links (order_id) where estado in ('solicitado', 'enviado');

create or replace function public.link_pago_nuevo(p_order uuid, p_monto numeric)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare o record; m record; l public.pago_links;
begin
  if not public._venta_puede_cobrar(p_order) then raise exception 'NO_AUTORIZADO: no puedes mandar link de este pedido' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: ese pedido está cancelado' using errcode = 'check_violation'; end if;
  select * into m from public.v_order_money where order_id = p_order;
  if coalesce(m.saldo, 0) <= 0 then raise exception 'SIN_SALDO: ese pedido ya no tiene saldo por cobrar' using errcode = 'check_violation'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'MONTO_INVALIDO: escribe el monto del link' using errcode = 'check_violation'; end if;
  if p_monto > m.saldo + 0.009 then raise exception 'MONTO_MAYOR: el link no puede ser mayor a lo que falta (%)', public._cc_dinero(m.saldo) using errcode = 'check_violation'; end if;
  insert into public.pago_links (order_id, monto, via, solicitado_por) values (p_order, round(p_monto, 2), 'personal', auth.uid()) returning * into l;
  return public._lp_json(l);
end;
$function$;
revoke all on function public.link_pago_nuevo(uuid, numeric) from public, anon;
grant execute on function public.link_pago_nuevo(uuid, numeric) to authenticated;

CREATE OR REPLACE FUNCTION public.link_pago_pagado(p_link uuid, p_referencia text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.pago_links; v_cobro jsonb; v_cuenta uuid;
begin
  -- COBRO-U · también el vendedor de la venta.
  if not public._venta_puede_cobrar((select x.order_id from public.pago_links x where x.id = p_link)) then raise exception 'NO_AUTORIZADO: no puedes registrar el cobro de este link' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.pago_links where id = p_link for update;
  if not found or l.estado <> 'enviado' then raise exception 'LINK_NO_ENVIADO: solo se marca pagado un link ya enviado' using errcode = 'check_violation'; end if;
  if (select x.status from public.orders x where x.id = l.order_id) <> 'cancelled' and coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), 0) <= 0 then raise exception 'YA_PAGADO: ese pedido ya está pagado (¿lo cobró el chofer?); no se registra otra vez' using errcode = 'check_violation'; end if;
  -- A DÓNDE CAYÓ (28 nov 2026): un link de BanBajío cae en la cuenta de BanBajío. Si el saldo ya es menor que el link
  -- (otro abono entró antes), se registra solo lo que falta.
  select id into v_cuenta from public.company_bank_accounts where active and bank_name ilike '%baj%o%' order by display_order limit 1;
  v_cobro := public.registrar_cobro(gen_random_uuid(), l.order_id, 'tarjeta',
    least(l.monto, coalesce((select v.saldo from public.v_order_money v where v.order_id = l.order_id), l.monto)), public.hoy_local(),
    left('Link BanBajío' || coalesce(' · ' || nullif(btrim(p_referencia), ''), ''), 200), v_cuenta, left('canal=link;' || coalesce(l.url, ''), 500));
  update public.pago_links set estado = 'pagado', pagado_por = auth.uid(), pagado_at = now(), referencia = nullif(btrim(left(coalesce(p_referencia, ''), 200)), ''), cobro = v_cobro, updated_at = now()
   where id = l.id returning * into l;
  return public._lp_json(l) || jsonb_build_object('cobro', v_cobro);
end;
$function$;
