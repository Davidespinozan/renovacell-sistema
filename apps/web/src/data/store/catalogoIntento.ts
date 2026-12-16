// UX MODERNO · Fase 1 (15 nov 2026) · el Inicio del doctor abre el catálogo con una búsqueda ya escrita o directo en
// "revisar pedido". Se consume una sola vez al montar el catálogo.
let busqueda: string | null = null
let revisar = false
export const pedirBusqueda = (q: string) => { busqueda = q.trim() || null }
export const tomarBusqueda = (): string | null => { const q = busqueda; busqueda = null; return q }
export const pedirRevisarPedido = () => { revisar = true }
export const tomarRevisarPedido = (): boolean => { const r = revisar; revisar = false; return r }

// TIENDA (16 dic 2026) · la cabecera de la tienda (buscador, categorías, carrito) le habla al Catálogo aunque ya esté
// abierto: si hay un Catálogo montado lo recibe en vivo; si no, queda pendiente y lo toma al montarse.
export interface IntentoCatalogo { busca?: string; cat?: string | null; linea?: 'all' | 'cosm' | 'prof'; promos?: boolean; carrito?: boolean
  /** Abre la ficha de ese producto (id). */
  ficha?: string }
const oyentes = new Set<(i: IntentoCatalogo) => void>()
let pendiente: IntentoCatalogo | null = null
export const pedirCatalogo = (i: IntentoCatalogo) => { if (oyentes.size) oyentes.forEach((f) => f(i)); else pendiente = { ...(pendiente ?? {}), ...i } }
export const tomarCatalogo = (): IntentoCatalogo | null => { const p = pendiente; pendiente = null; return p }
export const oirCatalogo = (f: (i: IntentoCatalogo) => void): (() => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }
