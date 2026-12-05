// FACTURAR EN PARTES (28 nov 2026, dueño: «muchas veces pagan con dos tarjetas y quieren factura para cada tarjeta …
// que el sistema esté preparado para todas las eventualidades»). Una venta se divide en varias facturas:
//   · POR MONTO: cada factura por lo que se cobró en cada pago (dos tarjetas, tarjeta + transferencia…). Los renglones se
//     reparten en orden; solo el renglón que queda en la frontera se parte, con cantidad proporcional.
//   · POR PRODUCTOS: cada renglón (y el envío) completo va a la factura que se elija.
// Juntas suman EXACTAMENTE la venta; el servidor lo vuelve a comprobar (solicitar_cfdi_partes).
import { hasSupabase, supabase } from '../../lib/supabase'
import { newOpId } from './w1Command'
import type { FiscalProfile } from './fiscal'

export interface RenglonVenta { product_id: string; nombre: string; qty: number; importe: number }
export interface LineaParte { product_id: string; qty: number; importe: number }
export interface PlanParte { lineas: LineaParte[]; envio: number; total: number }
export interface ParteFiscal {
  doc_id: string; n: number; status: 'pendiente' | 'en_proceso' | 'timbrado' | 'incierto' | 'cancelado' | 'fallido'
  uuid: string | null; serie: string | null; folio: string | null; total: number; envio: number; forma_pago: string | null
  lineas: LineaParte[]; receiver: Partial<FiscalProfile> | null; descargable: boolean
  cancel: { status?: string; motive?: string } | null; error: string | null
  /** CORREGIR (4 dic 2026): código del rechazo y si se puede «Corregir y volver a timbrar» (pendiente o fallida vigente). */
  error_code?: string | null; corregible?: boolean
}
export const FORMAS_PAGO: Array<[string, string]> = [['04', 'Tarjeta de crédito'], ['28', 'Tarjeta de débito'], ['03', 'Transferencia'], ['01', 'Efectivo'], ['02', 'Cheque'], ['99', 'Por definir']]
export const nombreForma = (c: string | null | undefined): string => FORMAS_PAGO.find(([k]) => k === c)?.[1] ?? (c ?? '—')

const ENVIO = '__envio'
const cent = (n: number) => Math.round((n + Number.EPSILON) * 100)
const r6 = (n: number) => Math.round((n + Number.EPSILON) * 1e6) / 1e6
const viva = (p: ParteFiscal) => p.status === 'pendiente' || p.status === 'en_proceso' || p.status === 'timbrado' || p.status === 'incierto'
/** Una parte que YA salió al SAT (o va saliendo): no se reemplaza al volver a dividir. */
export const parteFija = (p: ParteFiscal) => p.status === 'en_proceso' || p.status === 'timbrado' || p.status === 'incierto'

/** Lo que falta por facturar: la venta menos las partes que ya están timbradas (o en curso). Las pendientes se rehacen. */
export function porFacturar(renglones: RenglonVenta[], envio: number, partes: ParteFiscal[]): { renglones: RenglonVenta[]; envio: number; total: number } {
  const fijas = partes.filter(parteFija)
  const usado = new Map<string, { qty: number; imp: number }>()
  for (const p of fijas) for (const l of p.lineas ?? []) {
    const u = usado.get(l.product_id) ?? { qty: 0, imp: 0 }; u.qty += Number(l.qty); u.imp += cent(Number(l.importe)); usado.set(l.product_id, u)
  }
  const out: RenglonVenta[] = []
  for (const g of agrupar(renglones)) {
    const u = usado.get(g.product_id)
    const imp = cent(g.importe) - (u?.imp ?? 0); const qty = r6(g.qty - (u?.qty ?? 0))
    if (imp > 0 && qty > 0) out.push({ ...g, qty, importe: imp / 100 })
  }
  const env = Math.max(0, cent(envio) - fijas.reduce((s, p) => s + cent(Number(p.envio ?? 0)), 0)) / 100
  return { renglones: out, envio: env, total: (out.reduce((s, x) => s + cent(x.importe), 0) + cent(env)) / 100 }
}

/** Un renglón por producto (un mismo producto puede venir en dos renglones del pedido). */
export function agrupar(renglones: RenglonVenta[]): RenglonVenta[] {
  const m = new Map<string, RenglonVenta>()
  for (const r of renglones) {
    const x = m.get(r.product_id)
    if (x) { x.qty = r6(x.qty + r.qty); x.importe = (cent(x.importe) + cent(r.importe)) / 100 } else m.set(r.product_id, { ...r })
  }
  return [...m.values()]
}

/** POR MONTO. `montos` debe sumar exactamente lo que se factura; si no, regresa el motivo. */
export function dividirPorMonto(renglones: RenglonVenta[], envio: number, montos: number[]): PlanParte[] | { error: string } {
  const items = [...agrupar(renglones).map((r) => ({ id: r.product_id, qty: r.qty, c: cent(r.importe) })), ...(cent(envio) > 0 ? [{ id: ENVIO, qty: 1, c: cent(envio) }] : [])]
  const total = items.reduce((s, i) => s + i.c, 0)
  const m = montos.map(cent)
  if (m.length < 2) return { error: 'Divide en al menos dos facturas.' }
  if (m.some((x) => x <= 0)) return { error: 'Cada factura necesita un monto mayor a cero.' }
  const suma = m.reduce((s, x) => s + x, 0)
  if (suma !== total) return { error: suma < total ? `Faltan ${((total - suma) / 100).toFixed(2)} por repartir.` : `Sobran ${((suma - total) / 100).toFixed(2)}: los montos pasan la venta.` }
  const rest = items.map((i) => ({ ...i, qr: i.qty, cr: i.c }))
  const planes: PlanParte[] = []
  let k = 0
  for (let p = 0; p < m.length; p++) {
    let falta = m[p]; const lineas: LineaParte[] = []; let env = 0
    while (falta > 0 && k < rest.length) {
      const it = rest[k]
      const toma = Math.min(it.cr, falta)
      const qty = toma === it.cr ? it.qr : r6(it.qty * toma / it.c)
      if (it.id === ENVIO) env += toma; else lineas.push({ product_id: it.id, qty, importe: toma / 100 })
      it.cr -= toma; it.qr = r6(it.qr - qty); falta -= toma
      if (it.cr === 0) k++
    }
    planes.push({ lineas, envio: env / 100, total: m[p] / 100 })
  }
  return planes
}

/** POR PRODUCTOS. `asignacion[i]` = número de factura (0…n-1) del renglón i (agrupado); `envioEn` = la del envío. */
export function dividirPorProductos(renglones: RenglonVenta[], envio: number, asignacion: number[], envioEn: number, n: number): PlanParte[] | { error: string } {
  const g = agrupar(renglones)
  const planes: PlanParte[] = Array.from({ length: n }, () => ({ lineas: [], envio: 0, total: 0 }))
  g.forEach((r, i) => { const p = planes[asignacion[i] ?? 0]; p.lineas.push({ product_id: r.product_id, qty: r.qty, importe: r.importe }); p.total = (cent(p.total) + cent(r.importe)) / 100 })
  if (cent(envio) > 0) { const p = planes[envioEn] ?? planes[0]; p.envio = envio; p.total = (cent(p.total) + cent(envio)) / 100 }
  if (planes.some((p) => cent(p.total) <= 0)) return { error: 'Cada factura necesita al menos un producto (o el envío).' }
  return planes
}

export async function partesFiscales(orderId: string): Promise<ParteFiscal[]> {
  if (!hasSupabase) return []
  const { data, error } = await supabase.rpc('partes_fiscales_pedido' as never, { p_order: orderId } as never)
  if (error || !Array.isArray(data)) return []
  return (data as ParteFiscal[]).map((p) => ({ ...p, total: Number(p.total), envio: Number(p.envio ?? 0) }))
}
export const hayPartesVivas = (ps: ParteFiscal[]) => ps.some(viva)

export async function solicitarPartes(orderId: string, partes: Array<PlanParte & { forma_pago: string; receiver?: FiscalProfile | null }>): Promise<{ ok: boolean; error?: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const body = partes.map((p) => ({ lineas: p.lineas, envio: p.envio, forma_pago: p.forma_pago, ...(p.receiver ? { receiver: p.receiver } : {}) }))
  const { error } = await supabase.rpc('solicitar_cfdi_partes' as never, { p_op_id: newOpId(), p_order_id: orderId, p_partes: body } as never)
  if (error) return { ok: false, error: (error.message ?? '').replace(/^[A-Z_]+:\s*/, '') || 'No se pudo registrar la factura en partes.' }
  return { ok: true }
}
