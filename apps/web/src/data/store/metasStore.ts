// Metas (cuota mensual) y tasa de comisión por vendedor. Con backend lee/escribe
// `sales_targets` (RLS admin). La fila '__default__' guarda la tasa global del equipo y
// la meta base. Sin backend, opera sobre valores mock. Solo Dirección los consume.
import { logAudit } from './auditStore'
import { hasSupabase, supabase } from '../../lib/supabase'
import { makeLive } from './live'
import { trasEscribir } from './escritura'

export interface SalesTarget { seller: string; target: number; commission_rate: number }

export type ProductLine = 'cosm' | 'prof'
export const DEFAULT_KEY = '__default__'
// Filas especiales con la tasa de comisión POR LÍNEA (reusa la tabla, sin migración).
export const LINE_KEY: Record<ProductLine, string> = { cosm: '__rate_cosm__', prof: '__rate_prof__' }

const MOCK: SalesTarget[] = [
  { seller: DEFAULT_KEY, target: 60000, commission_rate: 0.05 },
  { seller: LINE_KEY.cosm, target: 0, commission_rate: 0.04 }, // Home Care
  { seller: LINE_KEY.prof, target: 0, commission_rate: 0.06 }, // Professional
  { seller: 'ventas1@renovacell.mx', target: 80000, commission_rate: 0.05 },
  { seller: 'ventas2@renovacell.mx', target: 70000, commission_rate: 0.05 },
]

const live = makeLive<SalesTarget>(async () => {
  const { data, error } = await supabase.from('sales_targets').select('seller, target, commission_rate')
  if (error) throw error
  return (data ?? []) as SalesTarget[]
}, MOCK)

export const subscribe = live.subscribe
export const getSnapshot = live.getSnapshot

export function defaultRow(): SalesTarget {
  return live.current().find((t) => t.seller === DEFAULT_KEY) ?? { seller: DEFAULT_KEY, target: 0, commission_rate: 0.05 }
}
export function globalRate(): number { return defaultRow().commission_rate }

// Tasa de comisión de una LÍNEA (Home Care / Professional). Si no hay fila específica,
// cae a la tasa global (__default__). Así el % puede diferir por línea sin romper nada.
export function lineRate(line: ProductLine): number {
  const row = live.current().find((t) => t.seller === LINE_KEY[line])
  return row?.commission_rate ?? globalRate()
}
export function setLineRate(line: ProductLine, rate: number) {
  const r = Math.min(1, Math.max(0, rate))
  const key = LINE_KEY[line]
  const cur = live.current().find((t) => t.seller === key)
  upsert({ seller: key, target: cur?.target ?? 0, commission_rate: r })
  logAudit({ actor: 'Administración', action: 'Tasa de comisión por línea', resource: line === 'prof' ? 'Professional' : 'Home Care', detail: `${(r * 100).toFixed(1)}%` })
}

export function targetFor(seller: string): number {
  const row = live.current().find((t) => t.seller === seller)
  return row?.target ?? defaultRow().target
}

function upsert(row: SalesTarget) {
  const cur = live.current()
  const exists = cur.some((t) => t.seller === row.seller)
  live.setLocal(exists ? cur.map((t) => (t.seller === row.seller ? row : t)) : [...cur, row])
  if (hasSupabase) {
    trasEscribir('guardar la meta o la comisión',
      supabase.from('sales_targets').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'seller' }),
      () => { void live.reload() })
  }
}

export function setTarget(seller: string, target: number) {
  const rate = live.current().find((t) => t.seller === seller)?.commission_rate ?? 0   // sin fila: sin tasa (no hereda la global)
  upsert({ seller, target: Math.max(0, target), commission_rate: rate })
  logAudit({ actor: 'Administración', action: 'Meta de vendedor actualizada', resource: seller, detail: `$${Math.max(0, target)}` })
}

export function setGlobalRate(rate: number) {
  const r = Math.min(1, Math.max(0, rate))
  upsert({ ...defaultRow(), seller: DEFAULT_KEY, commission_rate: r })
  logAudit({ actor: 'Administración', action: 'Tasa de comisión actualizada', resource: 'equipo', detail: `${(r * 100).toFixed(1)}%` })
}

// ═══ MODELO POR VENDEDOR (28 nov 2026, reglas del dueño). Misma tabla sales_targets:
//   · fila del vendedor (seller = su correo): commission_rate = SU tasa sobre el total vendido;
//   · fila `__jefe__:<correo>`: commission_rate = % que ese jefe de ventas cobra sobre lo de los demás.
export const JEFE_PREFIX = '__jefe__:'
/** Tasa del vendedor: la suya; si no tiene fila, la de un vendedor NUEVO (fila `__default__`, hoy 1.5 %); null si tampoco. */
export function rateFor(email: string, filas: SalesTarget[] = live.current()): number | null {
  const row = filas.find((t) => t.seller === email) ?? filas.find((t) => t.seller === DEFAULT_KEY)
  return row ? Number(row.commission_rate) : null
}
export function jefeDe(filas: SalesTarget[] = live.current()): { email: string; tasa: number } | null {
  const row = filas.find((t) => t.seller.startsWith(JEFE_PREFIX))
  return row ? { email: row.seller.slice(JEFE_PREFIX.length), tasa: Number(row.commission_rate) } : null
}
export function setSellerRate(email: string, rate: number) {
  const r = Math.min(1, Math.max(0, rate))
  const cur = live.current().find((t) => t.seller === email)
  upsert({ seller: email, target: cur?.target ?? 0, commission_rate: r })
  logAudit({ actor: 'Administración', action: 'Tasa de comisión del vendedor', resource: email, detail: `${(r * 100).toFixed(2)}%` })
}
export function setJefeRate(email: string, rate: number) {
  const r = Math.min(1, Math.max(0, rate))
  upsert({ seller: JEFE_PREFIX + email, target: 0, commission_rate: r })
  logAudit({ actor: 'Administración', action: 'Comisión de jefe de ventas', resource: email, detail: `${(r * 100).toFixed(2)}% sobre lo de los demás` })
}
