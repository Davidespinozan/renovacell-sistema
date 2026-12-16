// Mis pedidos: pedidos ACTIVOS del doctor (no entregados/cancelados) con su
// estatus y seguimiento. Solo ve SUS pedidos (lo garantiza el store/RLS).
import { Vacio, Cargando } from '../../app/EmptyState'
import { PagoVarios } from './PagoVarios'
import { money } from '../../lib/format'
import React, { useMemo, useState } from 'react'
import { useOrders } from '../../data/hooks/useOrders'
import { useOrderMoney, usePaymentClaims } from '../../data/hooks/useMoney'
import { useProducts } from '../../data/hooks/useProducts'
import { useRole } from '../../auth/RoleContext'
import { currentUserId } from '../../lib/supabase'
import { seedReorder } from '../../data/store/reorderStore'
import { OrderCard } from './OrderCard'
import { Icon } from '../../app/icons'
import { pedirAbrirChat } from '../../data/store/chatUiStore'
import { useFacturasPedidos } from './FacturaDelPedido'
import { PaymentModal } from './PaymentModal'
import { CancelOrderModal } from '../../app/CancelOrderModal'
import { isPast } from './orderStatus'
import type { ProductSafe } from '../../data/types'
import type { OrderWithItems } from '../../data/hooks/useOrders'

/** El último aviso de pago del pedido, si fue rechazado (si después avisó otra vez o se verificó, ya no aplica). */
export function ultimoRechazo(claims: Array<{ order_id: string; status: string; declared_at: string; resolved_at: string | null; reject_reason: string | null }>, orderId: string): { motivo: string | null; fecha: string } | null {
  const u = claims.filter((c) => c.order_id === orderId).sort((a, b) => b.declared_at.localeCompare(a.declared_at))[0]
  return u && u.status === 'rechazado' ? { motivo: u.reject_reason, fecha: u.declared_at } : null
}

export function MisPedidos() {
  const { data: orders, loading, payOrder } = useOrders()
  const { byOrder } = useOrderMoney()
  const { data: claims } = usePaymentClaims()
  const { data: products } = useProducts()
  const facturas = useFacturasPedidos()
  const { setScreen } = useRole()
  const [paying, setPaying] = useState<OrderWithItems | null>(null)
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const [varios, setVarios] = useState(false)

  const reorder = (o: OrderWithItems) => {
    seedReorder(o.items.map((it) => ({ product_id: it.product_id ?? '', qty: it.qty })))
    setScreen('catalogo')
  }

  const byId = useMemo(() => {
    const m: Record<string, ProductSafe | undefined> = {}
    products.forEach((p) => (m[p.id] = p))
    return m
  }, [products])

  const active = orders.filter((o) => !isPast(o.status))
  // ESTADO DE CUENTA (16 dic 2026): lo que debe hoy, sin contar los pedidos con un aviso de pago en revisión.
  const porPagar = active
    .filter((o) => o.status !== 'draft' && o.status !== 'cancelled' && (byOrder[o.id]?.saldo ?? 0) > 0.009 && !claims.some((c) => c.order_id === o.id && c.status === 'reportado'))
    .map((o) => ({ id: o.id, folio: o.external_ref ?? o.id.slice(0, 8), saldo: byOrder[o.id]!.saldo }))
  const debe = porPagar.reduce((s, p) => s + p.saldo, 0)

  const cuenta = !loading && porPagar.length > 0 && (
    <div className="card t-lado-cuenta" data-testid="estado-cuenta">
      <span className="t-lado-eti">Por pagar · {porPagar.length === 1 ? '1 pedido' : `${porPagar.length} pedidos`}</span>
      <b className="t-lado-monto">{money(debe)}</b>
      <span className="t-lado-tx">Págalo desde la tarjeta del pedido. En cuanto se confirma, pasa a preparación.</span>
      {porPagar.length > 1 && <button type="button" className="btn" onClick={() => setVarios(true)} data-testid="estado-cuenta-varios">Pagar varios con una transferencia</button>}
    </div>
  )

  return (
    <div className="grid t-pedidos" style={{ gap: 16 }}>
      <div className="eyebrow crumb">Portal del Doctor · Mis pedidos</div>
      {varios && <PagoVarios pedidos={porPagar} onClose={() => setVarios(false)} />}
      {loading ? (
        <Cargando etiqueta="Cargando tus pedidos…" />
      ) : active.length === 0 ? (
        <Vacio icono="bag" titulo="No tienes pedidos activos." pista="Cuando hagas un pedido, aquí verás su avance hasta que llegue."
          accion={<button type="button" className="btn" onClick={() => setScreen('catalogo')} data-testid="mis-pedidos-ir-catalogo">Ir al catálogo</button>} />
      ) : (
        <div className="t-ped-pagina">
          <aside className="t-ped-lado">
            {cuenta}
            <div className="card t-lado-ayuda">
              <b>¿Dudas con un pedido?</b>
              <span>Tu asesor te responde por el chat: cambios, entregas, pagos o facturas.</span>
              <button type="button" className="btn ghost" onClick={() => pedirAbrirChat()} data-testid="mis-pedidos-asesor"><Icon name="chat" /> Habla con tu asesor</button>
              <button type="button" className="t-lado-liga" onClick={() => setScreen('catalogo')} data-testid="mis-pedidos-seguir">Seguir comprando</button>
            </div>
          </aside>
          <div className="t-ped-lista">
            {active.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                productsById={byId}
                onPay={() => setPaying(o)}
                onCancel={o.doctor_id && o.doctor_id === currentUserId() ? () => setCancelling(o) : undefined}   // el servidor solo deja cancelar los pedidos que hizo el propio doctor; los que levantó su vendedor se cancelan con él
                onReorder={() => reorder(o)}
                dinero={byOrder[o.id] ?? null}
                pagoReportado={claims.some((c) => c.order_id === o.id && c.status === 'reportado')}
                pagoRechazado={ultimoRechazo(claims, o.id)}
                factura={facturas[o.id]}
              />
            ))}
          </div>
        </div>
      )}

      {cancelling && (
        <CancelOrderModal orderId={cancelling.id} folio={cancelling.external_ref ?? cancelling.id} requireReason={false}
          actor="Portal del Doctor" onClose={() => setCancelling(null)} />
      )}

      {paying && (
        <PaymentModal
          folio={paying.external_ref ?? paying.id}
          amount={byOrder[paying.id]?.saldo ?? paying.total ?? 0}
          orderId={paying.id}
          onPaid={(r) => payOrder(paying.id, { method: r.method, ref: r.id, actor: 'Portal del Doctor' })}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  )
}
