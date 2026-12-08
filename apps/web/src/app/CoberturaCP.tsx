// COBERTURA POR C.P. (8 dic 2026, regla de Alberto) · escribes un código postal y dice si DHL y Estafeta llegan al día
// siguiente, qué días entregan y a qué hora. Mismo cuadro para Almacén y Seguimiento.
import React, { useState } from 'react'
import { Hoja } from './Hoja'
import { consultarCobertura, dhlDiaSiguiente, horaLlegada, siguienteHabil, type Cobertura } from '../data/ops/cobertura'

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const fecha = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); const f = new Date(Date.UTC(y, m - 1, d)); return `${DIAS[f.getUTCDay()]} ${d}/${String(m).padStart(2, '0')}` }
const Si = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => <span className={'pill ' + (ok ? 'p-ok' : 'p-warn')}>{children}</span>

export function BotonCobertura({ consultar = consultarCobertura }: { consultar?: typeof consultarCobertura }) {
  const [abierta, setAbierta] = useState(false)
  return <>
    <button className="btn ghost sm" type="button" onClick={() => setAbierta(true)} data-testid="cobertura-abrir">¿Llega mañana? (cobertura)</button>
    <Hoja abierta={abierta} onCerrar={() => setAbierta(false)} titulo="Cobertura por código postal" testid="cobertura"><CoberturaCP consultar={consultar} /></Hoja>
  </>
}

export function CoberturaCP({ consultar = consultarCobertura }: { consultar?: typeof consultarCobertura }) {
  const [cp, setCp] = useState('')
  const [cargando, setCargando] = useState(false)
  const [res, setRes] = useState<Cobertura | null>(null)
  const [error, setError] = useState<string | null>(null)
  const buscar = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setCargando(true); setError(null); setRes(null)
    const r = await consultar(cp)
    setCargando(false)
    if (r.ok) setRes(r.cobertura); else setError(r.error)
  }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Escribe el código postal del cliente: te dice si DHL y Estafeta llegan al día siguiente saliendo de Culiacán (hoy si es antes de las 3:30 pm; si no, el siguiente día hábil).</div>
      <form onSubmit={buscar} style={{ display: 'flex', gap: 8 }}>
        <input className="input" inputMode="numeric" maxLength={5} placeholder="Código postal" value={cp} onChange={(e) => setCp(e.target.value.replace(/\D/g, ''))} data-testid="cobertura-cp" style={{ flex: 1 }} />
        <button className="btn primary" type="submit" disabled={cargando || cp.length !== 5} data-testid="cobertura-buscar">{cargando ? 'Consultando…' : 'Consultar'}</button>
      </form>
      {error && <div style={{ color: 'var(--danger, #b91c1c)', fontSize: 13 }} data-testid="cobertura-error">{error}</div>}
      {res && <>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Saldría el <b>{fecha(res.salida)}</b> · día siguiente = <b>{fecha(siguienteHabil(res.salida))}</b></div>
        <div className="card" style={{ padding: '10px 12px' }} data-testid="cobertura-dhl">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}><b>DHL</b>{res.dhl.ok && <Si ok={dhlDiaSiguiente(res)}>{dhlDiaSiguiente(res) ? 'Llega al día siguiente' : 'No llega al día siguiente'}</Si>}</div>
          {!res.dhl.ok && <div style={{ fontSize: 13 }}>{res.dhl.error}</div>}
          {(res.dhl.servicios ?? []).map((s) => (
            <div key={s.codigo} style={{ fontSize: 13, display: 'flex', gap: 8 }}>
              <span style={{ flex: 1 }}>{s.nombre}</span>
              <span>llega {fecha(s.llega_fecha)}{horaLlegada(s) ? ` · ${horaLlegada(s)}` : ''}</span>
            </div>
          ))}
        </div>
        <div className="card" style={{ padding: '10px 12px' }} data-testid="cobertura-estafeta">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}><b>Estafeta</b>{res.estafeta.ok && <Si ok={!!res.estafeta.diaSiguiente}>{res.estafeta.diaSiguiente ? 'Tiene día siguiente' : 'Sin día siguiente'}</Si>}</div>
          {!res.estafeta.ok && <div style={{ fontSize: 13 }}>{res.estafeta.error}</div>}
          {res.estafeta.ok && <div style={{ fontSize: 13, display: 'grid', gap: 3 }}>
            {(res.estafeta.municipio || res.estafeta.estado) && <div>{[res.estafeta.municipio, res.estafeta.estado].filter(Boolean).join(', ')}{res.estafeta.plaza ? ` · sucursal más cercana: ${res.estafeta.plaza}` : ''}</div>}
            <div>Entrega: {(res.estafeta.dias ?? []).join(', ') || '—'}{res.estafeta.frecuencia ? ` (${res.estafeta.frecuencia.toLowerCase()})` : ''}</div>
            <div>Servicios: {(res.estafeta.servicios ?? []).join(', ') || '—'}</div>
            {res.estafeta.ocurreForzoso && <div style={{ color: 'var(--warn, #b45309)', fontWeight: 600 }}>Ocurre forzoso: el cliente lo recoge en sucursal, no llega a domicilio.</div>}
            {res.estafeta.reexpedicion && <div style={{ color: 'var(--warn, #b45309)', fontWeight: 600 }}>Cobra reexpedición (zona lejana).</div>}
          </div>}
        </div>
      </>}
    </div>
  )
}
