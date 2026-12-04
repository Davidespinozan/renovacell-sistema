// REGRESAR A PREPARAR (4 dic 2026, Alberto: «si le doy empacar a un pedido, no lo puedo regresar; dame un botón para
// regresar por si me equivoco»). El servidor (`regresar_a_preparar`) devuelve el producto a su lote, regresa el pedido a
// «Por preparar» y avisa; aquí: cuándo ofrecerlo y llamar.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { Shipment } from '../types'

/** Pista para la pantalla (la última palabra es del servidor): empacado, sin guía y sin haber salido. */
export function regresableAPreparar(o: { id: string; status?: string | null }, shipments: Pick<Shipment, 'order_id' | 'status' | 'tracking_number' | 'dispatched_at'>[]): boolean {
  if (o.status !== 'packed') return false
  return !shipments.some((s) => s.order_id === o.id && s.status !== 'cancelado' && (!!s.dispatched_at || !!(s.tracking_number ?? '').trim() || ['despachado', 'in_transit', 'out_for_delivery', 'delivered', 'incident'].includes(s.status ?? '')))
}

const MENSAJES: Array<[RegExp, string]> = [
  [/GUIA_ACTIVA/, 'El pedido ya tiene guía de paquetería; primero hay que anularla.'],
  [/YA_SALIO/, 'El pedido ya salió o ya tiene guía; ya no se puede regresar a preparar.'],
  [/PEDIDO_NO_EMPACADO/, 'Este pedido ya no está en «Por enviar» (alguien lo movió). Recarga la pantalla.'],
  [/PEDIDO_CANCELADO/, 'El pedido está cancelado.'],
  [/MOTIVO_REQUERIDO/, 'Escribe por qué lo regresas.'],
  [/NO_AUTORIZADO/, 'Solo Almacén o Dirección pueden regresar un pedido a preparar.'],
]
const limpio = (m: string | undefined) => {
  const conocido = MENSAJES.find(([r]) => r.test(m ?? ''))?.[1]
  if (conocido) return conocido
  const t = (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : 'No se pudo regresar el pedido.'
}
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export interface ResultadoRegreso { folio: string | null; status: string; piezas: number }

export async function regresarAPreparar(orderId: string, motivo: string, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; data: ResultadoRegreso } | { ok: false; error: string }> {
  if (motivo.trim().length < 3) return { ok: false, error: 'Escribe por qué lo regresas.' }
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Regresar el pedido requiere conexión con el servidor.' }
  try {
    const { data, error } = await rpc('regresar_a_preparar', { p_order: orderId, p_motivo: motivo.trim() })
    if (error) return { ok: false, error: limpio(error.message) }
    const d = (data ?? {}) as Record<string, unknown>
    return { ok: true, data: { folio: (d.folio as string) ?? null, status: String(d.status ?? ''), piezas: Number(d.piezas ?? 0) } }
  } catch { return { ok: false, error: 'No hay conexión con el servidor. Intenta de nuevo.' } }
}
