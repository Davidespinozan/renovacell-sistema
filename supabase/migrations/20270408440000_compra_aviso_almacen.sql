-- ============================================================================
-- COMPRA → AVISO A ALMACÉN (1 dic 2026, Alberto: «Claudia metió unas facturas y no me notificó»). crear_compra ahora deja
-- una notificación «Factura por recibir» a Almacén y Auxiliar (pantalla Entradas; el trigger cc_aviso_push manda el push).
-- Solo redefine la función.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.crear_compra(p_op_id uuid, p_compra jsonb, p_renglones jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_role text := public.auth_role(); v_req jsonb; v_prev jsonb; v_id uuid; v_prov text; v_rfc text; v_uuid text; v_dup text;
  r jsonb; v_prod record; v_qty integer; v_cost numeric; v_n int := 0; v_clave text; v_origen text; v_path text;
begin
  if v_role not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: las compras a proveedores las registra Dirección o Facturación'; end if;
  v_prov := nullif(btrim(coalesce(p_compra ->> 'proveedor', '')), '');
  if v_prov is null then raise exception 'PROVEEDOR_REQUERIDO: indica el proveedor'; end if;
  if p_renglones is null or jsonb_typeof(p_renglones) <> 'array' or jsonb_array_length(p_renglones) = 0 then raise exception 'RENGLONES_REQUERIDOS: agrega al menos un producto'; end if;
  if jsonb_array_length(p_renglones) > 200 then raise exception 'RENGLONES_DEMASIADOS: máximo 200 renglones'; end if;
  v_rfc := nullif(upper(btrim(coalesce(p_compra ->> 'proveedor_rfc', ''))), '');
  v_uuid := nullif(upper(btrim(coalesce(p_compra ->> 'factura_uuid', ''))), '');
  if v_uuid is not null and v_uuid !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then raise exception 'UUID_INVALIDO: el folio fiscal (UUID) de la factura no es válido'; end if;
  v_origen := coalesce(nullif(p_compra ->> 'origen', ''), 'manual');
  if v_origen not in ('xml', 'pdf', 'manual') then raise exception 'ORIGEN_INVALIDO'; end if;
  v_path := nullif(btrim(coalesce(p_compra ->> 'archivo_path', '')), '');
  if v_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'compras' and o.name = v_path) then raise exception 'ARCHIVO_INVALIDO: el archivo de la factura no se subió bien'; end if;

  v_req := jsonb_build_object('compra', p_compra, 'renglones', p_renglones);
  v_prev := public._w1_op_begin(p_op_id, 'alta_compra_factura', v_req);
  if v_prev is not null then return v_prev; end if;

  if v_uuid is not null then
    select coalesce(factura_folio, '') || ' de ' || proveedor || ' (' || to_char(created_at at time zone 'America/Mazatlan', 'DD/MM/YYYY') || ')' into v_dup from public.compras where upper(factura_uuid) = v_uuid;
    if v_dup is not null then raise exception 'COMPRA_DUPLICADA: esa factura ya se registró: %', v_dup using errcode = 'unique_violation'; end if;
  end if;

  insert into public.compras (proveedor, proveedor_rfc, factura_folio, factura_uuid, factura_fecha, subtotal, total, origen, archivo_path, notas, created_by)
  values (v_prov, v_rfc, nullif(btrim(coalesce(p_compra ->> 'factura_folio', '')), ''), v_uuid, nullif(p_compra ->> 'factura_fecha', '')::date,
          nullif(p_compra ->> 'subtotal', '')::numeric, nullif(p_compra ->> 'total', '')::numeric, v_origen, v_path, nullif(btrim(coalesce(p_compra ->> 'notas', '')), ''), auth.uid())
  returning id into v_id;

  for r in select value from jsonb_array_elements(p_renglones) loop
    select id, name into v_prod from public.products where id = nullif(r ->> 'product_id', '')::uuid;
    if v_prod.id is null then raise exception 'PRODUCTO_REQUERIDO: elige el producto del catálogo para «%»', coalesce(r ->> 'descripcion', 'un renglón'); end if;
    v_qty := nullif(r ->> 'qty', '')::numeric::integer;
    v_cost := nullif(r ->> 'unit_cost', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'CANTIDAD_INVALIDA: cantidad de «%»', v_prod.name; end if;
    if v_cost is null or v_cost <= 0 then raise exception 'COSTO_INVALIDO: costo unitario de «%»', v_prod.name; end if;
    insert into public.replenishments (product_id, product_name, qty, unit_cost, kind, supplier, status, paid, received_qty, created_by, compra_id)
    values (v_prod.id, v_prod.name, v_qty, v_cost, 'compra', v_prov, 'pendiente', false, 0, auth.uid(), v_id);
    v_n := v_n + 1;
    v_clave := public._compra_clave(coalesce(nullif(r ->> 'clave', ''), r ->> 'descripcion'));
    if v_clave <> '' then
      insert into public.compra_equivalencias (proveedor_rfc, clave, product_id) values (coalesce(v_rfc, ''), v_clave, v_prod.id)
      on conflict (proveedor_rfc, clave) do update set product_id = excluded.product_id, updated_at = now();
    end if;
  end loop;

  insert into public.audit_logs (actor, action, resource_type, resource_id, payload, created_at)
  values (auth.uid(), 'Compra a proveedor', 'app', v_id::text, jsonb_build_object('area', 'Compras', 'detail',
          format('%s · %s renglones%s', v_prov, v_n, coalesce(' · factura ' || nullif(p_compra ->> 'factura_folio', ''), ''))), now());
  -- AVISO A ALMACÉN (1 dic 2026, Alberto: «Claudia metió unas facturas y no me notificó»): una compra registrada llega a
  -- Almacén y Auxiliar como «Factura por recibir» (con push), para que la reciban en Entradas.
  insert into public.notifications (body, roles, screen, created_by, kind, event_key)
  values (left(format('Factura por recibir: %s · %s producto%s, %s pzas%s', v_prov, v_n, case when v_n = 1 then '' else 's' end,
                      (select coalesce(sum(qty), 0) from public.replenishments where compra_id = v_id),
                      coalesce(' · folio ' || nullif(p_compra ->> 'factura_folio', ''), '')), 300),
          array['warehouse', 'packing'], 'entradas', auth.uid(), 'compra_por_recibir', 'compra:' || v_id::text);
  return public._w1_op_finish(p_op_id, 'alta_compra_factura', v_req, jsonb_build_object('status', 'applied', 'compra_id', v_id, 'renglones', v_n));
end;
$function$;
