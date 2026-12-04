-- ENTREGA SIN UBICACIÓN, VISIBLE (4 dic 2026, David: «¿a quién le sale el motivo?» → solo en «Choferes en ruta», y solo
-- las de hoy). Ahora, cuando un chofer entrega sin ubicación:
--   · le llega un aviso a la campana a Almacén/Empaque y Dirección (abre «Choferes en ruta»);
--   · queda en el historial del pedido (bitácora con el folio), con el motivo.
-- Una vez por entrega (si reintenta con otro motivo, el aviso no se repite). Solo funciones.

create or replace function public.entrega_sin_ubicacion(p_shipment uuid, p_motivo text)
returns text language plpgsql security definer set search_path to 'public' as $function$
declare v_folio text; v_chofer text; v_motivo text := left(btrim(coalesce(p_motivo, '')), 300);
begin
  if public.auth_role() <> 'driver' then raise exception 'NO_AUTORIZADO: solo el chofer' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.shipments s where s.id = p_shipment and s.driver_id = auth.uid()) then
    raise exception 'NO_AUTORIZADO: esa entrega no es tuya' using errcode = 'insufficient_privilege'; end if;
  if length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO: escribe por qué no hay ubicación' using errcode = 'check_violation'; end if;
  insert into public.entregas_sin_ubicacion (shipment_id, driver_id, motivo) values (p_shipment, auth.uid(), v_motivo)
  on conflict (shipment_id) do update set motivo = excluded.motivo, at = now();

  begin
    select o.external_ref into v_folio from public.shipments s join public.orders o on o.id = s.order_id where s.id = p_shipment;
    select coalesce(nullif(btrim(p.full_name), ''), 'El chofer') into v_chofer from public.profiles p where p.id = auth.uid();
    perform public.log_audit('Entregó sin ubicación', coalesce(v_folio, p_shipment::text), 'Motivo: ' || v_motivo, coalesce(v_chofer, 'Chofer'));
    perform public._cc_notificar('entrega_sin_ubicacion', null, null, array['admin', 'warehouse', 'packing'],
      coalesce(v_chofer, 'El chofer') || ' entregó ' || coalesce(v_folio, 'un pedido') || ' sin ubicación. Motivo: «' || left(v_motivo, 120) || '»',
      'mapa_choferes', 'sin_ubicacion:' || p_shipment::text);
  exception when others then
    raise warning 'SIN-UBICACION: aviso no enviado (%)', sqlerrm;   -- el aviso nunca impide entregar
  end;
  return 'ok';
end;
$function$;
revoke all on function public.entrega_sin_ubicacion(uuid, text) from public, anon;
grant execute on function public.entrega_sin_ubicacion(uuid, text) to authenticated;

-- El motivo también en el seguimiento de la venta (detalle de Ventas y Mis ventas).
CREATE OR REPLACE FUNCTION public._ventas_equipo_seguimiento(p_order uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with est as (
    select payload ->> 'status' st, min(created_at) at
      from public.audit_logs
     where resource_type = 'orders' and resource_id = p_order::text and payload ->> 'status' in ('packed', 'shipped', 'delivered')
     group by 1),
  env as (
    select s.* from public.shipments s where s.order_id = p_order order by s.created_at desc limit 1)
  select jsonb_build_object(
    'empacado_at', (select at from est where st = 'packed'),
    'salio_at', coalesce((select dispatched_at from env), (select at from est where st = 'shipped')),
    'entregado_at', coalesce((select delivered_at from env), (select at from est where st = 'delivered')),
    'despacho_por', (select dispatched_by from env),
    'chofer', (select coalesce(p.meta ->> 'name', p.full_name, p.email) from env join public.profiles p on p.id = env.driver_id),
    'carga_recibida_at', (select load_confirmed_at from env),
    'recibio', (select received_by from env),
    'con_foto', coalesce((select proof_image_url is not null from env), false),
    'guia', (select tracking_number from env),
    'paqueteria', (select coalesce(carrier, provider) from env),
    'incidente', (select incident from env),
    -- 4 dic 2026 · el chofer entregó sin ubicación: el motivo se ve en el seguimiento de la venta
    'sin_ubicacion', (select e.motivo from env join public.entregas_sin_ubicacion e on e.shipment_id = env.id));
$function$;
