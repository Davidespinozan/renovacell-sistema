// CANCELACIÓN (migración 162) · solicitudes de cancelar un pedido. Vendedor, almacén, empaque y facturación SOLICITAN
// con motivo; Dirección aprueba (el servidor cancela con cancelar_pedido) o rechaza con nota. Se lee con RLS (quien ve
// el pedido); se escribe solo con los comandos. Un solo almacén en memoria para que todas las pantallas coincidan.
import { useSyncExternalStore } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { reloadOrders } from '../store/ordersStore'
import { alLlegarAviso } from '../store/notificationsStore'

export interface SolicitudCancelacion { id: string; order_id: string; requester_role: string; reason: string; created_at: string; solicitante_nombre?: string | null; requested_by?: string | null }
export type Resultado = { ok: true } | { ok: false; mensaje: string }

export const ROL_SOLICITA: Record<string, string> = { pos: 'Ventas', warehouse: 'Almacén', packing: 'Empaque', billing: 'Facturación' }

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (fn, args) => (supabase.rpc as unknown as Rpc)(fn, args)

let pendientes: SolicitudCancelacion[] = []
const oyentes = new Set<() => void>()
const avisar = () => oyentes.forEach((f) => f())

export async function recargarSolicitudes(): Promise<void> {
  if (!hasSupabase) return
  const { data, error } = await supabase.from('order_cancel_requests').select('id, order_id, requester_role, reason, created_at, solicitante_nombre, requested_by').eq('status', 'pendiente').order('created_at', { ascending: false })
  if (error) return
  pendientes = (data ?? []) as unknown as SolicitudCancelacion[]
  avisar()
}

// 3 dic 2026 · antes se leía UNA vez al abrir la página: en la computadora (pestaña abierta desde la mañana) la solicitud
// nueva no aparecía y en el celular (recién abierto) sí. Ahora se vuelve a leer al llegar un aviso, al volver a la
// pestaña y cada minuto mientras alguien la está mirando.
let cargado = false
function vigilar() {
  alLlegarAviso((n) => { if (n.kind === 'cancelacion_solicitada' || /cancel/i.test(n.text)) void recargarSolicitudes() })
  if (typeof document === 'undefined') return
  document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'visible') void recargarSolicitudes() })
  window.setInterval(() => { if (oyentes.size > 0 && document.visibilityState === 'visible') void recargarSolicitudes() }, 60_000)
}
export function useSolicitudesCancelacion(): SolicitudCancelacion[] {
  if (!cargado) { cargado = true; void recargarSolicitudes(); if (hasSupabase) vigilar() }
  return useSyncExternalStore((f) => { oyentes.add(f); return () => { oyentes.delete(f) } }, () => pendientes, () => pendientes)
}
export const solicitudDe = (lista: SolicitudCancelacion[], orderId: string) => lista.find((s) => s.order_id === orderId) ?? null

const MENSAJES: Array<[RegExp, string]> = [
  [/MOTIVO_REQUERIDO/, 'Escribe el motivo (al menos 5 letras).'],
  [/USAR_DEVOLUCION/, 'El pedido ya salió: registra una devolución en lugar de cancelar.'],
  [/ESTADO_INVALIDO/, 'Este pedido ya no se puede cancelar.'],
  [/PEDIDO_INEXISTENTE/, 'No tienes acceso a este pedido.'],
  [/NOTA_REQUERIDA/, 'Escribe por qué no se cancela.'],
  [/GUIA_ACTIVA/, 'El pedido tiene una guía activa: anúlala primero en Guías.'],
  [/CFDI_VIGENTE/, 'El pedido tiene factura vigente: primero cancela la factura en Facturación («Cancelar CFDI»).'],
  [/NO_AUTORIZADO: solo quien pidió/, 'Esta cancelación la pidió otra persona: que la retire ella o Dirección.'],
  [/NO_AUTORIZADO: solo Ventas o Dirección/, 'Solo Ventas o Dirección reviven un pedido.'],
  [/SOLICITUD_INEXISTENTE/, 'Esa solicitud ya no existe.'],
  // REVIVIR (28 dic 2026): lo que el servidor NO deja revivir, dicho como lo entiende quien vende.
  [/REVIVIR_EMPACADO/, 'Este pedido ya estaba empacado cuando se canceló: la mercancía volvió al almacén. Levántalo de nuevo.'],
  [/REVIVIR_CON_REEMBOLSO/, 'Este pedido ya tiene un reembolso registrado: lo tiene que ver Dirección.'],
  [/REVIVIR_VIEJO/, 'Se canceló hace más de una semana: pídeselo a Dirección.'],
  [/NO_ESTA_CANCELADO/, 'Este pedido ya no está cancelado.'],
  [/SIN_CANCELACION/, 'No hay una cancelación que revivir en este pedido.'],
  [/NO_AUTORIZADO/, 'Tu rol no puede hacer esto.'],
]
const traducir = (m?: string): string => MENSAJES.find(([r]) => r.test(m ?? ''))?.[1] ?? 'No se pudo completar. Intenta de nuevo.'

export async function solicitarCancelacion(orderId: string, motivo: string): Promise<Resultado> {
  if (!hasSupabase) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  const { error } = await rpc('solicitar_cancelacion', { p_order: orderId, p_reason: motivo.trim() })
  if (error) return { ok: false, mensaje: traducir(error.message) }
  await recargarSolicitudes(); return { ok: true }
}

export async function resolverSolicitud(id: string, aprobar: boolean, nota: string | null): Promise<Resultado> {
  if (!hasSupabase) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  const { error } = await rpc('resolver_solicitud_cancelacion', { p_request: id, p_aprobar: aprobar, p_nota: nota?.trim() || null })
  if (error) return { ok: false, mensaje: traducir(error.message) }
  await recargarSolicitudes(); reloadOrders(); return { ok: true }
}

// RETIRAR LA PROPIA SOLICITUD (28 dic 2026, David: «que los vendedores puedan resolver el anular una cancelación»).
// Pidió cancelar y se arrepintió antes de que Dirección decidiera: mientras la solicitud esté pendiente el pedido no se
// puede enviar, así que quien la pidió la retira él mismo y a Dirección le llega el aviso.
export async function retirarSolicitud(id: string, motivo: string | null): Promise<Resultado> {
  if (!hasSupabase) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  const { error } = await rpc('retirar_solicitud_cancelacion', { p_request: id, p_motivo: motivo?.trim() || null })
  if (error) return { ok: false, mensaje: traducir(error.message) }
  await recargarSolicitudes(); reloadOrders(); return { ok: true }
}

// REVIVIR UN PEDIDO CANCELADO (28 dic 2026). El servidor decide qué se puede: lo que se canceló antes de empacar y sin
// reembolso vuelve solo al estado en que estaba; lo demás lo ve Dirección.
export interface Revivido { estado: string; folio: string; tenia_pago: boolean; factura_cancelada: boolean }
export async function revivirPedido(orderId: string, motivo: string): Promise<{ ok: true; data: Revivido } | { ok: false; mensaje: string }> {
  if (!hasSupabase) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  const opId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
  const { data, error } = await rpc('revivir_pedido', { p_op_id: opId, p_order: orderId, p_motivo: motivo.trim() })
  if (error) return { ok: false, mensaje: traducir(error.message) }
  await recargarSolicitudes(); reloadOrders()
  const d = (data ?? {}) as Partial<Revivido>
  return { ok: true, data: { estado: String(d.estado ?? ''), folio: String(d.folio ?? ''), tenia_pago: !!d.tenia_pago, factura_cancelada: !!d.factura_cancelada } }
}
