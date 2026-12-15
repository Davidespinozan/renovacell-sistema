// MÉTRICAS DE CLIENTES (5 dic 2026, dueño: «no hay manera de saber clientes recurrentes, clientes activos… de las ventas
// del mes con cuántos clientes se hicieron»). Una sola definición para Inicio de Dirección y Ventas · Resumen:
//   · cliente = la identidad comercial del pedido (customer_id; si no hay, la cuenta del doctor);
//   · venta = isSale (todo pedido salvo cancelados y borradores; regla del dueño 28 nov);
//   · NUEVO = su primera venta cae en el periodo Y su ficha se dio de alta dentro del periodo (o no tiene ficha);
//     los clientes que venían de Odoo ya existían antes, así que cuentan como «ya eran clientes» aunque sea su primer
//     pedido en este sistema;
//   · VOLVIERON = compraron en el periodo y también ANTES del periodo (recompra);
//   · REPITIERON = 2 pedidos o más dentro del periodo;
//   · DEJARON DE COMPRAR = compraron alguna vez y su última compra fue hace `dias` días o más.
// Todo corta por día del negocio (hora de Culiacán).
import type { OrderWithItems } from './hooks/useOrders'
import { isSale } from './metrics'
import { diaNegocio, diasEntre, type Dia } from './periodo'

export const claveCliente = (o: Pick<OrderWithItems, 'customer_id' | 'doctor_id'>): string | null => o.customer_id ?? o.doctor_id ?? null

export interface MetricasClientes {
  clientes: number
  nuevos: number
  yaEran: number
  volvieron: number
  repitieron: number
  ventas: number
  pedidos: number
  ticketPedido: number
  ticketCliente: number
  /** % de la venta del periodo que hicieron los 10 clientes que más compraron (0–100). */
  concentracionTop10: number
  /** claves de los clientes nuevos (para cruzarlos por vendedor). */
  clavesNuevas: Set<string>
}

type Rango = { desde: Dia | null; hasta: Dia | null }
const dentro = (d: Dia, p: Rango) => (!p.desde || d >= p.desde) && (!p.hasta || d <= p.hasta)

/** `altaDe(clave)` = día en que se dio de alta la ficha del cliente (null si no se sabe). */
export function metricasClientes(orders: OrderWithItems[], p: Rango, altaDe: (clave: string) => Dia | null): MetricasClientes {
  const porCliente = new Map<string, { pedidos: number; total: number; antes: boolean }>()
  let ventas = 0, pedidos = 0
  for (const o of orders) {
    if (!isSale(o)) continue
    const k = claveCliente(o); const d = diaNegocio(o.created_at ?? '')
    if (!d) continue
    if (dentro(d, p)) {
      ventas += Number(o.total ?? 0); pedidos += 1
      if (!k) continue
      const c = porCliente.get(k) ?? { pedidos: 0, total: 0, antes: false }
      c.pedidos += 1; c.total += Number(o.total ?? 0); porCliente.set(k, c)
    }
  }
  // ¿Compró antes del periodo? (segunda vuelta: el cliente ya está en el mapa)
  if (p.desde) for (const o of orders) {
    if (!isSale(o)) continue
    const k = claveCliente(o); if (!k) continue
    const c = porCliente.get(k); if (!c || c.antes) continue
    const d = diaNegocio(o.created_at ?? ''); if (d && d < p.desde) c.antes = true
  }
  const clavesNuevas = new Set<string>()
  let volvieron = 0, repitieron = 0
  porCliente.forEach((c, k) => {
    if (c.antes) volvieron += 1
    if (c.pedidos >= 2) repitieron += 1
    const alta = altaDe(k)
    const altaEnPeriodo = alta == null || !p.desde || alta >= p.desde
    if (!c.antes && altaEnPeriodo) clavesNuevas.add(k)
  })
  const clientes = porCliente.size
  const top = [...porCliente.values()].map((c) => c.total).sort((a, b) => b - a).slice(0, 10).reduce((s, x) => s + x, 0)
  return {
    clientes, nuevos: clavesNuevas.size, yaEran: clientes - clavesNuevas.size, volvieron, repitieron, ventas, pedidos,
    ticketPedido: pedidos ? ventas / pedidos : 0, ticketCliente: clientes ? ventas / clientes : 0,
    concentracionTop10: ventas > 0 ? Math.round((top / ventas) * 100) : 0, clavesNuevas,
  }
}

export interface ClienteSinComprar { clave: string; nombre: string; diasSinComprar: number; pedidos: number; total: number; ultimo: Dia }
/** Clientes que ya compraban y llevan `dias` días o más sin pedir, los de más valor primero. */
export function clientesSinComprar(orders: OrderWithItems[], hoy: Dia, nombreDe: (o: OrderWithItems) => string, dias = 45): ClienteSinComprar[] {
  const m = new Map<string, { ultimo: Dia; pedidos: number; total: number; nombre: string }>()
  for (const o of orders) {
    if (!isSale(o)) continue
    const k = claveCliente(o); const d = diaNegocio(o.created_at ?? '')
    if (!k || !d) continue
    const c = m.get(k) ?? { ultimo: d, pedidos: 0, total: 0, nombre: '' }
    if (d >= c.ultimo) { c.ultimo = d; c.nombre = nombreDe(o) || c.nombre }
    c.pedidos += 1; c.total += Number(o.total ?? 0); m.set(k, c)
  }
  const out: ClienteSinComprar[] = []
  m.forEach((c, clave) => {
    const n = diasEntre(c.ultimo, hoy)
    if (n >= dias) out.push({ clave, nombre: c.nombre || 'Cliente', diasSinComprar: n, pedidos: c.pedidos, total: c.total, ultimo: c.ultimo })
  })
  return out.sort((a, b) => b.total - a.total)
}

/** Clientes atendidos y nuevos por vendedor, con la MISMA atribución de Metas y comisiones (`claveVendedor`). */
export function clientesPorVendedor(ordersPeriodo: OrderWithItems[], claveVendedor: (o: OrderWithItems) => string, nuevas: Set<string>): Record<string, { clientes: number; nuevos: number }> {
  const acc: Record<string, { set: Set<string>; nuevos: Set<string> }> = {}
  for (const o of ordersPeriodo) {
    if (!isSale(o)) continue
    const k = claveCliente(o); if (!k) continue
    const v = claveVendedor(o)
    const a = (acc[v] ??= { set: new Set(), nuevos: new Set() })
    a.set.add(k); if (nuevas.has(k)) a.nuevos.add(k)
  }
  return Object.fromEntries(Object.entries(acc).map(([v, a]) => [v, { clientes: a.set.size, nuevos: a.nuevos.size }]))
}

// LISTA DE CLIENTES DEL PERIODO (15 dic 2026, dueño: «le pico a 28 volvieron a comprar y me lleva a Ventas pero no me
// dice quiénes fueron, cuántas veces compraron ni quiénes son los nuevos»). Mismas reglas que `metricasClientes`.
export type GrupoCliente = 'todos' | 'nuevos' | 'ya_eran' | 'volvieron' | 'repitieron'
export interface ClientePeriodo {
  clave: string; customerId: string | null; nombre: string
  pedidos: number; total: number; ultimo: Dia
  /** pedidos y total de ANTES del periodo (los que «volvieron»). */
  pedidosAntes: number; totalAntes: number
  nuevo: boolean; volvio: boolean
}
export function clientesDelPeriodo(orders: OrderWithItems[], p: Rango, nombreDe: (o: OrderWithItems) => string, nuevas: Set<string>): ClientePeriodo[] {
  const m = new Map<string, ClientePeriodo>()
  for (const o of orders) {
    if (!isSale(o)) continue
    const k = claveCliente(o); const d = diaNegocio(o.created_at ?? '')
    if (!k || !d || !dentro(d, p)) continue
    const c = m.get(k) ?? { clave: k, customerId: o.customer_id ?? null, nombre: '', pedidos: 0, total: 0, ultimo: d, pedidosAntes: 0, totalAntes: 0, nuevo: false, volvio: false }
    c.pedidos += 1; c.total += Number(o.total ?? 0)
    if (d >= c.ultimo || !c.nombre) { c.ultimo = d > c.ultimo ? d : c.ultimo; c.nombre = nombreDe(o) || c.nombre }
    if (!c.customerId && o.customer_id) c.customerId = o.customer_id
    m.set(k, c)
  }
  if (p.desde) for (const o of orders) {
    if (!isSale(o)) continue
    const k = claveCliente(o); if (!k) continue
    const c = m.get(k); if (!c) continue
    const d = diaNegocio(o.created_at ?? ''); if (!d || d >= p.desde) continue
    c.volvio = true; c.pedidosAntes += 1; c.totalAntes += Number(o.total ?? 0)
  }
  m.forEach((c, k) => { c.nuevo = nuevas.has(k) })
  return [...m.values()].sort((a, b) => b.total - a.total)
}
export const enGrupo = (c: ClientePeriodo, g: GrupoCliente): boolean =>
  g === 'todos' ? true : g === 'nuevos' ? c.nuevo : g === 'ya_eran' ? !c.nuevo : g === 'volvieron' ? c.volvio : c.pedidos >= 2
