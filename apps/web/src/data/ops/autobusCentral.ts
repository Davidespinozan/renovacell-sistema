// AUTOBÚS CON HORARIO (4 dic 2026, Roberto): ETN, Unidos de Sinaloa y Norte de Sinaloa los lleva NUESTRO chofer a la
// central de autobuses de Culiacán, en uno de sus horarios. El envío se asigna al chofer como cualquier entrega local
// (shipments.driver_id) y además lleva la paquetería (carrier/provider) y provider_meta.autobus_central = true.
// El chofer no lo «entrega» al cliente: lo DEJA EN LA CENTRAL (entrega_autobus_en_central → envío en camino por autobús,
// con la guía si se la dieron). Almacén puede capturar o corregir la guía después. El cierre final sigue siendo de Almacén.
import { hasSupabase, supabase } from '../../lib/supabase'
import { estimadaDe, esAutobusConChofer, type EntregaPedido } from './entrega'
import { PAQ_MANUALES } from '../shipping/estafeta'
import { paqAutobus, type PaqAutobus } from './terminalAutobus'
import type { ShipmentInput } from '../store/shipmentsStore'
import type { Shipment } from '../types'

/** ¿Este envío es el viaje del chofer a la central de autobuses? */
export function esEnvioACentral(s: Pick<Shipment, 'provider_meta'> | null | undefined): boolean {
  return !!s && (s.provider_meta as { autobus_central?: unknown } | null | undefined)?.autobus_central === true
}
/** Paquetería de autobús de un envío (por su proveedor o por lo que se vendió). */
export function paqDeEnvio(s: Pick<Shipment, 'provider'> | null | undefined, e?: Pick<EntregaPedido, 'paqueteria'> | null): PaqAutobus | null {
  return paqAutobus(s?.provider) ?? paqAutobus(e?.paqueteria)
}

/** Lo que se registra al asignar el pedido a un chofer. Con autobús: la paquetería y la marca de «llevar a central». */
export function envioDeChofer(orderId: string, entrega: EntregaPedido | null, driverId: string, guia?: string | null): ShipmentInput {
  const base: ShipmentInput = {
    order_id: orderId, carrier: null, tracking_number: null, driver_id: driverId,
    // La estimada sale de lo que se le PROMETIÓ al cliente (horario o día de llegada); solo sin promesa, +2 días.
    estimated_delivery_at: estimadaDe(entrega) ?? new Date(Date.now() + 2 * 86_400_000).toISOString(), status: 'por_despachar',
  }
  const paq = esAutobusConChofer(entrega) ? paqAutobus(entrega!.paqueteria) : null
  if (!paq) return base
  return {
    ...base,
    carrier: PAQ_MANUALES[paq], tracking_number: guia?.trim() ? guia.trim().toUpperCase() : null, provider: paq,
    // La llegada prometida es la del autobús (no el fin del horario del chofer).
    estimated_delivery_at: entrega?.llega_hasta && /^\d{4}-\d{2}-\d{2}$/.test(entrega.llega_hasta) ? new Date(`${entrega.llega_hasta}T18:00:00-07:00`).toISOString() : base.estimated_delivery_at,
    provider_meta: { manual: true, autobus: true, autobus_central: true },
  }
}

/** Errores del servidor → frase clara. */
export function mensajeCentral(msg: string | null | undefined): string {
  const m = msg ?? ''
  if (/GUIA_INVALIDA/.test(m)) return 'La guía lleva de 4 a 30 letras, números o guiones.'
  if (/GUIA_REQUERIDA/.test(m)) return 'Escribe la guía del autobús.'
  if (/ESTADO_INVALIDO/.test(m)) return /salida/.test(m) ? 'Primero dale salida con el chofer.' : 'Confirma tu carga antes de dejarla en la central.'
  if (/AUTOBUS_YA_EN_CENTRAL/.test(m)) return 'Ya quedó en la central; la guía la captura Almacén.'
  if (/AUTOBUS_NO_APLICA/.test(m)) return 'Este envío no se lleva a la central de autobuses.'
  if (/ENVIO_CERRADO/.test(m)) return 'Ese envío ya está cerrado.'
  if (/NO_AUTORIZADO/.test(m)) return 'Solo el chofer del envío, Almacén o Dirección.'
  return m || 'No se pudo guardar.'
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** «Lo dejé en la central» (chofer) o capturar/corregir la guía del autobús (Almacén). */
export async function dejarEnCentral(shipmentId: string, guia: string | null, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; guia: string | null } | { ok: false; error: string }> {
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await rpc('entrega_autobus_en_central', { p_shipment: shipmentId, p_guia: guia?.trim() ? guia.trim() : null })
  if (error) return { ok: false, error: mensajeCentral(error.message) }
  return { ok: true, guia: ((data ?? {}) as { guia?: string | null }).guia ?? null }
}
