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

// ── COMISIONES DEL MES (28 dic 2026) ──────────────────────────────────────────────────────────────
// No había ninguna factura de comisión subida ni ningún gasto de «Comisiones», con una cifra de seis dígitos ya ganada.
// El camino para pagarlas existe desde el 30 nov (el vendedor sube su CFDI y Dirección lo paga, y ahí queda el gasto
// solo); lo que faltaba era que alguien avisara. El cálculo NO se repite aquí: lo hace el servidor con la misma regla de la pantalla
// de metas y comisiones (comisiones_resumen), que se verificó contra ella.
export interface ComisionVendedor { email: string; nombre: string; tasa: number; pedidos: number; base: number; propia: number; jefe: number; calculada: number }
export interface ResumenComisiones {
  vendedores: ComisionVendedor[]; calculada: number; registrado: number
  facturas: number; facturas_pagadas: number; jefe: { email: string; tasa: number } | null
}

export async function comisionesDelMes(desde: string, hasta: string): Promise<Resultado<ResumenComisiones>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('comisiones_resumen', { p_desde: desde, p_hasta: hasta })
  if (error) return { ok: false, error: mensaje(error.message) }
  const r = data as unknown as ResumenComisiones
  return { ok: true, data: { ...r, calculada: Number(r.calculada), registrado: Number(r.registrado), facturas_pagadas: Number(r.facturas_pagadas),
    vendedores: (r.vendedores ?? []).map((v) => ({ ...v, tasa: Number(v.tasa), base: Number(v.base), propia: Number(v.propia), jefe: Number(v.jefe), calculada: Number(v.calculada) })) } }
}

/** Lo que falta de comisiones, en palabras. Null si no hay nada calculado o ya está todo registrado. */
export function avisoComisiones(r: ResumenComisiones | null, etiquetaMes: string): string | null {
  if (!r || r.calculada <= 0) return null
  const falta = Math.round((r.calculada - r.registrado) * 100) / 100
  if (falta <= 0) return null
  const fmt = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
  return r.registrado > 0
    ? `${etiquetaMes}: de ${fmt(r.calculada)} de comisiones van ${fmt(r.registrado)} registrados; faltan ${fmt(falta)}.`
    : `${etiquetaMes}: hay ${fmt(r.calculada)} de comisiones ganadas y no hay ninguna registrada como gasto.`
}
