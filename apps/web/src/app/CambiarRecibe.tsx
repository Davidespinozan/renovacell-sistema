// CAMBIAR QUIÉN RECIBE (14 dic 2026, Roberto): el cliente pide agregar otro nombre para recoger el paquete después de
// capturar la venta. La dirección viaja con el pedido, así que cambiarlo en la ficha no lo cambia en la venta: se
// cambia aquí. Queda una nota en el pedido (antes → ahora y el motivo) para Almacén.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { hasSupabase, supabase } from '../lib/supabase'
import { reloadOrders } from '../data/store/ordersStore'
import { entregaCambiable } from '../data/ops/cambiarEntrega'
import type { OrderWithItems } from '../data/hooks/useOrders'

type Dir = { contact?: string | null; recibe?: string | null; phone?: string | null; tipo?: string | null; line1?: string | null }
export type CambiarRecibeFn = (orderId: string, recibe: string, telefono: string | null, motivo: string) => Promise<{ ok: true; folio: string | null } | { ok: false; error: string }>

export const cambiarRecibe: CambiarRecibeFn = async (orderId, recibe, telefono, motivo) => {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('pedido_cambiar_recibe' as never, { p_order: orderId, p_recibe: recibe, p_telefono: telefono, p_motivo: motivo } as never)
  if (error) {
    const m = error.message ?? ''; const i = m.indexOf(':')
    return { ok: false, error: /^[A-Z_]+:/.test(m) && i > 0 ? m.slice(i + 1).trim() : 'No se pudo guardar. Intenta de nuevo.' }
  }
  return { ok: true, folio: (data as { folio?: string | null } | null)?.folio ?? null }
}

const dirDe = (o: Pick<OrderWithItems, 'shipping_meta'>): Dir | null => ((o.shipping_meta ?? {}) as { address?: Dir | null }).address ?? null

export function recibeCambiable(o: Pick<OrderWithItems, 'status' | 'shipping_meta'>): boolean {
  const d = dirDe(o)
  return entregaCambiable(o) && !!d && (d.tipo === 'terminal' || !!(d.line1 ?? '').trim())
}

export function BotonCambiarRecibe({ order, className = 'btn ghost sm', cambiar = cambiarRecibe }: { order: OrderWithItems; className?: string; cambiar?: CambiarRecibeFn }) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  if (!recibeCambiable(order)) return null
  return (
    <>
      <button className={className} type="button" onClick={() => { setHecho(null); setAbierto(true) }} data-testid="cambiar-recibe-abrir"><Icon name="usercheck" style={{ width: 13, height: 13 }} /> Cambiar quién recibe</button>
      {hecho && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cambiar-recibe-hecho"><span>{hecho}</span></div>}
      {abierto && createPortal(<ModalCambiarRecibe order={order} cambiar={cambiar} onClose={() => setAbierto(false)}
        onHecho={(t) => { setAbierto(false); setHecho(t); reloadOrders() }} />, document.body)}
    </>
  )
}

export function ModalCambiarRecibe({ order, cambiar = cambiarRecibe, onClose, onHecho }: { order: OrderWithItems; cambiar?: CambiarRecibeFn; onClose: () => void; onHecho: (texto: string) => void }) {
  const d = dirDe(order)
  const actual = (d?.tipo === 'terminal' ? d?.recibe : d?.contact) ?? ''
  const [recibe, setRecibe] = useState(actual)
  const [tel, setTel] = useState(d?.phone ?? '')
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const listo = recibe.trim().length >= 3 && motivo.trim().length >= 5 && (recibe.trim() !== actual.trim() || tel.trim() !== (d?.phone ?? '').trim())
  const guardar = async () => {
    if (!listo || busy) return
    setBusy(true); setErr('')
    const r = await cambiar(order.id, recibe.trim(), tel.trim() || null, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(`${r.folio ?? 'Pedido'}: ahora recibe ${recibe.trim()}. Almacén lo ve en el pedido.`)
  }
  const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14, marginBottom: 6 }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose} style={{ zIndex: 60 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }} data-testid="cambiar-recibe">
        <div className="mhead">
          <div><h3>Cambiar quién recibe</h3><div className="ms">{order.external_ref ?? ''} · solo cambia el nombre y teléfono de quien recibe, no la dirección</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy} aria-label="Cerrar"><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <label style={lbl} htmlFor="cr-recibe">Quién recibe</label>
          <input id="cr-recibe" className="input" style={{ width: '100%' }} value={recibe} maxLength={200} onChange={(e) => setRecibe(e.target.value)} placeholder="Ej. Miriam Segura y/o Blanca Rodríguez" data-testid="cr-recibe" />
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>Si pueden recoger dos personas, escríbelas con «y/o».</div>
          <label style={lbl} htmlFor="cr-tel">Teléfono de quien recibe</label>
          <input id="cr-tel" className="input" style={{ width: '100%' }} value={tel} maxLength={40} onChange={(e) => setTel(e.target.value)} inputMode="tel" data-testid="cr-tel" />
          <label style={lbl} htmlFor="cr-motivo">¿Por qué se cambia?</label>
          <input id="cr-motivo" className="input" style={{ width: '100%' }} value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. lo pidió el cliente por WhatsApp" data-testid="cr-motivo" />
          {err && <div className="ms" style={{ color: 'var(--danger)', marginTop: 10 }} data-testid="cr-error">{err}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn" type="button" onClick={guardar} disabled={!listo || busy} data-testid="cr-guardar">{busy ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
