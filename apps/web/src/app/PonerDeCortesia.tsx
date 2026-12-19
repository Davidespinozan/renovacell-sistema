// PONER DE CORTESÍA (18 dic 2026, Toño): un producto o el envío no se cobran, aunque el pedido ya haya salido. Solo Dirección.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Gift } from 'lucide-react'
import { Icon } from './icons'
import { moneyExacto } from '../lib/format'
import { reloadOrders } from '../data/store/ordersStore'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { useProducts } from '../data/hooks/useProducts'
import { cortesiaDelPedido, cortesiaPosible, descuentoQuitable, envioNormal, ponerCortesia, totalConCortesia, type PonerCortesiaFn } from '../data/ops/cortesiaPedido'

export function BotonPonerDeCortesia({ order, role, guardar = ponerCortesia }: { order: OrderWithItems; role: string | null | undefined; guardar?: PonerCortesiaFn }) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  if (!cortesiaPosible(order, role)) return null
  return (
    <>
      <button className="btn ghost sm" type="button" onClick={() => { setHecho(null); setAbierto(true) }} data-testid="cortesia-abrir"><Gift size={13} /> Poner de cortesía</button>
      {hecho && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cortesia-hecho"><span>{hecho}</span></div>}
      {abierto && createPortal(<ModalCortesia order={order} guardar={guardar} onClose={() => setAbierto(false)}
        onHecho={(t) => { setAbierto(false); setHecho(t); reloadOrders() }} />, document.body)}
    </>
  )
}

const fila: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--line)', fontSize: 14, cursor: 'pointer' }

export function ModalCortesia({ order, guardar = ponerCortesia, onClose, onHecho }: { order: OrderWithItems; guardar?: PonerCortesiaFn; onClose: () => void; onHecho: (t: string) => void }) {
  const { data: catalogo } = useProducts()
  const previa = cortesiaDelPedido(order.shipping_meta)
  const [productos, setProductos] = useState<string[]>(previa?.productos ?? [])
  const [envio, setEnvio] = useState(previa?.envio ?? false)
  const [quitar, setQuitar] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const pct = descuentoQuitable(order)
  const flete = envioNormal(order)
  const renglones = (order.items ?? []).filter((i) => i.product_id && i.unit_price != null)
  const ids = [...new Set(renglones.map((i) => i.product_id as string))]
  const total = totalConCortesia(order, productos, envio, quitar)
  const cambio = quitar || envio !== (previa?.envio ?? false) || [...productos].sort().join() !== [...(previa?.productos ?? [])].sort().join()
  const falta = !cambio ? 'Marca qué va de cortesía.' : total <= 0 ? 'Deja al menos un producto que sí se cobre.' : motivo.trim().length < 5 ? 'Escribe por qué va de cortesía.' : null
  const enviar = async () => {
    if (falta || busy) return
    setBusy(true); setErr('')
    const r = await guardar(order.id, productos, envio, motivo.trim(), quitar)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(`Listo. El pedido ahora es de ${moneyExacto(r.total)}.`)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }} data-testid="cortesia-modal">
        <div className="mhead">
          <div><h3>Poner de cortesía</h3><div className="ms">{order.external_ref ?? ''} · Lo que marques no se cobra. No cambia lo que se mandó ni el inventario.</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy} aria-label="Cerrar"><Icon name="x" /></button>
        </div>
        <div className="mbody">
          {ids.map((id) => {
            const suyos = renglones.filter((i) => i.product_id === id)
            const importe = suyos.reduce((s, i) => s + Number((previa?.productos.includes(id) ? i.precio_lista : null) ?? i.unit_price) * i.qty, 0)
            return (
              <label key={id} style={fila}>
                <input type="checkbox" checked={productos.includes(id)} onChange={(e) => setProductos((p) => e.target.checked ? [...p, id] : p.filter((x) => x !== id))} data-testid={'cortesia-prod-' + id} />
                <span style={{ flex: 1, minWidth: 0 }}>{catalogo.find((p) => p.id === id)?.name ?? 'Producto'}</span><span className="mono">{moneyExacto(importe)}</span>
              </label>
            )
          })}
          {flete > 0 && <label style={fila}><input type="checkbox" checked={envio} onChange={(e) => setEnvio(e.target.checked)} data-testid="cortesia-envio" /><span style={{ flex: 1 }}>Costo de envío</span><span className="mono">{moneyExacto(flete)}</span></label>}
          {pct != null && <label style={fila}><input type="checkbox" checked={quitar} onChange={(e) => setQuitar(e.target.checked)} data-testid="cortesia-quitar-desc" /><span style={{ flex: 1 }}>Quitar el descuento de {pct} % a lo que sí se cobra</span></label>}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '12px 0', fontSize: 15 }}><span>Total antes {moneyExacto(Number(order.total ?? 0))}</span><b data-testid="cortesia-total">Queda en {moneyExacto(total)}</b></div>
          <label className="mod-lbl" htmlFor="cortesia-motivo">¿Por qué va de cortesía?</label>
          <input id="cortesia-motivo" className="mod-input" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. le fallamos en un pedido" data-testid="cortesia-motivo" />
          {err && <div className="ms" style={{ color: 'var(--danger)', marginTop: 10 }} data-testid="cortesia-error">{err}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
            {falta && <span className="ms" style={{ flex: 1 }}>{falta}</span>}
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn" type="button" onClick={enviar} disabled={!!falta || busy} data-testid="cortesia-guardar">{busy ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
