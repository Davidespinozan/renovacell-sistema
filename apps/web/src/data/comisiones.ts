// COMISIONES — ESTIMACIÓN. No es una liquidación ni una cantidad "a pagar".
//
// El modelo de comisiones (sobre qué base se pagan, con qué tasas, cuándo se
// devengan, cómo se revierten ante una devolución) es una decisión de Dirección que
// sigue abierta (D-15). Hasta que se tome, este módulo se limita a ESTIMAR y, a
// propósito, NO hace nada de lo siguiente:
//   · no congela ni reconstruye tasas históricas: usa la tasa vigente hoy y lo dice;
//   · no inventa un vendedor histórico: usa el vendedor que el pedido trae registrado;
//   · no infiere reglas de reversa: una devolución no descuenta la estimación;
//   · no genera ninguna obligación económica ni escribe un solo movimiento de dinero.
// Solo lee. Muestra por separado lo VENDIDO y lo COBRADO para que la diferencia entre
// las dos bases se vea, sin elegir una.
import type { OrderWithItems } from './hooks/useOrders'
import { isSale, isSaleComisionable } from './metrics'   // venta = todo pedido; comisión = solo lo pagado o liberado
import { enPeriodo, type Periodo } from './periodo'
import { correccionDe } from './ops/atribucion'

export type LineaProducto = 'cosm' | 'prof'   // ya no se usa para comisionar (modelo por vendedor, 28 nov 2026)
export interface Vendedor { id?: string; email: string; name: string }
export interface AsientoComision { order_id: string; direction: 'in' | 'out'; amount: number; value_date: string }

export interface EstimacionVendedor {
  email: string
  nombre: string
  pedidos: number            // pedidos-venta del periodo atribuidos
  vendido: number            // importe de los renglones de esos pedidos
  cobrado: number            // dinero que entró EN el periodo (neto) de pedidos atribuidos, sea cual sea su fecha
  comisionEstimada: number   // propia + jefe de ventas. Estimación con tasas vigentes.
  tasa: number | null        // tasa del vendedor (null = sin definir)
  comisionPropia: number     // vendido × su tasa
  comisionJefe: number       // solo el jefe de ventas: baseJefe × su % de jefe
  baseJefe: number           // lo vendido por los demás que generan comisión
  ventas: VentaDeVendedor[]  // cada venta del periodo (para abrirlas al tocar al vendedor)
}
export interface EstimacionComisiones {
  filas: EstimacionVendedor[]
  sinVendedor: { pedidos: number; vendido: number }
  totales: { vendido: number; cobrado: number; comisionEstimada: number }
}

/**
 * CX-0c · Vendedor comercial que el pedido trae CONGELADO (lo decide el servidor al crearlo: cartera; en POS sin
 * asignación, el cajero; si no es resoluble, ninguno). Precedencia:
 *   1. `shipping_meta.seller_profile_id` (identidad canónica) → el vendedor con ese id;
 *   2. `shipping_meta.seller` (correo) — compatibilidad con pedidos anteriores a CX-0c o vendedor fuera de la lista;
 *   3. sin vendedor.
 * `placed_by` es el CAPTURISTA y nunca atribuye comisión (D2).
 */
/**
 * Cuentas internas (ocultas): la base no deja ver su perfil a quien no es interno, así que un pedido cuyo vendedor
 * registrado NO está en el equipo visible es de una cuenta interna (pruebas del dueño) y no entra a metas ni comisiones.
 * `idsEquipo` = todo el equipo que la sesión puede ver (activos y de baja). Para una cuenta interna nada se filtra.
 */
export function sinCuentasOcultas<T extends { shipping_meta?: unknown }>(orders: T[], idsEquipo: ReadonlySet<string>): T[] {
  if (idsEquipo.size === 0) return orders   // el equipo aún no carga: no se esconde nada a ciegas
  return orders.filter((o) => {
    const sid = ((o.shipping_meta ?? {}) as { seller_profile_id?: string | null }).seller_profile_id
    return !sid || idsEquipo.has(sid)
  })
}

export function vendedorDe(o: OrderWithItems, vendedores: Vendedor[]): string | null {
  const meta = (o.shipping_meta ?? {}) as { seller?: string | null; seller_profile_id?: string | null }
  // CORRECCIÓN DE DIRECCIÓN (28 nov 2026): solo para pedidos que salieron sin vendedor; nunca reemplaza uno que sí lo traía.
  const corr = !meta.seller_profile_id && !meta.seller ? correccionDe(o.id) : undefined
  if (corr) return vendedores.find((v) => v.id && v.id === corr.seller_profile_id)?.email ?? corr.email
  if (meta.seller_profile_id) {
    const v = vendedores.find((s) => s.id && s.id === meta.seller_profile_id)
    if (v) return v.email
  }
  return meta.seller || null
}

// ═══ MODELO DEL DUEÑO (28 nov 2026; reglas del 27 nov) — reemplaza el modelo «por línea de producto».
//   · Cada vendedor cobra SU tasa sobre el TOTAL vendido del periodo (Alejandra 1.5 %, Roberto 2 %).
//   · El jefe de ventas cobra además un % del total vendido por los DEMÁS vendedores que generan comisión
//     (Roberto: + 0.5 % de lo de Alejandra).
//   · Quien tiene tasa 0 (el dueño) no genera comisión ni entra a la base del jefe.
//   · Vendido = renglones de productos de pedidos-venta del periodo (sin envío; «por pagar» todavía no es venta).
// Las tasas son las VIGENTES hoy (no hay tasas históricas); sigue siendo estimación, no liquidación.
export interface ReglasComision {
  /** Tasa del vendedor (0.015 = 1.5 %); null = Dirección aún no le pone tasa (cuenta 0 y la pantalla lo pide). */
  tasaDe: (email: string) => number | null
  /** Jefe de ventas: su correo y el % que cobra sobre lo de los demás. */
  jefe: { email: string; tasa: number } | null
}
export interface VentaDeVendedor { id: string; folio: string | null; fecha: string; cliente: string; vendido: number; estado_pago: string | null }

export function estimarComisiones(d: {
  orders: OrderWithItems[]
  entries: AsientoComision[]
  vendedores: Vendedor[]
} & ReglasComision, p: Pick<Periodo, 'desde' | 'hasta'>): EstimacionComisiones {
  const acc = new Map<string, EstimacionVendedor>()
  const fila = (email: string): EstimacionVendedor => {
    let f = acc.get(email)
    if (!f) {
      f = { email, nombre: d.vendedores.find((s) => s.email === email)?.name ?? email, pedidos: 0, vendido: 0, cobrado: 0, comisionEstimada: 0,
        tasa: d.tasaDe(email), comisionPropia: 0, comisionJefe: 0, baseJefe: 0, ventas: [] }
      acc.set(email, f)
    }
    return f
  }
  d.vendedores.forEach((s) => fila(s.email))
  const sinVendedor = { pedidos: 0, vendido: 0 }

  // VENDIDO: pedidos-venta levantados en el periodo (día del negocio), solo productos.
  d.orders.forEach((o) => {
    if (!isSaleComisionable(o) || !enPeriodo(o.created_at, p)) return
    const email = vendedorDe(o, d.vendedores)
    const importe = o.items.reduce((t, it) => t + (it.unit_price == null ? 0 : it.unit_price * it.qty), 0)
    if (!email) { sinVendedor.pedidos += 1; sinVendedor.vendido += importe; return }
    const f = fila(email)
    f.pedidos += 1; f.vendido += importe
    const meta = (o.shipping_meta ?? {}) as { customer?: { name?: string } }
    f.ventas.push({ id: o.id, folio: o.external_ref ?? null, fecha: o.created_at, cliente: meta.customer?.name ?? '', vendido: importe, estado_pago: o.payment_status ?? null })
  })

  // COBRADO: asientos del libro fechados en el periodo, de pedidos atribuidos a cada vendedor.
  const vendedorPorPedido = new Map<string, string>()
  d.orders.forEach((o) => {
    if (o.status === 'cancelled' || o.status === 'draft') return
    const email = vendedorDe(o, d.vendedores)
    if (email) vendedorPorPedido.set(o.id, email)
  })
  d.entries.forEach((e) => {
    if (!enPeriodo(e.value_date, p)) return
    const email = vendedorPorPedido.get(e.order_id)
    if (!email) return
    fila(email).cobrado += e.direction === 'in' ? e.amount : -e.amount
  })

  // COMISIÓN: propia (su tasa × su vendido) + la del jefe sobre lo de los demás que generan comisión.
  const filasTodas = [...acc.values()]
  filasTodas.forEach((f) => { f.comisionPropia = round2(f.vendido * (f.tasa ?? 0)) })
  if (d.jefe && d.jefe.tasa > 0) {
    const j = fila(d.jefe.email)
    j.baseJefe = filasTodas.filter((f) => f.email !== d.jefe!.email && (f.tasa ?? 0) > 0).reduce((t, f) => t + f.vendido, 0)
    j.comisionJefe = round2(j.baseJefe * d.jefe.tasa)
  }
  filasTodas.forEach((f) => {
    f.comisionEstimada = round2(f.comisionPropia + f.comisionJefe)
    f.ventas.sort((a, b) => (a.fecha < b.fecha ? 1 : -1))
  })

  const filas = [...acc.values()].sort((a, b) => b.vendido - a.vendido)
  return {
    filas, sinVendedor,
    totales: filas.reduce((t, f) => ({ vendido: t.vendido + f.vendido, cobrado: t.cobrado + f.cobrado, comisionEstimada: t.comisionEstimada + f.comisionEstimada }),
      { vendido: 0, cobrado: 0, comisionEstimada: 0 }),
  }
}
const round2 = (n: number) => Math.round(n * 100) / 100

// ═══ VENTAS POR VENDEDOR (24 nov 2026, dueño: "desde Dirección no hay manera de ver las ventas por vendedores").
// MISMA atribución que Metas y comisiones (vendedorDe): el vendedor de cartera que el pedido trae congelado, no el
// capturista. Lo que no tiene vendedor (autoservicio del portal, sin cartera) va en «Sin vendedor».
export const SIN_VENDEDOR = '__sin__'
export interface VentaVendedor { clave: string; nombre: string; orders: number; revenue: number }
export function nombreVendedorDe(o: OrderWithItems, vendedores: Vendedor[]): { clave: string; nombre: string } {
  const email = vendedorDe(o, vendedores)
  if (!email) return { clave: SIN_VENDEDOR, nombre: 'Sin vendedor' }
  return { clave: email, nombre: vendedores.find((v) => v.email === email)?.name ?? email }
}
export function ventasPorVendedor(orders: OrderWithItems[], vendedores: Vendedor[]): VentaVendedor[] {
  const acc = new Map<string, VentaVendedor>()
  orders.filter(isSale).forEach((o) => {
    const { clave, nombre } = nombreVendedorDe(o, vendedores)
    const r = acc.get(clave) ?? { clave, nombre, orders: 0, revenue: 0 }
    r.orders += 1; r.revenue += o.total ?? 0; acc.set(clave, r)
  })
  return [...acc.values()].sort((a, b) => (a.clave === SIN_VENDEDOR ? 1 : b.clave === SIN_VENDEDOR ? -1 : b.revenue - a.revenue))
}
