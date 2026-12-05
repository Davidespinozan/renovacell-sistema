// DESHACER ENTREGA (5 dic 2026, Alberto): botón + ventana para regresar un pedido marcado «entregado» por error.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../app/icons'
import { deshacerEntrega } from '../../data/ops/deshacerEntrega'
import { reloadOrders } from '../../data/store/ordersStore'
import { reloadShipments } from '../../data/store/shipmentsStore'

type Deshacer = typeof deshacerEntrega

export function BotonDeshacerEntrega({ orderId, folio, deshacer = deshacerEntrega, onHecho }: { orderId: string; folio: string; deshacer?: Deshacer; onHecho?: (texto: string) => void }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button className="btn ghost sm" type="button" onClick={() => setAbierto(true)} data-testid="btn-deshacer-entrega">
        <Icon name="chevronLeft" /> Deshacer entrega
      </button>
      {abierto && createPortal(<ModalDeshacerEntrega orderId={orderId} folio={folio} deshacer={deshacer} onClose={() => setAbierto(false)}
        onHecho={() => { setAbierto(false); reloadOrders(); reloadShipments(); onHecho?.(`${folio} volvió a «Pedidos listos»: asígnale su salida otra vez.`) }} />, document.body)}
    </>
  )
}

export function ModalDeshacerEntrega({ orderId, folio, deshacer = deshacerEntrega, onClose, onHecho }: { orderId: string; folio: string; deshacer?: Deshacer; onClose: () => void; onHecho: () => void }) {
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const listo = motivo.trim().length >= 3
  const guardar = async () => {
    if (busy || !listo) return
    setBusy(true); setErr(null)
    const r = await deshacer(orderId, motivo)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho()
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="deshacer-entrega">
        <div className="mhead">
          <div><h3>Deshacer entrega · {folio}</h3><div className="ms">Úsalo si lo marcaste como entregado por error. El pedido vuelve a «Pedidos listos» (preparado, listo para salir) para que le asignes su salida otra vez. El producto no se mueve del inventario. Los avisos que ya le llegaron al cliente no se pueden retirar.</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <label className="mod-lbl" htmlFor="deshacer-entrega-motivo">¿Por qué lo deshaces?</label>
          <input id="deshacer-entrega-motivo" className="mod-input" value={motivo} maxLength={200} onChange={(e) => { setMotivo(e.target.value); setErr(null) }} placeholder="Ej. le piqué por error, no se ha entregado" data-testid="deshacer-entrega-motivo" />
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="deshacer-entrega-error"><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={busy || !listo} onClick={() => void guardar()} data-testid="deshacer-entrega-guardar">{busy ? 'Deshaciendo…' : 'Deshacer entrega'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
