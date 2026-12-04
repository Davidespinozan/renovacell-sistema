// CAMBIAR UNA VENTA DE MOSTRADOR A ENVÍO (3 dic 2026). En Caja se dejó «Se lo lleva ahora» y la venta en realidad se
// manda (p. ej. por DHL). El servidor (`venta_pos_a_envio`) decide si se puede, valida la entrega con las mismas reglas
// que un pedido nuevo, guarda el domicilio, la deja Preparada para Almacén (sin volver a surtir), suma el flete y
// recalcula el pago. Aquí: cuándo ofrecerlo, llamar y traducir los errores a palabras claras.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { OrderWithItems } from '../hooks/useOrders'
import type { EleccionEntregaServidor } from './entrega'
import type { ShippingAddress } from './shippingAddress'

type Meta = { channel?: string; entrega?: unknown } | null

/** ¿Tiene sentido ofrecer «Cambiar a envío»? Venta de mostrador entregada, sin entrega registrada y con cliente a quien
 *  mandarle. Pista para la pantalla; la última palabra es del servidor. */
export function ventaCambiableAEnvio(o: Pick<OrderWithItems, 'status' | 'shipping_meta' | 'customer_id' | 'doctor_id'>): boolean {
  const m = (o.shipping_meta ?? null) as Meta
  if (m?.channel !== 'pos') return false
  if (m.entrega) return false
  if (o.status !== 'delivered') return false
  return !!(o.customer_id || o.doctor_id)
}

export interface ResultadoAEnvio { folio: string | null; total_antes: number; total: number; envio: number; estado_pago: string | null; entrega_texto: string | null }

const MENSAJES: Record<string, string> = {
  NO_AUTORIZADO: 'Solo Dirección o quien hizo la venta la puede cambiar a envío.',
  PEDIDO_INEXISTENTE: 'No se encontró la venta. Actualiza la pantalla.',
  NO_ES_MOSTRADOR: 'Esta venta no es de mostrador: su entrega se eligió al crearla.',
  ENTREGA_YA_FIJADA: 'Esta venta ya tiene su entrega registrada.',
  ENTREGA_REQUERIDA: 'Elige cómo se entrega.',
  ENTREGA_INVALIDA: 'Esa forma de entrega no existe. Elige un envío o recoger en sucursal.',
  ENTREGA_NO_DISPONIBLE: 'Esa paquetería aún no está activa.',
  ENTREGA_SIN_DIRECCION: 'Falta el domicilio: calle y código postal de 5 dígitos.',
  ENTREGA_TERMINAL_CIUDAD: 'Escribe la ciudad de la terminal donde se recoge.',   // AUTOBÚS SOLO CIUDAD
  ENTREGA_TERMINAL_LOCAL: 'Culiacán es entrega local: elige chofer o recoger en sucursal.',
  ENTREGA_TERMINAL_NOMBRE: 'Escribe quién recoge el paquete en la terminal.',
  ENTREGA_TERMINAL_TELEFONO: 'El teléfono de quien recoge debe tener 10 dígitos.',
  ENTREGA_AJUSTE_SIN_MOTIVO: 'Para cambiar el costo del envío escribe el motivo.',
  ENTREGA_FLETE_INVALIDO: 'El costo del envío no es válido (de $0 a $99,999).',
  HORARIO_OCUPADO: 'Ese horario de entrega se acaba de ocupar; elige otro.',
  HORARIO_PASADO: 'Ese horario ya pasó; elige uno más tarde.',
  HORARIO_REQUERIDO: 'Elige el horario de entrega.',
  HORARIO_DIA_NO_VALIDO: 'Ese día el chofer no entrega; elige otro.',
}
// Estos ya vienen del servidor en palabras claras: se muestra su texto sin el código.
const CON_TEXTO = new Set(['MOTIVO_REQUERIDO', 'VENTA_NO_CAMBIABLE', 'ENTREGA_NO_PERMITIDA', 'ENTREGA_MINIMO_SIN_MOTIVO', 'HORARIO_INVALIDO', 'HORARIO_LEJANO', 'SALIDA_INVALIDA'])

const sinCodigo = (m: string) => { const t = m.replace(/^[A-Z_]+:\s*/, '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : '' }
/** Error del servidor → frase para la persona (sin códigos). */
export function mensajeAEnvio(message: string | undefined): string {
  const m = (message ?? '').trim()
  if (/could not find the function|PGRST202|does not exist/i.test(m)) return 'Esta opción aún no está activa en el servidor. Avisa a Sistemas.'
  const codigo = /^([A-Z_]{4,})(:|$)/.exec(m)?.[1]
  if (codigo && CON_TEXTO.has(codigo)) return sinCodigo(m).replace(/\.?$/, '.')
  if (codigo && MENSAJES[codigo]) return MENSAJES[codigo]
  if (/^SALIDA_|^HORARIO_/.test(codigo ?? '')) return sinCodigo(m).replace(/\.?$/, '.')
  const t = sinCodigo(m)
  return t && !/^[a-z_]+$/i.test(t) ? t.replace(/\.?$/, '.') : 'No se pudo cambiar la venta a envío.'
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function cambiarVentaAEnvio(orderId: string, eleccion: EleccionEntregaServidor | null, domicilio: ShippingAddress | null, motivo: string, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; data: ResultadoAEnvio } | { ok: false; error: string }> {
  if (!eleccion?.opcion) return { ok: false, error: 'Elige cómo se entrega.' }
  if (motivo.trim().length < 3) return { ok: false, error: 'Escribe por qué se cambia a envío.' }
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Cambiar una venta a envío requiere conexión con el servidor.' }
  try {
    const { data, error } = await rpc('venta_pos_a_envio', { p_order: orderId, p_eleccion: eleccion, p_address: domicilio, p_motivo: motivo.trim() })
    if (error) return { ok: false, error: mensajeAEnvio(error.message) }
    const d = (data ?? {}) as Record<string, unknown>
    const n = (k: string) => Number(d[k] ?? 0)
    const ent = (d.entrega ?? null) as { texto?: string } | null
    return { ok: true, data: { folio: (d.folio as string) ?? null, total_antes: n('total_antes'), total: n('total'), envio: n('envio'), estado_pago: (d.estado_pago as string) ?? null, entrega_texto: ent?.texto ?? null } }
  } catch { return { ok: false, error: 'No hay conexión con el servidor. Intenta de nuevo.' } }
}
