// CORREO SUELTO A UN CLIENTE (28 nov 2026): va por el buzón de correos de siempre (correo_cliente_enviar).
import { hasSupabase, supabase } from '../../lib/supabase'
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export function mensajeCorreo(m: string | undefined): string {
  const t = m ?? ''
  if (/CORREO_SIN_EMAIL/.test(t)) return 'Este cliente no tiene un correo válido en su ficha. Agrégalo en Clientes.'
  if (/CORREO_ASUNTO/.test(t)) return 'Escribe un asunto.'
  if (/CORREO_TEXTO/.test(t)) return 'Escribe el mensaje.'
  if (/NO_AUTORIZADO/.test(t)) return 'Este cliente no es de tu cartera.'
  return 'No se pudo mandar el correo. Intenta de nuevo.'
}
export async function enviarCorreoCliente(clienteId: string, asunto: string, texto: string, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; para: string } | { ok: false; error: string }> {
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Requiere conexión con el servidor.' }
  try {
    const { data, error } = await rpc('correo_cliente_enviar', { p_customer: clienteId, p_asunto: asunto.trim(), p_texto: texto.trim() })
    if (error) return { ok: false, error: mensajeCorreo(error.message) }
    return { ok: true, para: String((data as { para?: string } | null)?.para ?? '') }
  } catch { return { ok: false, error: 'Sin conexión con el servidor.' } }
}
