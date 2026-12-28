-- ============================================================================
-- «LLEGÓ LO QUE ESPERABAS» NUNCA LE LLEGÓ A NADIE (28 dic 2026, David: «que cuando llegue producto a almacén les avise
-- a los vendedores que tienen venta activa pero pendiente de envío de eso»).
--
-- El aviso existe desde el 26 de noviembre (`_sobre_pedido_llego`, trigger AFTER INSERT en `lots`) y manda exactamente
-- eso: a Almacén los folios que ya se pueden surtir y a CADA vendedor su pedido con el nombre del cliente. Probado,
-- funciona. Pero en producción lleva 0 avisos emitidos, de los dos tipos, desde que existe. La razón:
--
--   `recibir_lote` —por donde entra TODA la mercancía— crea el lote con `quantity = 0`
--   (`insert … values (…, 0, v_inc) on conflict … do nothing`) y recién después le suma las piezas con un UPDATE.
--   El trigger empezaba con `if coalesce(new.quantity, 0) <= 0 then return new; end if`, así que en ese INSERT
--   siempre se salía sin avisar. Y si el lote ya existía, el `do nothing` ni siquiera dispara el INSERT.
--
-- O sea: por la vía normal de recepción el aviso era inalcanzable. Solo podía salir si alguien insertaba un lote
-- directamente con cantidad, que es lo que hacía la prueba.
--
-- Arreglo: el aviso también escucha cuando la cantidad del lote SUBE, que es cuando la mercancía de verdad está en el
-- anaquel. Cubre recepción de compra, importación, corrección de lote y reingresos de cancelaciones y devoluciones.
-- La llave del aviso lleva la cantidad nueva: dos entradas distintas al mismo lote avisan las dos, pero reintentar la
-- misma no duplica.
-- ============================================================================
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_sobre_pedido_llego';
  if v_src is null then raise exception 'FALTA _sobre_pedido_llego'; end if;

  if position('tg_op = ''UPDATE''' in v_src) = 0 then
    -- 1) La puerta de entrada: entra en un INSERT con piezas, o en un UPDATE que SUBE las piezas.
    v_new := replace(v_src,
      'if new.product_id is null or coalesce(new.quantity, 0) <= 0 then return new; end if;',
      'if new.product_id is null then return new; end if;' || E'\n' ||
      '  -- RECEPCIÓN REAL (28 dic 2026): `recibir_lote` crea el lote en 0 y luego le suma; por eso el aviso también' || E'\n' ||
      '  -- escucha cuando la cantidad SUBE, que es cuando la mercancía ya está en el anaquel.' || E'\n' ||
      '  if tg_op = ''INSERT'' and coalesce(new.quantity, 0) <= 0 then return new; end if;' || E'\n' ||
      '  if tg_op = ''UPDATE'' and coalesce(new.quantity, 0) <= coalesce(old.quantity, 0) then return new; end if;');
    if v_new = v_src then raise exception '_sobre_pedido_llego cambió: no se pudo parchar la condición de entrada'; end if;
    v_src := v_new;

    -- 2) La llave del aviso incluye la cantidad: cada entrada distinta avisa, el reintento no duplica.
    v_new := replace(v_src, '''sobre_pedido:'' || new.id::text', '''sobre_pedido:'' || new.id::text || '':'' || coalesce(new.quantity, 0)::text');
    if v_new = v_src then raise exception 'no se pudo parchar la llave del aviso a Almacén'; end if;
    v_src := v_new;
    v_new := replace(v_src, '''sobre_pedido_vend:'' || new.id::text || '':'' || r.id::text',
                            '''sobre_pedido_vend:'' || new.id::text || '':'' || coalesce(new.quantity, 0)::text || '':'' || r.id::text');
    if v_new = v_src then raise exception 'no se pudo parchar la llave del aviso al vendedor'; end if;
    execute v_new;
  end if;
end $$;

drop trigger if exists trg_lots_sobre_pedido_llego on public.lots;
create trigger trg_lots_sobre_pedido_llego after insert or update of quantity on public.lots
  for each row execute function public._sobre_pedido_llego();
