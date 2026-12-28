// EMP-1 · Catálogo de empaques (hieleras y cajas con medidas). Lo lee Empaque para cotizar/generar guías sin teclear
// medidas; lo administran Dirección o Almacén (empaque_guardar). El peso final del paquete siempre se captura al empacar.
import { hasSupabase, supabase } from '../../lib/supabase'

// RECETA DEL EMPAQUE (28 dic 2026): qué lleva adentro (geles), para descontarlo sin capturarlo en cada pedido.
export interface Empaque { id: string; nombre: string; tipo: 'hielera' | 'caja'; largo_cm: number; ancho_cm: number; alto_cm: number; peso_kg: number | null; nota: string | null; frecuente: boolean; activo: boolean; orden: number; receta?: Record<string, number> }
export type EmpaqueDatos = Partial<Omit<Empaque, 'id'>> & { id?: string }
type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

export const medidasTexto = (e: Pick<Empaque, 'largo_cm' | 'ancho_cm' | 'alto_cm'>) => `${e.largo_cm}×${e.ancho_cm}×${e.alto_cm} cm`
export const ETIQUETA_TIPO_EMPAQUE: Record<Empaque['tipo'], string> = { hielera: 'Hielera', caja: 'Caja' }

export async function listarEmpaques(todos = false): Promise<Resultado<Empaque[]>> {
  if (!hasSupabase) return { ok: true, data: [] }
  const { data, error } = await supabase.rpc('empaques_lista', { p_todos: todos })
  if (error) return { ok: false, error: error.message }
  return { ok: true, data: (data ?? []) as unknown as Empaque[] }
}
export async function guardarEmpaque(d: EmpaqueDatos): Promise<Resultado<Empaque>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('empaque_guardar', { p: d as never })
  if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message) ? 'Solo Dirección o Almacén administran los empaques.' : /duplicate key/.test(error.message) ? 'Ya hay un empaque con ese nombre.' : /check constraint/.test(error.message) ? 'Revisa las medidas (en cm, mayores a 0) y el tipo.' : error.message }
  return { ok: true, data: data as unknown as Empaque }
}

/** La receta de un empaque: {insumo_id: cantidad}. Solo insumos que se cuentan por pieza. Dirección o Almacén. */
export async function guardarReceta(empaqueId: string, lineas: Record<string, number>): Promise<Resultado<{ renglones: number }>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const limpias = Object.fromEntries(Object.entries(lineas).filter(([, n]) => Number.isFinite(n) && n > 0))
  const { data, error } = await supabase.rpc('empaque_receta_guardar', { p_empaque: empaqueId, p_lineas: limpias })
  if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message) ? 'La receta del empaque la definen Dirección o Almacén.' : /INSUMO_NO_SE_CUENTA/.test(error.message) ? 'En la receta solo van insumos que se cuentan por pieza.' : error.message }
  return { ok: true, data: data as unknown as { renglones: number } }
}
