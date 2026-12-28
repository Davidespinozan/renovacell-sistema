// Store de envíos. Con backend hidrata de `shipments` (RLS: staff/admin todos;
// chofer los suyos por driver_id=auth.uid(); doctor los de sus pedidos) y las
// mutaciones escriben write-through. El guard limita al chofer a estado/entrega.
// Sin backend, opera sobre el mock. driver_id = uuid del perfil del chofer.
import type { Shipment } from '../types'
import type { RoleKey } from '../../app/roles'
import { MOCK_SHIPMENTS, loadDrivers } from '../mock/shipments'
import { notify } from './notificationsStore'
import { logAudit } from './auditStore'
import { hasSupabase, supabase } from '../../lib/supabase'
import { makeLive } from './live'
import { refrescoSuave } from '../../lib/refrescoSuave'
import type { Json } from '../database.types'
import { confirmar, type Escritura } from './escritura'
import { leerTodo } from './lectura'

const isUuid = (s: string | null | undefined): boolean => !!s && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)
const uuid = (): string => (globalThis.crypto?.randomUUID?.() ?? `sh-${Math.random().toString(16).slice(2)}`)

const live = makeLive<Shipment>(async () => {
  // Espera a que carguen los choferes ANTES de emitir: así driverName()/driverIdByEmail()
  // ya resuelven cuando la pantalla (que se suscribe a envíos) re-renderiza.
  await loadDrivers()
  const { data, error } = await leerTodo('los envíos', (a, b) => supabase.from('shipments')
    .select('id, order_id, carrier, tracking_number, label_url, label_path, driver_id, status, estimated_delivery_at, delivered_at, proof_image_url, received_by, incident, dispatched_by, dispatched_at, load_confirmed_at, created_at, pickup_confirmation, provider_meta, paquete, provider')
    .order('created_at', { ascending: false }).order('id').range(a, b))
  if (error) throw error
  return (data ?? []) as unknown as Shipment[]
}, MOCK_SHIPMENTS)

export const subscribe = live.subscribe
// PAQ-A · tras sincronizar el rastreo (la paquetería confirmó la entrega) se recarga la verdad del servidor.
export const reloadShipments = (): void => { if (hasSupabase) void live.reload() }
if (hasSupabase) refrescoSuave(() => live.reload())   // REFRESCO SUAVE · estados de envío al día sin recargar
export const getSnapshot = live.getSnapshot

export interface ShipmentInput {
  order_id: string
  carrier: string | null
  tracking_number: string | null
  label_url?: string | null
  driver_id: string | null
  estimated_delivery_at: string | null
  status: string
  /** PAQ-SIMPLE · guía manual (Estafeta): proveedor, costo y datos de la captura. Opcionales; el resto de envíos no los manda. */
  provider?: string | null
  provider_cost?: number | null
  currency?: string | null
  provider_meta?: Record<string, unknown> | null
  paquete?: number   // ENVÍOS EXTRA · guía manual de un envío extra
}

// Un envío solo "se registró" cuando el servidor lo confirmó.
export type EnvioCreado = { ok: true; shipment: Shipment } | { ok: false; error: string; ambiguous: boolean }

export async function createShipment(input: ShipmentInput): Promise<EnvioCreado> {
  const id = hasSupabase ? uuid() : `sh-${Math.floor(Math.random() * 1e6)}`
  const sh: Shipment = {
    id, order_id: input.order_id, carrier: input.carrier, tracking_number: input.tracking_number,
    label_url: input.label_url ?? null, driver_id: input.driver_id, status: input.status,
    estimated_delivery_at: input.estimated_delivery_at, delivered_at: null, proof_image_url: null,
    received_by: null, incident: null, created_at: new Date().toISOString(),
    ...(input.provider_meta ? { provider_meta: input.provider_meta } : {}),
    ...(input.paquete ? { paquete: input.paquete } : {}),
  }
  if (hasSupabase && isUuid(input.order_id)) {
    const r = await confirmar('registrar el envío', supabase.from('shipments').insert({
      id, order_id: input.order_id, carrier: input.carrier, tracking_number: input.tracking_number,
      label_url: input.label_url ?? null, driver_id: isUuid(input.driver_id) ? input.driver_id : null,
      status: input.status, estimated_delivery_at: input.estimated_delivery_at,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.provider_cost != null ? { provider_cost: input.provider_cost } : {}),
      ...(input.currency ? { currency: input.currency } : {}),
      ...(input.provider_meta ? { provider_meta: input.provider_meta as Json } : {}),
      ...(input.paquete ? { paquete: input.paquete } : {}),
    } as never))
    if (!r.ok) return r
  }
  // Con el envío ya registrado: pantalla y aviso al chofer. Antes el chofer recibía
  // "carga por despachar" de un envío que el servidor podía haber rechazado.
  live.setLocal([sh, ...live.current()])
  // A la persona asignada (chofer o alguien del equipo que reparte), no a todos los choferes.
  if (input.driver_id) notify({ text: 'Carga por despachar para tu ruta', ...(isUuid(input.driver_id) ? { userIds: [input.driver_id] } : { roles: ['driver'] as RoleKey[] }), screen: 'driver_home' })
  if (hasSupabase && isUuid(input.order_id)) void live.reload()
  return { ok: true, shipment: sh }
}

// REINTENTO TRAS UN CORTE (3 dic 2026, S862999): si la guía se guardó pero la pantalla se trabó antes de marcar el pedido
// como enviado, al reintentar la base rechaza la guía repetida. Con esto la pantalla reconoce que ESA misma guía de ESE
// pedido ya está registrada (viva) y sigue con el paso que faltó, en lugar de quedarse atorada.
export async function envioYaRegistrado(orderId: string, guia: string, paquete = 0): Promise<Shipment | null> {
  const local = live.current().find((x) => x.order_id === orderId && x.tracking_number === guia && x.status !== 'cancelado' && (x.paquete ?? 0) === paquete)
  if (!hasSupabase || !isUuid(orderId)) return local ?? null
  const { data, error } = await supabase.from('shipments').select('*').eq('order_id', orderId).eq('tracking_number', guia).neq('status', 'cancelado').eq('paquete' as never, paquete).limit(1)   /* la columna existe; falta en los tipos generados */
  if (error || !data?.length) return null
  return data[0] as unknown as Shipment
}

// `remote: false` actualiza solo la pantalla: se usa cuando quien escribe en la
// base es un RPC (ver ops/entregar), para no mandar dos veces lo mismo.
// Confirma PRIMERO y pinta DESPUÉS: la pantalla nunca va por delante del servidor.
async function patch(que: string, id: string, fields: Partial<Shipment>, opts: { remote?: boolean } = {}): Promise<Escritura> {
  if (opts.remote !== false && hasSupabase && isUuid(id)) {
    const r = await confirmar(que, supabase.from('shipments').update(fields as unknown as never).eq('id', id))
    if (!r.ok) { void live.reload(); return r }
  }
  live.setLocal(live.current().map((s) => (s.id === id ? { ...s, ...fields } : s)))
  return { ok: true }
}

export async function dispatchShipment(id: string, by: string, folio: string): Promise<Escritura> {
  const r = await patch(`despachar ${folio} al chofer`, id, { status: 'despachado', dispatched_by: by, dispatched_at: new Date().toISOString() })
  if (!r.ok) return r
  const quien = live.current().find((s) => s.id === id)?.driver_id
  notify({ text: `Carga despachada · confirma recepción (${folio})`, ...(quien && isUuid(quien) ? { userIds: [quien] } : { roles: ['driver'] as RoleKey[] }), screen: 'driver_home' })
  logAudit({ actor: by, action: 'Carga despachada al chofer', resource: folio })
  return r
}

export async function confirmLoad(id: string, who: string, folio: string): Promise<Escritura> {
  const r = await patch(`confirmar la carga de ${folio}`, id, { status: 'out_for_delivery', load_confirmed_at: new Date().toISOString() })
  if (!r.ok) return r
  logAudit({ actor: who, action: 'Carga recibida (chofer)', resource: folio })
  return r
}

export async function reportIncident(shipmentId: string, type: string, note: string | null, folio: string, opts: { toWarehouse?: boolean } = {}): Promise<Escritura> {
  const incident = { type, note, at: new Date().toISOString(), resolved: false } as Shipment['incident']
  const r = await patch(`reportar la incidencia de ${folio}`, shipmentId, { status: 'incident', incident })
  // Una incidencia que no se guardó NO se avisa: Dirección quedaría buscando un
  // problema que el sistema no tiene registrado.
  if (!r.ok) return r
  notify({ text: `Incidencia en ${folio}: ${type}`, roles: ['admin'], screen: 'seguimiento' })
  // Problema con la CARGA (antes de salir): Almacén debe corregir/re-surtir antes del reparto.
  if (opts.toWarehouse) notify({ text: `Problema con la carga de ${folio}: ${type} · revisar antes de que salga`, roles: ['warehouse'], screen: 'despacho' })
  logAudit({ actor: 'Chofer', action: 'Incidencia reportada', resource: folio, detail: type })
  return r
}

export async function resolveIncident(shipmentId: string, folio: string): Promise<Escritura> {
  const cur = live.current().find((s) => s.id === shipmentId)
  if (!cur?.incident) return { ok: false, error: 'Este envío ya no tiene una incidencia abierta: recarga para ver su estado.', ambiguous: false }
  if (cur.status === 'delivered' || cur.status === 'cancelado') return { ok: false, error: cur.status === 'delivered' ? 'Este envío ya se entregó: no se puede reintentar.' : 'Este envío está cancelado.', ambiguous: false }
  const incident = { ...(cur.incident as unknown as Record<string, unknown>), resolved: true } as Shipment['incident']
  const r = await patch(`resolver la incidencia de ${folio}`, shipmentId, { status: 'out_for_delivery', incident })
  if (!r.ok) return r
  notify({ text: `Incidencia de ${folio} resuelta · reintento de entrega`, roles: ['driver'], screen: 'driver_home' })
  logAudit({ actor: 'Administración', action: 'Incidencia resuelta', resource: folio })
  return r
}

// BLOQUE1 (20 nov 2026) · el pedido regresó al almacén (rechazado, no estaba, dirección mala…): el envío se cierra y el
// pedido vuelve a «Surtido» para asignarle chofer de nuevo. Lo decide el servidor (envio_regreso_almacen).
export async function regresarAlAlmacen(shipmentId: string, motivo: string, folio: string): Promise<Escritura> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.', ambiguous: false }
  const r = await confirmar(`regresar ${folio} al almacén`, supabase.rpc('envio_regreso_almacen' as never, { p_shipment: shipmentId, p_motivo: motivo } as never) as never, { origen: 'comando', reintentoSeguro: true })
  void live.reload()
  if (r.ok) { const { reloadOrders } = await import('./ordersStore'); reloadOrders() }
  return r
}

// BLOQUE1 · pasar la entrega a otro chofer (envio_cambiar_chofer avisa a los dos).
export async function cambiarChofer(shipmentId: string, driverId: string, folio: string): Promise<Escritura> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.', ambiguous: false }
  const r = await confirmar(`cambiar el chofer de ${folio}`, supabase.rpc('envio_cambiar_chofer' as never, { p_shipment: shipmentId, p_driver: driverId } as never) as never, { origen: 'comando', reintentoSeguro: true })
  void live.reload()
  return r
}

export async function markDelivered(shipmentId: string, proofUrl: string | null, receivedBy: string | null = null, opts: { remote?: boolean } = {}): Promise<Escritura> {
  // R-63: si el envío traía una incidencia sin resolver, ciérrala al entregar (antes quedaba
  // como incident.resolved=false para siempre, invisible: "una incidencia que nunca se resuelve").
  const cur = live.current().find((s) => s.id === shipmentId)
  const inc = cur?.incident as unknown as Record<string, unknown> | null
  const extra = inc && inc.resolved !== true
    ? { incident: { ...inc, resolved: true, resolved_at: new Date().toISOString(), resolved_on_delivery: true } as unknown as Shipment['incident'] }
    : {}
  return patch('marcar el envío como entregado', shipmentId, { status: 'delivered', delivered_at: new Date().toISOString(), proof_image_url: proofUrl, received_by: receivedBy, ...extra }, opts)
}
