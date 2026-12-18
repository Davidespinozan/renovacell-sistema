// DESCUENTOS (8 dic 2026, Toño) · descuento especial con motivo y aprobación de Dirección, descuento de empleado (10 %)
// y cortesía para la siguiente compra (al cliente que le fallamos). El SERVIDOR es la autoridad: crear_pedido normaliza la
// petición, reprecia cada renglón (precio_lista = normal, unit_price = cobrado) y decide si queda aplicado o pendiente.
import { hasSupabase, supabase } from '../../lib/supabase'

export type TipoDescuento = 'especial' | 'empleado' | 'cortesia'
// REGALO (18 dic 2026): el especial puede ir solo a ciertos productos (`productos`); así un producto va de regalo (100 %)
// sin tocar el precio de los demás. Sin `productos` el descuento va a todo y llega hasta 50 %.
export interface PeticionDescuento { tipo: TipoDescuento; pct: number; motivo?: string; cortesia_id?: string; productos?: string[] }
export interface Cortesia { id: string; pct: number; motivo: string; estado: 'pendiente' | 'vigente' | 'usada' | 'rechazada' | 'cancelada'; solicitada_nombre?: string | null; created_at?: string; customer_id?: string; cliente?: string | null }
export interface DescuentosCliente { empleado: boolean; empleado_pct: number; cortesias: Cortesia[] }
export interface DescuentoPedido { tipo: TipoDescuento; pct: number; motivo?: string; productos?: string[]; estado: 'aplicado' | 'pendiente' | 'rechazado'; por_nombre?: string; aprobado_por?: string; rechazado_por?: string }

export const MOTIVOS_DESCUENTO = ['Cliente que queremos recuperar', 'Cliente nuevo de un laboratorio', 'Le fallamos en un pedido', 'Compra grande'] as const

/** El servidor redondea por unidad: round(precio × (1 − pct/100), 2) × cantidad. */
export function precioConDescuento(precio: number, pct: number): number {
  if (!(pct > 0)) return precio
  return Math.round(precio * (1 - pct / 100) * 100) / 100
}
/** ¿Este producto lleva el descuento? Sin lista de productos, todos. */
export function aplicaA(productos: string[] | null | undefined, productId: string | null | undefined): boolean {
  return !productos || productos.length === 0 || (!!productId && productos.includes(productId))
}
export function totalConDescuento(lineas: Array<{ precio: number; qty: number; id?: string | null }>, pct: number, productos?: string[] | null): number {
  return Math.round(lineas.reduce((s, l) => s + (aplicaA(productos, l.id) ? precioConDescuento(l.precio, pct) : l.precio) * l.qty, 0) * 100) / 100
}
export const esRegalo = (d: { pct: number; productos?: string[] | null } | null | undefined): boolean => !!d && Array.isArray(d.productos) && Number(d.pct) >= 100
/** ¿El descuento se aplica al crear el pedido? Empleado y cortesía siempre; el especial solo si lo pone Dirección. */
export function seAplicaAlCrear(d: PeticionDescuento | null, rol: string | null | undefined): boolean {
  if (!d || !(d.pct > 0)) return false
  return d.tipo !== 'especial' || rol === 'admin'
}
/** Qué le falta a la petición para poder mandarse (null = lista o sin descuento). */
export function faltaEnDescuento(d: PeticionDescuento | null): string | null {
  if (!d) return null
  if (d.tipo !== 'especial') return null
  if (Array.isArray(d.productos)) {
    if (d.productos.length === 0) return 'Marca qué producto va de regalo.'
    if (!(d.pct >= 1 && d.pct <= 100)) return 'El descuento va de 1 a 100 %.'
  } else if (!(d.pct >= 1 && d.pct <= 50)) return 'El descuento va de 1 a 50 %.'
  if ((d.motivo ?? '').trim().length < 5) return 'Escribe por qué se hace el descuento.'
  return null
}
export function descuentoDelPedido(meta: unknown): DescuentoPedido | null {
  const d = (meta as { descuento?: DescuentoPedido } | null)?.descuento
  return d && typeof d === 'object' && Number(d.pct) > 0 ? d : null
}
export function textoDescuento(d: DescuentoPedido): string {
  if (esRegalo(d)) return `Regalo: ${d.productos!.length === 1 ? '1 producto va' : `${d.productos!.length} productos van`} sin costo${d.estado === 'pendiente' ? ' · espera aprobación de Dirección' : d.estado === 'rechazado' ? ' · rechazado' : ''}`
  const que = d.tipo === 'empleado' ? 'de empleado' : d.tipo === 'cortesia' ? 'de cortesía' : 'especial'
  return `Descuento ${que} ${Number(d.pct)} %${d.estado === 'pendiente' ? ' · espera aprobación de Dirección' : d.estado === 'rechazado' ? ' · rechazado' : ''}`
}

const err = (e: { message?: string } | null) => (e?.message ?? 'No se pudo').replace(/^[A-Z_]+:\s*/, '')

export async function descuentosCliente(customerId: string): Promise<DescuentosCliente | null> {
  if (!hasSupabase) return null
  const { data, error } = await supabase.rpc('descuentos_cliente' as never, { p_customer: customerId } as never)
  if (error || !data) return null
  return data as unknown as DescuentosCliente
}
export async function resolverDescuento(orderId: string, aprobar: boolean, nota?: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('descuento_resolver' as never, { p_order: orderId, p_aprobar: aprobar, p_nota: nota ?? null } as never)
  return error ? { ok: false, error: err(error) } : { ok: true }
}
export async function marcarEmpleado(customerId: string, empleado: boolean): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('cliente_empleado' as never, { p_customer: customerId, p_empleado: empleado } as never)
  return error ? { ok: false, error: err(error) } : { ok: true }
}
export async function otorgarCortesia(customerId: string, pct: number, motivo: string): Promise<{ ok: boolean; error?: string; estado?: string }> {
  const { data, error } = await supabase.rpc('cortesia_otorgar' as never, { p_customer: customerId, p_pct: pct, p_motivo: motivo } as never)
  return error ? { ok: false, error: err(error) } : { ok: true, estado: (data as { estado?: string } | null)?.estado }
}
export async function resolverCortesia(id: string, aprobar: boolean): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('cortesia_resolver' as never, { p_id: id, p_aprobar: aprobar } as never)
  return error ? { ok: false, error: err(error) } : { ok: true }
}
export async function cortesiasPendientes(): Promise<Cortesia[]> {
  if (!hasSupabase) return []
  const { data, error } = await supabase.rpc('cortesias_pendientes' as never)
  return error || !Array.isArray(data) ? [] : (data as unknown as Cortesia[])
}
