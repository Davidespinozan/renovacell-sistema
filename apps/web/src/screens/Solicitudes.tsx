// DISEÑO (capability) · Solicitudes y pendientes de recurso. Quien tenga la
// responsabilidad de Diseño atiende aquí lo que el equipo pide desde la Vista
// Común Y ADEMÁS puede crear sus propios pendientes (planear diseños por
// iniciativa propia, sin que nadie los haya solicitado).
import { VerAdjuntos, entregablesDe } from '../app/AdjuntosRecurso'   // 18 dic 2026: formatos o referencias que manda quien pide
import { Vacio } from '../app/EmptyState'
import React, { useState } from 'react'
import { Play, Check, Upload, Plus, Sparkles, X } from 'lucide-react'
import { fmtDate } from '../lib/format'
import { subirArchivo } from '../lib/uploads'
import { useResources, type ResourceStatus } from '../data/hooks/useResources'
import { etiquetaEntrega } from '../data/store/resourcesStore'
import { useAssets } from '../data/hooks/useAssets'
import { useRole } from '../auth/RoleContext'

const META: Record<ResourceStatus, { label: string; pill: string }> = {
  solicitado: { label: 'Solicitado', pill: 'p-warn' },
  en_proceso: { label: 'En proceso', pill: 'p-blue' },
  entregado: { label: 'Entregado', pill: 'p-ok' },
}

export function Solicitudes() {
  const { data, addRequest, setStatus, deliver } = useResources()
  const { data: biblioteca, create: addAsset } = useAssets()
  const { user } = useRole()
  const [toast, setToast] = useState<string | null>(null)
  const [nuevo, setNuevo] = useState(false)

  const flash = (m: string) => { setToast(m); window.setTimeout(() => setToast(null), 2600) }

  // VARIOS ARCHIVOS (23 dic 2026, Alberto: «no puedo subir más de una imagen»): se eligen varios a la vez y, ya entregada,
  // «Agregar más» suma los que falten. Cada uno entra a la Biblioteca con la etiqueta de su solicitud.
  const [subiendo, setSubiendo] = useState<{ id: string; n: number; de: number } | null>(null)
  const onDeliver = async (id: string, files: FileList | null, yaEntregada = false) => {
    const lista = Array.from(files ?? [])
    if (!lista.length || subiendo) return
    const req = data.find((x) => x.id === id)
    const urls: string[] = []
    let error: string | null = null
    for (let i = 0; i < lista.length; i++) {
      setSubiendo({ id, n: i + 1, de: lista.length })
      // 22 dic 2026 (Alberto: «subí un video y no se ve»): a Storage, sin data-URI; si no se sube, se avisa.
      const r = await subirArchivo(lista[i], 'design')
      if (r.ok) { urls.push(r.url); addAsset({ key: req?.title ?? 'Recurso', url: r.url, tags: ['recurso', etiquetaEntrega(id)] }) }
      else error = r.error
    }
    setSubiendo(null)
    if (!urls.length) { flash(error ?? 'No se pudo subir.'); return }
    if (!yaEntregada) deliver(id, urls[0])
    const fallaron = lista.length - urls.length
    const hecho = yaEntregada ? (urls.length === 1 ? 'Archivo agregado' : `${urls.length} archivos agregados`)
      : urls.length === 1 ? 'Recurso entregado' : `${urls.length} archivos entregados`
    flash(fallaron ? `${hecho} · ${fallaron === 1 ? 'uno no se pudo subir' : `${fallaron} no se pudieron subir`}: vuelve a intentarlo.` : `${hecho} · disponible en la Biblioteca.`)
  }

  const onCrearPendiente = (title: string, description: string) => {
    addRequest({ title, description, requestedBy: user?.name ?? 'Diseño', origin: 'propio', status: 'en_proceso' })
    setNuevo(false)
    flash('Pendiente creado · ya está en tu tablero.')
  }

  const sorted = data.slice().sort((a, b) => {
    const order = { solicitado: 0, en_proceso: 1, entregado: 2 }
    return order[a.status] - order[b.status] || (a.at < b.at ? 1 : -1)
  })
  const cuenta = { solicitado: 0, en_proceso: 0, entregado: 0 } as Record<ResourceStatus, number>
  for (const r of data) cuenta[r.status]++
  const abiertas = cuenta.solicitado + cuenta.en_proceso
  type Filtro = 'abiertos' | 'entregados' | 'todos'
  const [filtroSel, setFiltro] = useState<Filtro | null>(null)
  const filtro: Filtro = filtroSel ?? (abiertas > 0 ? 'abiertos' : 'todos')
  const visibles = sorted.filter((r) => filtro === 'todos' || (filtro === 'abiertos' ? r.status !== 'entregado' : r.status === 'entregado'))
  const resumen = abiertas === 0 ? 'Todo entregado. Nada esperando.'
    : [cuenta.solicitado ? `${cuenta.solicitado} por tomar` : '', cuenta.en_proceso ? `${cuenta.en_proceso} en proceso` : ''].filter(Boolean).join(' · ')

  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="card">
        <div className="promo-cab">
          <div>
            <h4 className="promo-titulo">Diseño · Solicitudes y pendientes</h4>
            <div className="promo-sub">Lo que el equipo te pide y tus propios proyectos. Toma uno, súbelo cuando esté listo y queda en la Biblioteca.</div>
          </div>
          <div className="promo-acciones">
            <button className="btn btn-primary sm" type="button" onClick={() => setNuevo(true)}><Plus size={14} /> Nuevo pendiente</button>
          </div>
        </div>
        <div className="sol-resumen" data-testid="sol-resumen"><b>{resumen}</b></div>
        <div className="fchips" style={{ marginTop: 10 }}>
          <button type="button" className={'fchip' + (filtro === 'abiertos' ? ' on' : '')} onClick={() => setFiltro('abiertos')}>Abiertos · {abiertas}</button>
          <button type="button" className={'fchip' + (filtro === 'entregados' ? ' on' : '')} onClick={() => setFiltro('entregados')}>Entregados · {cuenta.entregado}</button>
          <button type="button" className={'fchip' + (filtro === 'todos' ? ' on' : '')} onClick={() => setFiltro('todos')}>Todos · {data.length}</button>
        </div>
      </div>

      {visibles.length > 0 && (
        <div className="tasklist sol-lista">
          {visibles.map((r) => {
            const m = META[r.status]
            const propio = r.origin === 'propio'
            const entregados = r.status === 'entregado' ? entregablesDe(r, biblioteca) : []
            const esteSube = subiendo?.id === r.id
            const textoSubiendo = esteSube && subiendo ? (subiendo.de > 1 ? `Subiendo ${subiendo.n} de ${subiendo.de}…` : 'Subiendo…') : null
            return (
              <div key={r.id} className={'sol-fila sol-' + r.status} data-testid="sol-fila">
                <div className="sol-cuerpo">
                  <div className="sol-tit">
                    <b>{r.title}</b>
                    <span className={'pill ' + m.pill}>{m.label}</span>
                    {propio && <span className="pill p-neu" title="Proyecto propio de Diseño"><Sparkles size={11} /> Propio</span>}
                  </div>
                  {r.description && <div className="sol-desc">{r.description}</div>}
                  {r.adjuntos && r.adjuntos.length > 0 && <VerAdjuntos adjuntos={r.adjuntos} />}
                  {entregados.length > 0 && <div className="sol-entregados" data-testid="sol-entregados"><span className="sol-entregados-t">Entregado{entregados.length > 1 ? ` · ${entregados.length} archivos` : ''}</span><VerAdjuntos adjuntos={entregados} /></div>}
                  <div className="sol-meta">{propio ? 'Plan propio' : `Pidió ${r.requestedBy}`} · {fmtDate(r.at)}</div>
                </div>
                <div className="sol-accion">
                  {r.status === 'solicitado' && <button className="btn btn-primary sm" type="button" onClick={() => setStatus(r.id, 'en_proceso')}><Play size={14} /> Tomar</button>}
                  {r.status === 'en_proceso' && (
                    <label className="btn btn-primary sm" style={{ cursor: subiendo ? 'wait' : 'pointer', opacity: subiendo && !esteSube ? 0.6 : 1 }} title="Puedes elegir varios archivos a la vez">
                      <Upload size={14} /> {textoSubiendo ?? 'Subir y entregar'}
                      <input type="file" multiple accept="image/*,video/*,application/pdf" disabled={!!subiendo} style={{ display: 'none' }} data-testid="sol-entregar"
                        onChange={(e) => { void onDeliver(r.id, e.target.files); e.target.value = '' }} />
                    </label>
                  )}
                  {r.status === 'entregado' && (
                    <label className="btn ghost sm" style={{ cursor: subiendo ? 'wait' : 'pointer', opacity: subiendo && !esteSube ? 0.6 : 1 }} title="Sumar otros archivos a esta entrega">
                      <Plus size={14} /> {textoSubiendo ?? 'Agregar más'}
                      <input type="file" multiple accept="image/*,video/*,application/pdf" disabled={!!subiendo} style={{ display: 'none' }} data-testid="sol-agregar"
                        onChange={(e) => { void onDeliver(r.id, e.target.files, true); e.target.value = '' }} />
                    </label>
                  )}
                  {r.status === 'entregado' && entregados.length === 0 && <span className="pill p-ok"><Check size={12} /> Listo</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {sorted.length === 0 && <Vacio icono="check" titulo="Sin pendientes." pista="Crea uno con “Nuevo pendiente”." accion={<button type="button" className="btn ghost sm" onClick={() => setNuevo(true)}>Nuevo pendiente</button>} />}
      {sorted.length > 0 && visibles.length === 0 && <div className="card" style={{ fontSize: 13, color: 'var(--ink-3)' }}>Nada en esta vista.</div>}

      {nuevo && <NuevoPendiente onCreate={onCrearPendiente} onClose={() => setNuevo(false)} />}
      {toast && <div className="toast show"><Check size={16} /> {toast}</div>}
    </div>
  )
}

const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

function NuevoPendiente({ onCreate, onClose }: { onCreate: (title: string, description: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')

  const save = () => { if (title.trim()) onCreate(title.trim(), description.trim()) }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div>
            <h3>Nuevo pendiente de diseño</h3>
            <div className="ms">Un proyecto que planeas por iniciativa propia (no hace falta que alguien lo pida).</div>
          </div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Título</label>
          <input style={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej. Campaña de lanzamiento — agosto" autoFocus />
          <label style={label}>Descripción</label>
          <textarea style={{ ...input, minHeight: 84, resize: 'vertical' }} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Qué quieres diseñar, formato, dónde se usará…" />
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" onClick={save} disabled={!title.trim()} style={!title.trim() ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}>
              <Plus size={14} /> Crear pendiente
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
