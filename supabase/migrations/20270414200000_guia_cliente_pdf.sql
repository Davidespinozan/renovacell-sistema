-- ============================================================================
-- GUÍA DEL CLIENTE EN PDF (14 dic 2026, Roberto: «no encuentro dónde subir la guía»). El envío extra con guía del
-- cliente no tenía dónde adjuntar el PDF: había que pasárselo a Almacén por chat. Ahora la vendedora (o Almacén /
-- Dirección) lo sube en la tarjeta del paquete; queda en shipping-labels/cliente/<pedido>/… y en el extra
-- (guia_cliente_pdf). Almacén lo usa al registrar la guía.
-- ============================================================================
drop policy if exists shipping_labels_cliente_pos_write on storage.objects;
create policy shipping_labels_cliente_pos_write on storage.objects for insert to authenticated
  with check (bucket_id = 'shipping-labels' and (storage.foldername(name))[1] = 'cliente'
    and public.auth_role() = 'pos' and public._sec_c1_ve_pedido(((storage.foldername(name))[2])::uuid));
drop policy if exists shipping_labels_cliente_pos_read on storage.objects;
create policy shipping_labels_cliente_pos_read on storage.objects for select to authenticated
  using (bucket_id = 'shipping-labels' and (storage.foldername(name))[1] = 'cliente'
    and public.auth_role() = 'pos' and public._sec_c1_ve_pedido(((storage.foldername(name))[2])::uuid));

create or replace function public.pedido_guia_cliente(p_order uuid, p_paquete int, p_path text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_rol text := public.auth_role(); o public.orders; v_extras jsonb; v_x jsonb; v_i int; v_nombre text;
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse') or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo la vendedora del pedido, Almacén o Dirección suben la guía del cliente' using errcode = 'insufficient_privilege'; end if;
  if p_path is null or p_path not like 'cliente/' || p_order::text || '/%' then
    raise exception 'ARCHIVO_INVALIDO: el archivo no es de este pedido' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'draft', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido está cancelado o ya se entregó' using errcode = 'check_violation'; end if;
  v_extras := o.shipping_meta -> 'entrega' -> 'extras';
  if v_extras is null or jsonb_typeof(v_extras) <> 'array' then raise exception 'PAQUETE_INVALIDO: este pedido no tiene envíos extra' using errcode = 'check_violation'; end if;
  select (e.ord - 1)::int, e.val into v_i, v_x from jsonb_array_elements(v_extras) with ordinality e(val, ord) where (e.val ->> 'paquete')::int = p_paquete;
  if v_x is null then raise exception 'PAQUETE_INVALIDO: ese paquete no existe en el pedido' using errcode = 'check_violation'; end if;
  if coalesce((v_x ->> 'guia_cliente')::boolean, false) is not true then
    raise exception 'SIN_GUIA_CLIENTE: ese paquete no se marcó como «el cliente manda su propia guía»' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.shipments s where s.order_id = p_order and coalesce(s.paquete, 0) = p_paquete and coalesce(s.status, '') <> 'cancelado') then
    raise exception 'ENTREGA_CON_GUIA: ese paquete ya tiene su guía registrada' using errcode = 'check_violation'; end if;
  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = jsonb_set(shipping_meta, array['entrega', 'extras', v_i::text], v_x || jsonb_build_object('guia_cliente_pdf', p_path, 'guia_cliente_at', now())) where id = p_order;
  perform set_config('app.trusted', v_trusted, true);
  select full_name into v_nombre from public.profiles where id = auth.uid();
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (p_order, 'Paquete ' || (p_paquete + 1) || ': se subió la guía que mandó el cliente (PDF). Almacén la registra al hacer el envío.', auth.uid(), v_nombre);
  return jsonb_build_object('folio', o.external_ref, 'paquete', p_paquete + 1);
end;
$function$;
revoke all on function public.pedido_guia_cliente(uuid, int, text) from public, anon;
grant execute on function public.pedido_guia_cliente(uuid, int, text) to authenticated;
