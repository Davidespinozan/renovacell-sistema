// LÍNEAS DE PRODUCTO EDITABLES (18 dic 2026, Toño: «poder editar las líneas de productos y agregar para hacer mis
// reacomodos»). Ventana de Dirección: renombrar, agregar, subir/bajar, quitar (solo vacías) y pasar una categoría
// completa a una línea. Mover un producto suelto se hace desde su renglón o al editarlo.
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { borrarLinea, guardarLinea, moverALinea, ordenarLineas, useLineas } from '../data/ops/lineas'
import { recargarProductos } from '../data/store/productsStore'
import { confirmar } from './dialogos'
import { toast } from './Toast'
import type { ProductSafe } from '../data/types'

export function LineasProductoModal({ productos, onClose }: { productos: ProductSafe[]; onClose: () => void }) {
  const lineas = useLineas()
  const [editando, setEditando] = useState<Record<string, string>>({})
  const [nueva, setNueva] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cat, setCat] = useState('')
  const [destino, setDestino] = useState('')
  const cuenta = (clave: string) => productos.filter((p) => (p.line ?? 'cosm') === clave).length
  const categorias = useMemo(() => Array.from(new Set(productos.map((p) => (p.category ?? '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es')), [productos])

  const correr = async (f: () => Promise<{ ok: boolean; error?: string }>, okMsg?: string) => {
    setOcupado(true); setError(null)
    const r = await f()
    setOcupado(false)
    if (!r.ok) { setError(r.error ?? 'No se pudo.'); return false }
    if (okMsg) toast(okMsg)
    return true
  }
  const renombrar = async (clave: string) => {
    const n = (editando[clave] ?? '').trim()
    if (!n) return
    if (await correr(() => guardarLinea(clave, n), 'Línea renombrada')) setEditando(({ [clave]: _x, ...r }) => r)
  }
  const agregar = async () => { if (nueva.trim().length >= 2 && await correr(() => guardarLinea(null, nueva.trim()), 'Línea agregada')) setNueva('') }
  const mover = (i: number, d: -1 | 1) => {
    const c = lineas.map((l) => l.clave); const j = i + d
    if (j < 0 || j >= c.length) return
    ;[c[i], c[j]] = [c[j], c[i]]
    void correr(() => ordenarLineas(c))
  }
  const quitar = async (clave: string, nombre: string) => {
    if (!(await confirmar(`¿Quitar la línea «${nombre}»?`, { aceptar: 'Sí, quitar' }))) return
    void correr(() => borrarLinea(clave), 'Línea quitada')
  }
  const moverCategoria = async () => {
    if (!cat || !destino) return
    setOcupado(true); setError(null)
    const r = await moverALinea(destino, { categoria: cat })
    setOcupado(false)
    if (!r.ok) { setError(r.error ?? 'No se pudo.'); return }
    await recargarProductos()
    toast(`${r.data ?? 0} ${r.data === 1 ? 'producto movido' : 'productos movidos'} a ${lineas.find((l) => l.clave === destino)?.nombre ?? 'la línea'}`)
    setCat('')
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="lineas-modal">
        <div className="mhead">
          <div><h3>Líneas de producto</h3><div className="ms">Cómo se agrupan los productos en el catálogo, en el portal del doctor y en Inventario.</div></div>
          <button className="mclose" type="button" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody" style={{ display: 'grid', gap: 10 }}>
          {lineas.map((l, i) => {
            const n = cuenta(l.clave)
            const valor = editando[l.clave] ?? l.nombre
            const cambiado = valor.trim() !== l.nombre
            return (
              <div key={l.clave} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }} data-testid="linea-fila">
                <input className="input" style={{ flex: '1 1 180px', minWidth: 0 }} value={valor} maxLength={60} aria-label={`Nombre de la línea ${l.nombre}`} data-testid="linea-nombre"
                  onChange={(e) => setEditando((x) => ({ ...x, [l.clave]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') void renombrar(l.clave) }} />
                <span style={{ fontSize: 12, color: 'var(--ink-3)', minWidth: 86 }}>{n} {n === 1 ? 'producto' : 'productos'}</span>
                {cambiado && <button type="button" className="btn sm" disabled={ocupado} onClick={() => void renombrar(l.clave)} data-testid="linea-guardar">Guardar</button>}
                <button type="button" className="btn ghost sm" disabled={ocupado || i === 0} onClick={() => mover(i, -1)} aria-label="Subir"><ArrowUp size={14} /></button>
                <button type="button" className="btn ghost sm" disabled={ocupado || i === lineas.length - 1} onClick={() => mover(i, 1)} aria-label="Bajar"><ArrowDown size={14} /></button>
                <button type="button" className="btn ghost sm" disabled={ocupado || n > 0 || lineas.length <= 1} title={n > 0 ? 'Primero mueve sus productos a otra línea' : 'Quitar línea'} onClick={() => void quitar(l.clave, l.nombre)} aria-label="Quitar línea" data-testid="linea-quitar"><Trash2 size={14} /></button>
              </div>
            )
          })}
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <input className="input" style={{ flex: 1 }} value={nueva} maxLength={60} placeholder="Nueva línea, ej. Toxinas" data-testid="linea-nueva"
              onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void agregar() }} />
            <button type="button" className="btn sm" disabled={ocupado || nueva.trim().length < 2} onClick={() => void agregar()} data-testid="linea-agregar"><Plus size={14} /> Agregar línea</button>
          </div>

          <div style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 12 }}>
            <div className="eyebrow" style={{ margin: 0 }}>Pasar una categoría completa a otra línea</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <select className="input" style={{ flex: '1 1 160px' }} value={cat} onChange={(e) => setCat(e.target.value)} data-testid="mover-categoria">
                <option value="">Categoría…</option>
                {categorias.map((c) => <option key={c} value={c}>{c} ({productos.filter((p) => (p.category ?? '').trim() === c).length})</option>)}
              </select>
              <select className="input" style={{ flex: '1 1 160px' }} value={destino} onChange={(e) => setDestino(e.target.value)} data-testid="mover-destino">
                <option value="">A la línea…</option>
                {lineas.map((l) => <option key={l.clave} value={l.clave}>{l.nombre}</option>)}
              </select>
              <button type="button" className="btn sm" disabled={ocupado || !cat || !destino} onClick={() => void moverCategoria()} data-testid="mover-btn">Mover</button>
            </div>
          </div>
          {error && <div style={{ fontSize: 13, color: 'var(--danger)' }} data-testid="lineas-error">{error}</div>}
        </div>
      </div>
    </div>
  )
}
