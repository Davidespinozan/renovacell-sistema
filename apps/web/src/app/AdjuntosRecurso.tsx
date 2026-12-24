// ADJUNTOS EN SOLICITUDES DE RECURSO (18 dic 2026, Roberto: «habilitar opción de subir imagen, para cuando es necesario
// anexar formatos o referencias»). Quien pide sube imágenes o PDF; Diseño los ve y los abre desde su lista.
import { useState } from 'react'
import { FileText, Paperclip, X } from 'lucide-react'
import { hasSupabase, supabase } from '../lib/supabase'
import { comprimirImagen } from '../lib/uploads'
import { etiquetaEntrega, type AdjuntoRecurso, type ResourceRequest } from '../data/store/resourcesStore'

export const MAX_ADJUNTOS = 10   // 24 dic 2026, Alberto: «que se puedan subir más archivos» (antes 5)
const ACEPTA = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf'
export const esImagenAdjunto = (a: AdjuntoRecurso): boolean => a.tipo.startsWith('image/')

// VARIOS ARCHIVOS EN LA ENTREGA (23 dic 2026, Alberto: «no puedo subir más de una imagen»). Cada archivo entregado entra a
// la Biblioteca con la etiqueta de su solicitud; las entregas de antes (un solo archivo) se leen de asset_url.
const tipoPorUrl = (url: string): string => {
  const data = /^data:([a-z]+\/[^;,]+)/i.exec(url)   // sin servidor (demo) el archivo viaja como data-URI
  if (data) return data[1]
  return /\.(png|jpe?g|gif|webp|heic|heif|avif|svg)(\?|$)/i.test(url) ? 'image/*'
    : /\.(mp4|mov|webm|3gp|m4v)(\?|$)/i.test(url) ? 'video/*' : /\.pdf(\?|$)/i.test(url) ? 'application/pdf' : ''
}
const nombrePorTipo = (tipo: string, i: number): string =>
  `${tipo.startsWith('image/') ? 'Imagen' : tipo.startsWith('video/') ? 'Video' : tipo === 'application/pdf' ? 'PDF' : 'Archivo'} ${i + 1}`
/** Archivos entregados de una solicitud, en el orden en que se subieron. */
export function entregablesDe(r: Pick<ResourceRequest, 'id' | 'title' | 'assetUrl'>, biblioteca: Array<{ url: string | null; tags?: string[] | null; created_at?: string | null }>): AdjuntoRecurso[] {
  const etiqueta = etiquetaEntrega(r.id)
  const propios = biblioteca.filter((a) => (a.tags ?? []).includes(etiqueta))
    .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
  const urls = propios.map((a) => a.url).filter((u): u is string => !!u)
  if (r.assetUrl && !urls.includes(r.assetUrl)) urls.unshift(r.assetUrl)
  return urls.map((url, i) => { const tipo = tipoPorUrl(url); return { url, nombre: nombrePorTipo(tipo, i), tipo } })
}

/** Sube al bucket público `media` (carpeta solicitudes). Devuelve null si no se pudo; nunca guarda el archivo dentro de la fila. */
export async function subirAdjuntoRecurso(file: File): Promise<AdjuntoRecurso | null> {
  const f = file.type.startsWith('image/') ? await comprimirImagen(file, 1800, 0.8) : file
  if (!hasSupabase) return { url: URL.createObjectURL(f), nombre: file.name, tipo: f.type || file.type }
  const ext = f.type === 'image/jpeg' ? 'jpg' : (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
  const path = `solicitudes/${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}.${ext}`
  const { error } = await supabase.storage.from('media').upload(path, f, { contentType: f.type || file.type, upsert: false })
  if (error) return null
  return { url: supabase.storage.from('media').getPublicUrl(path).data.publicUrl, nombre: file.name, tipo: f.type || file.type }
}

/** Botón «Adjuntar imagen o PDF» + lo que ya se adjuntó (con quitar). */
export function ElegirAdjuntos({ value, onChange, onSubiendo }: { value: AdjuntoRecurso[]; onChange: (a: AdjuntoRecurso[]) => void; onSubiendo?: (s: boolean) => void }) {
  const [subiendo, setSubiendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const elegir = async (files: FileList | null) => {
    if (!files?.length) return
    setError(null)
    const todos = Array.from(files)
    const lista = todos.slice(0, MAX_ADJUNTOS - value.length)
    const sobran = todos.length - lista.length
    setSubiendo(true); onSubiendo?.(true)
    const subidos: AdjuntoRecurso[] = []
    let fallas = 0
    for (const f of lista) {
      if (f.size > 10 * 1024 * 1024) { fallas++; continue }
      const a = await subirAdjuntoRecurso(f)
      if (a) subidos.push(a); else fallas++
    }
    setSubiendo(false); onSubiendo?.(false)
    onChange([...value, ...subidos])
    const avisos: string[] = []
    if (fallas) avisos.push(fallas === 1 ? 'Un archivo no se pudo subir (solo imágenes o PDF de hasta 10 MB).' : `${fallas} archivos no se pudieron subir (solo imágenes o PDF de hasta 10 MB).`)
    if (sobran > 0) avisos.push(`Caben hasta ${MAX_ADJUNTOS} archivos: ${sobran === 1 ? 'uno se quedó fuera' : `${sobran} se quedaron fuera`}.`)
    if (avisos.length) setError(avisos.join(' '))
  }
  return (
    <div data-testid="rr-adjuntos">
      {value.length > 0 && <VerAdjuntos adjuntos={value} onQuitar={(i) => onChange(value.filter((_, k) => k !== i))} />}
      {value.length < MAX_ADJUNTOS && (
        <label className="btn ghost sm" style={{ cursor: subiendo ? 'wait' : 'pointer', marginTop: value.length ? 8 : 6, opacity: subiendo ? 0.6 : 1 }}>
          <Paperclip size={14} /> {subiendo ? 'Subiendo…' : 'Adjuntar imagen o PDF'}
          <input type="file" multiple accept={ACEPTA} disabled={subiendo} style={{ display: 'none' }} data-testid="rr-adjuntar"
            onChange={(e) => { void elegir(e.target.files); e.target.value = '' }} />
        </label>
      )}
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>Formatos, referencias o ejemplos. Hasta {MAX_ADJUNTOS} archivos.</div>
      {error && <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }} data-testid="rr-adjuntos-error">{error}</div>}
    </div>
  )
}

/** Miniaturas (imágenes) y enlaces (PDF); se abren en otra pestaña. */
export function VerAdjuntos({ adjuntos, onQuitar }: { adjuntos: AdjuntoRecurso[]; onQuitar?: (i: number) => void }) {
  if (!adjuntos.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }} data-testid="rr-adjuntos-lista">
      {adjuntos.map((a, i) => (
        <span key={a.url} style={{ position: 'relative', display: 'inline-flex' }}>
          <a href={a.url} target="_blank" rel="noreferrer" title={a.nombre} data-testid="rr-adjunto"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden', background: 'var(--cp-surface)', textDecoration: 'none', color: 'var(--ink)', fontSize: 12.5 }}>
            {esImagenAdjunto(a)
              ? <img src={a.url} alt={a.nombre} loading="lazy" style={{ width: 64, height: 64, objectFit: 'cover', display: 'block' }} />
              : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 10px', maxWidth: 180 }}><FileText size={15} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nombre}</span></span>}
          </a>
          {onQuitar && (
            <button type="button" aria-label={`Quitar ${a.nombre}`} onClick={() => onQuitar(i)} data-testid="rr-adjunto-quitar"
              style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--cp-surface)', display: 'grid', placeItems: 'center', cursor: 'pointer', padding: 0 }}>
              <X size={12} />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}
