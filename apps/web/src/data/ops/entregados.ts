// ENTREGADOS CON ORDEN (18 dic 2026, Alberto: «Entregados le falta MUCHO ORDEN»). Lo que se revisó con los datos reales:
// - 404 entregados en una sola lista: ahora se ve por periodo (7 días de entrada).
// - 57 pedidos que se recogieron en sucursal no tienen envío y se agrupaban por el día en que se PIDIERON; su día de
//   entrega es `shipping_meta.recogido_at`.
// - El título de cada día dice si es hoy o ayer y el día de la semana; el renglón ya no repite la fecha, dice la hora.
import { ZONA_NEGOCIO, diaNegocio, mesDe, primerDiaMes, sumarDias, sumarMeses, ultimoDiaMes, type Dia } from '../periodo'

type ConMeta = { created_at: string; shipping_meta?: unknown }
type EnvioMin = { delivered_at?: string | null; created_at?: string | null } | null | undefined

/** Cuándo se entregó: la entrega del envío; si se recogió en sucursal (sin envío), cuándo lo recogieron. */
export function fechaEntregaDe(order: ConMeta, envio: EnvioMin): string {
  const recogido = ((order.shipping_meta ?? {}) as { recogido_at?: string | null }).recogido_at
  return envio?.delivered_at ?? recogido ?? envio?.created_at ?? order.created_at
}

/** Quién recibió: el acuse del envío o, si lo recogieron en sucursal, quién lo recogió. */
export function quienRecibio(order: { shipping_meta?: unknown }, envio: { received_by?: string | null } | null | undefined): string | null {
  return envio?.received_by || ((order.shipping_meta ?? {}) as { recogio?: string | null }).recogio || null
}

const DIA_SEMANA = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' })
const DIA_SEMANA_ANIO = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })
const HORA = new Intl.DateTimeFormat('es-MX', { timeZone: ZONA_NEGOCIO, hour: 'numeric', minute: '2-digit' })

/** «Hoy · jueves 18 dic», «Ayer · miércoles 17 dic», «martes 16 dic» (con año si no es el de hoy). */
export function tituloDia(dia: Dia, hoy: Dia): string {
  const f = (dia.slice(0, 4) === hoy.slice(0, 4) ? DIA_SEMANA : DIA_SEMANA_ANIO).format(new Date(`${dia}T12:00:00Z`)).replace(/\./g, '').replace(/,/g, '').replace(/ de /g, ' ')
  return dia === hoy ? `Hoy · ${f}` : dia === sumarDias(hoy, -1) ? `Ayer · ${f}` : f.replace(/^\w/, (c) => c.toUpperCase())
}

/** «3:40 p.m.» en la hora del negocio. */
export const horaDe = (iso: string): string => HORA.format(new Date(iso)).replace(/\s+/g, ' ')

export type PeriodoEntregados = 'hoy' | 'semana' | 'mes' | 'mes_pasado' | 'todo'
export const PERIODOS_ENTREGADOS: Array<{ k: PeriodoEntregados; t: string }> = [
  { k: 'hoy', t: 'Hoy' }, { k: 'semana', t: '7 días' }, { k: 'mes', t: 'Este mes' }, { k: 'mes_pasado', t: 'Mes pasado' }, { k: 'todo', t: 'Todo' },
]
export function rangoEntregados(p: PeriodoEntregados, hoy: Dia): { desde: Dia; hasta: Dia } | null {
  if (p === 'todo') return null
  if (p === 'hoy') return { desde: hoy, hasta: hoy }
  if (p === 'semana') return { desde: sumarDias(hoy, -6), hasta: hoy }
  if (p === 'mes') return { desde: primerDiaMes(mesDe(hoy)), hasta: hoy }
  const m = sumarMeses(mesDe(hoy), -1)
  return { desde: primerDiaMes(m), hasta: ultimoDiaMes(m) }
}
export const dentroDe = (iso: string, r: { desde: Dia; hasta: Dia } | null): boolean => { if (!r) return true; const d = diaNegocio(iso); return d >= r.desde && d <= r.hasta }

/** Agrupa por día de entrega, del más reciente al más viejo; dentro del día, lo último entregado arriba. */
export function porDiaDeEntrega<T>(filas: T[], fecha: (x: T) => string, hoy: Dia): Array<{ dia: Dia; titulo: string; filas: T[] }> {
  const m = new Map<Dia, T[]>()
  for (const x of [...filas].sort((a, b) => fecha(b).localeCompare(fecha(a)))) { const d = diaNegocio(fecha(x)); const ya = m.get(d); if (ya) ya.push(x); else m.set(d, [x]) }
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([dia, xs]) => ({ dia, titulo: tituloDia(dia, hoy), filas: xs }))
}
