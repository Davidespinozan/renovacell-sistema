// COBERTURA POR C.P. (8 dic 2026, regla de Alberto) · «¿llega mañana?». El servidor (Edge `entrega-cotizar`, modo
// cobertura) le pregunta a DHL (cotización real con la salida de hoy antes de las 3:30 pm o el siguiente día hábil) y a
// Estafeta (su página «Frecuencia de entrega» con origen Culiacán). Aquí solo se pide y se interpreta.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { ServicioCotizado } from './entrega'
import { sumarDias } from '../periodo'

export interface CoberturaEstafeta {
  ok: boolean; error?: string; cp?: string; municipio?: string; estado?: string; plaza?: string
  frecuencia?: string; ocurreForzoso?: boolean; reexpedicion?: boolean; dias?: string[]; servicios?: string[]; diaSiguiente?: boolean
}
export interface CoberturaDhl { ok: boolean; error?: string; servicios?: ServicioCotizado[] }
export interface Cobertura { cp: string; salida: string; dhl: CoberturaDhl; estafeta: CoberturaEstafeta }

/** Siguiente día hábil de paquetería (lunes a viernes) después de la salida. */
export function siguienteHabil(salida: string): string {
  let dia = sumarDias(salida, 1)
  const dow = (x: string) => new Date(`${x}T12:00:00Z`).getUTCDay()   // día de la semana de una fecha de calendario
  while (dow(dia) === 0 || dow(dia) === 6) dia = sumarDias(dia, 1)
  return dia
}
/** Hora de llegada que promete DHL («10:30»), si la manda. */
export function horaLlegada(s: Pick<ServicioCotizado, 'llega_at'>): string | null {
  const m = /T(\d{2}):(\d{2})/.exec(s.llega_at ?? '')
  return m ? `${m[1]}:${m[2]}` : null
}
/** ¿DHL llega al día hábil siguiente de la salida con algún servicio? */
export function dhlDiaSiguiente(c: Pick<Cobertura, 'salida' | 'dhl'>): boolean {
  const sig = siguienteHabil(c.salida)
  return (c.dhl.servicios ?? []).some((s) => s.llega_fecha <= sig)
}

type Invocar = (body: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
const invocarPorDefecto: Invocar = (body) => supabase.functions.invoke('entrega-cotizar', { body }) as Promise<{ data: unknown; error: unknown }>

export async function consultarCobertura(cp: string, invocar?: Invocar): Promise<{ ok: true; cobertura: Cobertura } | { ok: false; error: string }> {
  const limpio = cp.replace(/\D/g, '')
  if (!/^\d{5}$/.test(limpio)) return { ok: false, error: 'El código postal debe tener 5 dígitos.' }
  if (!hasSupabase && !invocar) return { ok: false, error: 'Sin conexión con el servidor.' }
  try {
    const { data, error } = await (invocar ?? invocarPorDefecto)({ cobertura: true, cp: limpio, piezas: 1 })
    const d = data as Cobertura | null
    if (error || !d || !d.dhl || !d.estafeta) return { ok: false, error: 'No se pudo consultar la cobertura. Intenta de nuevo.' }
    return { ok: true, cobertura: d }
  } catch { return { ok: false, error: 'No se pudo consultar la cobertura. Intenta de nuevo.' } }
}
