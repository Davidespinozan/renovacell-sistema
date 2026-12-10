// Remisión del paquete: la hoja de contenido que va DENTRO de la caja (qué producto, de qué lote, para quién).
// No es una pantalla: se imprime desde donde se arma el envío (Por enviar) y se reimprime desde Guías.
// Es un documento que ve el cliente: lleva la marca del negocio, nunca el nombre del sistema interno.
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../app/icons'
import { BrandLogo } from '../../app/BrandLogo'
import { fmtDate } from '../../lib/format'
import { useProducts } from '../../data/hooks/useProducts'
import { useLots } from '../../data/hooks/useLots'
import { orderAddress } from '../../data/ops/shippingAddress'
import { esTerminal, textoTerminal } from '../../data/ops/terminalAutobus'   // AUTOBÚS SOLO CIUDAD · «Recoge en terminal … · ciudad · quién · teléfono»
import { driverName } from '../../data/mock/shipments'
import { reenvioDeCambio } from '../../data/ops/cambios'   // CAMBIO DE PRODUCTO
import { cantidadQueSale, esComplemento, folioOriginal, parcialDe } from '../../data/ops/seguimiento'   // ENTREGAS PARCIALES: la caja lleva lo que sale
import type { OrderWithItems } from '../../data/hooks/useOrders'
import { capitalizarNombre } from '../../lib/nombres'
import { currentCompany } from '../../data/store/companyStore'
import { cantidadVista, esMediaCaja } from '../../lib/cajas'
import { QRFactura } from '../../app/NotaVenta'
import { enlacesFactura, type EnlaceFactura } from '../../data/ops/autofactura'

export const LEMA_MARCA = 'Tecnologías Antiedad'
type EnvioRemision = { carrier?: string | null; tracking_number?: string | null; driver_id?: string | null; estimated_delivery_at?: string | null }

export function RemisionView({ order, envio, enlace = null }: { order: OrderWithItems; envio?: EnvioRemision | null; enlace?: EnlaceFactura | null }) {
  const { data: products } = useProducts()
  const { data: lots } = useLots()
  const meta = (order.shipping_meta ?? {}) as { customer?: { name?: string } | null }
  const dir = orderAddress(order.shipping_meta, null)
  // Lo capturado en minúsculas se presenta con mayúscula inicial (no se toca lo que ya trae mayúsculas).
  const destino = esTerminal(dir) ? textoTerminal(dir) : [dir?.line1, dir?.colonia, dir?.city, dir?.state].map((x) => capitalizarNombre(x)).concat(dir?.cp ? `C.P. ${dir.cp}` : '').filter(Boolean).join(', ')
  const para = capitalizarNombre(meta.customer?.name)
  const empresa = currentCompany()
  const remitente = [empresa.direccion?.trim(), empresa.telefono?.trim() ? `Tel. ${empresa.telefono.trim()}` : ''].filter(Boolean).join(' · ')
  const piezas = order.items.filter((it) => it.unit_price != null).reduce((n, it) => n + Math.max(0, cantidadQueSale(order, it)), 0)
  const faltan = parcialDe(order)?.faltan ?? []
  const metodo = !envio ? 'Por asignar'
    : envio.driver_id ? `Entrega directa · ${driverName(envio.driver_id)}`
    : `${envio.carrier ?? 'Paquetería'}${envio.tracking_number ? ` · guía ${envio.tracking_number}` : ''}`
  return (
    <div className="recibo">
      <div className="rhead">
        <div className="rbrand">
          <BrandLogo />
          <div><div className="rbn">Renovacell</div><div className="rbs">{LEMA_MARCA}</div></div>
        </div>
        <div className="rdoc"><div className="t">Remisión</div><div className="f">{order.external_ref}</div></div>
      </div>
      <div className="rmeta">
        <div><div className="k">Pedido</div><div className="v mono">{order.external_ref}</div></div>
        <div><div className="k">Fecha</div><div className="v">{fmtDate(order.created_at)}</div></div>
        {para && <div><div className="k">Para</div><div className="v">{para}</div></div>}
        <div><div className="k">Envío</div><div className="v">{metodo}</div></div>
        {destino && <div style={{ gridColumn: '1 / -1' }}><div className="k">Destino</div><div className="v">{destino}</div></div>}
        {remitente && <div style={{ gridColumn: '1 / -1' }}><div className="k">Remitente</div><div className="v">Renovacell · {remitente}</div></div>}
      </div>
      <div className="rbody">
        <table>
          <thead><tr><th>Producto</th><th>Lote</th><th>Cant.</th></tr></thead>
          <tbody>
            {order.items.filter((it) => it.unit_price != null && cantidadQueSale(order, it) > 0).map((it) => { const q = cantidadQueSale(order, it); return (
              <tr key={it.id}>
                <td>{products.find((p) => p.id === it.product_id)?.name ?? 'Producto'}</td>
                <td><span className="lc">{it.lot_id ? lots.find((l) => l.id === it.lot_id)?.lot_code ?? '—' : '—'}</span></td>
                {/* CAJAS-MEDIOS: la línea de media caja se lee en cajas */}
                <td className="mono">{(() => { const p = products.find((x) => x.id === it.product_id); return esMediaCaja(p) ? cantidadVista(p, q) : `${q} ${q === 1 ? 'pza' : 'pzas'}` })()}</td>
              </tr>
            ) })}
          </tbody>
          <tfoot><tr><td colSpan={2}>Total de piezas</td><td className="mono">{piezas} {piezas === 1 ? 'pza' : 'pzas'}</td></tr></tfoot>
        </table>
        {faltan.length > 0 && (
          <div className="note" style={{ marginTop: 8 }} data-testid="remision-faltan">
            <b>Falta por enviar (sin costo, en cuanto llegue{parcialDe(order)?.folio ? ` · ${parcialDe(order)!.folio}` : ''}):</b>{' '}
            {faltan.map((f) => `${f.faltan} × ${products.find((p) => p.id === f.product_id)?.name ?? 'Producto'}`).join(', ')}
          </div>
        )}
        {esComplemento(order) && <div className="note" style={{ marginTop: 8 }} data-testid="remision-complemento">{reenvioDeCambio(order) ? `Cambio de producto de su pedido ${folioOriginal(order)}.` : `Es lo que faltaba de su pedido ${folioOriginal(order)}. Sin costo.`}</div>}
      </div>
      {/* Sin línea de firma (28 nov 2026, dueño): la remisión viaja dentro de la caja y no regresa; el acuse real es la firma
          en el celular del chofer al entregar («Ver prueba») o el rastreo de la guía. */}
      {/* AUTOFACTURA: el cliente pide su factura con este código (la remisión es el papel que recibe con su paquete). */}
      {!esComplemento(order) && <QRFactura enlace={enlace} />}{/* el complemento se factura en el pedido original */}
      <div className="rfoot">
        <div className="note">Producto con trazabilidad por lote. Conserva esta remisión.</div>
        <Icon name="shield" style={{ width: 22, height: 22, color: 'var(--green-deep)' }} />
      </div>
    </div>
  )
}

// Botón que imprime SOLO la remisión (impresión aislada, mismo patrón que el recibo de venta y el corte).
export function BotonRemision({ order, envio, className = 'btn ghost sm' }: { order: OrderWithItems; envio?: EnvioRemision | null; className?: string }) {
  const [imprimiendo, setImprimiendo] = useState(false)
  // El QR necesita el enlace de la compra: se pide ANTES de imprimir y se espera poco; si no llega, la remisión sale sin QR.
  const [enlace, setEnlace] = useState<EnlaceFactura | null>(null)
  const [lista, setLista] = useState(false)
  useEffect(() => {
    if (!imprimiendo) { setLista(false); return }
    let vivo = true
    const tope = setTimeout(() => { if (vivo) setLista(true) }, 2500)
    void enlacesFactura([order.id]).then((m) => { if (!vivo) return; setEnlace(m[order.id] ?? null); clearTimeout(tope); setLista(true) })
    return () => { vivo = false; clearTimeout(tope) }
  }, [imprimiendo, order.id])
  useEffect(() => {
    if (!imprimiendo || !lista) return
    // El título de la pestaña es el nombre del PDF al guardarlo: «Remisión S…», nunca el del sistema.
    const tituloPrevio = document.title
    const fin = () => { document.title = tituloPrevio; document.body.classList.remove('printing-remision'); window.removeEventListener('afterprint', fin); setImprimiendo(false) }
    // Dos cuadros de espera: la hoja ya debe estar pintada cuando el navegador toma la foto de impresión.
    const cuadro = requestAnimationFrame(() => requestAnimationFrame(() => {
      document.title = `Remisión ${order.external_ref ?? ''}`.trim()
      document.body.classList.add('printing-remision')
      window.addEventListener('afterprint', fin)
      window.print()
    }))
    return () => { cancelAnimationFrame(cuadro); document.title = tituloPrevio; document.body.classList.remove('printing-remision'); window.removeEventListener('afterprint', fin) }
  }, [imprimiendo, lista])
  return (
    <>
      <button className={className} type="button" disabled={imprimiendo} onClick={() => setImprimiendo(true)} data-testid="imprimir-remision"><Icon name="receipt" style={{ width: 13, height: 13 }} /> Imprimir remisión</button>
      {imprimiendo && lista && createPortal(<div className="remision-print-root"><RemisionView order={order} envio={envio} enlace={enlace} /></div>, document.body)}
    </>
  )
}
