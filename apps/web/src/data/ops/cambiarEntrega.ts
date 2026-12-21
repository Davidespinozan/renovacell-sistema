// CAMBIAR LA ENTREGA DE UN PEDIDO YA LEVANTADO (3 dic 2026, Toño: «además de cambiar horario, cambiar entrega: recoge en
// mostrador o enviar por paquetería»; «al modificar, también fecha de envío y horario»). El servidor
// (`pedido_cambiar_entrega`) aplica las mismas reglas que al levantar el pedido; aquí: cuándo ofrecerlo y llamar.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { OrderWithItems } from '../hooks/useOrders'
import type { EleccionEntregaServidor, EntregaPedido } from './entrega'

/** Pista para la pantalla (la última palabra es del servidor): vivo, sin salir de Almacén y no es venta de mostrador. */
export function entregaCambiable(o: Pick<OrderWithItems, 'status' | 'shipping_meta'>): boolean {
  if (!['pending_payment', 'paid', 'picking', 'packed'].includes(o.status ?? '')) return false
  return ((o.shipping_meta ?? {}) as { channel?: string }).channel !== 'pos'
}

export interface ResultadoCambioEntrega { folio: string | null; entrega: EntregaPedido; envio_antes: number; envio: number; total_antes: number; total: number; estado_pago: string | null }

const MENSAJES: Array<[RegExp, string]> = [
  [/HORARIO_OCUPADO/, 'Ese horario ya está ocupado; elige otro.'],
  [/ENTREGA_SIN_DIRECCION/, 'El pedido no tiene domicilio con código postal. Para enviarlo, primero captura el domicilio del cliente.'],
  [/ENTREGA_TERMINAL_CIUDAD/, 'Escribe la ciudad de la terminal donde se recoge.'],   // AUTOBÚS SOLO CIUDAD
  [/ENTREGA_TERMINAL_LOCAL/, 'Culiacán es entrega local: elige chofer o recoger en sucursal.'],
  [/ENTREGA_TERMINAL_NOMBRE/, 'Escribe quién recoge el paquete en la terminal.'],
  [/ENTREGA_TERMINAL_TELEFONO/, 'El teléfono de quien recoge debe tener 10 dígitos.'],
  [/ENTREGA_CON_GUIA/, 'El pedido ya tiene guía o salida registrada; anúlala primero en Guías.'],
  [/NO_AUTORIZADO/, 'Solo Dirección, Almacén o la vendedora del pedido pueden cambiar la entrega.'],
  [/ENVIO_EXTRA_SOLO_FORANEO/, 'Los envíos a otro domicilio son solo por paquetería: elige DHL, Estafeta o autobús, o quita los otros domicilios.'],
]
const limpio = (m: string | undefined) => {
  const conocido = MENSAJES.find(([r]) => r.test(m ?? ''))?.[1]
  if (conocido) return conocido
  const t = (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : 'No se pudo cambiar la entrega.'
}
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function cambiarEntregaPedido(orderId: string, eleccion: EleccionEntregaServidor | null, motivo: string, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; data: ResultadoCambioEntrega } | { ok: false; error: string }> {
  if (!eleccion?.opcion) return { ok: false, error: 'Elige cómo se entrega.' }
  if (motivo.trim().length < 3) return { ok: false, error: 'Escribe por qué se cambia la entrega.' }
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Cambiar la entrega requiere conexión con el servidor.' }
  try {
    const { data, error } = await rpc('pedido_cambiar_entrega', { p_order: orderId, p_entrega: eleccion, p_motivo: motivo.trim() })
    if (error) return { ok: false, error: limpio(error.message) }
    const d = (data ?? {}) as Record<string, unknown>
    const n = (k: string) => Number(d[k] ?? 0)
    return { ok: true, data: { folio: (d.folio as string) ?? null, entrega: d.entrega as EntregaPedido, envio_antes: n('envio_antes'), envio: n('envio'), total_antes: n('total_antes'), total: n('total'), estado_pago: (d.estado_pago as string) ?? null } }
  } catch { return { ok: false, error: 'No hay conexión con el servidor. Intenta de nuevo.' } }
}
