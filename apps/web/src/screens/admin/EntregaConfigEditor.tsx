// ENT-CFG · Regla de entrega (Dirección, en Configuración): corte de salida, flete foráneo y local con sus mínimos, C.P. locales,
// días de salida de paquetería y chofer, tránsito de DHL/T1 y dónde se recoge en sucursal. Hasta hoy estos valores solo vivían
// en la base de datos (migración 171); el servidor sigue siendo la autoridad (entrega_config_guardar valida y audita).
import React, { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { guardarConfigEntrega, verConfigEntrega, type EntregaConfig } from '../../data/ops/entrega'

const DIAS: Array<[number, string]> = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [7, 'D']]
const NOMBRE_DIA: Record<number, string> = { 1: 'lunes', 2: 'martes', 3: 'miércoles', 4: 'jueves', 5: 'viernes', 6: 'sábado', 7: 'domingo' }

interface Form {
  corte: string; foraneo_gratis_desde: string; foraneo_costo: string; local_gratis_desde: string; local_costo: string
  cp_local_desde: string; cp_local_hasta: string; dias_paqueteria: number[]; dias_chofer: number[]; dias_entrega_foranea: number[]
  /** ENT-CPX · CP extra locales, como texto "80301, 80308" mientras se edita. */
  cp_local_extra: string
  dhl_transito_min: string; dhl_transito_max: string; t1_activo: boolean; t1_transito_min: string; t1_transito_max: string
  estafeta_activo: boolean; estafeta_transito_min: string; estafeta_transito_max: string   // PAQ-SIMPLE
  etn_activo: boolean; tus_activo: boolean; tns_activo: boolean; autobus_transito_min: string; autobus_transito_max: string   // PAQ-AUTOBÚS
  local_mismo_dia: boolean; recoge_lugar: string; recoge_horario: string
  /** ENT-H · bloques "10:30-13:30, 15:30-17:30", intervalo, cupo, margen y días hacia adelante (texto mientras se edita). */
  horario_franjas: string; horario_intervalo_min: string; horario_cupo: string; horario_margen_min: string; horario_dias_adelante: string
}
/** ENT-CPX · "80301, 80308" ⇄ ['80301','80308'] (null si algún CP no tiene 5 dígitos). */
export function textoACps(s: string): string[] | null {
  const partes = s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
  if (partes.length > 50 || partes.some((x) => !/^\d{5}$/.test(x))) return null
  return [...new Set(partes)].sort()
}
/** "10:30-13:30, 15:30-17:30" ⇄ [{desde,hasta}] */
export function franjasATexto(f: Array<{ desde: string; hasta: string }> | null | undefined): string { return (f ?? []).map((x) => `${x.desde}-${x.hasta}`).join(', ') }
export function textoAFranjas(s: string): Array<{ desde: string; hasta: string }> | null {
  const partes = s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)
  if (partes.length === 0 || partes.length > 6) return null
  const out: Array<{ desde: string; hasta: string }> = []
  for (const p of partes) {
    const m = /^(\d{1,2}):(\d{2})\s*(?:-|–|a)\s*(\d{1,2}):(\d{2})$/.exec(p)
    if (!m) return null
    const desde = `${m[1].padStart(2, '0')}:${m[2]}`, hasta = `${m[3].padStart(2, '0')}:${m[4]}`
    if (Number(m[1]) > 23 || Number(m[3]) > 23 || Number(m[2]) > 59 || Number(m[4]) > 59 || desde >= hasta) return null
    out.push({ desde, hasta })
  }
  return out
}
const aForm = (c: EntregaConfig): Form => ({
  corte: String(c.corte).slice(0, 5), foraneo_gratis_desde: String(c.foraneo_gratis_desde), foraneo_costo: String(c.foraneo_costo), local_gratis_desde: String(c.local_gratis_desde), local_costo: String(c.local_costo),
  cp_local_desde: c.cp_local_desde, cp_local_hasta: c.cp_local_hasta, cp_local_extra: (c.cp_local_extra ?? []).join(', '), dias_paqueteria: [...c.dias_paqueteria], dias_chofer: [...c.dias_chofer], dias_entrega_foranea: [...c.dias_entrega_foranea],
  dhl_transito_min: String(c.dhl_transito_min), dhl_transito_max: String(c.dhl_transito_max), t1_activo: c.t1_activo, t1_transito_min: String(c.t1_transito_min), t1_transito_max: String(c.t1_transito_max),
  estafeta_activo: c.estafeta_activo ?? true, estafeta_transito_min: String(c.estafeta_transito_min ?? 2), estafeta_transito_max: String(c.estafeta_transito_max ?? 4),
  etn_activo: c.etn_activo ?? true, tus_activo: c.tus_activo ?? true, tns_activo: c.tns_activo ?? true, autobus_transito_min: String(c.autobus_transito_min ?? 1), autobus_transito_max: String(c.autobus_transito_max ?? 2),
  local_mismo_dia: c.local_mismo_dia, recoge_lugar: c.recoge_lugar, recoge_horario: c.recoge_horario,
  horario_franjas: franjasATexto(c.horario_franjas), horario_intervalo_min: String(c.horario_intervalo_min ?? 30), horario_cupo: String(c.horario_cupo ?? 1), horario_margen_min: String(c.horario_margen_min ?? 60), horario_dias_adelante: String(c.horario_dias_adelante ?? 7),
})
const num = (s: string) => Number(String(s).replace(/[$,\s]/g, ''))
const entero = (s: string, min: number, max: number) => { const n = Number(s); return Number.isInteger(n) && n >= min && n <= max }
/** Qué está mal, en palabras; null si todo sirve. */
export function validarEntrega(f: Form): string | null {
  if (!/^\d{2}:\d{2}$/.test(f.corte)) return 'La hora de corte debe ser HH:MM.'
  for (const [k, v] of [['foráneo gratis desde', f.foraneo_gratis_desde], ['costo foráneo', f.foraneo_costo], ['local gratis desde', f.local_gratis_desde], ['costo local', f.local_costo]] as Array<[string, string]>) {
    if (!Number.isFinite(num(v)) || num(v) < 0) return `El monto "${k}" debe ser un número de 0 en adelante.`
  }
  if (!/^\d{5}$/.test(f.cp_local_desde) || !/^\d{5}$/.test(f.cp_local_hasta)) return 'Los códigos postales locales deben tener 5 dígitos.'
  if (f.cp_local_desde > f.cp_local_hasta) return 'El C.P. "hasta" debe ser mayor o igual que el "desde".'
  if (!textoACps(f.cp_local_extra)) return 'C.P. locales extra: escribe códigos de 5 dígitos separados por coma (máximo 50).'
  if (f.dias_paqueteria.length === 0) return 'Elige al menos un día de salida de paquetería.'
  if (f.dias_chofer.length === 0) return 'Elige al menos un día de salida del chofer.'
  if (f.dias_entrega_foranea.length === 0) return 'Elige al menos un día en que la paquetería entrega.'
  if (!entero(f.dhl_transito_min, 0, 30) || !entero(f.dhl_transito_max, 0, 30) || Number(f.dhl_transito_min) > Number(f.dhl_transito_max)) return 'Tránsito DHL: días enteros de 0 a 30, mínimo ≤ máximo.'
  if (!entero(f.estafeta_transito_min, 0, 30) || !entero(f.estafeta_transito_max, 0, 30) || Number(f.estafeta_transito_min) > Number(f.estafeta_transito_max)) return 'Tránsito Estafeta: días enteros de 0 a 30, mínimo ≤ máximo.'
  if (!entero(f.autobus_transito_min, 0, 30) || !entero(f.autobus_transito_max, 0, 30) || Number(f.autobus_transito_min) > Number(f.autobus_transito_max)) return 'Tránsito de autobús: días enteros de 0 a 30, mínimo ≤ máximo.'
  if (!entero(f.t1_transito_min, 0, 30) || !entero(f.t1_transito_max, 0, 30) || Number(f.t1_transito_min) > Number(f.t1_transito_max)) return 'Tránsito T1: días enteros de 0 a 30, mínimo ≤ máximo.'
  if (f.recoge_lugar.trim().length < 3 || f.recoge_horario.trim().length < 3) return 'Escribe dónde y a qué hora se recoge en sucursal.'
  if (!textoAFranjas(f.horario_franjas)) return 'Bloques de entrega: escribe horas como "10:30-13:30, 15:30-17:30" (cada bloque termina después de empezar).'
  if (!entero(f.horario_intervalo_min, 10, 120)) return 'El intervalo de los horarios de entrega va de 10 a 120 minutos.'
  if (!entero(f.horario_cupo, 1, 20)) return 'Entregas por horario: de 1 a 20.'
  if (!entero(f.horario_margen_min, 0, 480)) return 'El margen del mismo día va de 0 a 480 minutos.'
  if (!entero(f.horario_dias_adelante, 1, 30)) return 'Días que se agendan hacia adelante: de 1 a 30.'
  return null
}
const aDatos = (f: Form): Partial<EntregaConfig> => ({
  corte: f.corte, foraneo_gratis_desde: num(f.foraneo_gratis_desde), foraneo_costo: num(f.foraneo_costo), local_gratis_desde: num(f.local_gratis_desde), local_costo: num(f.local_costo),
  cp_local_desde: f.cp_local_desde, cp_local_hasta: f.cp_local_hasta, cp_local_extra: textoACps(f.cp_local_extra) ?? undefined, dias_paqueteria: [...f.dias_paqueteria].sort(), dias_chofer: [...f.dias_chofer].sort(), dias_entrega_foranea: [...f.dias_entrega_foranea].sort(),
  dhl_transito_min: Number(f.dhl_transito_min), dhl_transito_max: Number(f.dhl_transito_max), t1_activo: f.t1_activo, t1_transito_min: Number(f.t1_transito_min), t1_transito_max: Number(f.t1_transito_max),
  estafeta_activo: f.estafeta_activo, estafeta_transito_min: Number(f.estafeta_transito_min), estafeta_transito_max: Number(f.estafeta_transito_max),
  etn_activo: f.etn_activo, tus_activo: f.tus_activo, tns_activo: f.tns_activo, autobus_transito_min: Number(f.autobus_transito_min), autobus_transito_max: Number(f.autobus_transito_max),
  local_mismo_dia: f.local_mismo_dia, recoge_lugar: f.recoge_lugar.trim(), recoge_horario: f.recoge_horario.trim(),
  horario_franjas: textoAFranjas(f.horario_franjas) ?? undefined, horario_intervalo_min: Number(f.horario_intervalo_min), horario_cupo: Number(f.horario_cupo), horario_margen_min: Number(f.horario_margen_min), horario_dias_adelante: Number(f.horario_dias_adelante),
})
const diasTexto = (d: number[]) => d.length === 7 ? 'todos los días' : d.length === 0 ? 'ningún día' : [...d].sort().map((x) => NOMBRE_DIA[x]).join(', ')

function Dias({ valor, onChange, etiqueta, testid }: { valor: number[]; onChange: (d: number[]) => void; etiqueta: string; testid: string }) {
  return (
    <div className="ecfg-diasem" data-testid={testid}>
      <span className="ecfg-et">{etiqueta}</span>
      <div role="group" aria-label={etiqueta} style={{ display: 'flex', gap: 4, flexWrap: 'nowrap' }}>
        {DIAS.map(([n, l]) => {
          const on = valor.includes(n)
          return <button key={n} type="button" aria-pressed={on} aria-label={NOMBRE_DIA[n]} onClick={() => onChange(on ? valor.filter((x) => x !== n) : [...valor, n])}
            style={{ minWidth: 34, minHeight: 34, borderRadius: 9, border: '1px solid var(--line)', background: on ? 'var(--green)' : 'var(--card, #fff)', color: on ? '#fff' : 'inherit', fontFamily: 'inherit', fontWeight: 600, cursor: 'pointer' }}>{l}</button>
        })}
      </div>
      <span className="ecfg-nota">{diasTexto(valor)}</span>
    </div>
  )
}

export function EntregaConfigEditor({ ver = verConfigEntrega, guardar = guardarConfigEntrega }: { ver?: typeof verConfigEntrega; guardar?: typeof guardarConfigEntrega }) {
  const [form, setForm] = useState<Form | null>(null)
  const [base, setBase] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { let vivo = true; void ver().then((r) => { if (!vivo) return; if (r.ok) { const f = aForm(r.data); setForm(f); setBase(JSON.stringify(f)) } else setError(r.error) }); return () => { vivo = false } }, [ver])
  if (!form) return <div className="card" data-testid="entrega-config">{error ? <div role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</div> : <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>Cargando la regla de entrega…</span>}</div>
  const f = form
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setForm({ ...f, [k]: v })
  const texto = <K extends keyof Form>(k: K) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...f, [k]: e.target.value })
  const problema = validarEntrega(f)
  const dirty = JSON.stringify(f) !== base
  const enviar = async () => {
    if (problema || ocupado || !dirty) return
    setOcupado(true); setError(null); setAviso(null)
    const r = await guardar(aDatos(f))
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    const nf = aForm(r.data); setForm(nf); setBase(JSON.stringify(nf)); setAviso('Regla de entrega guardada. Aplica a los pedidos nuevos desde ahora.')
  }
  const n = (k: keyof Form, etiqueta: string, ancho = 64, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) =>
    <input className="ecfg-in" style={{ width: ancho }} inputMode="numeric" value={f[k] as string} onChange={texto(k)} aria-label={etiqueta} {...extra} />
  const dias = (min: keyof Form, max: keyof Form, nombre: string, apagado = false) => (
    <span className="ecfg-dias">llega en {n(min, `${nombre} tránsito mínimo`, 48, { disabled: apagado })} a {n(max, `${nombre} tránsito máximo`, 48, { disabled: apagado })} días</span>
  )
  const marca = (k: 'estafeta_activo' | 'etn_activo' | 'tus_activo' | 'tns_activo' | 't1_activo', nombre: string, etiqueta: string) => (
    <label className="ecfg-check"><input type="checkbox" checked={f[k]} onChange={(e) => set(k)(e.target.checked)} aria-label={etiqueta} /> {nombre}</label>
  )
  return (
    <div className="ecfg" data-testid="entrega-config">
      <p className="ecfg-intro">Lo que ven el doctor en el portal, el vendedor en la caja y Almacén al empacar. Los montos incluyen IVA.</p>

      <section className="card ecfg-sec">
        <h4>Cuánto cuesta el envío</h4>
        <div className="ecfg-dos">
          <div className="ecfg-caja">
            <b>Foráneo (paquetería)</b>
            <div className="ecfg-frase">Gratis desde $ {n('foraneo_gratis_desde', 'Foráneo gratis desde', 90, { inputMode: 'decimal' })}</div>
            <div className="ecfg-frase">Si no llega, cuesta $ {n('foraneo_costo', 'Costo foráneo', 90, { inputMode: 'decimal' })}</div>
          </div>
          <div className="ecfg-caja">
            <b>Local (chofer en Culiacán)</b>
            <div className="ecfg-frase">Gratis desde $ {n('local_gratis_desde', 'Local gratis desde', 90, { inputMode: 'decimal' })}</div>
            <div className="ecfg-frase">Si no llega, cuesta $ {n('local_costo', 'Costo local', 90, { inputMode: 'decimal' })}</div>
            <small>Abajo del mínimo el doctor recoge; este costo solo lo usa el vendedor.</small>
          </div>
        </div>
      </section>
      <section className="card ecfg-sec">
        <h4>Qué cuenta como local</h4>
        <div className="ecfg-frase">C.P. del {n('cp_local_desde', 'C.P. local desde', 80, { maxLength: 5 })} al {n('cp_local_hasta', 'C.P. local hasta', 80, { maxLength: 5 })}</div>
        <div className="ecfg-frase ecfg-ancho">y además <input className="ecfg-in" style={{ flex: 1, minWidth: 180 }} inputMode="numeric" value={f.cp_local_extra} onChange={texto('cp_local_extra')} placeholder="80301, 80308, 80316" aria-label="Otros C.P. locales" /></div>
        <small>Los de «y además» van separados por coma.</small>
      </section>
      <section className="card ecfg-sec ecfg-ancha">
        <h4>Cuándo sale</h4>
        <div className="ecfg-frase">Lo que se paga antes de las <input className="ecfg-in" style={{ width: 120 }} type="time" value={f.corte} onChange={texto('corte')} aria-label="Corte de salida" /> sale ese día; después, al siguiente.</div>
        <div className="ecfg-tres">
          <Dias etiqueta="Sale la paquetería (recolección)" valor={f.dias_paqueteria} onChange={set('dias_paqueteria')} testid="dias-paqueteria" />
          <Dias etiqueta="Entrega la paquetería" valor={f.dias_entrega_foranea} onChange={set('dias_entrega_foranea')} testid="dias-entrega" />
          <Dias etiqueta="Sale el chofer (local y recoger)" valor={f.dias_chofer} onChange={set('dias_chofer')} testid="dias-chofer" />
        </div>
        <label className="ecfg-check"><input type="checkbox" checked={f.local_mismo_dia} onChange={(e) => set('local_mismo_dia')(e.target.checked)} aria-label="El chofer entrega el mismo día" /> El chofer entrega el mismo día que sale</label>
      </section>
      <section className="card ecfg-sec">
        <h4>Paqueterías que se ofrecen</h4>
        <div className="ecfg-tabla">
          <div className="ecfg-fila"><span className="ecfg-check"><input type="checkbox" checked disabled aria-label="DHL siempre" /> DHL</span>{dias('dhl_transito_min', 'dhl_transito_max', 'DHL')}</div>
          <div className="ecfg-fila">{marca('estafeta_activo', 'Estafeta', 'Estafeta activo')}{dias('estafeta_transito_min', 'estafeta_transito_max', 'Estafeta', !f.estafeta_activo)}</div>
          <div className="ecfg-fila"><span className="ecfg-bus">{marca('etn_activo', 'ETN', 'ETN activo')}{marca('tus_activo', 'Unidos de Sinaloa', 'Unidos de Sinaloa activo')}{marca('tns_activo', 'Norte de Sinaloa', 'Norte de Sinaloa activo')}</span>{dias('autobus_transito_min', 'autobus_transito_max', 'Autobús')}</div>
          <div className="ecfg-fila">{marca('t1_activo', 'T1', 'T1 activo')}{dias('t1_transito_min', 't1_transito_max', 'T1', !f.t1_activo)}</div>
        </div>
        <small>Con esos días se le promete al doctor la fecha de llegada.</small>
      </section>
      <section className="card ecfg-sec" data-testid="entrega-horarios-cfg">
        <h4>Horarios del chofer</h4>
        <small className="ecfg-sub">Al vender una entrega local se elige uno de estos horarios y queda apartado.</small>
        <div className="ecfg-frase ecfg-ancho">Bloques <input className="ecfg-in" style={{ flex: 1, minWidth: 180 }} value={f.horario_franjas} onChange={texto('horario_franjas')} aria-label="Bloques de entrega" placeholder="10:30-13:30, 15:30-17:30" /></div>
        <div className="ecfg-frase">Un horario cada {n('horario_intervalo_min', 'Intervalo de horarios', 56, { type: 'number', min: 10, max: 120, step: 5 })} min, con {n('horario_cupo', 'Entregas por horario', 56, { type: 'number', min: 1, max: 20 })} entregas cada uno.</div>
        <div className="ecfg-frase">Para el mismo día, al menos {n('horario_margen_min', 'Margen del mismo día', 64, { type: 'number', min: 0, max: 480, step: 15 })} min antes; se agenda hasta {n('horario_dias_adelante', 'Días hacia adelante', 56, { type: 'number', min: 1, max: 30 })} días adelante.</div>
      </section>
      <section className="card ecfg-sec ecfg-ancha">
        <h4>Recoger en sucursal</h4>
        <div className="ecfg-dos">
          <label className="ecfg-campo">Dónde<input className="ecfg-in" maxLength={200} value={f.recoge_lugar} onChange={texto('recoge_lugar')} aria-label="Lugar para recoger" placeholder="Mía Plaza Perisur, Nuevo Mundo 1045-17, 80197 Culiacán" /></label>
          <label className="ecfg-campo">Horario<input className="ecfg-in" maxLength={200} value={f.recoge_horario} onChange={texto('recoge_horario')} aria-label="Horario para recoger" placeholder="Lunes a sábado de 10:00 a 18:00" /></label>
        </div>
        <small>Es la dirección que dan la IA y el botón «Mandar ubicación».</small>
      </section>

      <div className="ecfg-guardar">
        <button className="btn btn-primary" type="button" onClick={enviar} disabled={!!problema || ocupado || !dirty} data-testid="entrega-guardar"><Save size={15} /> {ocupado ? 'Guardando…' : 'Guardar cambios'}</button>
        {!dirty && !aviso && <span className="ecfg-nota">Sin cambios.</span>}
        {problema && dirty && <span role="alert" style={{ fontSize: 12.5, color: 'var(--warn)' }} data-testid="entrega-problema">{problema}</span>}
        {error && <span role="alert" style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</span>}
        {aviso && !dirty && <span role="status" style={{ fontSize: 12.5, color: 'var(--green-deep)' }} data-testid="entrega-aviso">{aviso}</span>}
      </div>
    </div>
  )
}
