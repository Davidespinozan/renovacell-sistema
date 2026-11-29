-- LINK DE PAGO (28 nov 2026, dueño: «los vendedores sacan el link del banco y lo mandan; no lo piden a Dirección»).
-- El aviso «el cliente pide link» sale solo cuando lo pide el CLIENTE desde su portal; si lo registra el equipo (que lo
-- manda en el mismo paso), no se avisa a nadie. Solo redefine _lp_solicitar.
CREATE OR REPLACE FUNCTION public._lp_solicitar(p_order uuid, p_via text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o record; m record; l public.pago_links; v_nombre text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE' using errcode = 'check_violation'; end if;
  if o.status = 'cancelled' then raise exception 'PEDIDO_CANCELADO: ese pedido está cancelado' using errcode = 'check_violation'; end if;
  select * into l from public.pago_links where order_id = p_order and estado in ('solicitado', 'enviado');
  if found then return public._lp_json(l) || jsonb_build_object('ya_existia', true); end if;
  select * into m from public.v_order_money where order_id = p_order;
  if coalesce(m.saldo, 0) <= 0 then raise exception 'SIN_SALDO: ese pedido ya no tiene saldo por cobrar' using errcode = 'check_violation'; end if;
  insert into public.pago_links (order_id, monto, via, solicitado_por) values (p_order, m.saldo, p_via, p_actor) returning * into l;
  select coalesce(c.full_name, p.full_name) into v_nombre from public.orders x left join public.customers c on c.id = x.customer_id left join public.profiles p on p.id = x.doctor_id where x.id = p_order;
  -- Solo cuando lo pide el CLIENTE (portal) se avisa al equipo; si lo registra el vendedor o Dirección, lo manda él mismo.
  if p_via = 'portal' then
  perform public._lp_avisar(p_order, 'link_pago',
    coalesce(v_nombre, 'Un cliente') || ' pide link de pago con tarjeta · pedido ' || coalesce(o.external_ref, '') || ' · ' || public._cc_dinero(m.saldo) || '. Sácalo en la app de BanBajío y pégalo en Links de pago.',
    'link_pago:' || l.id);
  end if;
  return public._lp_json(l) || jsonb_build_object('ya_existia', false);
end;
$function$;
