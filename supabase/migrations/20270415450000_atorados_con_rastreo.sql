-- ============================================================================
-- 16 dic 2026 (Toño: «que vean el status de paquetería ahí mismo, ahorita los manda a la página de paquetería»).
-- envios_atorados() ahora trae el rastreo guardado de cada guía (estado, última novedad e historial). Solo funciones.
-- Rollback: volver a aplicar envios_atorados de 20270415340000.
-- ============================================================================
create or replace function public.envios_atorados()
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare
  v_rol text := coalesce(public.auth_role(), '');
  v_todos boolean;
  v_hoy date := (now() at time zone 'America/Mazatlan')::date;
begin
  if v_rol not in ('admin', 'billing', 'pos') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  v_todos := v_rol in ('admin', 'billing') or public.has_cap('jefe_ventas');
  return coalesce((
    with vis as (
      select o.* from public.orders o
       where o.status in ('packed', 'shipped')
         and (v_todos or public._sec_c1_pos_ve_pedido(o.id))
    ), guias as (
      select o.id as order_id, o.external_ref, o.shipping_meta, s.id as shipment_id, s.carrier, s.tracking_number,
             s.estimated_delivery_at, s.created_at as hecho_at, t.estado, t.descripcion, t.retraso, t.retraso_at
        from vis o
        join public.shipments s on s.order_id = o.id and coalesce(s.status, '') not in ('delivered', 'cancelled')
        left join public.shipment_tracking t on t.shipment_id = s.id
       where o.status = 'shipped' and coalesce(t.estado, '') <> 'entregado'
    ), atorados as (
      select g.order_id, g.shipment_id, g.external_ref, g.shipping_meta, g.carrier, g.tracking_number,
             case when g.estado = 'incidencia' then 'incidencia'
                  when g.retraso is not null then 'retraso'
                  else 'vencido' end as tipo,
             case when g.estado = 'incidencia' then coalesce(nullif(g.descripcion, ''), 'La paquetería reporta un problema')
                  when g.retraso is not null then g.retraso
                  else 'Ya pasó su fecha estimada (' || to_char((g.estimated_delivery_at at time zone 'America/Mazatlan')::date, 'DD/MM') || ') y no se ha entregado' end as motivo,
             coalesce(g.retraso_at, g.estimated_delivery_at, g.hecho_at) as desde
        from guias g
       where g.estado = 'incidencia' or g.retraso is not null
          or (g.estimated_delivery_at is not null and (g.estimated_delivery_at at time zone 'America/Mazatlan')::date < v_hoy
              and coalesce(g.estado, '') not in ('en_sucursal'))
      union all
      select o.id, null::uuid, o.external_ref, o.shipping_meta, null, null, 'sin_salir',
             'Empacado desde hace ' || (v_hoy - (o.created_at at time zone 'America/Mazatlan')::date) || ' días y aún no sale', o.created_at
        from vis o
       where o.status = 'packed' and coalesce(o.shipping_meta ->> 'method', '') <> 'recoge'
         and (o.created_at at time zone 'America/Mazatlan')::date < v_hoy - 2
         and not exists (select 1 from public.shipments s where s.order_id = o.id and coalesce(s.status, '') <> 'cancelled')
    )
    select jsonb_agg(jsonb_build_object(
             'order_id', a.order_id, 'folio', a.external_ref, 'tipo', a.tipo, 'motivo', a.motivo, 'desde', a.desde,
             'paqueteria', a.carrier, 'guia', a.tracking_number,
             -- 16 dic 2026 (Toño: «que vean el status de paquetería ahí mismo»): el rastreo guardado, con su historial.
             'seguimiento', case when a.shipment_id is null then null else jsonb_build_object(
                'rastreo', (select to_jsonb(t) from public.shipment_tracking t where t.shipment_id = a.shipment_id),
                'eventos', (select coalesce(jsonb_agg(jsonb_build_object('ocurrido_at', ev.ocurrido_at, 'codigo', ev.codigo, 'descripcion', ev.descripcion, 'lugar', ev.lugar) order by ev.ocurrido_at desc), '[]'::jsonb)
                              from (select * from public.shipment_tracking_events e where e.shipment_id = a.shipment_id order by e.ocurrido_at desc limit 25) ev)) end,
             'cliente', a.shipping_meta -> 'customer' ->> 'name',
             'telefono', coalesce(a.shipping_meta -> 'address' ->> 'phone', a.shipping_meta -> 'customer' ->> 'phone'),
             'vendedor', coalesce((select p.full_name from public.profiles p where p.id::text = a.shipping_meta ->> 'seller_profile_id'),
                                  (select p.full_name from public.profiles p where p.email = coalesce(a.shipping_meta ->> 'seller', public.order_vendor_email(a.order_id)) limit 1)))
           order by a.desde)
      from atorados a
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.envios_atorados() from public, anon;
grant execute on function public.envios_atorados() to authenticated;
