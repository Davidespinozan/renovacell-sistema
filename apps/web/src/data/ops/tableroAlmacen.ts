// TABLERO DE ALMACÉN (18 dic 2026, Alberto: «el dashboard principal debe mostrar información importante: cuántos paquetes
// van, qué está pendiente, cuántos pedidos han salido, los costos de los envíos, qué paqueterías se usan más, cuántos
// paquetes por paquetería, qué está bajo en el inventario»). La fila de trabajo vive en Pedidos → Hoy; aquí solo números.
// Todo es cálculo puro sobre lo que ya trae la app (pedidos, envíos, lotes), para poder probarlo sin pantalla.
import type { Shipment, Lot } from '../types'
import type { OrderWithItems } from '../store/ordersStore'
import { diaNegocio, sumarDias, diasEntre } from '../periodo'
import { grupoPaqueteria, medioDe } from './seguimientoVista'
import { grupoDelDia, entregaDelPedido } from './entrega'
import { stockByProduct, nivelDe, type NivelesStock } from './stock'

export interface Rango { desde: string; hasta: string }
const dentro = (dia: string, r: Rango) => dia >= r.desde && dia <= r.hasta

/** Cuándo salió un paquete (el día del negocio): cuando se le dio salida; si no quedó anotado, cuando se hizo la guía. */
export const diaDeSalida = (s: Pick<Shipment, 'dispatched_at' | 'created_at'>): string => diaNegocio(s.dispatched_at ?? s.created_at)
/** ¿Ya salió del almacén? (con guía en camino, con el chofer, entregado o con incidencia; no lo cancelado ni lo que espera salida). */
export const yaSalio = (s: Pick<Shipment, 'status'>): boolean => !!s.status && s.status !== 'cancelado' && s.status !== 'por_despachar'

export interface ResumenPaquetes {
  salieron: number
  entregados: number
  /** Días que tardan en llegar, en promedio (de la salida a la entrega), de lo entregado en el periodo. null = sin datos. */
  diasPromedio: number | null
  porMedio: { paqueteria: number; chofer: number }
  /** De la más usada a la menos; «Chofer propio» incluido para comparar. */
  porPaqueteria: Array<{ nombre: string; paquetes: number }>
}

export function resumenPaquetes(shipments: Shipment[], orders: OrderWithItems[], r: Rango): ResumenPaquetes {
  const porId = new Map(orders.map((o) => [o.id, o]))
  const salieron = shipments.filter((s) => yaSalio(s) && dentro(diaDeSalida(s), r))
  const entregados = shipments.filter((s) => s.status === 'delivered' && s.delivered_at && dentro(diaNegocio(s.delivered_at), r))
  const cuenta = new Map<string, number>()
  let chofer = 0
  for (const s of salieron) {
    const o = porId.get(s.order_id)
    const nombre = o ? grupoPaqueteria(o, s, medioDe(o, s)) : s.driver_id ? 'Chofer propio' : (s.carrier ?? 'Otra paquetería')
    if (s.driver_id) chofer += 1
    cuenta.set(nombre, (cuenta.get(nombre) ?? 0) + 1)
  }
  const tiempos = entregados.map((s) => diasEntre(diaDeSalida(s), diaNegocio(s.delivered_at as string))).filter((d) => d >= 0)
  return {
    salieron: salieron.length,
    entregados: entregados.length,
    diasPromedio: tiempos.length ? Math.round((tiempos.reduce((a, b) => a + b, 0) / tiempos.length) * 10) / 10 : null,
    porMedio: { paqueteria: salieron.length - chofer, chofer },
    porPaqueteria: [...cuenta.entries()].map(([nombre, paquetes]) => ({ nombre, paquetes }))
      .sort((a, b) => b.paquetes - a.paquetes || a.nombre.localeCompare(b.nombre, 'es')),
  }
}

export interface ProductoBajo { id: string; nombre: string; existencia: number; minimo: number }
/** Lo que está en su mínimo o por debajo, de lo más urgente (proporción existencia/mínimo) a lo menos. */
export function bajosEnInventario(products: Array<{ id: string; name: string; price?: number | null; active?: boolean | null }>, lots: Lot[], niveles: NivelesStock | null): ProductoBajo[] {
  const stock = stockByProduct(lots)
  return products
    .filter((p) => p.active !== false && (stock[p.id] || p.price != null))
    .map((p) => ({ id: p.id, nombre: p.name, existencia: stock[p.id]?.qty ?? 0, minimo: nivelDe(niveles, p.id).minimo }))
    .filter((x) => x.existencia <= x.minimo)
    .sort((a, b) => a.existencia / Math.max(1, a.minimo) - b.existencia / Math.max(1, b.minimo) || a.nombre.localeCompare(b.nombre, 'es'))
}

/** Lotes con existencia que caducan en `dias` o menos (o ya caducaron). */
export function porCaducar(lots: Lot[], hoy: string, dias = 60): number {
  const limite = sumarDias(hoy, dias)
  return lots.filter((l) => l.quantity > 0 && l.expiry_date && l.expiry_date <= limite).length
}

export interface DiaDeSalida { clave: string; titulo: string; pedidos: number; atrasado: boolean }
/** Lo pendiente de salir, por día: Atrasados, Hoy, Mañana, … y Sin fecha al final. */
export function proximasSalidas(pendientes: OrderWithItems[], hoy: string, corte?: string): DiaDeSalida[] {
  const m = new Map<string, DiaDeSalida>()
  const fmt = new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
  for (const o of pendientes) {
    const g = grupoDelDia(entregaDelPedido(o.shipping_meta), hoy, corte)
    const dia = g.cuando === 'atrasado' ? '0' : g.cuando === 'sin' ? '9' : g.orden.slice(2, 12)
    const titulo = dia === '0' ? 'Atrasados' : dia === '9' ? 'Sin fecha' : dia === hoy ? 'Hoy' : dia === sumarDias(hoy, 1) ? 'Mañana'
      : fmt.format(new Date(`${dia}T12:00:00Z`)).replace(/\./g, '').replace(/^\w/, (c) => c.toUpperCase())
    const x = m.get(dia) ?? { clave: dia, titulo, pedidos: 0, atrasado: dia === '0' }
    x.pedidos += 1
    m.set(dia, x)
  }
  return [...m.values()].sort((a, b) => a.clave.localeCompare(b.clave))
}
