// PONER DE CORTESÍA un producto o el envío de un pedido ya capturado (18 dic 2026, Toño). No cambia productos, cantidades
// ni inventario: solo lo que se cobra. El servidor (pedido_cortesia) es la autoridad; esto calcula lo mismo para mostrarlo.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { OrderWithItems } from '../hooks/useOrders'
import { aplicaA, descuentoDelPedido, precioConDescuento } from './descuentos'

export interface CortesiaPedido { productos: string[]; envio: boolean; envio_normal: number; motivo?: string; por_nombre?: string }
type Pedido = Pick<OrderWithItems, 'status' | 'shipping_meta' | 'shipping_cost' | 'total' | 'items'>

export function cortesiaDelPedido(meta: unknown): CortesiaPedido | null {
  const c = (meta as { cortesia?: Partial<CortesiaPedido> } | null)?.cortesia
  return c && typeof c === 'object' ? { productos: Array.isArray(c.productos) ? c.productos : [], envio: !!c.envio, envio_normal: Number(c.envio_normal ?? 0), motivo: c.motivo, por_nombre: c.por_nombre } : null
}
export const envioNormal = (o: Pedido): number => { const c = cortesiaDelPedido(o.shipping_meta); return c?.envio ? c.envio_normal : Number(o.shipping_cost ?? 0) }

/** Descuento especial a todo el pedido: se puede quitar aquí (la cortesía lo reemplaza). */
export function descuentoQuitable(o: Pedido): number | null {
  const d = descuentoDelPedido(o.shipping_meta)
  return d && d.tipo === 'especial' && d.estado === 'aplicado' && !Array.isArray(d.productos) ? Number(d.pct) : null
}
export function cortesiaPosible(o: Pick<OrderWithItems, 'status'>, rol: string | null | undefined): boolean {
  return rol === 'admin' && !['cancelled', 'draft'].includes(o.status ?? '')
}
/** Cuánto queda el pedido con esta cortesía (misma cuenta que el servidor). */
export function totalConCortesia(o: Pedido, productos: string[], envio: boolean, quitarDescuento: boolean): number {
  const d = descuentoDelPedido(o.shipping_meta)
  const pct = d && d.estado === 'aplicado' && !quitarDescuento ? Number(d.pct) : 0
  const previos = cortesiaDelPedido(o.shipping_meta)?.productos ?? []
  let antes = 0; let despues = 0
  for (const i of o.items ?? []) {
    if (i.unit_price == null) continue
    const actual = Number(i.unit_price); const lista = Number(i.precio_lista ?? i.unit_price); const id = i.product_id ?? ''
    const nuevo = productos.includes(id) ? 0
      : previos.includes(id) || quitarDescuento ? (aplicaA(d?.productos, id) ? precioConDescuento(lista, pct) : lista)
      : actual
    antes += actual * i.qty; despues += nuevo * i.qty
  }
  return Math.round((Number(o.total ?? 0) - antes + despues - Number(o.shipping_cost ?? 0) + (envio ? 0 : envioNormal(o))) * 100) / 100
}

export type PonerCortesiaFn = (orderId: string, productos: string[], envio: boolean, motivo: string, quitarDescuento: boolean) => Promise<{ ok: true; total: number } | { ok: false; error: string }>
export const ponerCortesia: PonerCortesiaFn = async (orderId, productos, envio, motivo, quitarDescuento) => {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('pedido_cortesia' as never, { p_order: orderId, p_productos: productos, p_envio: envio, p_motivo: motivo, p_quitar_descuento: quitarDescuento } as never)
  if (error) {
    const m = error.message ?? ''; const i = m.indexOf(':')
    return { ok: false, error: /^[A-Z_]+:/.test(m) && i > 0 ? m.slice(i + 1).trim() : 'No se pudo guardar. Intenta de nuevo.' }
  }
  return { ok: true, total: Number((data as { total?: number } | null)?.total ?? 0) }
}
