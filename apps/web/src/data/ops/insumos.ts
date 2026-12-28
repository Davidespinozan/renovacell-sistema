// INSUMOS DE EMPAQUE (28 dic 2026, David: «cinta, emplaye, cartones, hieleras, geles, burbuja… son costos de los que no
// se lleva control»). Dos formas de control: por pieza (se cuenta y se valora al costo de lo comprado) o gasto mensual
// (cinta, emplaye y burbuja, que no se pueden medir por pieza). Dirección administra el catálogo; Almacén cuenta.
import { hasSupabase, supabase } from '../../lib/supabase'

export type ControlInsumo = 'pieza' | 'mensual'
export type CategoriaInsumo = 'caja' | 'hielera' | 'gel' | 'proteccion' | 'otro'
export type UnidadInsumo = 'pieza' | 'rollo' | 'kg' | 'metro' | 'paquete'

export interface Insumo {
  id: string; nombre: string; categoria: CategoriaInsumo; unidad: UnidadInsumo; control: ControlInsumo
  costo_unitario: number | null; existencia: number; minimo: number | null; nota: string | null
  activo: boolean; orden: number; bajo: boolean
}
export type InsumoDatos = Partial<Omit<Insumo, 'id' | 'bajo' | 'existencia'>> & { id?: string }
export interface ResumenInsumos {
  consumo: number; entradas: number; mensual: number; total: number; pedidos: number; por_pedido: number | null
  valor_existencia: number; bajos: Array<{ nombre: string; existencia: number; minimo: number }>
  sin_costo: number; mensual_sin_captura: string[]; mensual_detalle: Record<string, number>
  // 28 dic: la merma que encontraron los conteos va aparte del consumo (cuesta igual, pero no es lo mismo), y
  // `pedidos_con_consumo` dice cuántos pedidos del periodo sí descontaron empaque: si son pocos, el costo bajo no
  // significa que se gaste poco, significa que se está empacando sin capturar.
  merma: number; merma_piezas: number; merma_detalle: Array<{ nombre: string; piezas: number }>; pedidos_con_consumo: number
}
/** Qué pasó con un insumo desde el último conteo: para que la ventana del conteo lo diga antes de teclear. */
export interface ContextoConteo {
  insumo: string; existencia: number; minimo: number | null; ultimo_conteo: string | null
  entradas: number; pedidos: number; aparte: number; cuantos_pedidos: number; salio: number
}
type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

export const ETIQUETA_CATEGORIA: Record<CategoriaInsumo, string> = { caja: 'Cartón', hielera: 'Hielera', gel: 'Gel refrigerante', proteccion: 'Protección', otro: 'Otro' }
// No es una política sino un hecho del insumo: o se puede contar, o no (David, 28 dic 2026).
export const ETIQUETA_CONTROL: Record<ControlInsumo, string> = { pieza: 'Se cuentan', mensual: 'No se pueden contar' }
export const CATEGORIAS_INSUMO: CategoriaInsumo[] = ['caja', 'hielera', 'gel', 'proteccion', 'otro']
export const UNIDADES_INSUMO: UnidadInsumo[] = ['pieza', 'rollo', 'kg', 'metro', 'paquete']

const mensaje = (m: string) =>
  /NO_AUTORIZADO/.test(m) ? 'El catálogo de insumos lo administran Dirección y Almacén; el gasto del mes lo captura Dirección.'
  : /INSUMO_MENSUAL/.test(m) ? 'Este insumo no se cuenta por pieza: captura su gasto del mes.'
  : /NO_ALCANZA/.test(m) ? m.replace(/^.*NO_ALCANZA: /, 'No alcanza: ')
  : /CANTIDAD_INVALIDA/.test(m) ? 'Escribe cuántas piezas.'
  : /duplicate key/.test(m) ? 'Ya hay un insumo con ese nombre.'
  : m

export async function listarInsumos(todos = false): Promise<Resultado<Insumo[]>> {
  if (!hasSupabase) return { ok: true, data: [] }
  const { data, error } = await supabase.rpc('insumos_lista', { p_todos: todos })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: ((data ?? []) as unknown as Insumo[]).map((i) => ({ ...i, existencia: Number(i.existencia), costo_unitario: i.costo_unitario == null ? null : Number(i.costo_unitario), minimo: i.minimo == null ? null : Number(i.minimo) })) }
}

export async function guardarInsumo(d: InsumoDatos): Promise<Resultado<{ id: string }>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('insumo_guardar', { p: d as never })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: data as unknown as { id: string } }
}

/** entrada = lo que llegó (con lo que se pagó) · salida = lo que se usó · conteo = lo que de verdad hay. */
export async function movimientoInsumo(p: { insumo_id: string; tipo: 'entrada' | 'salida' | 'conteo'; cantidad: number; costo_total?: number | null; fecha?: string; nota?: string }): Promise<Resultado<{ insumo: string; existencia: number; costo_unitario: number | null; diferencia?: number }>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('insumo_movimiento', { p: p as never })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: data as unknown as { insumo: string; existencia: number; costo_unitario: number | null; diferencia?: number } }
}

/** Lo que entró y salió desde el último conteo, para poder decir si lo que falta es mucho o poco. */
export async function conteoContexto(insumoId: string): Promise<ContextoConteo | null> {
  if (!hasSupabase) return null
  const { data, error } = await supabase.rpc('insumo_conteo_contexto', { p_insumo: insumoId })
  if (error || !data) return null
  const c = data as unknown as ContextoConteo
  return { ...c, existencia: Number(c.existencia), entradas: Number(c.entradas), pedidos: Number(c.pedidos), aparte: Number(c.aparte), salio: Number(c.salio), cuantos_pedidos: Number(c.cuantos_pedidos) }
}

export async function resumenInsumos(desde: string, hasta: string): Promise<Resultado<ResumenInsumos>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('insumos_resumen', { p_desde: desde, p_hasta: hasta })
  if (error) return { ok: false, error: mensaje(error.message) }
  const r = data as unknown as ResumenInsumos
  return { ok: true, data: { ...r, mensual_detalle: r.mensual_detalle ?? {}, merma_detalle: r.merma_detalle ?? [], merma: Number(r.merma ?? 0), merma_piezas: Number(r.merma_piezas ?? 0), pedidos_con_consumo: Number(r.pedidos_con_consumo ?? 0), consumo: Number(r.consumo), entradas: Number(r.entradas), mensual: Number(r.mensual), total: Number(r.total), valor_existencia: Number(r.valor_existencia), por_pedido: r.por_pedido == null ? null : Number(r.por_pedido) } }
}

/** Lo que se usó para empacar un pedido: el empaque elegido del catálogo y los geles. Idempotente y sin tope: si no hay
 *  existencia cargada queda en negativo, porque un pedido nunca se detiene por el conteo de una caja. */
export async function consumoDelPedido(orderId: string, empaqueId: string | null, geles: Record<string, number>): Promise<Resultado<{ descontado: Array<{ insumo: string; cantidad: number; existencia: number }> }>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const limpios = Object.fromEntries(Object.entries(geles).filter(([, n]) => Number.isFinite(n) && n > 0))
  if (!empaqueId && Object.keys(limpios).length === 0) return { ok: true, data: { descontado: [] } }
  const { data, error } = await supabase.rpc('insumo_consumo_pedido', { p_order: orderId, p_empaque: empaqueId, p_geles: limpios })
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data: data as unknown as { descontado: Array<{ insumo: string; cantidad: number; existencia: number }> } }
}

/** Los geles del catálogo, para preguntarle a quien empaca cuántos puso. */
export async function gelesDelCatalogo(): Promise<Insumo[]> {
  const r = await listarInsumos(false)
  return r.ok ? r.data.filter((i) => i.categoria === 'gel' && i.control === 'pieza') : []
}
