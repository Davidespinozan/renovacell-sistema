// GASTOS FIJOS DEL MES (28 dic 2026). En toda la historia de producción había 6 gastos y los 6 eran gasolina: nada le
// recordaba a Dirección que faltaba la renta, la nómina o la luz, y el estado de resultados se veía sano con la utilidad
// inflada. Un gasto fijo NO asienta nada solo: recuerda qué falta este mes y prellena el registro.
import { hasSupabase, supabase } from '../../lib/supabase'

export interface GastoFijo {
  id: string; concepto: string; categoria: string; monto: number | null; dia: number | null
  nota: string | null; activo: boolean; orden: number
  capturado: number; veces: number; falta: boolean
}
export type GastoFijoDatos = Partial<Omit<GastoFijo, 'id' | 'capturado' | 'veces' | 'falta'>> & { id?: string }
type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

/** Conceptos para arrancar de un toque: no se inventan montos, solo el nombre. */
export const FIJOS_SUGERIDOS: Array<{ concepto: string; categoria: string }> = [
  { concepto: 'Renta', categoria: 'Renta' },
  { concepto: 'Nómina', categoria: 'Nómina' },
  { concepto: 'Luz', categoria: 'Servicios' },
  { concepto: 'Internet', categoria: 'Servicios' },
  { concepto: 'Contador', categoria: 'Servicios' },
]

const mensaje = (m: string) =>
  /NO_AUTORIZADO/.test(m) ? 'Los gastos fijos los lleva Dirección.'
  : /duplicate key/.test(m) ? 'Ya hay un gasto fijo con ese nombre.'
  : m

export async function listarGastosFijos(mes?: string): Promise<Resultado<GastoFijo[]>> {
  if (!hasSupabase) return { ok: true, data: [] }
  const { data, error } = await supabase.rpc('gastos_fijos_lista', { p_mes: mes ?? null })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: ((data ?? []) as unknown as GastoFijo[]).map((f) => ({ ...f, monto: f.monto == null ? null : Number(f.monto), capturado: Number(f.capturado) })) }
}

export async function guardarGastoFijo(d: GastoFijoDatos): Promise<Resultado<{ id: string }>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('gasto_fijo_guardar', { p: d as never })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: data as unknown as { id: string } }
}

/** El aviso de arriba: qué falta de este mes, en palabras. */
export function avisoDelMes(fijos: GastoFijo[], etiquetaMes: string): string | null {
  const faltan = fijos.filter((f) => f.falta)
  if (fijos.length === 0 || faltan.length === 0) return null
  const nombres = faltan.map((f) => f.concepto)
  const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`
  return `${etiquetaMes}: falta capturar ${lista}. Mientras no esté, la utilidad sale más alta de lo que es.`
}
