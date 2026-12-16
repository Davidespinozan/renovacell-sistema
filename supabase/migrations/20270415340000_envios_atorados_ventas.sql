-- ============================================================================
-- 16 dic 2026 (Toño) · ENVÍOS ATORADOS en el Inicio de Ventas para darles seguimiento.
--   · Dirección y quien tiene «Jefe de ventas» (Roberto) ven todos; cada vendedor, solo los de sus clientes.
--   · Atorado = el rastreo automático anotó retraso o incidencia, o ya pasó la fecha estimada (día de Culiacán)
--     sin entregarse, o el pedido está empacado hace más de 2 días sin guía ni chofer (no cuenta «Recoge»).
-- Solo funciones; no toca tablas.
-- Rollback: drop function public.envios_atorados();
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
      select g.order_id, g.external_ref, g.shipping_meta, g.carrier, g.tracking_number,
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
      select o.id, o.external_ref, o.shipping_meta, null, null, 'sin_salir',
             'Empacado desde hace ' || (v_hoy - (o.created_at at time zone 'America/Mazatlan')::date) || ' días y aún no sale', o.created_at
        from vis o
       where o.status = 'packed' and coalesce(o.shipping_meta ->> 'method', '') <> 'recoge'
         and (o.created_at at time zone 'America/Mazatlan')::date < v_hoy - 2
         and not exists (select 1 from public.shipments s where s.order_id = o.id and coalesce(s.status, '') <> 'cancelled')
    )
    select jsonb_agg(jsonb_build_object(
             'order_id', a.order_id, 'folio', a.external_ref, 'tipo', a.tipo, 'motivo', a.motivo, 'desde', a.desde,
             'paqueteria', a.carrier, 'guia', a.tracking_number,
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
