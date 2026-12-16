// PAY-EXP-01A-3 · Cliente de la REVISIÓN ECONÓMICA (lectura canónica revision_economica, PAY-EXP-01A-2). Solo
// Dirección/Facturación; la autorización la decide el servidor (auth_role) — aquí no se recalcula nada: montos,
// incidencias y estado del caso vienen tal cual de la RPC.
import { hasSupabase, supabase } from '../../lib/supabase'

export type Incidencia = 'declaracion_abierta_en_cancelado' | 'dinero_sin_reembolso_autorizado' | 'reembolso_autorizado_pendiente' | 'cancelacion_sin_evidencia'
export interface CasoRevision {
  order_id: string; folio: string | null; estado_pedido: string; estado_caso: 'abierto' | 'resuelto'
  incidencia_principal: Incidencia; incidencias: Incidencia[]
  cliente: { customer_id: string | null; doctor_id: string | null; nombre: string | null }
  montos: { total: number; cobrado_neto: number; reembolso_pendiente: number; sin_reembolso_autorizado: number; saldo: number; estado_pago: string }
  cancelacion: { fecha: string; motivo: string | null; money_signal: string | null; refund_review: string; actor_rol: string } | null
  declaraciones: Array<{ claim_id: string; estado: string; metodo: string; monto_declarado: number; referencia: string | null; comprobante: string | null
                         declarada_at: string; resuelta_at: string | null; motivo_rechazo: string | null; entry_id: string | null }>
  asientos: Array<{ entry_id: string; direccion: 'in' | 'out'; metodo: string; monto: number; fecha_valor: string; claim_id: string | null; refund_id: string | null; reversal_of: string | null; registrado_at: string }>
  reembolsos: Array<{ refund_id: string; tipo: string; monto: number; motivo: string | null; autorizado_at: string; pagado: boolean }>
  evidencia_resolucion: string[] | null
  fecha_relevante: string | null
}
export interface RevisionEconomica {
  generado_at: string
  casos: CasoRevision[]
  resumen: { abiertos: number; resueltos: number; por_incidencia: Partial<Record<Incidencia, number>>; nota: string; stripe_anomalias: string }
}
export type ErrorRevision = { tipo: 'no_autorizado' | 'sin_backend' | 'error'; mensaje: string }
export type ResultadoRevision = { ok: true; data: RevisionEconomica } | { ok: false; error: ErrorRevision }

export const ETIQUETA_INCIDENCIA: Record<Incidencia, string> = {
  declaracion_abierta_en_cancelado: 'Declaración abierta en pedido cancelado',
  dinero_sin_reembolso_autorizado: 'Pedido cancelado con dinero del cliente',
  reembolso_autorizado_pendiente: 'Devolución autorizada sin entregar',
  cancelacion_sin_evidencia: 'Cancelación sin evidencia económica verificable',
}
/** Qué se hace con cada incidencia — SIEMPRE con el flujo canónico existente; aquí no hay reparaciones. */
export const ORIENTACION_INCIDENCIA: Record<Incidencia, string> = {
  declaracion_abierta_en_cancelado: 'Verifica el comprobante (si el dinero llegó, se registra y quedará por reembolsar) o recházalo con motivo.',
  dinero_sin_reembolso_autorizado: 'Di qué pasó con ese dinero: se pasó a otro pedido, se registró dos veces o hay que devolvérselo.',
  reembolso_autorizado_pendiente: 'Registra que ya se le devolvió, o anula la devolución si no había que devolver nada.',
  cancelacion_sin_evidencia: 'No hay acción automática: revísalo manualmente con el proveedor de pago antes de cerrar.',
}

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => (supabase.rpc as unknown as Rpc)(fn, args)

export class ClienteRevisionEconomica {
  constructor(private rpc: Rpc = rpcPorDefecto) {}
  async leer(incluirResueltos = false): Promise<ResultadoRevision> {
    if (!hasSupabase && this.rpc === rpcPorDefecto) return { ok: false, error: { tipo: 'sin_backend', mensaje: 'La revisión económica requiere conexión con el servidor.' } }
    try {
      const { data, error } = await this.rpc('revision_economica', { p_incluir_resueltos: incluirResueltos })
      if (error) {
        const noAut = /NO_AUTORIZADO|permission denied/.test(error.message ?? '')
        return { ok: false, error: noAut ? { tipo: 'no_autorizado', mensaje: 'Solo Dirección y Facturación pueden consultar la revisión económica.' }
                                         : { tipo: 'error', mensaje: 'No se pudo leer la revisión económica. Intenta de nuevo.' } }
      }
      return { ok: true, data: data as RevisionEconomica }
    } catch { return { ok: false, error: { tipo: 'error', mensaje: 'No hay conexión con el servidor. Intenta de nuevo.' } } }
  }
}
export const revisionEconomica = new ClienteRevisionEconomica()

// ── PAGO A OTRO PEDIDO (15 dic 2026, David) ─────────────────────────────────────────────────────────────────────────
// La pantalla enseña lo que antes solo se veía consultando la base: los pedidos del mismo cliente de esos días, con
// su monto y cómo se pagaron, y deja decidir ahí mismo. El servidor valida todo (pasar_pago_a_pedido).
export interface CobroBreve { metodo: string; monto: number; fecha: string }
export interface PedidoDestino { order_id: string; folio: string | null; fecha: string; estado: string; total: number; cobrado: number; debe: number; coincide: boolean; cobros: CobroBreve[] }
export interface Destinos { dinero: number; cobros: CobroBreve[]; pedidos: PedidoDestino[] }
export interface PagoPorAplicar { order_id: string; folio: string | null; fecha: string; dinero: number }
export type ModoPago = 'pasar' | 'duplicado'

const FORMA_CORTA: Record<string, string> = { efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', stripe: 'Tarjeta en línea', otro: 'Otro' }
export const textoCobro = (c: CobroBreve, fmt: (n: number) => string, fecha: (s: string) => string) => `${FORMA_CORTA[c.metodo] ?? c.metodo} ${fmt(Number(c.monto))} · ${fecha(c.fecha)}`

/** Qué se puede hacer con el dinero del cancelado sobre ese pedido. */
export function accionesDestino(p: PedidoDestino, dinero: number): ModoPago[] {
  const a: ModoPago[] = []
  if (p.debe > 0.009) a.push('pasar')
  if (p.cobrado > 0.009) a.push('duplicado')
  return dinero > 0 ? a : []
}

const limpiaError = (m?: string) => (m ?? '').replace(/^[A-Z_]+:\s*/, '') || 'No se pudo completar. Intenta de nuevo.'
const rpcDe = (fn: string, args: Record<string, unknown>) => (supabase.rpc as unknown as Rpc)(fn, args)

export async function leerDestinos(orderId: string): Promise<{ ok: true; data: Destinos } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await rpcDe('revision_destinos', { p_order: orderId })
  if (error) return { ok: false, error: limpiaError(error.message) }
  const d = data as Destinos
  return { ok: true, data: { ...d, dinero: Number(d.dinero), pedidos: d.pedidos.map((p) => ({ ...p, total: Number(p.total), cobrado: Number(p.cobrado), debe: Number(p.debe) })) } }
}

/** «ESE COBRO NO ENTRÓ» (15 dic 2026): el cobro del cancelado nunca llegó (tarjeta que no pasó). Queda en $0 sin devolución. */
export async function cobroNoEntro(orderId: string, motivo: string): Promise<{ ok: true; monto: number } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const opId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
  const { data, error } = await rpcDe('cobro_no_entro', { p_op_id: opId, p_order: orderId, p_motivo: motivo })
  if (error) return { ok: false, error: limpiaError(error.message) }
  return { ok: true, monto: Number((data as { monto: number }).monto) }
}

export async function pasarPago(a: { desde: string; hacia: string; modo: ModoPago; motivo: string }): Promise<{ ok: true; monto: number; queda: number; hacia: string } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const opId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
  const { data, error } = await rpcDe('pasar_pago_a_pedido', { p_op_id: opId, p_desde: a.desde, p_hacia: a.hacia, p_modo: a.modo, p_motivo: a.motivo })
  if (error) return { ok: false, error: limpiaError(error.message) }
  const r = data as { monto: number; queda: number; hacia: string }
  return { ok: true, monto: Number(r.monto), queda: Number(r.queda), hacia: r.hacia }
}

export async function leerPagosPorAplicar(orderId: string): Promise<PagoPorAplicar[]> {
  if (!hasSupabase) return []
  const { data, error } = await rpcDe('pagos_por_aplicar', { p_order: orderId })
  if (error || !Array.isArray(data)) return []
  return (data as PagoPorAplicar[]).map((p) => ({ ...p, dinero: Number(p.dinero) }))
}

export async function anularReembolso(refundId: string, motivo: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { error } = await rpcDe('reembolso_anular', { p_refund: refundId, p_motivo: motivo })
  return error ? { ok: false, error: limpiaError(error.message) } : { ok: true }
}

// ── MOVIMIENTOS DE VENTAS POR ACEPTAR (15 dic 2026, David) ────────────────────────────────────────────────────────────
// Ventas hace las devoluciones y correcciones de dinero de SUS pedidos con su motivo; Dirección las ve aquí y las acepta.
export type TipoMovVentas = 'devolucion_autorizada' | 'devolucion_entregada' | 'devolucion_anulada' | 'cobro_no_entro' | 'pago_pasado' | 'pago_duplicado'
export interface MovVentas { id: string; tipo: TipoMovVentas; order_id: string; folio: string | null; cliente: string; monto: number; motivo: string | null; quien: string | null; fecha: string }
export const ETIQUETA_MOV_VENTAS: Record<TipoMovVentas, string> = {
  devolucion_autorizada: 'Autorizó una devolución', devolucion_entregada: 'Registró que se le devolvió', devolucion_anulada: 'Anuló una devolución',
  cobro_no_entro: 'Quitó un cobro que no entró', pago_pasado: 'Pasó el pago a otro pedido', pago_duplicado: 'Quitó un pago repetido',
}
export async function leerMovVentas(): Promise<{ ok: true; data: MovVentas[] } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: true, data: [] }
  const { data, error } = await rpcDe('revision_ventas_pendientes', {})
  if (error) return { ok: false, error: limpiaError(error.message) }
  return { ok: true, data: ((data ?? []) as MovVentas[]).map((m) => ({ ...m, monto: Number(m.monto) })) }
}
export async function aceptarMovVentas(ids: string[]): Promise<{ ok: true; n: number } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: true, n: ids.length }
  const { data, error } = await rpcDe('revision_ventas_aceptar', { p_ids: ids })
  if (error) return { ok: false, error: limpiaError(error.message) }
  return { ok: true, n: Number((data as { aceptados: number }).aceptados) }
}
