// OCURRE DHL (28 dic 2026, Alberto: «que si es un ocurre, que busque que sea un ocurre real y lo marque en la guía»).
// Antes el Ocurre se escribía a mano en las referencias y la dirección de la sucursal se tecleaba (o se copiaba de
// Google). Ahora se elige de la lista REAL de DHL cerca del C.P. del cliente: el ID de la sucursal viaja con el pedido,
// el servidor lo vuelve a confirmar con DHL al hacer la guía y, si DHL no la confirma, la guía no se hace.
// Lo usan la venta (Nuevo pedido), «Cambiar quién recibe o domicilio» y la ventana de la guía (Almacén).
import React, { useEffect, useRef, useState } from 'react'
import { Icon } from './icons'
import { buscarSucursalesDhl, type SucursalDhl } from '../data/shipping/provider'

export type BuscarSucursales = typeof buscarSucursalesDhl

export function SucursalDhlPicker({ cp, city, state, value, onChange, buscar = buscarSucursalesDhl, testId = 'suc' }: {
  cp?: string | null; city?: string | null; state?: string | null
  value: SucursalDhl | null
  onChange: (s: SucursalDhl | null) => void
  buscar?: BuscarSucursales
  testId?: string
}) {
  const [cpBusca, setCpBusca] = useState(cp ?? '')
  const [lista, setLista] = useState<SucursalDhl[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cambiando, setCambiando] = useState(!value)
  const pedida = useRef(0)

  const correr = async (c: string) => {
    const n = ++pedida.current
    setCargando(true); setError(null)
    try {
      const r = await buscar({ cp: /^\d{5}$/.test(c) ? c : null, city: city ?? null, state: state ?? null })
      if (n === pedida.current) setLista(r)
    } catch (e) {
      if (n === pedida.current) { setLista(null); setError((e as Error).message || 'DHL no respondió.') }
    }
    if (n === pedida.current) setCargando(false)
  }
  // Busca sola con el C.P. del domicilio (o la ciudad) en cuanto se abre.
  useEffect(() => { setCpBusca(cp ?? ''); if (cambiando && (/^\d{5}$/.test(cp ?? '') || city)) void correr(cp ?? '') }, [cp, city])   // eslint-disable-line react-hooks/exhaustive-deps

  if (value && !cambiando) {
    return (
      <div data-testid={`${testId}-elegida`} style={tarjeta(true)}>
        <Icon name="check" style={{ width: 16, height: 16, color: 'var(--green-deep)', flexShrink: 0, marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <Datos s={value} />
          <span style={{ display: 'block', fontSize: 12, color: 'var(--green-deep)', marginTop: 4 }}>Confirmada en la lista de DHL. La guía irá a esta sucursal y dirá OCURRE.</span>
        </span>
        <button type="button" className="btn ghost sm" onClick={() => { setCambiando(true); if (!lista) void correr(cpBusca) }} data-testid={`${testId}-cambiar`}>Cambiar</button>
      </div>
    )
  }

  return (
    <div data-testid={`${testId}-buscar`}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 12, color: 'var(--ink-3)', flex: '1 1 140px' }}>C.P. para buscar sucursales DHL
          <input className="mod-input" style={{ marginTop: 4 }} inputMode="numeric" maxLength={5} value={cpBusca}
            onChange={(e) => setCpBusca(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void correr(cpBusca) } }} data-testid={`${testId}-cp`} />
        </label>
        <button type="button" className="btn ghost sm" style={{ minHeight: 40 }} disabled={cargando || (!/^\d{5}$/.test(cpBusca) && !city)} onClick={() => void correr(cpBusca)} data-testid={`${testId}-buscar-btn`}>
          <Icon name="search" style={{ width: 13, height: 13 }} /> {cargando ? 'Buscando en DHL…' : 'Buscar'}
        </button>
      </div>
      {error && <div role="alert" className="ms" style={{ color: 'var(--danger)', marginTop: 8 }} data-testid={`${testId}-error`}>DHL no respondió: {error} Sin la sucursal confirmada no se puede hacer la guía; intenta de nuevo.</div>}
      {lista && lista.length === 0 && !cargando && <div className="ms" style={{ color: 'var(--warn)', marginTop: 8 }} data-testid={`${testId}-vacia`}>DHL no tiene sucursales para recoger cerca de ese C.P. Prueba con otro C.P. de la misma ciudad.</div>}
      {lista && lista.length > 0 && (
        <div role="radiogroup" aria-label="Sucursales DHL" style={{ display: 'grid', gap: 8, marginTop: 10 }} data-testid={`${testId}-lista`}>
          {lista.map((s) => {
            const on = value?.id === s.id
            return (
              <button key={s.id} type="button" role="radio" aria-checked={on} style={{ ...tarjeta(on), textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', width: '100%' }}
                onClick={() => { onChange(s); setCambiando(false) }} data-testid={`${testId}-op-${s.id}`}>
                <span aria-hidden style={{ width: 16, height: 16, borderRadius: 999, border: '2px solid ' + (on ? 'var(--green-deep)' : 'var(--line-strong, #9aa3a0)'), background: on ? 'var(--green-deep)' : 'transparent', flexShrink: 0, marginTop: 2 }} />
                <span style={{ flex: 1, minWidth: 0 }}><Datos s={s} /></span>
              </button>
            )
          })}
        </div>
      )}
      {value && <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setCambiando(false)}>Dejar {value.nombre}</button>}
    </div>
  )
}

function Datos({ s }: { s: SucursalDhl }) {
  return (
    <>
      <b style={{ display: 'block', fontSize: 13.5 }}>{s.nombre} <span style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--ink-3)', letterSpacing: '.04em' }}>· {s.id}</span></b>
      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-2)' }}>{[s.line1, s.colonia, `C.P. ${s.cp}`, s.city, s.state].filter(Boolean).join(', ')}</span>
      {(s.horario || s.distancia) && <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{[s.horario, s.distancia ? `a ${s.distancia}` : null].filter(Boolean).join(' · ')}</span>}
    </>
  )
}

const tarjeta = (on: boolean): React.CSSProperties => ({
  display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 12,
  border: '1px solid ' + (on ? 'var(--green-deep)' : 'var(--line)'), background: on ? 'var(--ok-bg, #EAF4EC)' : 'var(--cp-surface, #fff)', color: 'var(--ink)',
})

/** Avisos de quién recibe con el mismo dibujo por nivel (Similitud): bloquea = rojo, ojo = ámbar, info = neutro. */
export function AvisosRecibe({ avisos, testId = 'recibe-avisos' }: { avisos: Array<{ nivel: 'bloquea' | 'ojo' | 'info'; clave: string; texto: string }>; testId?: string }) {
  if (!avisos.length) return null
  const estilo = { bloquea: { bg: 'var(--danger-bg, #fdecec)', fg: 'var(--danger, #b42318)', icon: 'x' }, ojo: { bg: 'var(--warn-bg, #fff7ed)', fg: 'var(--warn, #b45309)', icon: 'bell' }, info: { bg: 'var(--cp-surface-2, #f4f6f5)', fg: 'var(--ink-2)', icon: 'usercheck' } } as const
  const orden = { bloquea: 0, ojo: 1, info: 2 }
  return (
    <div style={{ display: 'grid', gap: 6, marginBottom: 12 }} data-testid={testId}>
      {[...avisos].sort((a, b) => orden[a.nivel] - orden[b.nivel]).map((a) => (
        <div key={a.clave} role={a.nivel === 'bloquea' ? 'alert' : undefined} data-testid={`${testId}-${a.clave}`} data-nivel={a.nivel}
          style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '8px 10px', borderRadius: 10, background: estilo[a.nivel].bg, color: estilo[a.nivel].fg, fontSize: 12.5, lineHeight: 1.4 }}>
          <Icon name={estilo[a.nivel].icon} style={{ width: 14, height: 14, flexShrink: 0, marginTop: 2 }} />
          <span>{a.nivel === 'bloquea' ? <b>{a.texto}</b> : a.texto}</span>
        </div>
      ))}
    </div>
  )
}
