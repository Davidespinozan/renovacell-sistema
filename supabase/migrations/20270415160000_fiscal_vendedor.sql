-- FISCAL-VENDEDOR (15 dic 2026, dueño: «a los vendedores no les permite editar o agregar más razones sociales para un
-- cliente… también deben poder hacerlo, y si agregan nuevos datos al generar la factura, que se guarden en la ficha»).
--   · El vendedor que atiende al cliente (su cartera, o cliente sin vendedor — misma regla `_c360_actor`) ve completos,
--     agrega, edita, archiva y marca predeterminado los perfiles fiscales. Antes solo los veía enmascarados (auditoría de
--     octubre); el dueño ya decidió que Ventas factura (2 dic), así que esos datos ya los captura y los ve en la factura.
--   · `cliente_fiscal_recordar`: lo que se captura al facturar se guarda en la ficha SIN pisar otra razón social: si ya
--     hay un perfil con ese RFC se actualiza; si no, se agrega como uno más (predeterminado solo si es el primero).
--     Público en general / extranjero no se guardan.

CREATE OR REPLACE FUNCTION public.cliente_fiscal_guardar(p_customer uuid, p_perfil uuid, p_datos jsonb, p_predeterminado boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_c uuid := public._c360_cliente(p_customer); a text; v_err text; v jsonb; v_alias text; v_id uuid; v_primero boolean; f record;
begin
  if v_c is null then raise exception 'CLIENTE_INEXISTENTE'; end if;
  a := public._c360_exige(v_c, array['direccion', 'facturacion', 'dueno', 'vendedor']);
  v_err := public._fiscal_error(p_datos);
  if v_err is not null then raise exception 'FISCAL_INVALIDO: %', v_err using errcode = 'check_violation'; end if;
  v := public._fiscal_clean(p_datos);
  v_alias := coalesce(nullif(btrim(coalesce(p_datos ->> 'alias', '')), ''), left(v ->> 'razon_social', 80));
  if length(v_alias) > 80 then raise exception 'FISCAL_INVALIDO: alias demasiado largo' using errcode = 'check_violation'; end if;
  perform 1 from public.customers where id = v_c for update;
  v_primero := not exists (select 1 from public.customer_fiscal_profiles where customer_id = v_c and activo and id is distinct from p_perfil);
  if p_perfil is null then
    insert into public.customer_fiscal_profiles (customer_id, alias, rfc, razon_social, regimen, cp, uso_cfdi, email_facturacion, created_by, updated_by)
    values (v_c, v_alias, v ->> 'rfc', v ->> 'razon_social', v ->> 'regimen', v ->> 'cp', v ->> 'uso_cfdi', v ->> 'email_facturacion', auth.uid(), auth.uid()) returning id into v_id;
    perform public._c360_evento(v_c, 'fiscal_agregado', jsonb_build_object('perfil_id', v_id), a);
  else
    select * into f from public.customer_fiscal_profiles where id = p_perfil and customer_id = v_c for update;
    if not found then raise exception 'PERFIL_FISCAL_INEXISTENTE' using errcode = 'check_violation'; end if;
    if not f.activo then raise exception 'PERFIL_FISCAL_ARCHIVADO: un perfil archivado no se edita' using errcode = 'check_violation'; end if;
    update public.customer_fiscal_profiles set alias = v_alias, rfc = v ->> 'rfc', razon_social = v ->> 'razon_social', regimen = v ->> 'regimen', cp = v ->> 'cp', uso_cfdi = v ->> 'uso_cfdi',
           email_facturacion = v ->> 'email_facturacion', updated_at = now(), updated_by = auth.uid() where id = p_perfil;
    v_id := p_perfil;
    perform public._c360_evento(v_c, 'fiscal_actualizado', jsonb_build_object('perfil_id', v_id), a);
  end if;
  if coalesce(p_predeterminado, false) or v_primero then perform public._c360_fiscal_predeterminar(v_c, v_id); end if;
  perform public._c360_espejo_fiscal(v_c);
  return jsonb_build_object('id', v_id, 'customer_id', v_c);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cliente_fiscal_predeterminar(p_perfil uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f record; a text;
begin
  select * into f from public.customer_fiscal_profiles where id = p_perfil;
  if not found then raise exception 'PERFIL_FISCAL_INEXISTENTE' using errcode = 'check_violation'; end if;
  a := public._c360_exige(f.customer_id, array['direccion', 'facturacion', 'dueno', 'vendedor']);
  perform 1 from public.customers where id = f.customer_id for update;
  select * into f from public.customer_fiscal_profiles where id = p_perfil;
  if not f.activo then raise exception 'PERFIL_FISCAL_ARCHIVADO' using errcode = 'check_violation'; end if;
  if f.es_predeterminado then return jsonb_build_object('id', f.id, 'idempotente', true); end if;
  perform public._c360_fiscal_predeterminar(f.customer_id, f.id);
  perform public._c360_espejo_fiscal(f.customer_id);
  perform public._c360_evento(f.customer_id, 'fiscal_predeterminado', jsonb_build_object('perfil_id', f.id), a);
  return jsonb_build_object('id', f.id, 'idempotente', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cliente_fiscal_archivar(p_perfil uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f record; a text; v_nuevo uuid;
begin
  select * into f from public.customer_fiscal_profiles where id = p_perfil;
  if not found then raise exception 'PERFIL_FISCAL_INEXISTENTE' using errcode = 'check_violation'; end if;
  a := public._c360_exige(f.customer_id, array['direccion', 'facturacion', 'dueno', 'vendedor']);
  perform 1 from public.customers where id = f.customer_id for update;
  select * into f from public.customer_fiscal_profiles where id = p_perfil;
  if not f.activo then return jsonb_build_object('id', f.id, 'idempotente', true); end if;
  update public.customer_fiscal_profiles set activo = false, es_predeterminado = false, updated_at = now(), updated_by = auth.uid() where id = f.id;
  if f.es_predeterminado then
    select id into v_nuevo from public.customer_fiscal_profiles where customer_id = f.customer_id and activo order by created_at, id limit 1;
    if v_nuevo is not null then perform public._c360_fiscal_predeterminar(f.customer_id, v_nuevo); end if;
  end if;
  perform public._c360_espejo_fiscal(f.customer_id);
  perform public._c360_evento(f.customer_id, 'fiscal_archivado', jsonb_build_object('perfil_id', f.id, 'nuevo_predeterminado', v_nuevo), a);
  return jsonb_build_object('id', f.id, 'nuevo_predeterminado', v_nuevo, 'idempotente', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cliente_perfiles_fiscales(p_customer uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_c uuid := public._c360_cliente(p_customer); a text;
begin
  if v_c is null then raise exception 'CLIENTE_INEXISTENTE'; end if;
  a := public._c360_actor(v_c);
  if a is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object('customer_id', v_c, 'puede_editar', a in ('direccion', 'facturacion', 'dueno', 'vendedor', 'servicio'), 'perfiles', coalesce((select jsonb_agg(
    jsonb_build_object('id', f.id, 'alias', f.alias, 'rfc', f.rfc, 'razon_social', f.razon_social, 'regimen', f.regimen, 'cp', f.cp, 'uso_cfdi', f.uso_cfdi,
                                 'email_facturacion', f.email_facturacion, 'es_predeterminado', f.es_predeterminado, 'updated_at', f.updated_at)
    order by f.es_predeterminado desc, f.created_at) from public.customer_fiscal_profiles f where f.customer_id = v_c and f.activo), '[]'::jsonb));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cliente_360(p_customer uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_c uuid := public._c360_cliente(p_customer); a text; c record; p record; k record; v record; conv record; cart record; r jsonb; v_ids uuid[];
  completo boolean; comercial boolean; vend boolean;
begin
  if v_c is null then raise exception 'CLIENTE_INEXISTENTE' using errcode = 'check_violation'; end if;
  a := public._c360_actor(v_c);
  if a is null then raise exception 'NO_AUTORIZADO: no puedes ver este cliente' using errcode = 'insufficient_privilege'; end if;
  completo := a in ('direccion', 'servicio'); vend := a = 'vendedor'; comercial := completo or vend;
  select * into c from public.customers where id = v_c;
  select * into p from public.profiles where id = c.profile_id;
  -- CARTERA-CLIENTES · vendedor por cuenta (doctor con portal) o por cliente (sin cuenta).
  select k2.seller_profile_id, k2.asignado_at, coalesce(s.meta ->> 'name', s.full_name, s.email) as nombre, public._cc_vendedor_elegible(k2.seller_profile_id, false) as elegible
    into k from (select kc.seller_profile_id, kc.asignado_at from public.cc_cartera kc where kc.profile_id = c.profile_id
                 union all
                 select kk.seller_profile_id, kk.asignado_at from public.cc_cartera_clientes kk where kk.customer_id = v_c and c.profile_id is null) k2
    left join public.profiles s on s.id = k2.seller_profile_id limit 1;
  select array_agg(o.id) into v_ids from public.orders o where o.customer_id = v_c;

  r := jsonb_build_object('customer_id', v_c, 'rol', a, 'permisos', jsonb_build_object(
          'contacto', case a when 'direccion' then '["full_name","email","city","country"]'::jsonb when 'servicio' then '["full_name","email","city","country"]'::jsonb
                             when 'vendedor' then case when public._cc_vendedor_de_cliente(v_c) = auth.uid() then '["full_name","email","city","country"]'::jsonb else '["email","city","country"]'::jsonb end when 'dueno' then '["city","country"]'::jsonb else '[]'::jsonb end,
          'telefonos', a in ('direccion', 'vendedor', 'dueno', 'servicio'), 'domicilios', a in ('direccion', 'vendedor', 'dueno', 'servicio'),
          'fiscal', a in ('direccion', 'facturacion', 'dueno', 'vendedor', 'servicio'), 'notas', a in ('direccion', 'vendedor', 'servicio'), 'cartera', completo, 'estado', completo,
          'adoptar_alta', a in ('direccion', 'dueno', 'servicio')));

  -- RESUMEN / CONTACTO
  r := r || jsonb_build_object('resumen', jsonb_build_object(
          'nombre', c.full_name, 'cedula', coalesce(nullif(p.meta ->> 'cedula', ''), nullif(c.meta ->> 'cedula', '')), 'activo', c.active, 'creado_at', c.created_at, 'origen', c.source,
          'portal', jsonb_build_object('tiene', c.profile_id is not null, 'verificado', coalesce(p.verified, false), 'activo', coalesce(p.active, false), 'profile_id', case when completo then c.profile_id end),
          'vendedor', case when k.seller_profile_id is null then null else jsonb_build_object('id', case when comercial then k.seller_profile_id end, 'nombre', k.nombre, 'desde', k.asignado_at, 'elegible', k.elegible) end,
          'vendedor_historico', case when completo then c.seller_name end),
       'contacto', jsonb_build_object('email', c.email, 'ciudad', c.city, 'pais', c.country, 'email_portal', case when completo then p.email end,
          'telefonos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'numero', t.numero, 'etiqueta', t.etiqueta, 'es_principal', t.es_principal, 'origen', t.origen) order by t.es_principal desc, t.created_at)
                                 from public.customer_phones t where t.customer_id = v_c and t.activo), '[]'::jsonb),
          'alta', case when p.id is not null and p.meta ? 'shipping' then jsonb_build_object('telefono', p.meta -> 'shipping' ->> 'phone', 'ciudad', p.meta -> 'shipping' ->> 'city') end,
          'notas', case when comercial then coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'texto', n.texto, 'autor_rol', n.autor_rol, 'autor', coalesce(ap.meta ->> 'name', ap.full_name), 'at', n.created_at) order by n.created_at desc)
                                 from (select * from public.customer_notes where customer_id = v_c order by created_at desc limit 50) n left join public.profiles ap on ap.id = n.autor_profile_id), '[]'::jsonb) end,
          'nota_legada', case when comercial then nullif(c.meta ->> 'notes', '') end));

  -- DOMICILIOS (canónicos + alta legacy si no se ha adoptado)
  r := r || jsonb_build_object('domicilios', jsonb_build_object(
          'lista', coalesce((select jsonb_agg(to_jsonb(l) - 'doctor_id' - 'customer_id' order by l.is_default desc, l.created_at) from public.doctor_locations l
                             where l.active and (l.customer_id = v_c or (c.profile_id is not null and l.doctor_id = c.profile_id))), '[]'::jsonb),
          'archivados', (select count(*) from public.doctor_locations l where not l.active and (l.customer_id = v_c or (c.profile_id is not null and l.doctor_id = c.profile_id))),
          'alta', case when p.id is not null and jsonb_typeof(p.meta -> 'shipping') = 'object' then (p.meta -> 'shipping') - 'phone' end));

  -- FACTURACIÓN (vendedor: enmascarado; nadie más fuera de los roles)
  r := r || jsonb_build_object('facturacion', (public.cliente_perfiles_fiscales(v_c)) -> 'perfiles');

  -- PROFESIONAL / VERIFICACIÓN (solo Dirección; sin evidencia biométrica)
  if completo and p.id is not null then
    r := r || jsonb_build_object('profesional', jsonb_build_object('cedula', p.meta ->> 'cedula', 'organizacion', coalesce(p.organization, c.meta ->> 'organization'), 'especialidad', p.meta ->> 'specialty',
            'verificado', p.verified, 'verification', p.meta -> 'verification', 'sep', (p.meta -> 'verifyResult') - 'raw' - 'payload',
            'identidad', case when jsonb_typeof(p.meta -> 'identity') = 'object' then jsonb_build_object('status', p.meta -> 'identity' ->> 'status', 'live', p.meta -> 'identity' -> 'live', 'ineValid', p.meta -> 'identity' -> 'ineValid', 'faceMatch', p.meta -> 'identity' -> 'faceMatch', 'provider', p.meta -> 'identity' ->> 'provider', 'unavailable', p.meta -> 'identity' -> 'unavailable') end,
            'ultimo_acceso', (select to_jsonb(u) ->> 'last_sign_in_at' from auth.users u where u.id = p.id)));
  end if;

  -- COMERCIAL (CC-7: cartera canónica; atribución aparte; conversación y carrito)
  if comercial then
    select cv.id, cv.modo, cv.estado, cv.last_message_at, cv.handoff_origen, cv.ruteo_motivo, (select coalesce(s.meta ->> 'name', s.full_name) from public.profiles s where s.id = cv.seller_profile_id) as asesor
      into conv from public.cc_conversations cv where cv.profile_id = c.profile_id and c.profile_id is not null order by (cv.estado = 'abierta') desc, cv.last_message_at desc nulls last limit 1;
    select kk.id, kk.handoff_estado, (select count(*) from public.cc_cart_items i where i.cart_id = kk.id) as n_items into cart from public.cc_carts kk where kk.profile_id = c.profile_id and kk.estado = 'active' and c.profile_id is not null;
    r := r || jsonb_build_object('comercial', jsonb_build_object(
          'historial', case when completo then coalesce((select jsonb_agg(jsonb_build_object('anterior', (select coalesce(s.meta ->> 'name', s.full_name) from public.profiles s where s.id = h.seller_anterior),
                                   'nuevo', (select coalesce(s.meta ->> 'name', s.full_name) from public.profiles s where s.id = h.seller_nuevo), 'motivo', h.motivo, 'at', h.created_at) order by h.created_at desc)
                                   from (select hc.seller_anterior, hc.seller_nuevo, hc.motivo, hc.created_at from public.cc_cartera_historial hc where hc.profile_id = c.profile_id union all select hk.seller_anterior, hk.seller_nuevo, hk.motivo, hk.created_at from public.cc_cartera_clientes_historial hk where hk.customer_id = v_c) h), '[]'::jsonb) end,
          'atribucion', jsonb_build_object('origen', c.source,
              'referido', (select jsonb_build_object('vendedor', (select coalesce(s.meta ->> 'name', s.full_name) from public.profiles s where s.id = vi.seller_profile_id), 'primer_contacto', vi.first_touch, 'at', vi.first_touch_at)
                             from public.cc_visitors vi where vi.adopted_profile_id = c.profile_id and c.profile_id is not null order by vi.adopted_at desc limit 1),
              'prospecto', (select jsonb_build_object('fuente', pr.source, 'estado', pr.status, 'at', pr.created_at) from public.prospects pr where pr.customer_id = v_c order by pr.created_at desc limit 1)),
          'conversacion', case when conv.id is null then null else jsonb_build_object('id', conv.id, 'modo', conv.modo, 'estado', conv.estado, 'ultimo_mensaje_at', conv.last_message_at, 'origen', conv.handoff_origen, 'ruteo_motivo', conv.ruteo_motivo, 'asesor', conv.asesor) end,
          'carrito', case when cart.id is null then null else jsonb_build_object('id', cart.id, 'n_items', cart.n_items, 'handoff', cart.handoff_estado) end));
  end if;

  -- PEDIDOS (por customer_id) + PAGOS (verdad W2) + FACTURAS (verdad W3)
  r := r || jsonb_build_object('pedidos', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'folio', o.external_ref, 'fecha', o.created_at, 'estado', o.status, 'total', o.total,
              'estado_pago', m.estado_pago, 'cobrado', case when a <> 'vendedor' then m.cobrado_neto end, 'saldo', m.saldo, 'factura_solicitada', o.invoice_requested) order by o.created_at desc)
            from (select * from public.orders where customer_id = v_c order by created_at desc limit 100) o left join public.v_order_money m on m.order_id = o.id), '[]'::jsonb),
       'resumen_pedidos', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(o.total), 0), 'ultimo', max(o.created_at)) from public.orders o where o.customer_id = v_c and coalesce(o.status, '') not in ('cancelled', 'canceled', 'cancelado')));
  if a <> 'vendedor' then
    r := r || jsonb_build_object('pagos', coalesce((select jsonb_agg(jsonb_build_object('pedido', o.external_ref, 'fecha', e.value_date, 'direccion', e.direction, 'metodo', e.method, 'monto', e.amount, 'moneda', e.currency) order by e.created_at desc)
              from (select * from public.payment_entries where order_id = any (coalesce(v_ids, '{}')) order by created_at desc limit 100) e join public.orders o on o.id = e.order_id), '[]'::jsonb),
         'pagos_reportados', coalesce((select jsonb_agg(jsonb_build_object('pedido', o.external_ref, 'fecha', pc.declared_at, 'metodo', pc.method, 'monto', pc.amount_declared, 'estado', pc.status) order by pc.created_at desc)
              from (select * from public.payment_claims where order_id = any (coalesce(v_ids, '{}')) order by created_at desc limit 50) pc join public.orders o on o.id = pc.order_id), '[]'::jsonb));
  end if;
  r := r || jsonb_build_object('facturas', coalesce((select jsonb_agg(jsonb_build_object('pedido', o.external_ref, 'order_id', o.id, 'doc_id', f.id, 'tipo', f.kind, 'estado', f.status, 'uuid', f.uuid, 'serie', f.serie, 'folio', f.folio, 'total', f.total,
              'fecha', coalesce(f.provider_stamped_at, f.created_at), 'receptor_rfc', case when a <> 'vendedor' then f.receiver ->> 'rfc' end) order by f.created_at desc)
            from (select * from public.fiscal_documents where order_id = any (coalesce(v_ids, '{}')) order by created_at desc limit 100) f join public.orders o on o.id = f.order_id), '[]'::jsonb));

  -- ACTIVIDAD (eventos reales; sin valores personales ni telemetría de seguridad)
  if a in ('direccion', 'servicio', 'vendedor') then
    r := r || jsonb_build_object('actividad', coalesce((select jsonb_agg(s.x order by s.at desc) from (
        select e.created_at as at, jsonb_build_object('at', e.created_at, 'tipo', e.tipo, 'actor_rol', e.actor_rol, 'actor', coalesce(ap.meta ->> 'name', ap.full_name)) as x
          from public.customer_events e left join public.profiles ap on ap.id = e.actor_profile_id
         where e.customer_id = v_c and (a <> 'vendedor' or e.tipo not like 'fiscal%')
        union all
        select h.created_at, jsonb_build_object('at', h.created_at, 'tipo', 'cartera_' || case when h.seller_nuevo is null then 'retirada' when h.seller_anterior is null then 'asignada' else 'reasignada' end, 'actor_rol', 'direccion', 'actor', null)
          from (select hc.seller_anterior, hc.seller_nuevo, hc.motivo, hc.created_at from public.cc_cartera_historial hc where hc.profile_id = c.profile_id union all select hk.seller_anterior, hk.seller_nuevo, hk.motivo, hk.created_at from public.cc_cartera_clientes_historial hk where hk.customer_id = v_c) h where a <> 'vendedor'
        union all
        select o.created_at, jsonb_build_object('at', o.created_at, 'tipo', 'pedido_creado', 'actor_rol', null, 'actor', o.external_ref) from public.orders o where o.customer_id = v_c
        order by 1 desc limit 60) s), '[]'::jsonb));
  end if;
  return r;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.upsert_customer_fiscal(p_customer_id uuid, p_fiscal jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- C360-F3 · COMPATIBILIDAD: escribe el perfil fiscal PREDETERMINADO canónico (customer_fiscal_profiles; lo crea
-- si no hay). Autoridad: Dirección, facturación y el doctor dueño (pos ya NO edita fiscal).
declare v_err text; v_clean jsonb; v_def uuid;
begin
  if p_customer_id is null then raise exception 'CLIENTE_REQUERIDO'; end if;
  if not exists (select 1 from public.customers where id = p_customer_id) then raise exception 'CLIENTE_INEXISTENTE'; end if;
  if coalesce(public._c360_actor(p_customer_id), '') not in ('direccion', 'facturacion', 'dueno', 'vendedor', 'servicio') then
    raise exception 'NO_AUTORIZADO: no puedes editar los datos fiscales de este cliente';
  end if;
  v_err := public._fiscal_error(p_fiscal);
  if v_err is not null then raise exception 'FISCAL_INVALIDO: %', v_err; end if;
  v_clean := public._fiscal_clean(p_fiscal);
  select id into v_def from public.customer_fiscal_profiles where customer_id = p_customer_id and es_predeterminado and activo;
  perform public.cliente_fiscal_guardar(p_customer_id, v_def, v_clean, true);
  perform public._fiscal_audit('Perfil fiscal actualizado', 'customer:' || p_customer_id, v_clean);
  return jsonb_build_object('ok', true, 'customer_id', p_customer_id);
end $function$
;

create or replace function public.cliente_fiscal_recordar(p_customer uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_c uuid := public._c360_cliente(p_customer); v_rfc text; v_id uuid; r jsonb;
begin
  if v_c is null then raise exception 'CLIENTE_INEXISTENTE'; end if;
  perform public._c360_exige(v_c, array['direccion', 'facturacion', 'dueno', 'vendedor']);
  v_rfc := upper(btrim(coalesce(p_datos ->> 'rfc', '')));
  if v_rfc in ('XAXX010101000', 'XEXX010101000') then return jsonb_build_object('guardado', false, 'motivo', 'generico'); end if;
  select id into v_id from public.customer_fiscal_profiles where customer_id = v_c and activo and upper(rfc) = v_rfc order by es_predeterminado desc, created_at limit 1;
  r := public.cliente_fiscal_guardar(v_c, v_id, p_datos, null);
  return jsonb_build_object('guardado', true, 'id', r ->> 'id', 'nuevo', v_id is null);
end;
$function$;
revoke all on function public.cliente_fiscal_recordar(uuid, jsonb) from public, anon;
grant execute on function public.cliente_fiscal_recordar(uuid, jsonb) to authenticated;

-- MOSTRADOR SIN NOMBRE (15 dic 2026, POS-9LR53CO9 → S716389): en mostrador se cobró sin poner a la doctora y se volvió a
-- capturar con su nombre; el mismo dinero quedó dos veces. «Pasar el pago a otro pedido» exigía el mismo cliente y la
-- venta de mostrador no tiene. Ahora una venta de mostrador SIN cliente ni doctor también se puede ligar con un pedido
-- con nombre hecho a 3 días o menos (en los dos sentidos). Lo demás de la regla no cambia.
create or replace function public._mismo_cliente(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = public as
$$
  select exists (select 1 from public.orders x, public.orders y
                  where x.id = a and y.id = b
                    and ((x.customer_id is not null and x.customer_id = y.customer_id)
                         or (x.customer_id is null and y.customer_id is null and x.doctor_id is not null and x.doctor_id = y.doctor_id)
                         or (((x.customer_id is null and x.doctor_id is null) or (y.customer_id is null and y.doctor_id is null))
                             and abs(extract(epoch from x.created_at - y.created_at)) <= 3 * 86400)))
$$;
revoke all on function public._mismo_cliente(uuid, uuid) from public, anon, authenticated;
