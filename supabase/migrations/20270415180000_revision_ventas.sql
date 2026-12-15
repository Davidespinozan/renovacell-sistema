-- REVISIÓN ECONÓMICA PARA VENTAS (15 dic 2026, dueño: «que ventas también tenga revisión económica para que ellos
-- puedan resolverlo»). El vendedor ve SOLO los casos de sus pedidos (_venta_puede_cobrar, la misma regla con la que ya
-- cobra) y resuelve los recapturados con «pasar_pago_a_pedido» (que ya lo permitía con esa regla). Autorizar, pagar y
-- anular reembolsos sigue siendo de Dirección/Facturación (sus funciones no cambian).
-- Además: mostrador sin nombre ↔ pedido con nombre solo si además es el MISMO total (sin eso salían ventas de mostrador
-- ajenas como candidatas en casos de otros clientes).
CREATE OR REPLACE FUNCTION public.revision_economica(p_incluir_resueltos boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_casos jsonb;
begin
  if not (public.auth_role() = any (array['admin', 'billing', 'pos'])) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación y Ventas consultan la revisión económica' using errcode = 'insufficient_privilege';
  end if;

  with base as (
    select o.id, o.external_ref, o.status, o.total, o.doctor_id, o.customer_id, o.stripe_payment_id, o.created_at,
           m.cobrado_neto, m.reembolso_pendiente, m.saldo, m.estado_pago,
           x.created_at as cancelado_at, x.reason as motivo_cancelacion, x.money_signal, x.refund_review, x.actor_role as cancelado_por_rol,
           exists (select 1 from public.payment_claims c where c.order_id = o.id and c.status = 'reportado') as declaracion_abierta,
           exists (select 1 from public.payment_claims c where c.order_id = o.id) as tiene_declaraciones
      from public.orders o
      join public.v_order_money m on m.order_id = o.id
      left join public.order_cancellations x on x.order_id = o.id
     where (o.status = 'cancelled' or m.reembolso_pendiente > 0 or x.refund_review = 'pendiente_revision')
       and (public.auth_role() <> 'pos' or public._venta_puede_cobrar(o.id))   -- Ventas: solo sus pedidos
  ), clasif as (
    select b.*,
           (b.status = 'cancelled' and b.declaracion_abierta)                                           as i_declaracion,
           (b.status = 'cancelled' and b.cobrado_neto - b.reembolso_pendiente > 0)                       as i_dinero,
           (b.reembolso_pendiente > 0)                                                                    as i_reembolso,
           (b.refund_review = 'pendiente_revision')                                                       as marcada
      from base b
  ), eval as (
    select c.*,
           -- Evidencia verificable de resolución (solo para cancelaciones marcadas sin incidencias activas).
           (not c.declaracion_abierta and c.cobrado_neto <= 0 and c.reembolso_pendiente <= 0
            and not (c.money_signal = 'stripe' and c.cobrado_neto <= 0 and c.stripe_payment_id is not null and
                     not exists (select 1 from public.payment_entries e where e.order_id = c.id))) as evidencia_resolucion
      from clasif c
  ), final as (
    select e.*,
           (e.marcada and not (e.i_declaracion or e.i_dinero or e.i_reembolso) and not e.evidencia_resolucion) as i_sin_evidencia
      from eval e
  ), casos as (
    select f.*,
           array_remove(array[
             case when f.i_declaracion then 'declaracion_abierta_en_cancelado' end,
             case when f.i_dinero then 'dinero_sin_reembolso_autorizado' end,
             case when f.i_reembolso then 'reembolso_autorizado_pendiente' end,
             case when f.i_sin_evidencia then 'cancelacion_sin_evidencia' end], null) as incidencias,
           case when f.i_declaracion or f.i_dinero or f.i_reembolso or f.i_sin_evidencia then 'abierto'
                when f.marcada and f.evidencia_resolucion then 'resuelto' end as estado_caso
      from final f
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', k.id, 'folio', k.external_ref, 'estado_pedido', k.status, 'estado_caso', k.estado_caso,
           'incidencia_principal', k.incidencias[1], 'incidencias', to_jsonb(k.incidencias),
           'cliente', jsonb_build_object('customer_id', k.customer_id, 'doctor_id', k.doctor_id,
                        'nombre', coalesce((select cu.full_name from public.customers cu where cu.id = k.customer_id),
                                           (select p.full_name from public.profiles p where p.id = k.doctor_id))),
           'montos', jsonb_build_object('total', k.total, 'cobrado_neto', k.cobrado_neto, 'reembolso_pendiente', k.reembolso_pendiente,
                        'sin_reembolso_autorizado', greatest(k.cobrado_neto - k.reembolso_pendiente, 0), 'saldo', k.saldo, 'estado_pago', k.estado_pago),
           'cancelacion', case when k.cancelado_at is null then null else jsonb_build_object('fecha', k.cancelado_at, 'motivo', k.motivo_cancelacion,
                        'money_signal', k.money_signal, 'refund_review', k.refund_review, 'actor_rol', k.cancelado_por_rol) end,
           'declaraciones', coalesce((select jsonb_agg(jsonb_build_object('claim_id', c.id, 'estado', c.status, 'metodo', c.method, 'monto_declarado', c.amount_declared,
                        'referencia', c.reference, 'comprobante', c.proof_path, 'declarada_at', c.declared_at, 'resuelta_at', c.resolved_at,
                        'motivo_rechazo', c.reject_reason, 'entry_id', c.entry_id) order by c.declared_at)
                        from public.payment_claims c where c.order_id = k.id), '[]'::jsonb),
           'asientos', coalesce((select jsonb_agg(jsonb_build_object('entry_id', pe.id, 'direccion', pe.direction, 'metodo', pe.method, 'monto', pe.amount,
                        'fecha_valor', pe.value_date, 'claim_id', pe.claim_id, 'refund_id', pe.refund_id, 'reversal_of', pe.reversal_of, 'registrado_at', pe.created_at) order by pe.created_at)
                        from public.payment_entries pe where pe.order_id = k.id), '[]'::jsonb),
           'reembolsos', coalesce((select jsonb_agg(jsonb_build_object('refund_id', r.id, 'tipo', r.tipo, 'monto', r.monto, 'motivo', r.motivo, 'autorizado_at', r.created_at,
                        'pagado', exists (select 1 from public.payment_entries pe where pe.refund_id = r.id and pe.reversal_of is null)) order by r.created_at)
                        from public.refunds r where r.order_id = k.id), '[]'::jsonb),
           'evidencia_resolucion', case when k.estado_caso = 'resuelto' then to_jsonb(array_remove(array[
                        case when exists (select 1 from public.payment_claims c where c.order_id = k.id and c.status = 'rechazado') then 'declaraciones_rechazadas' end,
                        case when exists (select 1 from public.payment_entries pe where pe.order_id = k.id and pe.refund_id is not null) then 'reembolsos_pagados' end,
                        'dinero_neto_cero'], null)) end,
           'fecha_relevante', greatest(k.cancelado_at,
                        (select max(c.declared_at) from public.payment_claims c where c.order_id = k.id),
                        (select max(pe.created_at) from public.payment_entries pe where pe.order_id = k.id),
                        (select max(r.created_at) from public.refunds r where r.order_id = k.id))
         ) order by greatest(k.cancelado_at, k.created_at) desc), '[]'::jsonb)
    into v_casos
    from casos k
   where k.estado_caso = 'abierto' or (p_incluir_resueltos and k.estado_caso = 'resuelto');

  return jsonb_build_object(
    'generado_at', now(),
    'casos', v_casos,
    'resumen', jsonb_build_object(
      'abiertos', (select count(*) from jsonb_array_elements(v_casos) c where c ->> 'estado_caso' = 'abierto'),
      'resueltos', (select count(*) from jsonb_array_elements(v_casos) c where c ->> 'estado_caso' = 'resuelto'),
      'por_incidencia', coalesce((select jsonb_object_agg(t, n) from (select i t, count(*) n from jsonb_array_elements(v_casos) c, jsonb_array_elements_text(c -> 'incidencias') i
                                    where c ->> 'estado_caso' = 'abierto' group by i) z), '{}'::jsonb),
      'nota', 'Un pedido es UN caso; por_incidencia puede sumar más que abiertos (un caso puede tener varias incidencias).',
      'stripe_anomalias', 'no_disponible: sin fuente persistida (llega con PAY-EXP-01A-4)'));
end;
$function$;

create or replace function public._mismo_cliente(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = public as
$$
  select exists (select 1 from public.orders x, public.orders y
                  where x.id = a and y.id = b
                    and ((x.customer_id is not null and x.customer_id = y.customer_id)
                         or (x.customer_id is null and y.customer_id is null and x.doctor_id is not null and x.doctor_id = y.doctor_id)
                         or (((x.customer_id is null and x.doctor_id is null) or (y.customer_id is null and y.doctor_id is null))
                             and abs(coalesce(x.total, 0) - coalesce(y.total, 0)) < 0.01
                             and abs(extract(epoch from x.created_at - y.created_at)) <= 3 * 86400)))
$$;
revoke all on function public._mismo_cliente(uuid, uuid) from public, anon, authenticated;
