// REGRESAR A PREPARAR (4 dic 2026, Alberto): botón + ventana para regresar un pedido preparado que aún no sale.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../app/icons'
import { regresarAPreparar, type ResultadoRegreso } from '../../data/ops/regresarAPreparar'
import { reloadOrders } from '../../data/store/ordersStore'
import { reloadInventory } from '../../data/store/lotsStore'
import { reloadShipments } from '../../data/store/shipmentsStore'

type Regresar = typeof regresarAPreparar

export function BotonRegresarAPreparar({ orderId, folio, regresar = regresarAPreparar, className = 'btn ghost' }: { orderId: string; folio: string; regresar?: Regresar; className?: string }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button className={className} type="button" onClick={() => setAbierto(true)} data-testid="btn-regresar-preparar">
        <Icon name="chevronLeft" /> Regresar a Preparar
      </button>
      {abierto && createPortal(<ModalRegresarAPreparar orderId={orderId} folio={folio} regresar={regresar} onClose={() => setAbierto(false)}
        onHecho={() => { setAbierto(false); reloadOrders(); reloadInventory(); reloadShipments() }} />, document.body)}
    </>
  )
}

export function ModalRegresarAPreparar({ orderId, folio, regresar = regresarAPreparar, onClose, onHecho }: { orderId: string; folio: string; regresar?: Regresar; onClose: () => void; onHecho: (r: ResultadoRegreso) => void }) {
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const listo = motivo.trim().length >= 10 // TRAZABILIDAD (10 dic 2026): «Mal» no explica nada
  const guardar = async () => {
    if (busy || !listo) return
    setBusy(true); setErr(null)
    const r = await regresar(orderId, motivo)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(r.data)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="regresar-preparar">
        <div className="mhead">
          <div><h3>Regresar a Preparar · {folio}</h3><div className="ms">El pedido vuelve a «Por preparar» y el producto regresa a su lote en el inventario, para que lo prepares de nuevo. Sirve si te equivocaste de producto, lote o cantidad, o lo preparaste antes de tiempo.</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <label className="mod-lbl" htmlFor="regresar-preparar-motivo">¿Por qué lo regresas?</label>
          <input id="regresar-preparar-motivo" className="mod-input" value={motivo} maxLength={200} onChange={(e) => { setMotivo(e.target.value); setErr(null) }} placeholder="Ej. no había producto: el lote quedó en 0 tras el conteo" data-testid="regresar-preparar-motivo" />
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="regresar-preparar-error"><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={busy || !listo} onClick={() => void guardar()} data-testid="regresar-preparar-guardar">{busy ? 'Regresando…' : 'Regresar a Preparar'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
