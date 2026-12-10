// EXAMEN DEL ROBOTSITO (10 dic 2026, David). Dirección corre preguntas reales por rol; cada una pasa por el asistente de siempre y
// un juez la califica contra lo que debe decir. Sirve para saber qué contesta bien y qué hay que enseñarle antes de confiar en él.
import React, { useRef, useState } from 'react'
import { Play, Square, ChevronDown, ChevronRight } from 'lucide-react'
import { PageHead } from '../../app/PageHead'
import { ExportButton } from '../../app/ExportButton'
import { supabase } from '../../lib/supabase'
import { textoRico, mensajeError } from '../../app/AsistenteEquipo'

export interface ResultadoExamen { id: string; rol: string; pregunta: string; criterio?: string; respuesta?: string; herramientas?: string[]; aprobado: boolean | null; motivo: string }
type Invocar = (fn: string, opts: { body: Record<string, unknown> }) => Promise<{ data: unknown; error: unknown }>
const invocarPorDefecto: Invocar = (fn, opts) => supabase.functions.invoke(fn, opts) as unknown as Promise<{ data: unknown; error: unknown }>
const ROL: Record<string, string> = { admin: 'Dirección', pos: 'Ventas', warehouse: 'Almacén', packing: 'Auxiliar', driver: 'Chofer' }

export function ExamenRobot({ invocar = invocarPorDefecto }: { invocar?: Invocar }) {
  const [res, setRes] = useState<ResultadoExamen[]>([])
  const [total, setTotal] = useState(0)
  const [corriendo, setCorriendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<string | null>(null)
  const parar = useRef(false)

  const correr = async () => {
    setError(null); setRes([]); setCorriendo(true); parar.current = false
    const l = await invocar('asistente-examen', { body: { lista: true } })
    const lista = (l.data as { preguntas?: Array<{ id: string; rol: string; pregunta: string }> } | null)?.preguntas
    if (l.error || !lista) { setError(mensajeError(l.error)); setCorriendo(false); return }
    setTotal(lista.length)
    for (let i = 0; i < lista.length && !parar.current; i++) {
      const r = await invocar('asistente-examen', { body: { indice: i } })
      const d = r.data as ResultadoExamen | null
      const fila: ResultadoExamen = r.error || !d ? { ...lista[i], aprobado: null, motivo: mensajeError(r.error) } : d
      setRes((x) => [...x, fila])
      if (r.error && (r.error as { context?: { status?: number } }).context?.status === 429) { setError('Se acabó el presupuesto de hoy del asistente.'); break }
    }
    setCorriendo(false)
  }

  const ok = res.filter((r) => r.aprobado === true).length
  const porRol = Object.entries(res.reduce<Record<string, { ok: number; n: number }>>((m, r) => { const k = r.rol; m[k] = m[k] ?? { ok: 0, n: 0 }; m[k].n++; if (r.aprobado) m[k].ok++; return m }, {}))

  return (
    <div className="grid" style={{ gap: 16 }}>
      <PageHead title="Examen del robot">
        Preguntas reales de cada rol para el robotsito. Cada respuesta la califica un revisor contra lo que debe decir. Las consultas
        corren con tu usuario (Dirección), así que aquí se mide si <b>sabe resolver</b>; lo que cada rol puede ver lo cuida la base.
      </PageHead>
      <div className="card ex-barra">
        {corriendo
          ? <button className="btn ghost" type="button" onClick={() => { parar.current = true }}><Square size={14} /> Detener</button>
          : <button className="btn" type="button" onClick={() => void correr()} data-testid="ex-correr"><Play size={14} /> {res.length ? 'Correr otra vez' : 'Correr examen'}</button>}
        {(corriendo || res.length > 0) && <span className="ex-avance" data-testid="ex-avance">{res.length} de {total || '…'} · <b>{ok} bien</b>{res.length - ok > 0 ? ` · ${res.length - ok} por corregir` : ''}</span>}
        {res.length > 0 && !corriendo && <ExportButton name="examen-robot" style={{ marginLeft: 'auto' }} rows={res.map((r) => ({ ...r, aprobado: r.aprobado === true ? 'Bien' : r.aprobado === false ? 'Mal' : 'Sin calificar', herramientas: (r.herramientas ?? []).join(', ') }))}
          columns={[{ key: 'rol', label: 'Rol' }, { key: 'pregunta', label: 'Pregunta' }, { key: 'aprobado', label: 'Resultado' }, { key: 'motivo', label: 'Motivo' }, { key: 'respuesta', label: 'Respuesta' }, { key: 'herramientas', label: 'Consultó' }]} />}
      </div>
      {error && <div role="alert" className="ex-error">{error}</div>}
      {porRol.length > 0 && (
        <div className="ex-roles">{porRol.map(([k, v]) => <div key={k} className={'ex-rol' + (v.ok === v.n ? ' ex-rol--ok' : '')}><span>{ROL[k] ?? k}</span><b>{v.ok}/{v.n}</b></div>)}</div>
      )}
      {res.length > 0 && (
        <div className="card" style={{ padding: 0 }}>
          {res.map((r) => (
            <div key={r.id} className="ex-fila" data-testid="ex-fila">
              <button type="button" className="ex-cab" onClick={() => setAbierta(abierta === r.id ? null : r.id)} aria-expanded={abierta === r.id}>
                <span className={'pill ' + (r.aprobado === true ? 'p-ok' : r.aprobado === false ? 'p-dang' : 'p-neu')}>{r.aprobado === true ? 'Bien' : r.aprobado === false ? 'Mal' : 'Sin calificar'}</span>
                <span className="ex-rolchip">{ROL[r.rol] ?? r.rol}</span>
                <span className="ex-preg">{r.pregunta}<small>{r.motivo}</small></span>
                {abierta === r.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
              {abierta === r.id && (
                <div className="ex-det">
                  {r.criterio && <p><b>Debe decir:</b> {r.criterio}</p>}
                  <p><b>Consultó:</b> {(r.herramientas ?? []).join(', ') || 'nada (respondió con el manual)'}</p>
                  <div className="ex-resp">{textoRico(r.respuesta ?? '')}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
