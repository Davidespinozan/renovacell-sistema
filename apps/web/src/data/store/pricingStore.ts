// PRECIOS POR CLIENTE (listas/niveles). La lista "General" (is_default) usa el precio
// BASE del producto; las demás guardan overrides en product_prices. El doctor solo ve
// (RLS) los precios de SU lista → priceFor(productId, base) resuelve su precio sin
// conocer el listId. El admin gestiona listas y precios (pasa listId explícito).
import { hasSupabase, supabase } from '../../lib/supabase'
import { makeLive } from './live'
import { confirmar, type Escritura } from './escritura'
import { leerTodo } from './lectura'

export interface PriceList { id: string; name: string; is_default: boolean; sort: number }
export interface ProductPrice { product_id: string; list_id: string; price: number }

const listsLive = makeLive<PriceList>(async () => {
  const { data, error } = await supabase.from('price_lists').select('id, name, is_default, sort').order('sort')
  if (error) throw error
  return (data ?? []).map((l) => ({ id: l.id as string, name: l.name as string, is_default: !!l.is_default, sort: (l.sort as number) ?? 0 }))
}, [])

const pricesLive = makeLive<ProductPrice>(async () => {
  // productos × listas: con 6 listas ya rebasa las 1,000 filas que PostgREST entrega de una vez.
  const { data, error } = await leerTodo('los precios por lista', (a, b) =>
    supabase.from('product_prices').select('product_id, list_id, price').order('product_id').order('list_id').range(a, b))
  if (error) throw error
  return (data ?? []).map((p) => ({ product_id: p.product_id as string, list_id: p.list_id as string, price: Number(p.price) || 0 }))
}, [])

export function subscribe(cb: () => void): () => void {
  const u1 = listsLive.subscribe(cb)
  const u2 = pricesLive.subscribe(cb)
  return () => { u1(); u2() }
}
export const getLists = (): PriceList[] => listsLive.getSnapshot()
export const getPrices = (): ProductPrice[] => pricesLive.getSnapshot()

// Precio de un producto. Sin listId (Portal del Doctor): usa las filas que la RLS le
// deja ver = SU lista. Con listId (admin): esa lista. Si no hay override → precio base.
export function priceFor(productId: string, base: number | null, listId?: string): number | null {
  const rows = pricesLive.current()
  const row = listId
    ? rows.find((r) => r.product_id === productId && r.list_id === listId)
    : rows.find((r) => r.product_id === productId)
  return row ? row.price : base
}

// W4: un precio solo "quedó guardado" cuando el servidor lo confirmó. Antes la tabla
// ya mostraba el precio nuevo y, si el servidor lo rechazaba, se revertía en silencio:
// Dirección creía haber cambiado una tarifa que seguía igual.

// Admin: fija/actualiza (o borra si price=null) el precio de un producto en una lista.
export async function setListPrice(productId: string, listId: string, price: number | null): Promise<Escritura> {
  const rest = pricesLive.current().filter((r) => !(r.product_id === productId && r.list_id === listId))
  if (price == null || Number.isNaN(price)) {
    if (hasSupabase) {
      const r = await confirmar('quitar el precio de la lista',
        supabase.from('product_prices').delete().eq('product_id', productId).eq('list_id', listId))
      if (!r.ok) { void pricesLive.reload(); return r }
    }
    pricesLive.setLocal(rest)
    return { ok: true }
  }
  if (hasSupabase) {
    const r = await confirmar('guardar el precio de la lista',
      supabase.from('product_prices').upsert({ product_id: productId, list_id: listId, price, updated_at: new Date().toISOString() }, { onConflict: 'product_id,list_id' }))
    if (!r.ok) { void pricesLive.reload(); return r }
  }
  pricesLive.setLocal([...rest, { product_id: productId, list_id: listId, price }])
  return { ok: true }
}

export async function createList(name: string): Promise<Escritura & { id?: string }> {
  const id = hasSupabase ? (globalThis.crypto?.randomUUID?.() ?? `pl-${Date.now()}`) : `pl-${Date.now()}`
  const sort = listsLive.current().length
  if (hasSupabase) {
    const r = await confirmar(`crear la lista de precios "${name}"`, supabase.from('price_lists').insert({ id, name, sort }))
    if (!r.ok) return r
  }
  listsLive.setLocal([...listsLive.current(), { id, name, is_default: false, sort }])
  return { ok: true, id }
}

export async function renameList(id: string, name: string): Promise<Escritura> {
  if (hasSupabase) {
    const r = await confirmar('renombrar la lista de precios', supabase.from('price_lists').update({ name }).eq('id', id))
    if (!r.ok) return r
  }
  listsLive.setLocal(listsLive.current().map((l) => (l.id === id ? { ...l, name } : l)))
  return { ok: true }
}

export async function deleteList(id: string): Promise<Escritura> {
  if (hasSupabase) {
    const r = await confirmar('eliminar la lista de precios', supabase.from('price_lists').delete().eq('id', id))
    if (!r.ok) return r
  }
  listsLive.setLocal(listsLive.current().filter((l) => l.id !== id))
  return { ok: true }
}

// Asigna una lista de precios a un doctor (profiles.price_list_id). Admin por RLS.
export async function assignDoctorList(doctorId: string, listId: string | null): Promise<Escritura> {
  if (!hasSupabase) return { ok: true }
  return confirmar('asignar la lista de precios al doctor', supabase.from('profiles').update({ price_list_id: listId }).eq('id', doctorId))
}

// ============================================================================
// PRECIO PÚBLICO (14 dic 2026, Claudia). Lista de PRECIO FIJO: si el producto tiene precio público, ese se cobra tal
// cual (sin mayoreo ni promociones); si no, el normal. Dirección la captura en Catálogo → Precios y la asigna en la
// ficha del cliente. El servidor (precio_de) es la autoridad; esto solo lo muestra igual en pantalla.
// ============================================================================
export const LISTA_PUBLICO = '00000000-0000-4000-c000-000000000002'
/** Precio público de un producto (o null si no tiene). */
export function precioPublico(productId: string): number | null {
  const row = pricesLive.current().find((r) => r.product_id === productId && r.list_id === LISTA_PUBLICO)
  return row ? row.price : null
}
/** Lista de precios del cliente: la de su ficha o, si es doctor con cuenta, la de su perfil (lo resuelve el servidor). */
export async function listaDelCliente(c: { customerId?: string | null; doctorId?: string | null }): Promise<string | null> {
  if (!hasSupabase || (!c.customerId && !c.doctorId)) return null
  try {
    const { data } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown }>)('lista_precios_de', { p_customer: c.customerId ?? null, p_doctor: c.doctorId ?? null })
    return typeof data === 'string' ? data : null
  } catch { return null }
}
/** Dirección: pone o quita la lista de precios del cliente (y de su cuenta del portal si la tiene). */
export async function asignarListaCliente(customerId: string, listId: string | null): Promise<Escritura> {
  if (!hasSupabase) return { ok: true }
  return confirmar('cambiar la lista de precios del cliente',
    (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>)('cliente_lista_precios', { p_customer: customerId, p_list: listId }))
}
