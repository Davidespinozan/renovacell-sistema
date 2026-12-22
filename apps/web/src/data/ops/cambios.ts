// CAMBIO DE PRODUCTO (10 dic 2026, David · caso Rocío S527983): un pedido entregado cuyo producto regresa y se le
// manda OTRO igual. No es devolución de dinero ni venta nueva: el reenvío es un pedido hijo «<folio>-C<n>» con las
// mismas piezas a $0 (si el reenvío se cobra, lleva solo el flete). Puede viajar «junto con» otro pedido del cliente.
// Toda la historia (cambio, devolución recibida, decisión, reenvío, reembolsos anulados) la arma el servidor.
import { hasSupabase, supabase } from '../../lib/supabase'

export interface PiezaCambio { order_item_id: string; product_id: string; producto: string; qty: number }
export interface CambioPedido {
  id: string; creado: string; por: string | null; motivo: string; nota: string | null
  regreso_paga: 'cliente' | 'empresa' | 'sin_regreso'; reenvio_cobro: 'gratis' | 'cobrado' | 'cortesia'; flete: number
  items: PiezaCambio[]
  original: { id: string; folio: string | null }
  reenvio: null | { id: string; folio: string | null; status: string | null; payment_status: string | null; tracking: string | null; carrier: string | null
    salio_con: string | null; preparado_at: string | null; salio_at: string | null; entregado_at: string | null }
  junto_con: null | { id: string; folio: string | null; status: string | null }
  devoluciones: Array<{ at: string; notas: string | null; por: string | null; lineas: Array<{ producto: string; qty: number; inspeccion: string | null; destino: string | null; destino_at: string | null }> | null }>
}
export interface ReembolsoAnulado { monto: number; motivo: string | null; usuario: string | null; autorizado_at: string | null; motivo_anulacion: string; anulado_por: string | null; anulado_at: string }
export interface TrazaCambios { cambios: CambioPedido[]; reembolsos_anulados: ReembolsoAnulado[] }
export interface NuevoCambio {
  orderId: string; items: Array<{ order_item_id: string; qty: number }>; motivo: string
  regresoPaga: 'cliente' | 'empresa' | 'sin_regreso'; flete: number; cortesia: boolean; juntoCon: string | null; nota?: string | null
}
type Res<T> = { ok: true; data: T } | { ok: false; error: string }
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** «PIEZAS_INVALIDAS: una cantidad…» → «Una cantidad…». */
export const mensajeCambio = (m?: string | null): string => {
  const t = (m ?? '').replace(/^.*?[A-Z_]{4,}:\s*/, '').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'No se pudo completar. Intenta de nuevo.'
}

export const cambios = (rpc: Rpc = rpcPorDefecto) => ({
  traza: async (orderId: string): Promise<Res<TrazaCambios>> => {
    if (!hasSupabase && rpc === rpcPorDefecto) return { ok: true, data: { cambios: [], reembolsos_anulados: [] } }
    try {
      const { data, error } = await rpc('cambios_de_pedido', { p_order: orderId })
      if (error) return { ok: false, error: mensajeCambio(error.message) }
      const d = (data ?? {}) as Partial<TrazaCambios>
      return { ok: true, data: { cambios: d.cambios ?? [], reembolsos_anulados: d.reembolsos_anulados ?? [] } }
    } catch { return { ok: false, error: 'Sin conexión: revisa tu señal y vuelve a intentarlo.' } }
  },
  crear: async (c: NuevoCambio, opId: string = crypto.randomUUID()): Promise<Res<{ folio: string; flete: number; reenvioId: string | null }>> => {
    try {
      const { data, error } = await rpc('cambio_crear', {
        p_op_id: opId, p_order: c.orderId, p_items: c.items, p_motivo: c.motivo.trim(), p_regreso_paga: c.regresoPaga,
        p_flete: c.flete, p_cortesia: c.cortesia, p_junto_con: c.juntoCon, p_nota: c.nota?.trim() || null,
      })
      if (error) return { ok: false, error: mensajeCambio(error.message) }
      const d = (data ?? {}) as { folio?: string; flete?: number; reenvio_id?: string | null }
      return { ok: true, data: { folio: d.folio ?? '', flete: Number(d.flete ?? 0), reenvioId: d.reenvio_id ?? null } }
    } catch { return { ok: false, error: 'Sin conexión: revisa tu señal y vuelve a intentarlo.' } }
  },
  /** Cambios cuyo producto debe regresar (para Almacén · Devoluciones). */
  conRegreso: async (): Promise<Res<{ cambios: CambioRegistrado[]; recibidos: string[] }>> => {
    if (!hasSupabase && rpc === rpcPorDefecto) return { ok: true, data: { cambios: [], recibidos: [] } }
    try {
      const tabla = (supabase.from as unknown as (t: string) => { select: (c: string) => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }> & { neq: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }> } } } })
      const [c, l] = await Promise.all([
        tabla('order_cambios').select('id, order_id, items, regreso_paga, created_at, motivo, regreso_paqueteria, regreso_guia').neq('regreso_paga', 'sin_regreso').order('created_at', { ascending: false }).limit(200),
        tabla('cambio_devoluciones').select('cambio_id'),
      ])
      if (c.error) return { ok: false, error: mensajeCambio(c.error.message) }
      if (l.error) return { ok: false, error: mensajeCambio(l.error.message) }
      return { ok: true, data: { cambios: (c.data ?? []) as CambioRegistrado[], recibidos: ((l.data ?? []) as Array<{ cambio_id: string }>).map((x) => x.cambio_id) } }
    } catch { return { ok: false, error: 'Sin conexión: revisa tu señal y vuelve a intentarlo.' } }
  },
  /** Anota la guía con que regresa el producto del cambio (paquetería + número). */
  guiaRegreso: async (cambioId: string, paqueteria: string, guia: string): Promise<Res<{ paqueteria: string; guia: string }>> => {
    try {
      const { data, error } = await rpc('cambio_guia_regreso', { p_cambio: cambioId, p_paqueteria: paqueteria, p_guia: guia })
      if (error) return { ok: false, error: mensajeCambio(error.message) }
      const d = (data ?? {}) as { paqueteria?: string; guia?: string }
      return { ok: true, data: { paqueteria: d.paqueteria ?? paqueteria, guia: d.guia ?? guia } }
    } catch { return { ok: false, error: 'Sin conexión: revisa tu señal y vuelve a intentarlo.' } }
  },
  anularReembolso: async (refundId: string, motivo: string): Promise<Res<{ monto: number }>> => {
    try {
      const { data, error } = await rpc('reembolso_anular', { p_refund: refundId, p_motivo: motivo.trim() })
      if (error) return { ok: false, error: mensajeCambio(error.message) }
      return { ok: true, data: { monto: Number((data as { monto?: number } | null)?.monto ?? 0) } }
    } catch { return { ok: false, error: 'Sin conexión: revisa tu señal y vuelve a intentarlo.' } }
  },
})

/** ¿Se le puede abrir un cambio? Pedido original (no complemento) que ya salió. */
export function cambioPosible(o: { status?: string | null; shipping_meta?: unknown }): boolean {
  const m = (o.shipping_meta ?? {}) as { complemento_de?: string }
  return !m.complemento_de && ['shipped', 'delivered', 'fulfilled'].includes(o.status ?? '')
}
/** Reenvío por cambio (C<n>) y con qué pedido viaja. */
export function reenvioDeCambio(o: { shipping_meta?: unknown }): { de: string | null; juntoCon: string | null } | null {
  const m = (o.shipping_meta ?? {}) as { complemento_tipo?: string; complemento_folio?: string; junto_con_folio?: string }
  return m.complemento_tipo === 'cambio' ? { de: m.complemento_folio ?? null, juntoCon: m.junto_con_folio ?? null } : null
}
export const TEXTO_REGRESO: Record<CambioPedido['regreso_paga'], string> = { cliente: 'la guía de regreso la pagó el cliente', empresa: 'la guía de regreso la pagamos nosotros', sin_regreso: 'el producto no regresó' }
export const TEXTO_COBRO: Record<CambioPedido['reenvio_cobro'], string> = { gratis: 'reenvío sin costo', cobrado: 'reenvío cobrado', cortesia: 'reenvío de cortesía' }

// 11 dic 2026 · Alberto: «no me salió nada para devolver el producto». Cambios cuyo producto aún no se recibe en
// Almacén: ninguna devolución está LIGADA al cambio (tabla cambio_devoluciones; se liga al recibirla con cambio_recibir).
export interface CambioRegistrado { id: string; order_id: string; items: Array<{ product_id?: string; producto: string; qty: number }>; regreso_paga: CambioPedido['regreso_paga']; created_at: string; motivo: string
  /** GUÍA DE REGRESO (21 dic 2026, Toño · S755848): la anota Almacén, Ventas o Dirección. */
  regreso_paqueteria?: string | null; regreso_guia?: string | null }
export const PAQUETERIAS_REGRESO = ['Estafeta', 'DHL', 'FedEx', 'Paquetexpress', 'Otra'] as const
export function cambiosPorRecibir(lista: CambioRegistrado[], recibidos: string[]): CambioRegistrado[] {
  const ya = new Set(recibidos)
  return lista.filter((c) => c.regreso_paga !== 'sin_regreso' && !ya.has(c.id))
}
/** Reparte las piezas del cambio entre los lotes que salieron en el pedido (lo que cabe en cada lote). */
export function piezasDelCambioPorLote(
  items: CambioRegistrado['items'], lotes: Array<{ lot_id: string; product_id: string | null | undefined; disponible: number }>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const it of items) {
    let falta = Number(it.qty || 0)
    for (const l of lotes) {
      if (falta <= 0) break
      if (!it.product_id || l.product_id !== it.product_id) continue
      const ya = out[l.lot_id] ?? 0
      const toma = Math.min(falta, Math.max(0, l.disponible - ya))
      if (toma > 0) { out[l.lot_id] = ya + toma; falta -= toma }
    }
  }
  return out
}
