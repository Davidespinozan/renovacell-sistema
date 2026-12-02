// AVISOS EN LA CONVERSACIÓN (2 dic 2026, dueño: «solo veo a partir del gracias»). Los avisos automáticos que el sistema
// le mandó por WhatsApp a esa persona (pedido recibido, pago confirmado, en camino…) no son mensajes del chat; aquí se
// leen para que el personal los vea en el hilo, en su lugar por fecha. Solo lectura; la base decide quién puede verlos.
import { hasSupabase, supabase } from '../../lib/supabase'

export interface AvisoConversacion { id: string; titulo: string | null; plantilla: string | null; created_at: string }
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, (args ?? {}) as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** [] si no hay o no se pudo: el chat sigue igual. */
export async function avisosConversacion(conversationId: string, rpc: Rpc = rpcPorDefecto): Promise<AvisoConversacion[]> {
  if (!hasSupabase && rpc === rpcPorDefecto) return []
  try {
    const { data, error } = await rpc('cc_avisos_conversacion', { p_conv: conversationId })
    return !error && Array.isArray(data) ? (data as AvisoConversacion[]) : []
  } catch { return [] }
}

/** Texto con que se ve en el hilo. */
export const textoAviso = (a: AvisoConversacion): string => `Aviso automático por WhatsApp: ${a.titulo ?? a.plantilla ?? 'aviso del pedido'}`
