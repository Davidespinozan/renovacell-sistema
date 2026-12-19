// MANDAR A ALMACÉN SIN PAGO (28 nov 2026; rehecho 4 dic 2026, David: «fui a ver si había manera de poner cobrar al recibir
// y no vi dónde desde Ventas»). Un botón junto a «Confirmar pago» en cada pedido que espera pago, con las dos maneras de
// soltarlo sin cobro, en palabras simples:
//   · «Lo paga al recibir» (chofer local o recoge en sucursal): el chofer / mostrador cobra al entregar.
//   · «Cliente de confianza»: paga después (crédito a 7 días, aviso a Dirección).
// Mismo camino que la Forma de pago de la venta (cobrar_venta): no hay una regla nueva.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { cobrarVenta, CON_AL_RECIBIR, DIAS_CONFIANZA, type CobroElegido, type ConAlRecibir } from '../data/ops/cobro'
import { reloadOrders } from '../data/store/ordersStore'
import { reloadMoney } from '../data/store/moneyStore'

type Pedido = { id: string; external_ref: string | null; shipping_meta?: unknown }
const tipoEntrega = (o: Pedido) => (o.shipping_meta as { entrega?: { tipo?: string }; method?: string } | null)?.entrega?.tipo ?? null
/** «Al recibir» solo con chofer local o si recoge en sucursal (la paquetería no cobra). */
export const puedeAlRecibir = (o: Pedido) => { const t = tipoEntrega(o); return t === 'local' || t === 'recoge' || t === 'mostrador' }

export function BotonMandarSinPago({ o, onHecho, cobrar = cobrarVenta }: { o: Pedido; onHecho?: (texto: string) => void; cobrar?: typeof cobrarVenta }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={() => setAbierto(true)} data-testid="sin-pago-almacen">Mandar a Almacén sin pago</button>
      {abierto && createPortal(<ModalSinPago o={o} cobrar={cobrar} onClose={() => setAbierto(false)} onHecho={(t) => { setAbierto(false); onHecho?.(t) }} />, document.body)}
    </>
  )
}

export function ModalSinPago({ o, cobrar = cobrarVenta, onClose, onHecho }: { o: Pedido; cobrar?: typeof cobrarVenta; onClose: () => void; onHecho: (texto: string) => void }) {
  const alRecibir = puedeAlRecibir(o)
  const recoge = tipoEntrega(o) === 'recoge' || tipoEntrega(o) === 'mostrador'
  const [eleccion, setEleccion] = useState<'recibir' | 'confianza' | null>(alRecibir ? null : 'confianza')
  const [con, setCon] = useState<ConAlRecibir>('efectivo')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const folio = o.external_ref ?? 'El pedido'
  const mandar = async () => {
    if (!eleccion || busy) return
    const c: CobroElegido = eleccion === 'recibir' ? { forma: 'al_recibir', con } : { forma: 'por_cobrar', confianza: true }
    setBusy(true); setErr(null)
    const r = await cobrar(o.id, c, globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2))
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    void reloadOrders(); void reloadMoney()
    onHecho(eleccion === 'recibir'
      ? `${folio} ya pasó a Almacén. ${recoge ? 'Se cobra cuando lo recojan.' : 'El chofer cobra al entregar.'}`
      : `${folio} ya pasó a Almacén. El pago queda pendiente ${DIAS_CONFIANZA} días.`)
  }
  const opcion = (k: 'recibir' | 'confianza', titulo: string, ayuda: string) => (
    <button type="button" onClick={() => setEleccion(k)} aria-pressed={eleccion === k} data-testid={`sin-pago-${k}`}
      style={{ textAlign: 'left', padding: '12px 14px', borderRadius: 12, border: '1px solid ' + (eleccion === k ? 'var(--green-deep)' : 'var(--line)'), background: eleccion === k ? 'var(--ok-bg, #EAF4EC)' : 'var(--card, #fff)', font: 'inherit', cursor: 'pointer' }}>
      <b style={{ display: 'block', fontSize: 14 }}>{titulo}</b><span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{ayuda}</span>
    </button>
  )
  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="sin-pago-modal">
        <div className="mhead">
          <div><h3>Mandar {folio} a Almacén sin pago</h3><div className="ms">Almacén lo prepara hoy aunque el cliente todavía no pague. ¿Cómo se va a cobrar?</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody" style={{ display: 'grid', gap: 10 }}>
          {alRecibir
            ? opcion('recibir', recoge ? 'Lo paga cuando lo recoja' : 'Lo paga al recibir', recoge ? 'Se le cobra en sucursal al entregarle el pedido.' : 'El chofer le cobra al entregar, como le pague; si aún no se sabe cómo, «Por definir».')
            : <div className="ms" style={{ color: 'var(--ink-3)' }} data-testid="sin-pago-sin-recibir">Este pedido va por paquetería: la paquetería no cobra al entregar.</div>}
          {eleccion === 'recibir' && (
            <div className="seg" role="group" aria-label="Cómo paga al recibir" style={{ alignSelf: 'flex-start' }}>
              {/* POR DEFINIR (19 dic 2026, Roberto): si aún no se sabe cómo pagará, el chofer cobra como le paguen. */}
              {CON_AL_RECIBIR.map(({ id: k, texto: t }) => (
                <button key={k} type="button" className={con === k ? 'active' : undefined} onClick={() => setCon(k)} data-testid={`sin-pago-con-${k}`}>{t}</button>
              ))}
            </div>
          )}
          {opcion('confianza', 'Cliente de confianza: paga después', `El pago queda pendiente ${DIAS_CONFIANZA} días en «Cobrar pedidos» y Dirección recibe el aviso.`)}
          {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }}>{err}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 6, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!eleccion || busy} onClick={() => void mandar()} data-testid="sin-pago-confirmar">{busy ? 'Mandando…' : 'Mandar a Almacén'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
