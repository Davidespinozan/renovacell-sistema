// NOTA DE VENTA POR EL WHATSAPP DE RENOVACELL (28 nov 2026). Va dentro de la conversación del cliente: mensaje normal si
// escribió en las últimas 24 h; si no, la plantilla aprobada «nota_venta». El servidor decide (nota_venta_whatsapp).
import { hasSupabase, supabase } from '../../lib/supabase'

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export type ResultadoNotaWA = { ok: true; via: 'mensaje' | 'plantilla'; texto: string } | { ok: false; error: string }

export function mensajeNotaWA(m: string | undefined): string {
  const t = m ?? ''
  if (/NOTA_PLANTILLA_PENDIENTE/.test(t)) return 'El cliente no ha escrito en 24 horas y la plantilla de la nota aún espera la aprobación de WhatsApp. Por ahora usa «Abrir en mi WhatsApp».'
  if (/NOTA_SIN_CLIENTE/.test(t)) return 'Esta venta no tiene un cliente con celular. Usa «Abrir en mi WhatsApp».'
  if (/PLANTILLA_SIN_CELULAR/.test(t)) return 'El cliente no tiene un celular válido en su ficha.'
  if (/PLANTILLA_NUMERO_OCUPADO:\s*(.*)/.test(t)) return t.replace(/^.*PLANTILLA_NUMERO_OCUPADO:\s*/, '')
  if (/no es de tu cartera|NO_AUTORIZADO/.test(t)) return 'Este cliente no es de tu cartera.'
  if (/ATENDIDA_POR_OTRO:\s*(.*)/.test(t)) return `La conversación la atiende otra persona: ${t.replace(/^.*ATENDIDA_POR_OTRO:\s*/, '')}.`
  if (/CONVERSACION_CERRADA/.test(t)) return 'La conversación de este cliente está cerrada.'
  return 'No se pudo mandar. Intenta de nuevo o usa «Abrir en mi WhatsApp».'
}

export async function enviarNotaPorWhatsApp(orderId: string, texto: string, enlace: string | null, rpc: Rpc = rpcPorDefecto): Promise<ResultadoNotaWA> {
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Requiere conexión con el servidor.' }
  try {
    const clientId = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
    const { data, error } = await rpc('nota_venta_whatsapp', { p_order: orderId, p_texto: texto, p_enlace: enlace, p_client_id: clientId })
    if (error) return { ok: false, error: mensajeNotaWA(error.message) }
    const via = (data as { via?: string } | null)?.via === 'plantilla' ? 'plantilla' : 'mensaje'
    return { ok: true, via, texto: via === 'mensaje' ? 'Listo: la nota se mandó por el WhatsApp de Renovacell y quedó en su conversación.' : 'Listo: como el cliente no ha escrito en 24 horas, se mandó el aviso de nota de venta con su enlace. Quedó en su conversación.' }
  } catch { return { ok: false, error: 'Sin conexión con el servidor.' } }
}
