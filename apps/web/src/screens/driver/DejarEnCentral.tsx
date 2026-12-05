// AUTOBÚS CON HORARIO (4 dic 2026, Roberto): ETN / Unidos de Sinaloa / Norte de Sinaloa los lleva el chofer a la central de
// autobuses de Culiacán. Ahí no hay firma del cliente ni cobro: el chofer marca «Lo dejé en la central» y, si en la
// taquilla le dieron la guía, la escribe (si no, Almacén la captura después). El envío queda «en camino por autobús».
import React, { useState } from 'react'
import { Icon } from '../../app/icons'
import { dejarEnCentral } from '../../data/ops/autobusCentral'

export function DejarEnCentral({ shipmentId, folio, onListo, dejar = dejarEnCentral }: {
  shipmentId: string; folio: string
  onListo: (ok: boolean, texto: string) => void
  dejar?: typeof dejarEnCentral
}) {
  const [guia, setGuia] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guardar = async () => {
    if (ocupado) return
    setOcupado(true); setError(null)
    const r = await dejar(shipmentId, guia.trim() || null)
    setOcupado(false)
    if (!r.ok) { setError(r.error); onListo(false, `${folio}: NO quedó registrado en la central. ${r.error}`); return }
    onListo(true, `${folio} quedó en la central${r.guia ? ` · guía ${r.guia}` : ''}.`)
  }
  return (
    <div style={{ display: 'grid', gap: 10 }} data-testid="dejar-central">
      <div className="sysnote"><Icon name="truck" /><span>Entrégalo en la <b>taquilla de la central</b>. Aquí no se cobra ni se firma: el cliente lo recoge en su terminal.</span></div>
      <label style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>Guía del autobús (si te la dieron)
        <input value={guia} maxLength={30} onChange={(e) => setGuia(e.target.value)} placeholder="Opcional · Almacén la puede capturar después" autoComplete="off"
          style={{ padding: '9px 12px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13.5 }} data-testid="dejar-central-guia" />
      </label>
      {error && <div role="alert" className="ms" style={{ color: 'var(--danger)' }} data-testid="dejar-central-error">{error}</div>}
      <button className="btn entrega-ok" type="button" disabled={ocupado} onClick={() => void guardar()} data-testid="dejar-central-ok">
        <Icon name="check" /> {ocupado ? 'Guardando…' : 'Lo dejé en la central'}
      </button>
    </div>
  )
}

/** Almacén/Dirección: capturar o corregir la guía del autobús (y, si el chofer no lo marcó, dejarlo en la central). */
export function GuiaCentral({ shipmentId, status, guiaActual, folio, onListo, dejar = dejarEnCentral }: {
  shipmentId: string; status: string | null; guiaActual: string | null; folio: string
  onListo?: (texto: string) => void
  dejar?: typeof dejarEnCentral
}) {
  const [abierto, setAbierto] = useState(false)
  const [guia, setGuia] = useState(guiaActual ?? '')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enCentral = status === 'in_transit'
  const guardar = async () => {
    if (ocupado || (enCentral && !guia.trim())) return
    setOcupado(true); setError(null)
    const r = await dejar(shipmentId, guia.trim() || null)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setAbierto(false)
    onListo?.(enCentral ? `${folio}: guía ${r.guia ?? ''} guardada.` : `${folio} quedó en la central${r.guia ? ` · guía ${r.guia}` : ''}.`)
  }
  if (!abierto) {
    return (
      <button className="btn ghost sm" type="button" onClick={() => setAbierto(true)} data-testid="guia-central-abrir">
        <Icon name="truck" /> {enCentral ? (guiaActual ? 'Corregir guía del autobús' : 'Capturar guía del autobús') : 'Ya está en la central'}
      </button>
    )
  }
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="guia-central">
      <input value={guia} maxLength={30} onChange={(e) => setGuia(e.target.value)} placeholder={enCentral ? 'Guía del autobús' : 'Guía (opcional)'} aria-label="Guía del autobús" autoComplete="off"
        style={{ minWidth: 160, padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13 }} data-testid="guia-central-input" />
      <button className="btn sm" type="button" disabled={ocupado || (enCentral && !guia.trim())} onClick={() => void guardar()} data-testid="guia-central-guardar"><Icon name="check" /> {ocupado ? 'Guardando…' : 'Guardar'}</button>
      <button className="btn ghost sm" type="button" onClick={() => setAbierto(false)}>Cancelar</button>
      {error && <span role="alert" className="ms" style={{ color: 'var(--danger)' }} data-testid="guia-central-error">{error}</span>}
    </span>
  )
}
