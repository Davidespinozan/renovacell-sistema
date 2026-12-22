// CATÁLOGO EN CUADRÍCULA (21 dic 2026, Alberto: «está bien feo para subir las fotos y verlas en vivo; diséñame algo tipo
// cuadrícula con las imágenes y que me deje cambiarlo más fácil»). Cada producto es una tarjeta con su foto tal como la
// ve el doctor (mismo marco 5:4, fondo blanco, foto completa sin recortar). La foto se cambia AHÍ MISMO: un clic en la
// foto (o arrastrar el archivo encima) la sube y la guarda, sin abrir «Editar». Tras cambiarla, «Deshacer» la regresa.
import { useEffect, useRef, useState } from 'react'
import { Camera, ImageOff, Pencil, Trash2, Eye, EyeOff } from 'lucide-react'
import { money } from '../../lib/format'
import { uploadImage, comprimirImagen } from '../../lib/uploads'
import type { Linea } from '../../data/ops/lineas'
import type { ProductSafe } from '../../data/types'

const MAX = 6 * 1024 * 1024
type Escritura = { ok: boolean; error?: string }

export function TarjetaProducto({ p, lineas, onFoto, onEdit, onToggle, onDelete, onMover }: {
  p: ProductSafe
  lineas: Linea[]
  onFoto: (id: string, url: string | null) => Promise<Escritura>
  // Sin estas acciones (Almacén) la tarjeta solo cambia la foto: no se muestra lo que no se puede guardar.
  onEdit?: (p: ProductSafe) => void
  onToggle?: (id: string) => void
  onDelete?: (p: ProductSafe) => void
  onMover?: (p: ProductSafe, linea: string) => void
}) {
  const oculto = p.active === false
  const [subiendo, setSubiendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [encima, setEncima] = useState(false)
  // Lo que había antes del último cambio, para «Deshacer» (undefined = no hay nada que deshacer).
  const [anterior, setAnterior] = useState<string | null | undefined>(undefined)
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null)
  const archivo = useRef<HTMLInputElement>(null)
  useEffect(() => () => { if (reloj.current) clearTimeout(reloj.current) }, [])

  const guardar = async (url: string | null, previa: string | null | undefined) => {
    const r = await onFoto(p.id, url)
    if (!r.ok) { setError(r.error ?? 'No se pudo guardar la foto.'); return false }
    if (reloj.current) clearTimeout(reloj.current)
    setAnterior(previa)
    if (previa !== undefined) reloj.current = setTimeout(() => setAnterior(undefined), 12000)
    return true
  }

  const subir = async (f: File | undefined) => {
    if (!f) return
    setError(null)
    if (!f.type.startsWith('image/')) { setError('Ese archivo no es una imagen.'); return }
    setSubiendo(true)
    try {
      // Una foto muy pesada (de cámara) se reduce antes de subirla en vez de rechazarla.
      const lista = f.size > MAX ? await comprimirImagen(f, 2000, 0.85) : f
      if (lista.size > MAX) { setError('La imagen pesa más de 6 MB. Comprímela antes de subirla.'); return }
      const url = await uploadImage(lista, 'catalog')
      await guardar(url, p.image_url ?? null)
    } catch {
      setError('No se pudo subir la imagen. Intenta de nuevo.')
    } finally {
      setSubiendo(false)
      if (archivo.current) archivo.current.value = ''
    }
  }

  const deshacer = async () => {
    if (anterior === undefined) return
    setSubiendo(true)
    await guardar(anterior, undefined)
    setSubiendo(false)
  }

  const precio = p.price == null ? 'Precio a consultar' : money(p.price)
  return (
    <article className={'cat-tarjeta' + (oculto ? ' is-oculto' : '') + (p.image_url ? '' : ' is-sinfoto')} data-testid={`cat-tarjeta-${p.id}`}>
      <div className="cat-foto-marco">
      <label
        className={'cat-foto' + (encima ? ' is-encima' : '') + (subiendo ? ' is-subiendo' : '')}
        onDragOver={(e) => { e.preventDefault(); if (!encima) setEncima(true) }}
        onDragLeave={() => setEncima(false)}
        onDrop={(e) => { e.preventDefault(); setEncima(false); void subir(e.dataTransfer.files?.[0]) }}
        title={p.image_url ? 'Clic o arrastra una imagen para cambiar la foto' : 'Clic o arrastra una imagen para subir la foto'}
      >
        {p.image_url
          ? <img src={p.image_url} alt={p.name} loading="lazy" />
          : <span className="cat-foto-vacia"><ImageOff size={26} aria-hidden /><b>Sin foto</b><small>Clic o arrastra la imagen aquí</small></span>}
        {oculto && <span className="cat-foto-estado">Oculto</span>}
        <span className="cat-foto-btn" aria-hidden><Camera size={14} /> {subiendo ? 'Subiendo…' : p.image_url ? 'Cambiar foto' : 'Subir foto'}</span>
        <input ref={archivo} type="file" accept="image/*" className="cat-foto-input" disabled={subiendo}
          aria-label={`${p.image_url ? 'Cambiar' : 'Subir'} foto de ${p.name}`} data-testid={`cat-foto-input-${p.id}`}
          onChange={(e) => void subir(e.target.files?.[0])} />
      </label>
      {anterior !== undefined && !subiendo && (
        <div className="cat-aviso" role="status" data-testid={`cat-foto-lista-${p.id}`}>
          <span>Foto guardada · así la ve el doctor</span>
          <button type="button" className="cat-aviso-btn" onClick={() => void deshacer()}>Deshacer</button>
        </div>
      )}
      {error && <div className="cat-aviso is-error" role="alert"><span>{error}</span><button type="button" className="cat-aviso-btn" onClick={() => setError(null)}>Cerrar</button></div>}
      </div>

      <div className="cat-cuerpo">
        <div className="cat-cat">{p.category?.trim() || '—'}</div>
        <h4 className="cat-nombre">{p.name}</h4>
        <div className="cat-meta"><span className="mono">{p.sku}</span><b className="mono">{precio}</b></div>
        {onMover
          ? <select className="input cat-linea" value={p.line ?? 'cosm'} aria-label={`Línea de ${p.name}`} data-testid="producto-linea-select"
            onChange={(e) => onMover(p, e.target.value)}>
            {!lineas.some((l) => l.clave === (p.line ?? 'cosm')) && <option value={p.line ?? 'cosm'}>Sin línea</option>}
            {lineas.map((l) => <option key={l.clave} value={l.clave}>{l.nombre}</option>)}
          </select>
          : <div className="cat-cat">{lineas.find((l) => l.clave === (p.line ?? 'cosm'))?.nombre ?? 'Sin línea'}</div>}
      </div>

      {(onEdit || onToggle || onDelete) && <div className="cat-acciones">
        {onEdit && <button className="btn ghost sm" type="button" onClick={() => onEdit(p)}><Pencil size={14} aria-hidden /> Editar</button>}
        {onToggle && <button className="btn ghost sm" type="button" onClick={() => onToggle(p.id)} data-testid={`cat-visible-${p.id}`}>
          {oculto ? <><Eye size={14} aria-hidden /> Mostrar</> : <><EyeOff size={14} aria-hidden /> Ocultar</>}
        </button>}
        {onDelete && <button className="btn ghost sm cat-borrar" type="button" aria-label={`Eliminar ${p.name}`} title="Eliminar producto" onClick={() => onDelete(p)}><Trash2 size={14} aria-hidden /></button>}
      </div>}
    </article>
  )
}
