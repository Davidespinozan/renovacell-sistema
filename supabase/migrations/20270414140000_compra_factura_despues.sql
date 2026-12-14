-- ============================================================================
-- SUBIR LA FACTURA DESPUÉS (14 dic 2026, Claudia: «en ocasiones no tengo la factura, p. ej. Farmacon en línea tarda días;
-- meto el producto de una vez»). La compra se registra sin factura (origen manual) y, cuando llega, se le sube el XML o
-- PDF: guarda folio, folio fiscal, fecha, subtotal/total del documento y el archivo. Los renglones (productos, costos,
-- lo recibido y pagado) NO cambian; si el total de la factura no cuadra con lo registrado se avisa y queda anotado.
-- ============================================================================
create or replace function public.compra_adjuntar_factura(p_compra uuid, p_path text, p_origen text, p_factura jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  c public.compras; v_uuid text; v_folio text; v_fecha date; v_sub numeric; v_total numeric; v_rfc text; v_reg numeric;
  v_dif numeric; v_nota text; v_nombre text;
begin
  if public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO: solo Dirección o Facturación' using errcode = 'insufficient_privilege'; end if;
  if p_origen not in ('xml', 'pdf') then raise exception 'ORIGEN_INVALIDO: sube el XML o el PDF de la factura' using errcode = 'check_violation'; end if;
  if p_path is null or not exists (select 1 from storage.objects o where o.bucket_id = 'compras' and o.name = p_path) then
    raise exception 'ARCHIVO_INVALIDO: el archivo no se subió bien' using errcode = 'check_violation'; end if;
  select * into c from public.compras where id = p_compra for update;
  if not found then raise exception 'COMPRA_INEXISTENTE' using errcode = 'check_violation'; end if;
  if c.factura_uuid is not null then raise exception 'YA_TIENE_FACTURA: esta compra ya tiene su factura; agrega otros archivos con «+ Agregar documento»' using errcode = 'check_violation'; end if;

  v_uuid := upper(nullif(btrim(coalesce(p_factura ->> 'uuid', '')), ''));
  if v_uuid is not null and v_uuid !~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then v_uuid := null; end if;
  if v_uuid is not null and exists (select 1 from public.compras x where upper(x.factura_uuid) = v_uuid and x.id <> c.id) then
    raise exception 'FACTURA_DUPLICADA: esa factura ya está registrada en otra compra' using errcode = 'unique_violation'; end if;
  v_folio := nullif(btrim(left(coalesce(p_factura ->> 'folio', ''), 60)), '');
  begin v_fecha := nullif(p_factura ->> 'fecha', '')::date; exception when others then v_fecha := null; end;
  begin v_sub := nullif(p_factura ->> 'subtotal', '')::numeric; exception when others then v_sub := null; end;
  begin v_total := nullif(p_factura ->> 'total', '')::numeric; exception when others then v_total := null; end;
  v_rfc := upper(nullif(btrim(left(coalesce(p_factura ->> 'rfc', ''), 13)), ''));

  select coalesce(sum(r.qty * r.unit_cost), 0) into v_reg from public.replenishments r where r.compra_id = c.id;
  v_dif := case when v_sub is not null then round(v_sub - v_reg, 2) end;
  select full_name into v_nombre from public.profiles where id = auth.uid();
  v_nota := 'Factura subida después (' || to_char(now() at time zone 'America/Mazatlan', 'DD/MM/YYYY HH24:MI') || coalesce(', ' || v_nombre, '') || ')'
            || case when v_dif is not null and abs(v_dif) > 1 then '. OJO: el subtotal de la factura (' || to_char(v_sub, 'FM999,999,990.00')
                    || ') no cuadra con lo registrado (' || to_char(v_reg, 'FM999,999,990.00') || ')' else '' end;

  update public.compras
     set origen = p_origen, archivo_path = p_path,
         factura_uuid = coalesce(v_uuid, factura_uuid), factura_folio = coalesce(v_folio, factura_folio),
         factura_fecha = coalesce(v_fecha, factura_fecha), subtotal = coalesce(v_sub, subtotal), total = coalesce(v_total, total),
         proveedor_rfc = coalesce(proveedor_rfc, v_rfc),
         notas = concat_ws(E'\n', nullif(btrim(coalesce(notas, '')), ''), v_nota)
   where id = c.id;
  begin
    perform public.log_audit('Factura de proveedor subida después', 'compra:' || c.id, coalesce(v_folio, v_uuid, '') || ' · ' || coalesce(c.proveedor, ''), 'Compras');
  exception when others then null;
  end;
  return jsonb_build_object('ok', true, 'folio', v_folio, 'uuid', v_uuid, 'registrado', v_reg, 'subtotal', v_sub, 'total', v_total, 'diferencia', v_dif);
end;
$function$;
revoke all on function public.compra_adjuntar_factura(uuid, text, text, jsonb) from public, anon;
grant execute on function public.compra_adjuntar_factura(uuid, text, text, jsonb) to authenticated;
