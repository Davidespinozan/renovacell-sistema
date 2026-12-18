// OTROS NOMBRES DE UN PRODUCTO (18 dic 2026, Toño: «la toxina botulínica tipo A está facturada con su nombre genérico; su
// nombre comercial es Linurase; cuando los médicos preguntan por Linurase la IA dice que no está en el catálogo»).
// Nombres comerciales o como le dicen los doctores; el asistente IA encuentra el producto por cualquiera de ellos.
// Se guardan al momento (no esperan a «Guardar cambios»). Solo Dirección.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { hasSupabase, supabase } from '../lib/supabase'

export interface OtroNombre { id: string; alias: string }
const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
const limpio = (m: string) => m.replace(/^[A-Z_]+:\s*/, '')

export async function leerOtrosNombres(productId: string): Promise<OtroNombre[]> {
  if (!hasSupabase) return []
  const { data, error } = await rpc('cc_alias_de_producto', { p_product: productId })
  return error || !Array.isArray(data) ? [] : (data as OtroNombre[])
}
export async function agregarOtroNombre(productId: string, nombre: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await rpc('cc_alias_guardar', { p_product: productId, p_alias: nombre, p_tipo: 'nombre_comercial' })
  if (!error) return { ok: true }
  if (/ALIAS_AMBIGUO/.test(error.message)) return { ok: false, error: 'Ese nombre ya es de otro producto.' }
  if (/ALIAS_INVALIDO/.test(error.message)) return { ok: false, error: 'Escribe un nombre de al menos 2 letras.' }
  return { ok: false, error: limpio(error.message) }
}
export async function quitarOtroNombre(id: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await rpc('cc_alias_retirar', { p_id: id })
  return error ? { ok: false, error: limpio(error.message) } : { ok: true }
}

export function OtrosNombresProducto({ productId }: { productId: string }) {
  const [lista, setLista] = useState<OtroNombre[] | null>(null)
  const [nuevo, setNuevo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cargar = () => { void leerOtrosNombres(productId).then(setLista) }
  useEffect(cargar, [productId]) // eslint-disable-line react-hooks/exhaustive-deps
  const agregar = async () => {
    const n = nuevo.trim()
    if (n.length < 2 || ocupado) return
    setOcupado(true); setError(null)
    const r = await agregarOtroNombre(productId, n)
    setOcupado(false)
    if (!r.ok) { setError(r.error ?? 'No se pudo guardar.'); return }
    setNuevo(''); cargar()
  }
  const quitar = async (o: OtroNombre) => {
    setOcupado(true); setError(null)
    const r = await quitarOtroNombre(o.id)
    setOcupado(false)
    if (!r.ok) { setError(r.error ?? 'No se pudo quitar.'); return }
    cargar()
  }
  return (
    <div data-testid="otros-nombres">
      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>Nombre comercial o como le dicen los doctores. El asistente encuentra el producto por cualquiera de estos nombres. Se guarda al agregarlo.</div>
      {lista && lista.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {lista.map((o) => (
            <span key={o.id} className="pill p-neu" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} data-testid="otro-nombre">
              {o.alias}
              <button type="button" aria-label={`Quitar ${o.alias}`} disabled={ocupado} onClick={() => void quitar(o)} data-testid="otro-nombre-quitar"
                style={{ border: 0, background: 'transparent', padding: 0, cursor: 'pointer', display: 'inline-flex', color: 'inherit' }}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input className="input" style={{ flex: 1 }} value={nuevo} maxLength={80} placeholder="Ej. Linurase" data-testid="otro-nombre-input"
          onChange={(e) => setNuevo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void agregar() } }} />
        <button type="button" className="btn ghost sm" disabled={ocupado || nuevo.trim().length < 2} onClick={() => void agregar()} data-testid="otro-nombre-agregar">Agregar</button>
      </div>
      {error && <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }} data-testid="otro-nombre-error">{error}</div>}
    </div>
  )
}
