// ¿CÓMO LO MANDAMOS? (28 dic 2026) · fija en un pedido vivo qué hacer si no alcanza la mercancía. La autoridad es el
// servidor (`pedido_como_mandar`): decide la vendedora del pedido, Almacén o Dirección, queda nota y Almacén se entera.
import { hasSupabase, supabase } from '../../lib/supabase'
import { reloadOrders } from '../store/ordersStore'

export type SiFalta = 'parcial' | 'completo'
export type Resultado = { ok: true; folio: string } | { ok: false; mensaje: string }

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => (supabase.rpc as unknown as Rpc)(fn, args)

const MENSAJES: Array<[RegExp, string]> = [
  [/YA_SE_PARTIO/, 'Este pedido ya se mandó por partes: lo que falta va en su complemento.'],
  [/PEDIDO_CERRADO/, 'Este pedido ya salió o está cancelado.'],
  [/DECISION_INVALIDA/, 'Elige una de las dos opciones.'],
  [/PEDIDO_INEXISTENTE/, 'No tienes acceso a este pedido.'],
  [/NO_AUTORIZADO/, 'Solo Dirección, Almacén o la vendedora del pedido deciden cómo se manda.'],
]
export const mensajeComoMandar = (m?: string): string =>
  MENSAJES.find(([r]) => r.test(m ?? ''))?.[1] ?? 'No se pudo guardar. Intenta de nuevo.'

export async function comoMandarPedido(orderId: string, decision: SiFalta, motivo?: string | null, rpc: Rpc = rpcPorDefecto): Promise<Resultado> {
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  const { data, error } = await rpc('pedido_como_mandar', { p_order: orderId, p_decision: decision, p_motivo: motivo?.trim() || null })
  if (error) return { ok: false, mensaje: mensajeComoMandar(error.message) }
  reloadOrders()
  return { ok: true, folio: String((data as { folio?: string } | null)?.folio ?? '') }
}
