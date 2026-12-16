// Diagnóstico de envíos/pedidos COMPARTIDO. Única fuente de verdad para
// "atorado" y "pendiente de surtir": lo usan Seguimiento, Almacén y el Tablero.
import type { Shipment } from '../types'
import type { OrderWithItems } from '../store/ordersStore'
import { entregaDelPedido, esperaSalida } from './entrega'
import { hoyNegocio, sumarDias } from '../periodo'

// Recoge en sucursal: Empaque lo marca "listo para recoger" (pedido enviado SIN envío) y se cierra cuando el cliente
// pasa por él. No es un envío atorado ni "en camino".
export const esRecoge = (o: Pick<OrderWithItems, 'shipping_meta'>): boolean =>
  (o.shipping_meta as { method?: string } | null)?.method === 'recoge'

// El envío que cuenta para un pedido: el más reciente que no está cancelado (una guía anulada o un envío cancelado
// no tapa al vigente); si todos están cancelados, el más reciente.
export function envioVigente(shipments: Shipment[], orderId: string): Shipment | undefined {
  // ENVÍOS EXTRA · el envío del pedido es el del paquete principal (0); los extras tienen el suyo
  const del = shipments.filter((s) => s.order_id === orderId && (s.paquete ?? 0) === 0).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  return del.find((s) => s.status !== 'cancelado') ?? del[0]
}

export interface Diagnosis {
  stuck: boolean
  reason: string
  statusLabel: string
  statusPill: string
}

// Un pedido está pendiente de surtir si está LIBERADO y aún no se empacó/envió/entregó/
// canceló. W2 · liberado = cobro suficiente O crédito autorizado vigente — exactamente la
// misma condición que aplica el servidor en `surtir_pedido`
// (`pedido_liberado_para_surtir`), para que la pantalla no ofrezca lo que el comando va a
// rechazar ni esconda lo que sí se puede surtir. Un crédito NO vuelve "pagado" el pedido:
// solo lo libera. Sin libro de dinero (demo) se cae a lo único observable: payment_status.
// ENTREGAS PARCIALES (4 dic 2026): el pedido que salió incompleto lleva `parcial`; lo que faltaba vive en su complemento
// («<folio>-2», $0, ya pagado con el original, no se factura).
type MetaParcial = { parcial?: { complemento?: string; folio?: string; faltan?: Array<{ order_item_id: string; product_id: string; faltan: number }> }; complemento_de?: string; complemento_folio?: string }
const metaP = (o: { shipping_meta?: unknown }) => ((o.shipping_meta ?? {}) as MetaParcial)
export const esComplemento = (o: { shipping_meta?: unknown }): boolean => !!metaP(o).complemento_de
export const folioOriginal = (o: { shipping_meta?: unknown }): string | null => metaP(o).complemento_folio ?? null
export const parcialDe = (o: { shipping_meta?: unknown }) => metaP(o).parcial ?? null
/** SI FALTA ALGO (16 dic 2026, David: «que los vendedores también decidan»): lo eligió el vendedor al levantar el pedido.
 *  'parcial' = manda lo que haya y lo demás cuando llegue · 'completo' = espera y manda todo junto · null = Almacén decide. */
export type SiFalta = 'parcial' | 'completo'
export const siFaltaDe = (o: { shipping_meta?: unknown }): SiFalta | null => {
  const v = ((o.shipping_meta ?? {}) as { si_falta?: unknown }).si_falta
  return v === 'parcial' || v === 'completo' ? v : null
}
/** Piezas de un renglón que salen en ESTE pedido (lo pedido menos lo que pasó al complemento). */
export const cantidadQueSale = (o: { shipping_meta?: unknown }, it: { id: string; qty: number }): number =>
  it.qty - (parcialDe(o)?.faltan ?? []).filter((f) => f.order_item_id === it.id).reduce((n, f) => n + Number(f.faltan || 0), 0)

export const isSurtible = (o: OrderWithItems, dinero?: { liberado: boolean } | null): boolean =>
  ((esComplemento(o) && Number((o as { total?: number | null }).total ?? 0) === 0) || (dinero ? dinero.liberado : o.payment_status === 'paid')) &&   // CAMBIO (10 dic): el reenvío que cobra envío espera su pago
  !['packed', 'shipped', 'delivered', 'fulfilled', 'cancelled'].includes(o.status ?? '') &&
  !esperaSalida(entregaDelPedido(o.shipping_meta), sumarDias(hoyNegocio(), 1))   // SALIDA PROGRAMADA · se prepara un día antes

// Diagnóstico de un envío en curso: detecta atorados (vencido o surtido sin salir).
export function diagnoseShipment(order: OrderWithItems, shipment: Shipment | undefined): Diagnosis {
  let stuck = false
  let reason = ''
  let statusLabel = 'En proceso'
  let statusPill = 'p-neu'

  if (order.status === 'delivered') {
    statusLabel = 'Entregado'; statusPill = 'p-ok'
  } else if (order.status === 'shipped' && esRecoge(order)) {
    statusLabel = 'Listo para recoger'; statusPill = 'p-warn'
  } else if (!shipment) {
    // Empacado pero sin envío asignado = surtido sin salir.
    statusLabel = 'Empacado · sin asignar'; statusPill = 'p-warn'
    stuck = true
    const days = Math.floor((Date.now() - new Date(order.created_at).getTime()) / 86_400_000)
    reason = `Surtido sin salir${days > 0 ? ` · ${days} días detenido` : ''}`
  } else {
    const overdue =
      shipment.status !== 'delivered' &&
      shipment.estimated_delivery_at != null &&
      new Date(shipment.estimated_delivery_at).getTime() < Date.now()
    switch (shipment.status) {
      case 'assigned': statusLabel = 'Asignado a chofer'; statusPill = 'p-warn'; break
      case 'por_despachar': statusLabel = 'Por despachar'; statusPill = 'p-warn'; break
      case 'despachado': statusLabel = 'Despachado'; statusPill = 'p-blue'; break
      case 'out_for_delivery': statusLabel = 'En reparto'; statusPill = 'p-blue'; break
      case 'in_transit': statusLabel = 'En camino'; statusPill = 'p-blue'; break
      case 'delivered': statusLabel = 'Entregado'; statusPill = 'p-ok'; break
      default: statusLabel = shipment.status ?? '—'
    }
    if (overdue) {
      stuck = true
      reason = 'Entrega vencida · pasó su fecha estimada sin avanzar'
      // CALIDAD VISUAL · el estado conserva su color (En reparto = azul en todo el sistema); el problema lo marca UNA señal: «Detenido».
    }
  }
  return { stuck, reason, statusLabel, statusPill }
}
