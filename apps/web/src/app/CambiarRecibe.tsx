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
import { clienteDePedido } from '../data/mock/profiles'
import { entregaDelPedido } from '../data/ops/entrega'
import { extrasDe } from '../data/ops/enviosExtra'
import { ModalCambiarPaquete, paquetePrincipal, cambiarPaquete, OtraPersona, juntarRecibe, juntarTel, type CambiarPaqueteFn, type Otra } from './PaquetesDelPedido'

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

/** Paquetería, un solo paquete, domicilio normal (no terminal de autobús): ahí se puede cambiar también el domicilio. */
export function domicilioCambiable(o: Pick<OrderWithItems, 'status' | 'shipping_meta'>): boolean {
  const d = dirDe(o)
  return recibeCambiable(o) && d?.tipo !== 'terminal' && entregaDelPedido(o.shipping_meta)?.tipo === 'foraneo' && extrasDe(o as OrderWithItems).length === 0
}

export function BotonCambiarRecibe({ order, className = 'btn ghost sm', cambiar = cambiarRecibe, cambiarDomicilio = cambiarPaquete }: { order: OrderWithItems; className?: string; cambiar?: CambiarRecibeFn; cambiarDomicilio?: CambiarPaqueteFn }) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  if (!recibeCambiable(order)) return null
  // 16 dic 2026 (Roberto: «edité la dirección de entrega pero no me deja cambiarla»): en paquetería de un solo paquete
  // también se cambia el DOMICILIO (o se marca Ocurre DHL) aquí, mientras no tenga guía. Con varios paquetes, cada
  // tarjeta trae su propio botón.
  const conDomicilio = domicilioCambiable(order)
  return (
    <>
      <button className={className} type="button" onClick={() => { setHecho(null); setAbierto(true) }} data-testid="cambiar-recibe-abrir"><Icon name="usercheck" style={{ width: 13, height: 13 }} /> {conDomicilio ? 'Cambiar quién recibe o domicilio' : 'Cambiar quién recibe'}</button>
      {hecho && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cambiar-recibe-hecho"><span>{hecho}</span></div>}
      {abierto && createPortal(conDomicilio
        ? <ModalCambiarPaquete o={order} p={paquetePrincipal(order)} total={1} cambiar={cambiarDomicilio} onClose={() => setAbierto(false)}
            onHecho={(t) => { setAbierto(false); setHecho(t); reloadOrders() }} />
        : <ModalCambiarRecibe order={order} cambiar={cambiar} onClose={() => setAbierto(false)}
            onHecho={(t) => { setAbierto(false); setHecho(t); reloadOrders() }} />, document.body)}
    </>
  )
}

const MOTIVOS_RAPIDOS = ['Lo pidió el cliente', 'Corrección de captura']
const chip = (on: boolean): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 999, border: '1px solid ' + (on ? 'var(--green-deep, #0f5132)' : 'var(--line)'), background: on ? 'var(--ok-bg, #e8f3ec)' : 'var(--cp-surface, #fff)', color: on ? 'var(--green-deep, #0f5132)' : 'var(--ink-2)', fontWeight: on ? 700 : 500, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' })

export function ModalCambiarRecibe({ order, cambiar = cambiarRecibe, onClose, onHecho }: { order: OrderWithItems; cambiar?: CambiarRecibeFn; onClose: () => void; onHecho: (texto: string) => void }) {
  const d = dirDe(order)
  const cliente = (clienteDePedido(order).name ?? '').trim()
  const guardado = ((d?.tipo === 'terminal' ? d?.recibe : d?.contact) ?? '').trim()
  const hoy = guardado || cliente
  const [recibe, setRecibe] = useState(hoy)
  const [tel, setTel] = useState(d?.phone ?? '')
  const [otra, setOtra] = useState<Otra | null>(null)
  const recibeFinal = juntarRecibe(recibe, otra); const telFinal = juntarTel(tel, otra)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const cambio = recibeFinal !== guardado || telFinal !== (d?.phone ?? '').trim()
  const listo = recibe.trim().length >= 3 && motivo.trim().length >= 5 && cambio && telFinal.length <= 40
  const guardar = async () => {
    if (!listo || busy) return
    setBusy(true); setErr('')
    const r = await cambiar(order.id, recibeFinal, telFinal || null, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(`${r.folio ?? 'Pedido'}: ahora recibe ${recibeFinal}. Almacén lo ve en el pedido.`)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }} data-testid="cambiar-recibe">
        <div className="mhead">
          <div><h3>Cambiar quién recibe</h3><div className="ms">{order.external_ref ?? ''}</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy} aria-label="Cerrar"><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <div className="sysnote" style={{ display: 'block', fontSize: 13 }} data-testid="cr-hoy">
            Hoy recibe: <b>{hoy || 'sin nombre'}</b>{!guardado && cliente ? ' (el cliente)' : ''}{d?.phone ? <> · {d.phone}</> : null}
            <div style={{ color: 'var(--ink-3)', fontSize: 12, marginTop: 2 }}>La dirección no cambia. Almacén verá el cambio en el pedido.</div>
          </div>
          <label className="mod-lbl" htmlFor="cr-recibe">Quién recibe</label>
          <input id="cr-recibe" className="mod-input" value={recibe} maxLength={200} onChange={(e) => setRecibe(e.target.value)} placeholder="Nombre de quien recibe" data-testid="cr-recibe" />
          <label className="mod-lbl" htmlFor="cr-tel">Teléfono de quien recibe</label>
          <input id="cr-tel" className="mod-input" value={tel} maxLength={40} onChange={(e) => setTel(e.target.value)} inputMode="tel" data-testid="cr-tel" />
          <OtraPersona value={otra} onChange={setOtra} prefijo="cr" />
          <label className="mod-lbl" htmlFor="cr-motivo">¿Por qué se cambia?</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {MOTIVOS_RAPIDOS.map((m) => <button key={m} type="button" style={chip(motivo === m)} onClick={() => setMotivo(m)}>{m}</button>)}
          </div>
          <input id="cr-motivo" className="mod-input" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="O escríbelo aquí" data-testid="cr-motivo" />
          {err && <div className="ms" style={{ color: 'var(--danger)', marginTop: 10 }} data-testid="cr-error">{err}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn" type="button" onClick={guardar} disabled={!listo || busy} data-testid="cr-guardar">{busy ? 'Guardando…' : 'Guardar cambio'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
