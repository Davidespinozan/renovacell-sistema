// DESCUENTOS (8 dic 2026, Toño) · en Inicio de Dirección: los descuentos especiales que pidió Ventas y las cortesías para la
// siguiente compra, con Aprobar / No aprobar aquí mismo. Al aprobar, el pedido baja de precio y el vendedor recibe aviso.
import { useEffect, useState } from 'react'
import { Seccion } from '../screens/home/primitives'
import { useAllOrders } from '../data/hooks/useOrders'
import { reloadOrders } from '../data/store/ordersStore'
import { reloadMoney } from '../data/store/moneyStore'
import { cortesiasPendientes, descuentoDelPedido, esRegalo, resolverCortesia, resolverDescuento, textoDescuento, totalConDescuento, type Cortesia } from '../data/ops/descuentos'
import { capitalizarNombre } from '../lib/nombres'
import { fmtDate, money } from '../lib/format'
import { toast } from './Toast'
import { avisar, confirmar } from './dialogos'

export function DescuentosPorAprobar() {
  const { data: pedidos } = useAllOrders()
  const [cortesias, setCortesias] = useState<Cortesia[]>([])
  const [ocupado, setOcupado] = useState<string | null>(null)
  const cargar = () => void cortesiasPendientes().then(setCortesias)
  useEffect(cargar, [])
  const pendientes = pedidos.filter((o) => o.status !== 'cancelled' && descuentoDelPedido(o.shipping_meta)?.estado === 'pendiente')
  if (!pendientes.length && !cortesias.length) return null

  const resolver = async (o: (typeof pendientes)[number], aprobar: boolean) => {
    const d = descuentoDelPedido(o.shipping_meta)!
    if (!(await confirmar(aprobar
      ? `¿Apruebas ${esRegalo(d) ? 'el regalo' : `${d.pct} % de descuento`} en ${o.external_ref ?? 'el pedido'}? El total queda en ${money(totalConDescuento((o.items ?? []).map((i) => ({ precio: Number(i.unit_price ?? 0), qty: Number(i.qty), id: i.product_id })), d.pct, d.productos) + Math.max(0, Number(o.total ?? 0) - (o.items ?? []).reduce((s, i) => s + Number(i.unit_price ?? 0) * Number(i.qty), 0)))}.`
      : `¿No apruebas el descuento de ${o.external_ref ?? 'el pedido'}? Se cobra a precio normal.`, { aceptar: aprobar ? 'Sí, aprobar' : 'No aprobar' }))) return
    setOcupado(o.id)
    const r = await resolverDescuento(o.id, aprobar)
    setOcupado(null)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo.'); return }
    toast(aprobar ? `Descuento aprobado · ${o.external_ref ?? ''}` : `Descuento no aprobado · ${o.external_ref ?? ''}`)
    void reloadOrders(); void reloadMoney()
  }
  const resolverC = async (c: Cortesia, aprobar: boolean) => {
    setOcupado(c.id)
    const r = await resolverCortesia(c.id, aprobar)
    setOcupado(null)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo.'); return }
    toast(aprobar ? 'Cortesía aprobada: se aplica en su siguiente compra' : 'Cortesía no aprobada')
    cargar()
  }
  const meta = (o: { shipping_meta?: unknown }) => (o.shipping_meta ?? {}) as { customer?: { name?: string } }

  return (
    <Seccion titulo="Descuentos por aprobar" nivel="atencion" conteo={pendientes.length + cortesias.length} id="dir-descuentos">
      <div className="tasklist">
        {pendientes.map((o) => {
          const d = descuentoDelPedido(o.shipping_meta)!
          return (
            <div key={o.id} className="taskrow" data-testid="dir-descuento">
              <span className="taskrow-tx">
                <span className="taskrow-t">{capitalizarNombre(meta(o).customer?.name ?? '') || 'Cliente'} · {esRegalo(d) ? textoDescuento(d) : `${d.pct} %`} sobre {money(Number(o.total ?? 0))}</span>
                <span className="taskrow-d"><span className="mono">{o.external_ref}</span> · lo pide {d.por_nombre ?? 'Ventas'} · «{d.motivo}» · {fmtDate(o.created_at)}</span>
              </span>
              <span style={{ display: 'inline-flex', gap: 6 }}>
                <button type="button" className="btn ghost sm" disabled={ocupado === o.id} onClick={() => void resolver(o, false)} data-testid="dir-descuento-rechazar">No aprobar</button>
                <button type="button" className="btn sm" disabled={ocupado === o.id} onClick={() => void resolver(o, true)} data-testid="dir-descuento-aprobar">Aprobar</button>
              </span>
            </div>
          )
        })}
        {cortesias.map((c) => (
          <div key={c.id} className="taskrow" data-testid="dir-cortesia">
            <span className="taskrow-tx">
              <span className="taskrow-t">{capitalizarNombre(c.cliente ?? '') || 'Cliente'} · cortesía {Number(c.pct)} % en su siguiente compra</span>
              <span className="taskrow-d">lo pide {c.solicitada_nombre ?? 'Ventas'} · «{c.motivo}»{c.created_at ? ` · ${fmtDate(c.created_at)}` : ''}</span>
            </span>
            <span style={{ display: 'inline-flex', gap: 6 }}>
              <button type="button" className="btn ghost sm" disabled={ocupado === c.id} onClick={() => void resolverC(c, false)} data-testid="dir-cortesia-rechazar">No aprobar</button>
              <button type="button" className="btn sm" disabled={ocupado === c.id} onClick={() => void resolverC(c, true)} data-testid="dir-cortesia-aprobar">Aprobar</button>
            </span>
          </div>
        ))}
      </div>
    </Seccion>
  )
}
