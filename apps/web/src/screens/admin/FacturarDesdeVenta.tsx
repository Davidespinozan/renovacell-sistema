// FACTURAR DESDE LA VENTA (10 dic 2026, David: «se debería poder facturar desde la venta o desde Ventas, no tener que ir
// hasta Facturación»). El botón abre la MISMA ventana de factura de Facturación (BillDetail): datos fiscales, público en
// general, timbrar, descargar, mandar y cancelar, con las mismas reglas (Ventas solo sus pedidos; el servidor manda).
import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText } from 'lucide-react'
import type { OrderWithItems } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useDoctors } from '../../data/hooks/useDoctors'
import { useOrderMoney, usePaymentClaims } from '../../data/hooks/useMoney'
import { orderClientName } from '../../data/ops/orderClient'
import { tieneCfdi } from '../../data/ops/cfdi'
import { BillDetail } from './Facturacion'

export function BotonFacturar({ order, className = 'btn ghost sm' }: { order: OrderWithItems; className?: string }) {
  const [abierto, setAbierto] = useState(false)
  if (order.status === 'cancelled' || order.status === 'draft') return null
  const emitida = tieneCfdi(order)
  return (
    <>
      <button type="button" className={className} onClick={() => setAbierto(true)} data-testid="venta-facturar">
        <FileText size={15} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />{emitida ? 'Ver factura' : 'Facturar'}
      </button>
      {abierto && <VentanaFactura order={order} onClose={() => setAbierto(false)} />}
    </>
  )
}

/** La ventana de factura sola (también la abre Inicio desde «Ventas por facturar»). */
export function VentanaFactura({ order, onClose }: { order: OrderWithItems; onClose: () => void }) {
  const { data: products } = useProducts()
  const { data: doctors } = useDoctors()
  const { byOrder } = useOrderMoney()
  const { data: claims } = usePaymentClaims()
  const productsById = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products])
  const doc = order.doctor_id ? doctors.find((d) => d.id === order.doctor_id) : undefined
  const claim = claims.find((c) => c.order_id === order.id && c.status === 'reportado') ?? null
  return createPortal(
    <div style={{ position: 'relative', zIndex: 80 }} data-testid="venta-factura-ventana">
      <BillDetail order={order} productsById={productsById} clientName={orderClientName(order, () => doc?.full_name, order.doctor_id ? 'Doctor' : 'Mostrador (POS)')}
        clientEmail={doc?.email ?? ''} clientPhone={((doc?.meta ?? {}) as { phone?: string }).phone ?? ''} dinero={byOrder[order.id] ?? null} claim={claim} onClose={onClose} />
    </div>, document.body)
}
