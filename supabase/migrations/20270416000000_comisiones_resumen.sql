-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- COMISIONES DEL MES · lo calculado contra lo registrado (28 dic 2026, David: «sí hazlo»)
--
--   En producción hay 0 facturas de comisión subidas y 0 gastos de «Comisiones», mientras la comisión devengada de
--   diciembre va en ~$116,000. El camino para pagarlas existe desde el 30 nov (el vendedor sube su CFDI, Dirección lo
--   paga y queda el gasto solo), pero nadie sabía que faltaba: igual que pasaba con la renta.
--
--   Esta función NO cambia cómo se calcula la comisión: repite la MISMA regla de «Metas y comisiones» para poder
--   avisar desde Finanzas, y se verificó contra esa pantalla antes de publicarse.
--     · venta comisionable = pedido no cancelado ni borrador, levantado en el periodo (día del negocio de Mazatlán)
--       y con payment_status = 'paid' («es cobrado de lo vendido atribuido a los vendedores», 28 nov 2026).
--     · base = los PRODUCTOS del pedido (sin envío) · comisión propia = tasa del vendedor × su base.
--     · jefe de ventas (fila __jefe__:correo) = su tasa × la base de los demás que sí generan comisión.
--     · vendedor = seller_profile_id, o el correo que traiga el pedido; si salió sin vendedor, la corrección de
--       Dirección (pedido_atribucion_correcciones), igual que vendedorDe en la pantalla.
--     · registrado = facturas de comisión pagadas de ese mes + gastos de categoría Comisiones del periodo.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regproc('public.comisiones_resumen') is not null then raise exception 'COM-RESUMEN: ya aplicada'; end if;
  if to_regclass('public.sales_targets') is null then raise exception 'COM-RESUMEN: falta sales_targets'; end if;
end $pre$;

create function public.comisiones_resumen(p_desde date, p_hasta date) returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
declare v_jefe text; v_tasa_jefe numeric; v_def numeric; v_base_jefe numeric := 0; v_calc numeric; v_reg numeric; v_fact numeric;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'PERIODO_INVALIDO' using errcode = 'check_violation';
  end if;
  select nullif(split_part(t.seller, ':', 2), ''), t.commission_rate into v_jefe, v_tasa_jefe
    from public.sales_targets t where t.seller like '\_\_jefe\_\_:%' limit 1;
  select t.commission_rate into v_def from public.sales_targets t where t.seller = '__default__';

  return (
    with vend as (
      select p.id, p.email, coalesce(p.meta ->> 'name', p.full_name, p.email) nombre
        from public.profiles p
       where public._es_vendedor_rol(p.role_id, p.meta) and p.active and not p.interna
    ), ped as (
      select coalesce(
               (select v.email from vend v where v.id = (o.shipping_meta ->> 'seller_profile_id')::uuid),
               nullif(o.shipping_meta ->> 'seller', ''),
               -- salió sin vendedor: la corrección de Dirección (nunca reemplaza uno que sí lo traía)
               case when (o.shipping_meta ->> 'seller_profile_id') is null and nullif(o.shipping_meta ->> 'seller', '') is null
                    then (select v.email from public.pedido_atribucion_correcciones c join vend v on v.id = c.seller_profile_id where c.order_id = o.id)
               end) email,
             (select coalesce(sum(oi.unit_price * oi.qty), 0) from public.order_items oi where oi.order_id = o.id) base
        from public.orders o
       where coalesce(o.status, '') not in ('cancelled', 'draft')
         and o.payment_status = 'paid'
         and (o.created_at at time zone 'America/Mazatlan')::date between p_desde and p_hasta
    ), por_vend as (
      select p.email,
             coalesce((select t.commission_rate from public.sales_targets t where lower(t.seller) = lower(p.email)), v_def) tasa,
             count(*) pedidos, sum(p.base) base
        from ped p where p.email is not null group by p.email
    ), con_jefe as (
      select v.email, v.nombre, coalesce(pv.tasa, v_def) tasa, coalesce(pv.pedidos, 0) pedidos, coalesce(pv.base, 0) base,
             round(coalesce(pv.base, 0) * coalesce(pv.tasa, v_def), 2) propia,
             case when v_jefe is not null and lower(v.email) = lower(v_jefe) and coalesce(v_tasa_jefe, 0) > 0
                  then round(coalesce((select sum(x.base) from por_vend x where lower(x.email) <> lower(v_jefe) and coalesce(x.tasa, 0) > 0), 0) * v_tasa_jefe, 2)
                  else 0 end jefe
        from vend v left join por_vend pv on lower(pv.email) = lower(v.email)
    )
    select jsonb_build_object(
      'vendedores', coalesce(jsonb_agg(jsonb_build_object(
          'email', c.email, 'nombre', c.nombre, 'tasa', c.tasa, 'pedidos', c.pedidos, 'base', round(c.base, 2),
          'propia', c.propia, 'jefe', c.jefe, 'calculada', round(c.propia + c.jefe, 2))
        order by (c.propia + c.jefe) desc, c.nombre) filter (where c.propia + c.jefe > 0 or c.pedidos > 0), '[]'::jsonb),
      'calculada', coalesce(round(sum(c.propia + c.jefe), 2), 0),
      'facturas_pagadas', coalesce((select round(sum(f.total), 2) from public.comision_facturas f
                                     where f.estado = 'pagada' and f.mes between date_trunc('month', p_desde)::date and p_hasta), 0),
      'facturas', coalesce((select count(*) from public.comision_facturas f
                             where f.mes between date_trunc('month', p_desde)::date and p_hasta), 0),
      'registrado', coalesce((select round(sum(e.monto), 2) from public.expenses e
                               where e.categoria = 'Comisiones' and e.cancelado_at is null and e.fecha between p_desde and p_hasta), 0),
      'jefe', case when v_jefe is null then null else jsonb_build_object('email', v_jefe, 'tasa', v_tasa_jefe) end)
      from con_jefe c
  );
end;
$$;

alter function public.comisiones_resumen(date, date) owner to postgres;
revoke all on function public.comisiones_resumen(date, date) from public, anon;
grant execute on function public.comisiones_resumen(date, date) to authenticated;
comment on function public.comisiones_resumen(date, date) is 'Comisión calculada del periodo (misma regla que Metas y comisiones) contra lo registrado como gasto. Solo lectura.';
