// DESHACER ENTREGA (5 dic 2026, Alberto: «le piqué a uno por error y sale como que se entregó, pero no»). El servidor
// (`deshacer_entrega`) regresa el pedido a «Preparado · listo para salir», cancela las asignaciones de envío de ese viaje
// y avisa. El producto no se mueve (sigue preparado). Aquí: cuándo ofrecerlo y llamar.
import { hasSupabase, supabase } from '../../lib/supabase'

/** Pista para la pantalla (la última palabra es del servidor): entregado y quien lo ve es Almacén o Dirección. */
export const deshacible = (o: { status?: string | null }, role: string | null | undefined) =>
  o.status === 'delivered' && (role === 'admin' || role === 'warehouse' || role === 'packing')

const MENSAJES: Array<[RegExp, string]> = [
  [/COBRO_AL_ENTREGAR/, 'Ya se registró un cobro desde que salió: pide a Dirección que corrija el cobro antes de deshacer la entrega.'],
  [/ENTREGA_ANTIGUA/, 'Solo se deshace una entrega de los últimos 7 días. Para algo más viejo usa una devolución.'],
  [/NO_ENTREGADO/, 'Este pedido ya no está como entregado (alguien lo movió). Recarga la pantalla.'],
  [/MOTIVO_REQUERIDO/, 'Escribe por qué deshaces la entrega.'],
  [/NO_AUTORIZADO/, 'Solo Almacén o Dirección pueden deshacer una entrega.'],
]
const limpio = (m: string | undefined) => {
  const conocido = MENSAJES.find(([r]) => r.test(m ?? ''))?.[1]
  if (conocido) return conocido
  const t = (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : 'No se pudo deshacer la entrega.'
}
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function deshacerEntrega(orderId: string, motivo: string, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; folio: string | null } | { ok: false; error: string }> {
  if (motivo.trim().length < 3) return { ok: false, error: 'Escribe por qué deshaces la entrega.' }
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Deshacer la entrega requiere conexión con el servidor.' }
  try {
    const { data, error } = await rpc('deshacer_entrega', { p_order: orderId, p_motivo: motivo.trim() })
    if (error) return { ok: false, error: limpio(error.message) }
    return { ok: true, folio: ((data ?? {}) as { folio?: string }).folio ?? null }
  } catch { return { ok: false, error: 'No hay conexión con el servidor. Intenta de nuevo.' } }
}
