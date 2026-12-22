-- TOÑO, 21 dic 2026 (S755848 y S182512).
-- 1) GUÍA DE REGRESO DEL CAMBIO: «solicitamos la devolución pero a Alberto no le apareció para ingresar la guía de retorno».
--    El cambio solo decía quién paga la guía de regreso; no había dónde capturarla. Ahora Almacén, Ventas o Dirección
--    la anotan en el cambio (paquetería + número) y se ve en Devoluciones y en la historia del cambio.
-- 2) FECHA DEL REENVÍO: cambio_crear devuelve también el id del reenvío, para agendar su salida al registrarlo
--    («la doctora lo ocupa el 4 de enero»).
-- 3) DOMICILIO EN RUTA: un pedido local con el chofer cuyo cliente cambió el domicilio (S182512) ya no se podía corregir
--    («ya salió»). entrega_domicilio_en_ruta cambia el domicilio de una entrega LOCAL por chofer aún no entregada.

alter table public.order_cambios
  add column if not exists regreso_paqueteria text,
  add column if not exists regreso_guia text,
  add column if not exists regreso_guia_at timestamptz,
  add column if not exists regreso_guia_por uuid;

create or replace function public.cambio_guia_regreso(p_cambio uuid, p_paqueteria text, p_guia text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rol text := public.auth_role(); c record; v_paq text := nullif(btrim(left(coalesce(p_paqueteria, ''), 60)), '');
  v_guia text := nullif(regexp_replace(btrim(left(coalesce(p_guia, ''), 80)), '\s+', '', 'g'), '');
begin
  if v_rol not in ('admin', 'warehouse', 'pos') then raise exception 'NO_AUTORIZADO: solo Almacén, Ventas o Dirección anotan la guía de regreso' using errcode = 'insufficient_privilege'; end if;
  select oc.*, o.external_ref folio into c from public.order_cambios oc join public.orders o on o.id = oc.order_id where oc.id = p_cambio for update of oc;
  if not found then raise exception 'CAMBIO_INEXISTENTE: no se encontró el cambio' using errcode = 'check_violation'; end if;
  if c.regreso_paga = 'sin_regreso' then raise exception 'SIN_REGRESO: en este cambio el producto no regresa' using errcode = 'check_violation'; end if;
  if v_guia is null or length(v_guia) < 4 then raise exception 'GUIA_REQUERIDA: escribe el número de guía de regreso' using errcode = 'check_violation'; end if;
  if v_paq is null then raise exception 'PAQUETERIA_REQUERIDA: elige la paquetería de la guía de regreso' using errcode = 'check_violation'; end if;
  update public.order_cambios set regreso_paqueteria = v_paq, regreso_guia = v_guia, regreso_guia_at = now(), regreso_guia_por = auth.uid() where id = p_cambio;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
  values (auth.uid(), 'Guía de regreso del cambio', 'order', c.order_id::text,
          jsonb_build_object('folio', c.folio, 'cambio', p_cambio, 'paqueteria', v_paq, 'guia', v_guia, 'antes', c.regreso_guia));
  return jsonb_build_object('ok', true, 'paqueteria', v_paq, 'guia', v_guia);
end $$;
revoke all on function public.cambio_guia_regreso(uuid, text, text) from public, anon;
grant execute on function public.cambio_guia_regreso(uuid, text, text) to authenticated;

create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;
select pg_temp._parchar('public.cambio_crear(uuid,uuid,jsonb,text,text,numeric,boolean,uuid,text)'::regprocedure,
  $a$'cambio_id', p_op_id, 'folio', v_ref,$a$, $n$'cambio_id', p_op_id, 'folio', v_ref, 'reenvio_id', v_c1,$n$);
select pg_temp._parchar('public.cambio_crear(uuid,uuid,jsonb,text,text,numeric,boolean,uuid,text)'::regprocedure,
  $a$jsonb_build_object('cambio_id', c.id, 'folio', r.external_ref, 'status', 'already_applied')$a$,
  $n$jsonb_build_object('cambio_id', c.id, 'folio', r.external_ref, 'reenvio_id', c.reenvio_id, 'status', 'already_applied')$n$);
drop function pg_temp._parchar(regprocedure, text, text);

create or replace function public.entrega_domicilio_en_ruta(p_order uuid, p_address jsonb, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rol text := public.auth_role(); o record; e jsonb; v_snap jsonb; v_dir jsonb; v_cp text;
  v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 200)), '');
begin
  if v_rol not in ('admin', 'warehouse') then raise exception 'NO_AUTORIZADO: solo Dirección o Almacén cambian el domicilio de una entrega en ruta' using errcode = 'insufficient_privilege'; end if;
  if v_motivo is null or length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué cambia el domicilio' using errcode = 'check_violation'; end if;
  select id, status, external_ref, shipping_meta into o from public.orders where id = p_order for update;
  if not found then raise exception 'PEDIDO_INEXISTENTE: ese pedido no existe' using errcode = 'check_violation'; end if;
  if o.status in ('cancelled', 'delivered', 'fulfilled') then raise exception 'PEDIDO_CERRADO: el pedido ya está % y no se cambia', o.status using errcode = 'check_violation'; end if;
  e := o.shipping_meta -> 'entrega';
  if coalesce(e ->> 'tipo', '') <> 'local' or coalesce(e ->> 'paqueteria', '') <> 'chofer' then
    raise exception 'DOMICILIO_NO_APLICA: solo se cambia así una entrega local con el chofer; para paquetería usa «Cambiar entrega u horario»' using errcode = 'check_violation';
  end if;
  v_snap := public._cc_chk_direccion_snapshot(p_address);
  v_dir := v_snap -> 'address';
  v_cp := v_dir ->> 'cp';
  if v_dir is null or v_cp is null then raise exception 'ENTREGA_SIN_DIRECCION: el domicilio necesita calle y código postal de 5 dígitos' using errcode = 'check_violation'; end if;
  if not coalesce(public._entrega_es_local(v_cp), false) then
    raise exception 'DOMICILIO_NO_LOCAL: ese código postal no es de entrega local; para mandarlo por paquetería hay que cambiar la entrega' using errcode = 'check_violation';
  end if;
  -- se conserva quién recibe y su teléfono si el domicilio nuevo no los trae
  v_dir := jsonb_strip_nulls(jsonb_build_object('contact', coalesce(nullif(btrim(p_address ->> 'contact'), ''), nullif(btrim(p_address ->> 'contacto'), ''), o.shipping_meta -> 'address' ->> 'contact'),
                                                 'phone', o.shipping_meta -> 'address' ->> 'phone')) || v_dir;
  update public.orders set shipping_meta = jsonb_set(jsonb_set(shipping_meta, '{address}', v_dir), '{entrega,cp}', to_jsonb(v_cp))
   where id = p_order;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
  values (auth.uid(), 'Domicilio de entrega cambiado en ruta', 'order', p_order::text,
          jsonb_build_object('folio', o.external_ref, 'antes', o.shipping_meta -> 'address', 'ahora', v_dir, 'motivo', v_motivo));
  return jsonb_build_object('ok', true, 'address', v_dir);
end $$;
revoke all on function public.entrega_domicilio_en_ruta(uuid, jsonb, text) from public, anon;
grant execute on function public.entrega_domicilio_en_ruta(uuid, jsonb, text) to authenticated;
