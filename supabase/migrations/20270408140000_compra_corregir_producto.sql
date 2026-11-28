-- ============================================================================
-- CORREGIR EL PRODUCTO DE UNA COMPRA QUE AÚN NO SE RECIBE (28 nov 2026, Claudia: «ingresé implante de arteria pero lo que
-- llegó fue implante de riñón, ¿qué procede?»). Cada renglón de una compra es una orden «pendiente» (replenishments) que
-- Almacén recibe con lote y caducidad. Si el producto se capturó mal y TODAVÍA no se recibe nada, Dirección (o
-- Facturación, los mismos que registran compras) lo cambia por el correcto con un motivo; cantidad y costo no cambian.
-- Si ya se recibió, NO se cambia aquí: el inventario ya existe con ese producto y se corrige con un ajuste de inventario.
-- Rastro: bitácora con producto de antes, de después, quién y por qué.
-- Solo crea una función (sin tablas ni índices). Rollback: drop function public.compra_corregir_producto(uuid, uuid, text);
-- ============================================================================
do $pre$ begin
  if to_regprocedure('public.compra_corregir_producto(uuid, uuid, text)') is not null then raise exception 'COMPRA-CORREGIR: ya aplicada'; end if;
  if to_regprocedure('public._w1_trusted(boolean)') is null then raise exception 'COMPRA-CORREGIR: faltan piezas previas'; end if;
end $pre$;

create function public.compra_corregir_producto(p_replenishment uuid, p_product uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_rep record; v_prod record; v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: las compras las corrige Dirección o Facturación'; end if;
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se corrige'; end if;
  select * into v_rep from public.replenishments where id = p_replenishment for update;
  if not found then raise exception 'ORDEN_INEXISTENTE: esa compra no existe'; end if;
  -- Reintento (doble toque o red): si ya quedó con ese producto, se responde igual sin duplicar el rastro.
  if v_rep.product_id = p_product then return jsonb_build_object('status', 'already_applied', 'replenishment_id', p_replenishment, 'despues', v_rep.product_name); end if;
  if v_rep.status <> 'pendiente' or coalesce(v_rep.received_qty, 0) > 0 then
    raise exception 'YA_RECIBIDA: Almacén ya recibió producto de esta compra; corrígelo con un ajuste de inventario';
  end if;
  select id, name, active into v_prod from public.products where id = p_product;
  if not found or not coalesce(v_prod.active, false) then raise exception 'PRODUCTO_INVALIDO: ese producto no existe o no está activo'; end if;

  perform public._w1_trusted(true);
  update public.replenishments set product_id = v_prod.id, product_name = v_prod.name where id = p_replenishment;
  perform public._w1_trusted(false);

  perform public.log_audit('Compra corregida', coalesce(v_rep.supplier, 'Compra'),
    jsonb_build_object('motivo', v_motivo, 'antes', v_rep.product_name, 'despues', v_prod.name, 'cantidad', v_rep.qty, 'replenishment', p_replenishment)::text, null);
  return jsonb_build_object('status', 'applied', 'replenishment_id', p_replenishment, 'antes', v_rep.product_name, 'despues', v_prod.name);
end;
$function$;

revoke all on function public.compra_corregir_producto(uuid, uuid, text) from public, anon;
grant execute on function public.compra_corregir_producto(uuid, uuid, text) to authenticated, service_role;
comment on function public.compra_corregir_producto(uuid, uuid, text) is 'Cambia el producto de un renglón de compra que Almacén aún no recibe (captura equivocada). Dirección o Facturación, con motivo; queda en bitácora.';
