-- ============================================================================
-- UN PEDIDO PAGADO QUE SE PASÓ DE SU FECHA DE SALIDA TIENE QUE GRITAR (28 dic 2026).
--
-- Salió midiendo, no de una queja: de los 26 pedidos de paquetería que están en el empaque, CINCO traían la fecha de
-- salida vencida. Tres los había detenido Ventas con «no darle salida» —eso tiene explicación—, pero dos estaban
-- pagados, sin nota y sin nadie que los parara: S755848-C1 con 7 días de atraso y S788412-2 con 6. Ninguno de los 26
-- tenía guía. El sistema no le decía nada a nadie: eso solo se veía si alguien entraba a mirar la lista.
--
-- Dos avisos, una vez al día cada uno (llave por pedido y día):
--   1) PEDIDO ATRASADO · pagado, sin preparar, pasada su fecha de salida y SIN nota que lo detenga.
--      Va a Almacén, a Dirección y al vendedor del pedido, que es quien le queda mal al cliente.
--   2) NOTA OLVIDADA · el pedido está detenido por «no darle salida» y ya pasaron 3 días de su fecha de salida.
--      Va a quien la puso y a Dirección: o sigue en pie y se le avisa al cliente, o se resuelve y el pedido camina.
--      Este NO va a Almacén: ahí no hay nada que hacer hasta que la nota se resuelva.
--
-- No cambia ni un estado: solo avisa. Cuelga de `correr_alertas_diarias` (8:00 de Mazatlán), que ya existe, para no
-- agregar otro trabajo programado.
-- ============================================================================
create or replace function public.avisar_pedidos_atrasados() returns integer
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r record; v_hoy date := public.hoy_local(); v_dias int; v_vend uuid; v_cliente text;
begin
  for r in
    select o.id, o.external_ref, o.shipping_meta, o.payment_status,
           (o.shipping_meta -> 'entrega' ->> 'salida')::date as salida,
           exists (select 1 from public.order_notas n where n.order_id = o.id and n.esperar and n.resuelta_at is null) as detenido
      from public.orders o
     where o.status in ('pending_payment', 'paid', 'picking')
       and o.payment_status = 'paid'
       and (o.shipping_meta -> 'entrega' ->> 'salida') ~ '^\d{4}-\d{2}-\d{2}$'
       and (o.shipping_meta -> 'entrega' ->> 'salida')::date < v_hoy
  loop
    begin
      v_dias := v_hoy - r.salida;
      v_cliente := nullif(btrim(coalesce(r.shipping_meta -> 'customer' ->> 'name', '')), '');
      -- el vendedor del pedido, para que se entere antes que el cliente
      v_vend := coalesce(nullif(r.shipping_meta ->> 'seller_profile_id', '')::uuid,
                         (select p.id from public.profiles p
                           where p.email = coalesce(r.shipping_meta ->> 'seller', public.order_vendor_email(r.id)) and p.active limit 1));

      if not r.detenido then
        perform public._cc_notificar('pedido_atrasado', null, null, array['warehouse', 'admin'],
          format('%s debía salir el %s: lleva %s día%s sin prepararse y nadie lo detuvo.%s',
                 r.external_ref, to_char(r.salida, 'DD/MM'), v_dias, case when v_dias = 1 then '' else 's' end,
                 coalesce(' Cliente: ' || v_cliente, '')),
          'surtido', 'pedido_atrasado:' || r.id::text || ':' || v_hoy::text);
        if v_vend is not null then
          perform public._cc_notificar('pedido_atrasado_vendedor', null, array[v_vend], null,
            format('Tu pedido %s debía salir el %s y lleva %s día%s sin prepararse.%s Si el cliente lo espera, avísale o habla con Almacén.',
                   r.external_ref, to_char(r.salida, 'DD/MM'), v_dias, case when v_dias = 1 then '' else 's' end,
                   coalesce(' Cliente: ' || v_cliente, '')),
            'mis_ventas', 'pedido_atrasado_vend:' || r.id::text || ':' || v_hoy::text);
        end if;
        v_n := v_n + 1;
      elsif v_dias >= 3 then
        -- la nota que detuvo el pedido lleva días y nadie la resolvió
        perform public._cc_notificar('nota_olvidada', null,
          case when v_vend is not null then array[v_vend] else null end,
          case when v_vend is null then array['admin'] else array['admin'] end,
          format('%s sigue detenido con «No darle salida» y ya pasaron %s días de su fecha de salida (%s).%s ¿Sigue en pie? Si ya se puede, marca la nota como resuelta.',
                 r.external_ref, v_dias, to_char(r.salida, 'DD/MM'), coalesce(' Cliente: ' || v_cliente, '')),
          'g_pedidos', 'nota_olvidada:' || r.id::text || ':' || v_hoy::text);
        v_n := v_n + 1;
      end if;
    exception when others then
      raise warning 'aviso de pedido atrasado no emitido (%): %', r.external_ref, sqlerrm;   -- un pedido raro no detiene a los demás
    end;
  end loop;
  return v_n;
end $$;

revoke all on function public.avisar_pedidos_atrasados() from public;

-- Cuelga de las alertas diarias que ya existen (8:00 de Mazatlán), sin agregar otro trabajo programado.
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'correr_alertas_diarias';
  if v_src is null then raise exception 'FALTA correr_alertas_diarias'; end if;
  if position('avisar_pedidos_atrasados' in v_src) = 0 then
    v_new := replace(v_src,
      'n := public.avisar_lotes_por_caducar();',
      'n := public.avisar_lotes_por_caducar();' || E'\n' ||
      '    -- 28 dic 2026: pedidos pagados que se pasaron de su fecha de salida (y notas «no darle salida» olvidadas).' || E'\n' ||
      '    n := n + public.avisar_pedidos_atrasados();');
    if v_new = v_src then raise exception 'no se pudo colgar el aviso de pedidos atrasados'; end if;
    execute v_new;
  end if;
end $$;
