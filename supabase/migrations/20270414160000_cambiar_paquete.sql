-- ============================================================================
-- CAMBIAR QUIÉN RECIBE Y DOMICILIO DE CADA PAQUETE (14 dic 2026, Alejandra: «una venta que se divide en 2, cada paquete
-- lo recibe alguien diferente y a distinta dirección; se me olvidó indicar que uno es Ocurre DHL y ya no me deja»).
-- pedido_cambiar_recibe solo tocaba el paquete principal y solo el nombre. Esto cambia, de UN paquete (0 = principal,
-- 1..n = envíos extra), quién recibe, teléfono y, si se manda, el domicilio (p. ej. la sucursal DHL para Ocurre).
-- Reglas: mismas personas que «Cambiar quién recibe»; el paquete no puede tener guía viva; el domicilio debe ser
-- foráneo (no Culiacán) con calle y C.P.; el flete no cambia. Nota visible a Almacén con antes → ahora y motivo.
-- ============================================================================
create or replace function public.pedido_cambiar_paquete(p_order uuid, p_paquete int, p_recibe text, p_telefono text, p_address jsonb, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_recibe text := nullif(btrim(left(coalesce(p_recibe, ''), 200)), '');
  v_tel text := nullif(btrim(left(coalesce(p_telefono, ''), 40)), '');
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  v_extras jsonb; v_x jsonb; v_i int; v_dir jsonb; v_nueva jsonb; snap jsonb; v_antes text; v_dir_antes text; v_dir_txt text; v_nombre text;
  v_meta jsonb;
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse') or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o la vendedora del pedido cambian un paquete' using errcode = 'insufficient_privilege';
  end if;
  if v_recibe is null or length(v_recibe) < 3 then raise exception 'RECIBE_REQUERIDO: escribe el nombre de quién recibe' using errcode = 'check_violation'; end if;
  if v_motivo is null or length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cambia' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'draft', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido está cancelado o ya se entregó' using errcode = 'check_violation'; end if;
  if p_paquete is null or p_paquete < 0 then raise exception 'PAQUETE_INVALIDO: ese paquete no existe' using errcode = 'check_violation'; end if;
  if p_paquete = 0 and o.status = 'shipped' then raise exception 'PEDIDO_CERRADO: el paquete principal ya salió' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.paquete, 0) = p_paquete and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'ENTREGA_CON_GUIA: ese paquete ya tiene guía; pide a Almacén que la anule y la vuelva a hacer con los datos nuevos' using errcode = 'check_violation';
  end if;

  if p_address is not null and jsonb_typeof(p_address) = 'object' then
    snap := public._cc_chk_direccion_snapshot(p_address);
    if snap is null or (snap -> 'address' ->> 'cp') is null then
      raise exception 'SIN_DIRECCION: el domicilio necesita calle y código postal de 5 dígitos' using errcode = 'check_violation'; end if;
    if public._entrega_es_local(snap -> 'address' ->> 'cp') then
      raise exception 'ENVIO_LOCAL: ese código postal es de Culiacán; un paquete por paquetería va fuera de Culiacán' using errcode = 'check_violation'; end if;
    v_nueva := snap -> 'address';
  end if;

  v_meta := coalesce(o.shipping_meta, '{}'::jsonb);
  if p_paquete = 0 then
    v_dir := v_meta -> 'address';
    if v_dir is null or jsonb_typeof(v_dir) <> 'object' then raise exception 'SIN_DIRECCION: el pedido no tiene dirección de entrega' using errcode = 'check_violation'; end if;
    if coalesce(v_dir ->> 'tipo', '') = 'terminal' then
      raise exception 'TERMINAL: en una terminal de autobús usa «Cambiar quién recibe»' using errcode = 'check_violation'; end if;
    if coalesce(v_meta -> 'entrega' ->> 'tipo', '') <> 'foraneo' and v_nueva is not null then
      raise exception 'SOLO_PAQUETERIA: para cambiar el domicilio de una entrega local usa «Cambiar entrega»' using errcode = 'check_violation'; end if;
    v_antes := nullif(btrim(coalesce(v_dir ->> 'contact', '')), '');
    v_dir_antes := concat_ws(', ', v_dir ->> 'line1', v_dir ->> 'city');
    v_dir := coalesce(v_nueva, v_dir) || jsonb_build_object('contact', v_recibe) || case when v_tel is not null then jsonb_build_object('phone', v_tel) else '{}'::jsonb end;
    v_meta := v_meta || jsonb_build_object('address', v_dir);
    if v_nueva is not null and v_meta ? 'entrega' then
      v_meta := jsonb_set(v_meta, '{entrega,cp}', to_jsonb(v_nueva ->> 'cp'));
    end if;
  else
    v_extras := v_meta -> 'entrega' -> 'extras';
    if v_extras is null or jsonb_typeof(v_extras) <> 'array' then raise exception 'PAQUETE_INVALIDO: este pedido no tiene envíos extra' using errcode = 'check_violation'; end if;
    select (e.ord - 1)::int, e.val into v_i, v_x from jsonb_array_elements(v_extras) with ordinality e(val, ord) where (e.val ->> 'paquete')::int = p_paquete;
    if v_x is null then raise exception 'PAQUETE_INVALIDO: ese paquete no existe en el pedido' using errcode = 'check_violation'; end if;
    v_antes := nullif(btrim(coalesce(v_x ->> 'contacto', '')), '');
    v_dir_antes := concat_ws(', ', v_x -> 'address' ->> 'line1', v_x -> 'address' ->> 'city');
    v_dir := coalesce(v_nueva, v_x -> 'address') || case when v_tel is not null then jsonb_build_object('phone', v_tel) else '{}'::jsonb end;
    v_x := v_x || jsonb_build_object('contacto', v_recibe, 'address', v_dir);
    v_meta := jsonb_set(v_meta, array['entrega', 'extras', v_i::text], v_x);
  end if;

  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = v_meta where id = p_order;
  perform set_config('app.trusted', v_trusted, true);

  v_dir_txt := concat_ws(', ', v_dir ->> 'line1', v_dir ->> 'city');
  select full_name into v_nombre from public.profiles where id = auth.uid();
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (p_order, left('Paquete ' || (p_paquete + 1) || ': recibe ' || coalesce('«' || v_antes || '»', 'el cliente') || ' → «' || v_recibe || '»'
            || case when v_tel is not null then ' · tel. ' || v_tel else '' end
            || case when v_nueva is not null and v_dir_txt is distinct from v_dir_antes then ' · domicilio: ' || coalesce(v_dir_antes, '—') || ' → ' || v_dir_txt
                    || case when v_dir ->> 'refs' is not null then ' (' || (v_dir ->> 'refs') || ')' else '' end else '' end
            || '. Motivo: ' || v_motivo, 1000), auth.uid(), v_nombre);
  begin
    perform public.log_audit('Paquete cambiado', coalesce(o.external_ref, p_order::text),
      'paquete ' || (p_paquete + 1) || ' · ' || coalesce(v_antes, '—') || ' → ' || v_recibe || ' · ' || v_motivo,
      case v_rol when 'admin' then 'Dirección' when 'warehouse' then 'Almacén' else 'Ventas' end);
  exception when others then null;
  end;
  return jsonb_build_object('folio', o.external_ref, 'paquete', p_paquete + 1, 'recibe', v_recibe);
end;
$function$;
revoke all on function public.pedido_cambiar_paquete(uuid, int, text, text, jsonb, text) from public, anon;
grant execute on function public.pedido_cambiar_paquete(uuid, int, text, text, jsonb, text) to authenticated;
