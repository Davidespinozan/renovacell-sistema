// Store del CATÁLOGO. Con backend (hasSupabase) hidrata de la vista segura
// `products_safe` (sin costos) y las mutaciones escriben en `products` (solo
// admin, por RLS). Sin backend, opera sobre el catálogo mock. El hook useProducts
// no cambia.
import type { ProductSafe } from '../types'
import { MOCK_PRODUCTS } from '../mock/catalog'
import { logAudit } from './auditStore'
import { hasSupabase, supabase } from '../../lib/supabase'
import { makeLive } from './live'
import { confirmar, type Escritura } from './escritura'

const fallback: ProductSafe[] = MOCK_PRODUCTS.map((p) => ({ active: true, ...p }))

const live = makeLive<ProductSafe>(async () => {
  const { data, error } = await supabase
    .from('products_safe')
    .select('id, sku, name, line, category, description, price, unit, image_url, active, show_landing, show_portal, family, parent_product_id, sellable, junta_mayoreo, sobre_pedido')
    .order('line')
    .order('name')
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: (r.id ?? '') as string,
    sku: r.sku ?? '',
    name: r.name ?? '',
    line: r.line ?? 'cosm',
    category: r.category ?? '',
    description: r.description ?? '',
    price: r.price,
    unit: r.unit ?? null,
    image_url: r.image_url,
    active: r.active ?? true,
    show_landing: r.show_landing ?? true,
    show_portal: r.show_portal ?? true,
    family: (r as { family?: string | null }).family ?? null,
    parent_product_id: (r as { parent_product_id?: string | null }).parent_product_id ?? null,
    sellable: (r as { sellable?: boolean }).sellable ?? true,
    junta_mayoreo: r.junta_mayoreo ?? true,   // MAYOREO-50
    sobre_pedido: (r as { sobre_pedido?: boolean }).sobre_pedido ?? false,   // SOBRE PEDIDO
  }))
}, fallback)

export const subscribe = live.subscribe
export const getSnapshot = live.getSnapshot
export const ready = live.ready
export const recargarProductos = () => live.reload()   // 18 dic 2026: tras mover productos de línea

export interface ProductInput {
  name: string
  // Presentación comercial con la que se vende (pieza, caja, vial…). Es dato
  // COMERCIAL: no es, ni se convierte sola en, la clave de unidad del SAT.
  unit?: string | null
  sku: string
  line: string   // clave de product_lines (18 dic 2026: líneas editables)
  category: string
  description: string
  price: number | null
  image_url: string | null
  active: boolean
  show_landing?: boolean
  show_portal?: boolean
  sobre_pedido?: boolean   // SOBRE PEDIDO · se vende aunque no haya existencia
  cost?: number | null // NO es columna de `products`: se guarda aparte en product_costs
}

let seq = 0

// W4: el producto solo "se creó" cuando el servidor lo confirmó. Antes aparecía en el
// catálogo de inmediato y, si la base lo rechazaba (SKU repetido, permiso), se
// esfumaba al recargar sin que nadie supiera por qué.
export async function createProduct(input: ProductInput): Promise<Escritura> {
  seq += 1
  const showLanding = input.show_landing ?? true
  const showPortal = input.show_portal ?? true
  const temp: ProductSafe = {
    id: `p-new-${seq}`, sku: input.sku || `SKU-${seq}`, name: input.name,
    line: input.line, category: input.category, description: input.description,
    price: input.price, unit: input.unit?.trim() || null, image_url: input.image_url, active: input.active,
    show_landing: showLanding, show_portal: showPortal,
  }
  if (!hasSupabase) {
    live.setLocal([temp, ...live.current()])
    logAudit({ actor: 'Administración', action: 'Producto creado', resource: input.name })
    return { ok: true }
  }
  // .select('id') para conocer el id REAL y poder guardar el costo (product_costs).
  let nuevoId: string | undefined
  const r = await confirmar(`crear el producto "${input.name}"`,
    supabase.from('products').insert({
      sku: temp.sku, name: input.name, line: input.line, category: input.category,
      description: input.description, price: input.price, unit: input.unit?.trim() || null,
      image_url: input.image_url, active: input.active,
      show_landing: showLanding, show_portal: showPortal,
      sobre_pedido: input.sobre_pedido ?? true,   // DUEÑO 28 nov 2026: todo producto se puede pedir aunque esté agotado
    } as never).select('id').single().then((res) => { nuevoId = res.data?.id; return res }))
  if (!r.ok) return r
  logAudit({ actor: 'Administración', action: 'Producto creado', resource: input.name })
  if (input.cost != null && !Number.isNaN(input.cost) && nuevoId) await setProductCost(nuevoId, input.cost, input.name)
  await live.reload()
  return { ok: true }
}

// PRECIO GENERAL (products.price): edición segura desde Admin → Precios. Valida, audita
// con valor anterior→nuevo y persiste (RLS admin). No toca listas ni reglas de volumen.
// No permite editar productos NO vendibles / parents visuales (no son SKU comercial).
export async function setBasePrice(id: string, price: number, name?: string): Promise<{ ok: boolean; error?: string }> {
  const before = live.current().find((p) => p.id === id)
  if (!before) return { ok: false, error: 'Producto no encontrado.' }
  if (before.sellable === false) return { ok: false, error: 'Este producto no es vendible (variante/tarjeta visual); no tiene precio comercial editable.' }
  // $0 = SIN COSTO (7 dic 2026, conectores RapidFill): se regala con el pedido y no va en la factura. Negativo, nunca.
  if (!(price >= 0) || !Number.isFinite(price)) return { ok: false, error: 'El precio debe ser 0 o más.' }
  // El precio es lo que se cobra: "Guardado" solo se dice con el servidor confirmado.
  if (hasSupabase) {
    const r = await confirmar(`cambiar el precio de "${name ?? before.name}"`, supabase.from('products').update({ price }).eq('id', id))
    if (!r.ok) return { ok: false, error: r.error }
  }
  live.setLocal(live.current().map((p) => (p.id === id ? { ...p, price } : p)))
  logAudit({ actor: 'Administración', action: 'Precio general actualizado', resource: name ?? before.name, detail: `$${before.price ?? 0} ⇒ $${price}` })
  return { ok: true }
}

const SIN_PERMISO_PRODUCTO = 'No se guardó: solo Dirección puede cambiar los datos del producto.'

// FOTO DEL PRODUCTO (21 dic 2026, Alberto: «las fotos no se guardan»). Almacén no escribe `products` (RLS solo
// Dirección): el UPDATE pasaba sin tocar nada y la pantalla decía «Foto guardada». La foto va por un comando
// que permite Dirección y Almacén y SOLO cambia image_url.
export async function cambiarFotoProducto(id: string, url: string | null): Promise<Escritura> {
  const before = live.current().find((p) => p.id === id)
  if (hasSupabase) {
    const r = await confirmar(`cambiar la foto de "${before?.name ?? 'el producto'}"`,
      supabase.rpc('producto_cambiar_foto' as never, { p_product_id: id, p_url: url } as never), { origen: 'comando' })
    if (!r.ok) return r
  }
  live.setLocal(live.current().map((p) => (p.id === id ? { ...p, image_url: url } : p)))
  return { ok: true }
}

export async function updateProduct(id: string, patch: Partial<ProductInput>): Promise<Escritura> {
  const before = live.current().find((p) => p.id === id)
  // `cost` no es columna de products (va a product_costs, lo maneja el modal aparte);
  // se excluye del UPDATE para no romper el escritura con una columna inexistente.
  const { cost: _cost, ...cols } = patch
  if (hasSupabase) {
    // .select('id'): si la base no tocó ningún renglón (sin permiso por RLS) NO es «guardado» (21 dic, fotos de Alberto).
    let tocados = -1
    const r = await confirmar(`guardar los cambios de "${before?.name ?? 'el producto'}"`,
      supabase.from('products').update(cols).eq('id', id).select('id').then((res) => { tocados = res.data?.length ?? 0; return res }))
    if (!r.ok) return r
    if (tocados === 0) return { ok: false, error: SIN_PERMISO_PRODUCTO, ambiguous: false }
  }
  live.setLocal(live.current().map((p) => (p.id === id ? { ...p, ...cols } : p)))
  if (before) logAudit({ actor: 'Administración', action: 'Producto editado', resource: before.name })
  return { ok: true }
}

export async function toggleActive(id: string): Promise<Escritura> {
  const cur = live.current().find((p) => p.id === id)
  const now = !(cur?.active !== false)
  if (hasSupabase) {
    let tocados = -1
    const r = await confirmar(`${now ? 'mostrar' : 'ocultar'} "${cur?.name ?? 'el producto'}"`,
      supabase.from('products').update({ active: now }).eq('id', id).select('id').then((res) => { tocados = res.data?.length ?? 0; return res }))
    if (!r.ok) return r
    if (tocados === 0) return { ok: false, error: SIN_PERMISO_PRODUCTO, ambiguous: false }
  }
  live.setLocal(live.current().map((p) => (p.id === id ? { ...p, active: now } : p)))
  logAudit({ actor: 'Administración', action: now ? 'Producto activado' : 'Producto ocultado', resource: cur?.name ?? '' })
  return { ok: true }
}

// Elimina un producto del catálogo (solo admin por RLS). Si el producto ya tuvo
// pedidos/lotes, la base puede impedirlo por integridad; devuelve el error para
// sugerir ocultarlo en su lugar.
const isUuidP = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)
export async function deleteProduct(id: string): Promise<{ ok: boolean; error?: string }> {
  const cur = live.current().find((p) => p.id === id)
  live.setLocal(live.current().filter((p) => p.id !== id))
  logAudit({ actor: 'Administración', action: 'Producto eliminado', resource: cur?.name ?? id })
  if (hasSupabase && isUuidP(id)) {
    const { error } = await supabase.from('products').delete().eq('id', id)
    if (error) { await live.reload(); return { ok: false, error: 'No se pudo eliminar (¿ya tiene pedidos o inventario? Mejor ocúltalo).' } }
    await live.reload()
  }
  return { ok: true }
}

// ---- MIGRACIÓN: importación masiva del catálogo (Odoo → CSV) ----
export interface ImportRow { sku: string; name: string; line: string; category: string | null; price: number | null; cost: number | null }
// `rejected` guarda la fila que NO entró + el motivo, para poder "Descargar no importados"
// (el cliente corrige ese CSV y lo reimporta). Es distinto de `skipped` (ya existía, ok).
export interface RejectedRow { motivo: string; fila: Record<string, unknown> }
export interface ImportResult { created: number; skipped: number; errors: string[]; rejected: RejectedRow[] }

// Importa productos (+ precio base y costo). Idempotente por SKU: los que ya existen se
// omiten (no duplica). El costo va a product_costs (protegido por RLS admin/billing).
export async function importCatalog(rows: ImportRow[]): Promise<ImportResult> {
  const res: ImportResult = { created: 0, skipped: 0, errors: [], rejected: [] }
  const reject = (fila: ImportRow, motivo: string) => { res.errors.push(motivo); res.rejected.push({ motivo, fila: fila as unknown as Record<string, unknown> }) }
  if (!hasSupabase) {
    rows.forEach((r) => { if (r.name.trim()) { createProduct({ sku: r.sku, name: r.name, line: r.line, category: r.category ?? '', description: '', price: r.price, image_url: null, active: true }); res.created += 1 } })
    return res
  }
  const { data: existing } = await supabase.from('products').select('sku')
  const have = new Set((existing ?? []).map((p) => (p.sku ?? '').trim().toLowerCase()).filter(Boolean))
  let n = 0
  for (const r of rows) {
    n += 1
    if (!r.name.trim()) { reject(r, 'Fila sin nombre (omitida)'); continue }
    let sku = (r.sku || '').trim()
    if (sku && have.has(sku.toLowerCase())) { res.skipped += 1; continue }
    if (!sku) sku = `IMP-${String(n).padStart(4, '0')}` // sin SKU en el origen → uno estable
    const ins = await supabase.from('products').insert({ sku, name: r.name.trim(), line: r.line, category: r.category ?? '', price: r.price, unit: null, active: true, sobre_pedido: true } as never).select('id').single()
    if (ins.error || !ins.data) { reject(r, `${r.name}: ${ins.error?.message ?? 'no se pudo crear'}`); continue }
    res.created += 1
    if (sku) have.add(sku.toLowerCase())
    if (r.cost != null && !Number.isNaN(r.cost)) {
      const cErr = (await supabase.from('product_costs').upsert({ product_id: ins.data.id, unit_cost: r.cost }, { onConflict: 'product_id' })).error
      if (cErr) res.errors.push(`${r.name} (costo): ${cErr.message}`)
    }
  }
  logAudit({ actor: 'Administración', action: 'Catálogo importado (migración)', resource: `${res.created} productos`, detail: `${res.created} creados · ${res.skipped} omitidos` })
  await live.reload()
  return res
}

// ── COSTO POR PRODUCTO ───────────────────────────────────────────────────────
// Vive en `product_costs`, tabla aparte que por RLS solo pueden leer Dirección y
// Facturación. Nunca viaja al catálogo del doctor, ni siquiera por descuido: no
// es una columna de `products`, así que ningún SELECT del catálogo lo arrastra.
// Hasta ahora solo se podía cargar por archivo (Importar/Migración); esto
// permite corregir uno suelto sin volver a subir todo.
export async function getProductCost(productId: string): Promise<number | null> {
  if (!hasSupabase || !isUuidP(productId)) return null
  const { data, error } = await supabase
    .from('product_costs').select('unit_cost').eq('product_id', productId).maybeSingle()
  if (error) { console.warn('[costos] leer', error.message); return null }
  return data?.unit_cost ?? null
}

/** COSTOS DE TODOS LOS PRODUCTOS (22 dic 2026, Toño: «¿dónde puedo ver los costos de los productos para saber cuánto me
 *  costaron?»). Una sola lectura para la vista Costos de Precios. La RLS de product_costs (Dirección y Facturación)
 *  sigue siendo la autoridad: a quien no le toca, le devuelve vacío. */
export async function getAllProductCosts(): Promise<Record<string, number>> {
  if (!hasSupabase) return {}
  const { data, error } = await supabase.from('product_costs').select('product_id, unit_cost')
  if (error) { console.warn('[costos] leer todos', error.message); return {} }
  const m: Record<string, number> = {}
  for (const r of (data ?? []) as { product_id: string; unit_cost: number | null }[]) {
    if (r.unit_cost != null) m[r.product_id] = Number(r.unit_cost)
  }
  return m
}

export async function setProductCost(productId: string, cost: number | null, productName = ''): Promise<void> {
  if (!hasSupabase || !isUuidP(productId)) return
  const q = cost == null
    ? supabase.from('product_costs').delete().eq('product_id', productId)
    : supabase.from('product_costs').upsert({ product_id: productId, unit_cost: cost }, { onConflict: 'product_id' })
  const r = await confirmar(`guardar el costo de "${productName || 'el producto'}"`, q)
  if (!r.ok) return
  logAudit({
    actor: 'Administración', action: cost == null ? 'Costo eliminado' : 'Costo actualizado',
    resource: productName || productId, detail: cost == null ? undefined : `$${cost}`,
  })
}
