-- ============================================================================
-- ¿CÓMO LO MANDAMOS? en un pedido YA levantado (28 dic 2026, David: «que se pueda dividir el envío de un producto y que
-- ellos decidan si envían lo que tienen disponible y luego mandan lo que no y luego llega»).
--
-- La mecánica de partir un envío ya existe (16 dic): al LEVANTAR el pedido, si el sistema ve faltante, el vendedor elige
-- «Mandar lo que hay ya y lo demás cuando llegue» o «Esperar y mandar todo junto», queda en shipping_meta.si_falta y
-- Almacén la respeta al preparar. El hueco es que esa decisión SOLO se puede tomar en ese momento y solo si el sistema
-- vio el faltante: en producción, 12 de los 14 pedidos que hoy esperan mercancía no la tienen, y varios llevan pagados
-- desde el 22 de diciembre sin que nadie diga si se le manda lo que hay.
--
-- Esto la deja tomar (y cambiar) sobre un pedido vivo: la vendedora del pedido, Almacén o Dirección. Queda nota para
-- Almacén con antes → ahora y, si se pide mandar lo que hay, les llega el aviso para que lo preparen ya.
-- No toca existencias, dinero ni entrega: solo dice QUÉ HACER cuando no alcanza.
-- ============================================================================
create or replace function public.pedido_como_mandar(p_order uuid, p_decision text, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_rol text := public.auth_role(); o public.orders;
  v_dec text := nullif(btrim(lower(coalesce(p_decision, ''))), '');
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
  v_antes text; v_nombre text; v_quien text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_texto text; v_falta int;
begin
  if auth.uid() is null or v_rol is null then raise exception 'NO_AUTORIZADO: inicia sesión' using errcode = 'insufficient_privilege'; end if;
  if v_dec is null or v_dec not in ('parcial', 'completo') then
    raise exception 'DECISION_INVALIDA: elige mandar lo que hay o esperar y mandar todo junto' using errcode = 'check_violation';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if not (v_rol in ('admin', 'warehouse', 'packing') or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Almacén o la vendedora del pedido deciden cómo se manda' using errcode = 'insufficient_privilege';
  end if;
  if o.status in ('cancelled', 'draft') then raise exception 'PEDIDO_CERRADO: el pedido está cancelado' using errcode = 'check_violation'; end if;
  if o.status in ('shipped', 'delivered', 'fulfilled') then
    raise exception 'PEDIDO_CERRADO: el pedido ya salió; lo que falte va en su complemento' using errcode = 'check_violation';
  end if;
  -- Ya se partió: lo que falta vive en el complemento y esta decisión ya no aplica.
  if coalesce(o.shipping_meta, '{}'::jsonb) ? 'parcial' then
    raise exception 'YA_SE_PARTIO: este pedido ya se mandó por partes; lo que falta va en su complemento' using errcode = 'check_violation';
  end if;

  v_antes := nullif(btrim(coalesce(o.shipping_meta ->> 'si_falta', '')), '');
  if v_antes is not distinct from v_dec then
    return jsonb_build_object('folio', o.external_ref, 'decision', v_dec, 'idempotente', true);
  end if;

  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = coalesce(shipping_meta, '{}'::jsonb) || jsonb_build_object('si_falta', v_dec) where id = p_order;
  perform set_config('app.trusted', v_trusted, true);

  select full_name into v_nombre from public.profiles where id = auth.uid();
  v_quien := case v_rol when 'admin' then 'Dirección' when 'warehouse' then 'Almacén' when 'packing' then 'Empaque' else 'Ventas' end;
  v_texto := case v_dec when 'parcial' then 'Si no alcanza: MANDAR LO QUE HAY ya y lo demás cuando llegue.'
                        else 'Si no alcanza: ESPERAR y mandar todo junto.' end;
  insert into public.order_notas (order_id, texto, autor_id, autor_nombre)
  values (p_order, left(v_texto
            || case when v_antes is not null then ' (antes: ' || case v_antes when 'parcial' then 'mandar lo que hay' else 'esperar y mandar todo junto' end || ')' else '' end
            || coalesce(' Motivo: ' || v_motivo, ''), 1000), auth.uid(), v_nombre);

  -- Mandar lo que hay es una orden de trabajo para Almacén: que lo vean sin tener que entrar al pedido.
  if v_dec = 'parcial' then
    select count(*) into v_falta from jsonb_array_elements(coalesce(o.shipping_meta -> 'sobre_pedido', '[]'::jsonb));
    perform public._cc_notificar('pedido_como_mandar', null, null, array['warehouse', 'packing'],
      coalesce(v_quien, 'Ventas') || ' pide mandar lo que haya del pedido ' || coalesce(o.external_ref, '') ||
      ' y lo demás cuando llegue' || case when v_falta > 0 then ' (' || v_falta || case when v_falta = 1 then ' producto' else ' productos' end || ' esperando mercancía)' else '' end || '.',
      'surtido', 'como_mandar:' || p_order::text || ':' || v_dec);
  end if;
  begin
    perform public.log_audit('Cómo se manda el pedido', coalesce(o.external_ref, p_order::text),
      coalesce(v_antes, 'sin decidir') || ' → ' || v_dec || coalesce(' · ' || v_motivo, ''), v_quien);
  exception when others then null;
  end;
  return jsonb_build_object('folio', o.external_ref, 'decision', v_dec, 'antes', v_antes);
end;
$function$;
revoke all on function public.pedido_como_mandar(uuid, text, text) from public, anon;
grant execute on function public.pedido_como_mandar(uuid, text, text) to authenticated;
