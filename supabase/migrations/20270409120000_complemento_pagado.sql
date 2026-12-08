-- ============================================================================
-- 8 dic 2026 · David (S114137-2): el complemento de una entrega parcial (<folio>-2, total $0, ya pagado en el
-- pedido original) salía «Por cobrar». v_order_money lo veía sin cobro → estado_pago 'pending', y
-- _w2_recalc_payment_status (que lee esta vista) le regresó payment_status a 'pending'.
-- Ahora: complemento (shipping_meta ? 'complemento_de') sin reembolsos = 'paid' y liberado. Mismas columnas.
-- Rollback: recrear la vista sin las dos condiciones de complemento.
-- ============================================================================
create or replace view public.v_order_money as
SELECT o.id AS order_id,
    o.external_ref,
    o.status AS order_status,
    o.payment_status,
    COALESCE(o.total, 0::numeric) AS total,
    COALESCE(e.cobrado, 0::numeric) AS cobrado,
    COALESCE(e.reembolsado, 0::numeric) AS reembolsado,
    COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric) AS cobrado_neto,
    COALESCE(o.total, 0::numeric) - (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) AS saldo,
        CASE
            WHEN (o.shipping_meta ? 'complemento_de'::text) AND COALESCE(e.reembolsado, 0::numeric) = 0::numeric THEN 'paid'::text
            WHEN COALESCE(e.reembolsado, 0::numeric) > 0::numeric AND (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) <= 0::numeric THEN 'refunded'::text
            WHEN (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) >= COALESCE(o.total, 0::numeric) AND COALESCE(e.cobrado, 0::numeric) > 0::numeric THEN 'paid'::text
            WHEN (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) > 0::numeric THEN 'parcial'::text
            ELSE 'pending'::text
        END AS estado_pago,
    (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) > COALESCE(o.total, 0::numeric) AS sobrepago,
    COALESCE(rf.pendiente, 0::numeric) AS reembolso_pendiente,
    cg.id IS NOT NULL AS credito_autorizado,
    cg.due_date,
    cg.id IS NOT NULL AND cg.due_date < hoy_local() AS vencido,
    (COALESCE(e.cobrado, 0::numeric) - COALESCE(e.reembolsado, 0::numeric)) >= COALESCE(o.total, 0::numeric) AND COALESCE(o.total, 0::numeric) > 0::numeric OR cg.id IS NOT NULL OR (o.shipping_meta ? 'complemento_de'::text) AS liberado
   FROM orders o
     LEFT JOIN LATERAL ( SELECT sum(pe.amount) FILTER (WHERE pe.direction = 'in'::text) AS cobrado,
            sum(pe.amount) FILTER (WHERE pe.direction = 'out'::text) AS reembolsado
           FROM payment_entries pe
          WHERE pe.order_id = o.id) e ON true
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(r.monto), 0::numeric) - COALESCE(( SELECT sum(
                        CASE
                            WHEN pe.direction = 'out'::text THEN pe.amount
                            ELSE - pe.amount
                        END) AS sum
                   FROM payment_entries pe
                  WHERE pe.order_id = o.id AND pe.refund_id IS NOT NULL), 0::numeric) AS pendiente
           FROM refunds r
          WHERE r.order_id = o.id) rf ON true
     LEFT JOIN LATERAL ( SELECT cgx.id,
            cgx.due_date
           FROM credit_grants cgx
          WHERE cgx.order_id = o.id AND cgx.revoked_at IS NULL
         LIMIT 1) cg ON true
  WHERE pedido_visible(o.id);

-- Corrige los complementos que ya quedaron como pendientes (hoy: S114137-2).
do $fix$
begin
  perform public._w2_trusted(true);
  update public.orders set payment_status = 'paid'
   where shipping_meta ? 'complemento_de' and payment_status is distinct from 'paid' and status <> 'cancelled';
  perform public._w2_trusted(false);
end $fix$;
