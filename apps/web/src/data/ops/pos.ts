// Venta en Punto de Venta: inmediata y pagada. W2 · el cobro nace como ASIENTO en el
// libro dentro de la MISMA transacción de la venta (vender_pos), así que `payment_status`
// del POS siempre está respaldado por dinero registrado. Reutiliza la FEFO de Almacén
// (allocateFEFO) para descontar por lote. Con backend, la venta es ATÓMICA: orden +
// renglones + salidas de inventario en UNA transacción (RPC vender_pos). Si el
// inventario no alcanza (otra caja vendió lo mismo), NADA se crea y se revierte lo
// optimista — el cajero recibe el error real, no un falso éxito.
import { getSnapshotLots, consume, reloadInventory } from '../store/lotsStore'
import { createPosOrder, posShippingMeta, reloadOrders, type OrderWithItems } from '../store/ordersStore'
import { allocateFEFO, mapaEnCustodia } from './surtir'
import { getCustodyStockSnapshot, reloadCustody } from '../store/custodyStore'
import type { CustodyStock } from './custody'
import type { Lot } from '../types'
import { hasSupabase } from '../../lib/supabase'
import { runW1Command, newOpId } from './w1Command'
import { hoyNegocio } from '../periodo'
import type { Json } from '../database.types'

export interface PosLine {
  product_id: string
  qty: number
  unit_price: number
}

export interface PosResult {
  ok: boolean
  order?: OrderWithItems
  shortfall?: { product_id: string; missing: number }[]
  error?: string
}

const isUuid = (v?: string | null): v is string =>
  !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

// W2-C · asignación FEFO contra el SALDO DE LA CUSTODIA: el tenedor solo puede vender
// los lotes que se le entregaron y hasta lo que le queda. El servidor reimpone ambas
// cosas (`CUSTODIA_SALDO_INSUFICIENTE`); esto es para no ofrecer lo que va a rechazar.
function allocateDesdeCustodia(productId: string, qty: number, lots: Lot[], custodyId: string) {
  const hoy = hoyNegocio()
  const saldo: { s: CustodyStock; lot: Lot }[] = getCustodyStockSnapshot()
    .filter((s) => s.custody_id === custodyId && s.product_id === productId && s.en_poder > 0)
    .map((s) => ({ s, lot: lots.find((l) => l.id === s.lot_id) }))
    .filter((x): x is { s: CustodyStock; lot: Lot } => x.lot != null)
    .filter((x) => !(x.lot.expiry_date != null && x.lot.expiry_date < hoy))
    .sort((a, b) => (a.lot.expiry_date ?? '9999').localeCompare(b.lot.expiry_date ?? '9999'))
  let need = qty
  const allocations: { lot: Lot; qty: number }[] = []
  for (const { s, lot } of saldo) {
    if (need <= 0) break
    const take = Math.min(need, s.en_poder)
    allocations.push({ lot, qty: take })
    need -= take
  }
  return { allocations, shortfall: Math.max(0, need) }
}

// Identidad ESTABLE de una venta (W1): order_id = op_id de vender_pos. La caja la conserva
// mientras la misma venta se reintenta (respuesta ambigua) y la renueva al confirmar.
export interface PosOp { orderId: string; folio: string }
export const newPosOp = (): PosOp => ({ orderId: newOpId(), folio: `POS-${Date.now().toString(36).toUpperCase().slice(-6)}${Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0')}` })

// opts: cliente (doctor) y vendedor OPCIONALES. Sin cliente = venta de mostrador
// (público general). El folio, el pago inmediato y la baja de inventario no cambian.
export async function venderPOS(
  lines: PosLine[],
  total: number,
  paymentMethod: string,
  opts: { doctorId?: string | null; customerId?: string | null; customer?: { name: string; phone?: string | null } | null; seller?: string | null; eventId?: string | null; invoiceRequested?: boolean; invoiceMeta?: Record<string, unknown> | null; op?: PosOp; efectivoRecibido?: number | null
    // W2-C: venta DESDE CUSTODIA. Con esto la venta descuenta el saldo del tenedor y
    // se registra en su libro, por la MISMA ruta económica (no hay un segundo motor).
    custodyId?: string | null
    /** COBRO-U · forma de pago: referencia de la transferencia o fecha del crédito (viaja en shipping_meta.cobro). */
    cobro?: Record<string, unknown> | null
    /** AVISO AL CLIENTE (30 nov 2026) · medios elegidos para la confirmación ([] = no enviar). */
    avisoCliente?: { canales: string[] } | null
    /** DESCUENTOS (8 dic 2026) · petición; el servidor la valida y reprecia (o la deja pendiente y la venta por cobrar). */
    descuento?: Record<string, unknown> | null } = {},
): Promise<PosResult & { ambiguous?: boolean }> {
  if (lines.length === 0) return { ok: false }

  const lots = getSnapshotLots()
  // W2-C: de mostrador se asigna contra la DISPONIBILIDAD (propio − custodia); desde una
  // custodia se asigna contra el saldo que ese tenedor tiene en la mano.
  const plans = opts.custodyId
    ? lines.map((l) => ({ line: l, ...allocateDesdeCustodia(l.product_id, l.qty, lots, opts.custodyId!) }))
    : lines.map((l) => ({ line: l, ...allocateFEFO(l.product_id, l.qty, lots, mapaEnCustodia()) }))

  const shortfall = plans.filter((p) => p.shortfall > 0).map((p) => ({ product_id: p.line.product_id, missing: p.shortfall }))
  if (shortfall.length > 0) return { ok: false, shortfall }

  const posLines = plans.map((p) => ({
    product_id: p.line.product_id,
    qty: p.line.qty,
    unit_price: p.line.unit_price,
    lot_id: p.allocations[0]?.lot.id ?? null,
  }))
  const orderInput = {
    lines: posLines, total, payment_method: paymentMethod,
    doctor_id: opts.doctorId ?? null, customer_id: opts.customerId ?? null, customer: opts.customer ?? null,
    seller: opts.seller ?? null, event_id: opts.eventId ?? null,
    invoice_requested: opts.invoiceRequested ?? false, invoice_meta: opts.invoiceMeta ?? null,
  }

  if (hasSupabase) {
    // W1: la venta la confirma el SERVIDOR antes de mostrar el ticket (sin éxito optimista).
    // Asignaciones por renglón (line_index): el servidor valida producto, caducidad, cobertura y stock.
    const op = opts.op ?? newPosOp()
    const allocations = plans.flatMap((p, i) => p.allocations.map((a) => ({ line_index: i, lot_id: a.lot.id, qty: a.qty })))
    const r = await runW1Command<{ value?: boolean; order_id?: string }>('vender_pos', {
      p_order_id: op.orderId,
      p_folio: op.folio,
      p_total: total,
      p_payment_method: paymentMethod,
      p_doctor_id: (isUuid(opts.doctorId) ? opts.doctorId : null) as unknown as string, // NULL = mostrador (válido en SQL)
      p_customer_id: (isUuid(opts.customerId) ? opts.customerId : undefined),
      p_shipping_meta: { ...(posShippingMeta(orderInput) as Record<string, unknown>), ...(opts.cobro ? { cobro: opts.cobro } : {}), ...(opts.avisoCliente ? { aviso_cliente: opts.avisoCliente } : {}), ...(opts.descuento ? { descuento: opts.descuento } : {}) } as Json,
      p_lines: posLines.map((l) => ({ product_id: l.product_id, qty: l.qty, unit_price: l.unit_price })),
      p_allocations: allocations,
      p_invoice_requested: opts.invoiceRequested ?? false,
      p_invoice_meta: (opts.invoiceMeta ?? undefined) as Json | undefined,
      // W2 · el efectivo con el que pagó el cliente queda como EVIDENCIA del asiento
      // (recibido/cambio), que es lo que el corte de caja necesita poder explicar.
      // No entra en la huella de idempotencia: corregirlo no crea otra venta.
      p_efectivo_recibido: (opts.efectivoRecibido ?? undefined),
      p_custody_id: (opts.custodyId ?? undefined),
    }, op.orderId)
    if (!r.ok) {
      reloadOrders(); reloadInventory(); void reloadCustody()
      return { ok: false, error: r.error, ambiguous: r.ambiguous }
    }
    if (r.data.value === false) {
      reloadOrders(); reloadInventory()
      return { ok: false, error: 'No se pudo completar la venta: el inventario no alcanza. Verifica existencias.' }
    }
    // Confirmada: refleja el ticket con el MISMO id/folio del servidor y sincroniza.
    const order = createPosOrder({ ...orderInput, id: op.orderId, folio: op.folio }, true)
    reloadOrders(); reloadInventory(); void reloadCustody()
    return { ok: true, order }
  }

  // Modo local (sin backend): descuento local directo.
  const order = createPosOrder(orderInput, false)
  const allocations = plans.flatMap((p) => p.allocations.map((a) => ({ lot_id: a.lot.id, qty: a.qty })))
  consume(allocations, order.external_ref ?? order.id, 'venta')
  return { ok: true, order }
}
