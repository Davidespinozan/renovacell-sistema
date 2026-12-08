-- RASTREO COMO EL DE ALBERTO (8 dic 2026, David: «sí dale»). Tres cosas sobre el rastreo automático:
--  1) Estado «en_sucursal»: listo para que el cliente lo recoja en la paquetería (Estafeta «Disponible en oficina», DHL
--     «ready for collection»). Aviso al vendedor para que le diga al cliente.
--  2) RETRASO: el cron lo calcula en cada vuelta (después de las 3:30 pm del día prometido sin salir a reparto, o un día
--     sin movimiento) y lo anota con rastreo_retraso(); al aparecer, aviso al vendedor (uno por guía por día).
--  3) La incidencia ya avisaba (20270409010000); aquí el mismo trigger avisa también «en sucursal».
-- Sin vendedor en el pedido, los avisos van a Almacén. Un aviso nunca tumba el rastreo.
-- Rollback: restaurar ck_strk_estado sin 'en_sucursal' (tras pasar esas filas a 'en_transito'), drop columns retraso/retraso_at,
--   drop function rastreo_retraso, y volver a aplicar registrar_rastreo de 20261201120000 y _aviso_incidencia_paqueteria de 20270409010000.

alter table public.shipment_tracking drop constraint ck_strk_estado;
alter table public.shipment_tracking add constraint ck_strk_estado
  check (estado in ('sin_eventos', 'recolectado', 'en_transito', 'en_reparto', 'en_sucursal', 'entregado', 'incidencia'));
alter table public.shipment_tracking add column if not exists retraso text constraint ck_strk_retraso check (retraso is null or length(retraso) <= 200);
alter table public.shipment_tracking add column if not exists retraso_at timestamptz;

create or replace function public.registrar_rastreo(
  p_shipment uuid, p_provider text, p_estado text, p_descripcion text default null, p_firmado_por text default null,
  p_entregado_at timestamptz default null, p_eventos jsonb default '[]'::jsonb, p_error text default null
) returns jsonb
  language plpgsql security definer set search_path = public as
$$
-- PAQ-A · Guarda lo que reportó la paquetería. Solo el servicio. No toca shipments ni orders.
-- Un error de consulta (p_error) NO borra lo ya conocido: solo anota el error y la hora del intento.
-- "entregado" es terminal: una consulta posterior no lo degrada.
declare v_prev public.shipment_tracking; e jsonb; v_at timestamptz; v_n int := 0; v_ult timestamptz;
begin
  if not public._cc_es_service() then raise exception 'NO_AUTORIZADO: el rastreo lo registra el servicio' using errcode = 'insufficient_privilege'; end if;
  if p_shipment is null or not exists (select 1 from public.shipments where id = p_shipment) then raise exception 'ENVIO_INEXISTENTE'; end if;
  if coalesce(btrim(p_provider), '') = '' then raise exception 'PROVEEDOR_REQUERIDO'; end if;
  select * into v_prev from public.shipment_tracking where shipment_id = p_shipment for update;

  if p_error is not null then
    insert into public.shipment_tracking (shipment_id, provider, estado, synced_at, error)
    values (p_shipment, btrim(p_provider), 'sin_eventos', now(), left(p_error, 300))
    on conflict (shipment_id) do update set synced_at = now(), error = left(p_error, 300);
    return jsonb_build_object('status', 'error_anotado');
  end if;

  if p_estado is null or p_estado not in ('sin_eventos', 'recolectado', 'en_transito', 'en_reparto', 'en_sucursal', 'entregado', 'incidencia') then
    raise exception 'ESTADO_INVALIDO: %', coalesce(p_estado, '(nulo)');
  end if;
  if p_eventos is not null and jsonb_typeof(p_eventos) <> 'array' then raise exception 'EVENTOS_INVALIDOS'; end if;
  if jsonb_array_length(coalesce(p_eventos, '[]'::jsonb)) > 200 then raise exception 'EVENTOS_INVALIDOS: demasiados eventos'; end if;

  for e in select * from jsonb_array_elements(coalesce(p_eventos, '[]'::jsonb)) loop
    begin v_at := (e ->> 'at')::timestamptz; exception when others then v_at := null; end;
    continue when v_at is null;
    insert into public.shipment_tracking_events (shipment_id, ocurrido_at, codigo, descripcion, lugar)
    values (p_shipment, v_at, left(coalesce(e ->> 'code', ''), 20), left(coalesce(e ->> 'description', ''), 300), nullif(left(coalesce(e ->> 'location', ''), 160), ''))
    on conflict on constraint uq_stre_evento do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  select max(ocurrido_at) into v_ult from public.shipment_tracking_events where shipment_id = p_shipment;

  if v_prev.estado = 'entregado' and p_estado <> 'entregado' then
    update public.shipment_tracking set synced_at = now(), error = null, ultimo_evento_at = v_ult where shipment_id = p_shipment;
    return jsonb_build_object('status', 'sin_cambio', 'estado', 'entregado', 'eventos_nuevos', v_n);
  end if;

  insert into public.shipment_tracking (shipment_id, provider, estado, descripcion, firmado_por, entregado_at, ultimo_evento_at, synced_at, error)
  values (p_shipment, btrim(p_provider), p_estado, left(p_descripcion, 300), nullif(left(btrim(coalesce(p_firmado_por, '')), 120), ''),
          case when p_estado = 'entregado' then coalesce(p_entregado_at, v_ult, now()) end, v_ult, now(), null)
  on conflict (shipment_id) do update
     set provider = excluded.provider, estado = excluded.estado, descripcion = excluded.descripcion,
         firmado_por = coalesce(excluded.firmado_por, public.shipment_tracking.firmado_por),
         entregado_at = case when excluded.estado = 'entregado' then coalesce(public.shipment_tracking.entregado_at, excluded.entregado_at) end,
         ultimo_evento_at = excluded.ultimo_evento_at, synced_at = now(), error = null,
         retraso = case when excluded.estado in ('entregado', 'incidencia', 'en_sucursal') then null else public.shipment_tracking.retraso end;
  return jsonb_build_object('status', 'registrado', 'estado', p_estado, 'eventos_nuevos', v_n,
                            'cambio', v_prev.estado is distinct from p_estado);
end;
$$;
alter function public.registrar_rastreo(uuid, text, text, text, text, timestamptz, jsonb, text) owner to postgres;
comment on function public.registrar_rastreo(uuid, text, text, text, text, timestamptz, jsonb, text) is 'PAQ-A · Única vía de escritura del rastreo de paquetería. Solo el servicio. No toca shipments ni orders.';
revoke all on function public.registrar_rastreo(uuid, text, text, text, text, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.registrar_rastreo(uuid, text, text, text, text, timestamptz, jsonb, text) to service_role;

-- Aviso común a vendedor (o Almacén si el pedido no tiene vendedor).
create or replace function public._aviso_envio_vendedor(p_shipment uuid, p_kind text, p_texto text, p_event_key text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_order public.orders; v_carrier text; v_seller uuid; v_cliente text;
begin
  select o.* into v_order from public.shipments s join public.orders o on o.id = s.order_id where s.id = p_shipment;
  if not found then return; end if;
  select coalesce(nullif(btrim(s.carrier), ''), initcap(s.provider), 'Paquetería') into v_carrier from public.shipments s where s.id = p_shipment;
  v_seller := nullif(v_order.shipping_meta ->> 'seller_profile_id', '')::uuid;
  select c.full_name into v_cliente from public.customers c where c.id = v_order.customer_id;
  perform public._cc_notificar(p_kind, null,
    case when v_seller is not null then array[v_seller] end,
    case when v_seller is null then array['warehouse'] end,
    format(p_texto, v_carrier, coalesce(v_order.external_ref, 'un pedido') || coalesce(' · ' || nullif(btrim(v_cliente), ''), '')),
    null, p_event_key);
exception when others then
  raise warning 'aviso de envío no emitido: %', sqlerrm;
end;
$$;
revoke all on function public._aviso_envio_vendedor(uuid, text, text, text) from public, anon, authenticated;

create or replace function public._aviso_incidencia_paqueteria() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.estado = 'incidencia' then
    if tg_op = 'UPDATE' and old.estado = 'incidencia' and old.descripcion is not distinct from new.descripcion then return new; end if;
    perform public._aviso_envio_vendedor(new.shipment_id, 'envio_incidencia',
      '⚠️ %s reporta un problema con %s: ' || replace(coalesce(nullif(btrim(new.descripcion), ''), 'incidencia'), '%', '%%'),
      'envio_incidencia:' || new.shipment_id::text || ':' || md5(coalesce(new.descripcion, '')));
  elsif new.estado = 'en_sucursal' and (tg_op = 'INSERT' or old.estado is distinct from 'en_sucursal') then
    perform public._aviso_envio_vendedor(new.shipment_id, 'envio_sucursal',
      '📦 %s: %s ya está en sucursal, listo para que el cliente lo recoja',
      'envio_sucursal:' || new.shipment_id::text);
  end if;
  return new;
exception when others then
  raise warning 'aviso de paquetería no emitido: %', sqlerrm;
  return new;
end;
$$;

-- El cron anota (o quita) el retraso. Al aparecer o cambiar de motivo: aviso, uno por guía por día.
create or replace function public.rastreo_retraso(p_shipment uuid, p_motivo text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_prev text; v_motivo text := nullif(left(btrim(coalesce(p_motivo, '')), 200), '');
begin
  if not public._cc_es_service() then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select retraso into v_prev from public.shipment_tracking where shipment_id = p_shipment for update;
  if not found then return; end if;
  update public.shipment_tracking
     set retraso = v_motivo, retraso_at = case when v_motivo is null then null when v_prev is null then now() else retraso_at end
   where shipment_id = p_shipment;
  if v_motivo is not null and v_motivo is distinct from v_prev then
    perform public._aviso_envio_vendedor(p_shipment, 'envio_retraso', '⏰ %s: %s va con retraso — ' || replace(v_motivo, '%', '%%'),
      'envio_retraso:' || p_shipment::text || ':' || ((now() at time zone 'America/Mazatlan')::date)::text);
  end if;
end;
$$;
revoke all on function public.rastreo_retraso(uuid, text) from public, anon, authenticated;
grant execute on function public.rastreo_retraso(uuid, text) to service_role;
