// AUTOBÚS SOLO CIUDAD (4 dic 2026, Roberto: «por Norte de Sinaloa no necesitamos código postal ni calle ni número; la
// ciudad sí»). Con ETN, Unidos de Sinaloa o Norte de Sinaloa el paquete se recoge en la TERMINAL de la ciudad destino:
// en lugar del domicilio completo se piden cuatro datos. La ciudad sugiere las que ya se usaron (un toque, sin errores
// de dedo) y se puede escribir una nueva. Quién recoge y su teléfono vienen del cliente.
import React, { useEffect, useId, useRef, useState } from 'react'
import { ciudadesTerminal, faltantesTerminal, NOMBRE_AUTOBUS, normalizarCiudad, type CiudadSugerida, type DestinoTerminal, type PaqAutobus } from '../data/ops/terminalAutobus'

export const destinoVacio = (recibe?: string | null, telefono?: string | null): DestinoTerminal =>
  ({ ciudad: '', estado: 'Sinaloa', recibe: (recibe ?? '').trim(), telefono: (telefono ?? '').trim() })

export function DestinoTerminalForm({ paqueteria, value, onChange, cargarCiudades = ciudadesTerminal, testId = 'terminal' }: {
  paqueteria: PaqAutobus
  value: DestinoTerminal
  onChange: (t: DestinoTerminal) => void
  /** Inyectable en pruebas (por defecto, las ciudades ya usadas del servidor). */
  cargarCiudades?: (paq: PaqAutobus) => Promise<CiudadSugerida[]>
  testId?: string
}) {
  const [ciudades, setCiudades] = useState<CiudadSugerida[]>([])
  const [tocado, setTocado] = useState(false)
  const lista = useId()
  const valueRef = useRef(value); valueRef.current = value
  useEffect(() => {
    let vivo = true
    void cargarCiudades(paqueteria).then((c) => { if (vivo) setCiudades(c) })
    return () => { vivo = false }
  }, [paqueteria])   // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof DestinoTerminal, v: string) => onChange({ ...valueRef.current, [k]: v })
  // Al elegir una ciudad sugerida (o salir del campo) se deja en su forma limpia y, si se conoce, con su estado.
  const fijarCiudad = (txt: string) => {
    const c = normalizarCiudad(txt)
    const s = ciudades.find((x) => x.ciudad === c)
    onChange({ ...valueRef.current, ciudad: c, ...(s ? { estado: s.estado } : {}) })
  }
  const faltan = faltantesTerminal(value)
  const campo: React.CSSProperties = { width: '100%', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 9, fontSize: 13.5 }
  return (
    <div data-testid={testId} style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid ' + (faltan.length && tocado ? 'var(--warn)' : 'var(--line)'), borderRadius: 10, background: 'var(--surface-2, #fafafa)' }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Se recoge en la terminal de <b>{NOMBRE_AUTOBUS[paqueteria]}</b>: no hace falta calle ni código postal.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 8 }}>
        <label style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>Ciudad
          <input style={campo} value={value.ciudad} list={lista} maxLength={80} autoComplete="off" placeholder="p. ej. Los Mochis" data-testid={`${testId}-ciudad`}
            onChange={(e) => { const t = e.target.value; if (ciudades.some((x) => x.ciudad === t)) fijarCiudad(t); else set('ciudad', t) }}
            onBlur={(e) => { setTocado(true); if (e.target.value.trim()) fijarCiudad(e.target.value) }} />
          <datalist id={lista} data-testid={`${testId}-sugerencias`}>
            {ciudades.map((c) => <option key={`${c.ciudad}|${c.estado}`} value={c.ciudad}>{c.estado !== 'Sinaloa' ? c.estado : ''}</option>)}
          </datalist>
        </label>
        <label style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>Estado
          <input style={campo} value={value.estado} maxLength={60} data-testid={`${testId}-estado`} onChange={(e) => set('estado', e.target.value)} onBlur={(e) => set('estado', normalizarCiudad(e.target.value) || 'Sinaloa')} />
        </label>
      </div>
      {ciudades.length > 0 && !value.ciudad.trim() && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} data-testid={`${testId}-rapidas`}>
          {ciudades.slice(0, 6).map((c) => (
            <button key={`${c.ciudad}|${c.estado}`} type="button" className="btn ghost sm" onClick={() => fijarCiudad(c.ciudad)} data-testid={`${testId}-rapida`}>{c.ciudad}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 8 }}>
        <label style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>Quién recoge
          <input style={campo} value={value.recibe} maxLength={120} data-testid={`${testId}-recibe`} onChange={(e) => set('recibe', e.target.value)} onBlur={() => setTocado(true)} />
        </label>
        <label style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>Teléfono
          <input style={campo} value={value.telefono} inputMode="tel" maxLength={20} placeholder="10 dígitos" data-testid={`${testId}-telefono`} onChange={(e) => set('telefono', e.target.value)} onBlur={() => setTocado(true)} />
        </label>
      </div>
      {faltan.length > 0 && <div role="status" style={{ fontSize: 11.5, color: 'var(--warn, #b45309)' }} data-testid={`${testId}-falta`}>Falta: {faltan.join(', ')}.</div>}
    </div>
  )
}
