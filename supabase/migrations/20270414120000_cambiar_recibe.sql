-- ============================================================================
-- CAMBIAR QUIÉN RECIBE de un pedido ya capturado (14 dic 2026, Roberto: el cliente pidió agregar otro nombre para recoger
-- el paquete después de capturar la venta; lo puso en la ficha del cliente y no apareció en la venta, porque la dirección
-- viaja con el pedido). Cambia solo quién recibe y su teléfono en shipping_meta.address (contact, o recibe en terminal),
-- deja una nota visible a Almacén con antes → ahora y el motivo, y bitácora. No toca dirección, CP ni flete.
-- Mientras no haya guía/salida (igual que «Cambiar entrega»).
-- ============================================================================
create or replace function public.pedido_cambiar_recibe(p_order uuid, p_recibe text, p_telefono text, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_dir jsonb; v_term boolean; v_campo text;
  v_recibe text := nullif(btrim(left(coalesce(p_recibe, ''), 200)), '');
  v_tel text := nullif(btrim(left(coalesce(p_telefono, ''), 40)), '');
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  v_antes text; v_tel_antes text; v_nombre text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse') or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o la vendedora del pedido cambian quién recibe' using errcode = 'insufficient_privilege';
  end if;
  if v_recibe is null or length(v_recibe) < 3 then raise exception 'RECIBE_REQUERIDO: escribe el nombre de quién recibe' using errcode = 'check_violation'; end if;
  if v_motivo is null or length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia (p. ej. «lo pidió el cliente por WhatsApp»)' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'draft') then raise exception 'PEDIDO_CERRADO: el pedido está cancelado' using errcode = 'check_violation'; end if;
  if o.status in ('shipped', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido ya salió o ya se entregó' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'ENTREGA_CON_GUIA: el pedido ya tiene guía; pide a Almacén que la anule y la vuelva a hacer con el nombre nuevo' using errcode = 'check_violation';
  end if;
  v_dir := o.shipping_meta -> 'address';
  if v_dir is null or jsonb_typeof(v_dir) <> 'object' then
    raise exception 'SIN_DIRECCION: el pedido no tiene dirección de entrega' using errcode = 'check_violation';
  end if;
  v_term := coalesce(v_dir ->> 'tipo', '') = 'terminal';
  v_campo := case when v_term then 'recibe' else 'contact' end;
  v_antes := nullif(btrim(coalesce(v_dir ->> v_campo, '')), '');
  v_tel_antes := nullif(btrim(coalesce(v_dir ->> 'phone', '')), '');
  v_dir := v_dir || jsonb_build_object(v_campo, v_recibe) || case when v_tel is not null then jsonb_build_object('phone', v_tel) else '{}'::jsonb end;

  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('address', v_dir) where id = p_order;
  perform set_config('app.trusted', v_trusted, true);

  select full_name into v_nombre from public.profiles where id = auth.uid();
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (p_order, left('Cambió quién recibe: ' || coalesce('«' || v_antes || '»', 'sin nombre') || ' → «' || v_recibe || '»'
            || case when v_tel is not null and v_tel is distinct from v_tel_antes then ' · tel. ' || v_tel else '' end
            || '. Motivo: ' || v_motivo, 1000), auth.uid(), v_nombre);
  begin
    perform public.log_audit('Quién recibe cambiado', coalesce(o.external_ref, p_order::text),
      coalesce(v_antes, '—') || ' → ' || v_recibe || ' · ' || v_motivo, case v_rol when 'admin' then 'Dirección' when 'warehouse' then 'Almacén' else 'Ventas' end);
  exception when others then null;
  end;
  return jsonb_build_object('folio', o.external_ref, 'recibe', v_recibe, 'antes', v_antes, 'telefono', coalesce(v_tel, v_tel_antes));
end;
$function$;
revoke all on function public.pedido_cambiar_recibe(uuid, text, text, text) from public, anon;
grant execute on function public.pedido_cambiar_recibe(uuid, text, text, text) to authenticated;
