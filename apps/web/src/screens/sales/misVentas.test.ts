// MIS VENTAS · la lista debe sumar EXACTAMENTE lo que muestran las cifras de Inicio (misma regla que CifrasVendedor).
import { describe, expect, it } from 'vitest'
import { acreditadaA, buscarVentas, esMiVenta, filtrarVentas, separarVentas } from './MisVentas'
import type { OrderWithItems } from '../../data/hooks/useOrders'

const p = (id: string, created_at: string, status: string, payment_status: string, total: number) =>
  ({ id, created_at, status, payment_status, total, items: [] }) as unknown as OrderWithItems

const pedidos = [
  p('a', '2026-11-23T17:31:00Z', 'pending_payment', 'pending', 55000),
  p('b', '2026-11-23T17:39:00Z', 'pending_payment', 'pending', 3600),
  p('c', '2026-11-23T17:14:00Z', 'cancelled', 'pending', 16200),   // cancelado: nunca cuenta
  p('d', '2026-11-10T18:00:00Z', 'delivered', 'paid', 9000),
  p('e', '2026-10-20T18:00:00Z', 'pending_payment', 'pending', 1000),   // octubre, por cobrar
  p('f', '2026-11-05T18:00:00Z', 'draft', 'pending', 500),   // borrador: nunca cuenta
]
const suma = (l: OrderWithItems[]) => l.reduce((s, o) => s + Number(o.total), 0)

describe('filtrarVentas', () => {
  it('este mes: vivos del mes del negocio (pagados y por cobrar)', () => {
    const l = filtrarVentas(pedidos, 'mes', '2026-11')
    expect(l.map((o) => o.id).sort()).toEqual(['a', 'b', 'd'])
    expect(suma(l)).toBe(67600)
  })
  it('por cobrar: vivos sin pagar de cualquier mes', () => {
    const l = filtrarVentas(pedidos, 'cobrar', '2026-11')
    expect(l.map((o) => o.id).sort()).toEqual(['a', 'b', 'e'])
    expect(suma(l)).toBe(59600)
  })
  it('todos: sin cancelados ni borradores', () => {
    expect(filtrarVentas(pedidos, 'todos', '2026-11').map((o) => o.id).sort()).toEqual(['a', 'b', 'd', 'e'])
  })
})

describe('buscarVentas', () => {
  const lista = [
    { id: 'a', external_ref: 'S700101', doctor_id: null, shipping_meta: { customer: { name: 'ROCÍO UGALDE PEDROZA' } } },
    { id: 'b', external_ref: 'S700102', doctor_id: null, shipping_meta: { customer: { name: 'Jorge Beltrán' } } },
  ] as never[]
  const ids = (t: string) => buscarVentas(lista, t).map((o: { id: string }) => o.id)
  it('encuentra por cliente sin importar acentos ni mayúsculas', () => {
    expect(ids('rocio')).toEqual(['a'])
    expect(ids('BELTRAN')).toEqual(['b'])
  })
  it('encuentra por folio, completo o por un pedazo', () => {
    expect(ids('S700102')).toEqual(['b'])
    expect(ids('7001')).toEqual(['a', 'b'])
  })
  it('sin texto devuelve todo; sin coincidencias, nada', () => {
    expect(ids('  ')).toEqual(['a', 'b'])
    expect(ids('zzz')).toEqual([])
  })
})

// SOLO LO SUYO (3 dic 2026, caso Elfego): Mis ventas del vendedor = lo ACREDITADO a él (vendedorDe), no lo que capturó.
describe('separarVentas', () => {
  const o = (id: string, meta: Record<string, unknown>) => ({ id, shipping_meta: meta, items: [] }) as unknown as OrderWithItems
  const pedidos = [
    o('mia-id', { seller_profile_id: 'id-ale', seller: 'viejo@x.mx', placed_by_id: 'id-ale' }),   // por id gana aunque el correo sea viejo
    o('mia-correo', { seller: 'ALE@x.mx' }),                                                     // pedido anterior a CX-0c: por correo
    o('capturada', { seller_profile_id: 'id-beto', seller: 'beto@x.mx', placed_by_id: 'id-ale' }), // la capturó Ale, es de Roberto
    o('capturada-sin', { seller_origen: 'no_resoluble', placed_by_id: 'id-ale' }),                 // la capturó Ale, sin vendedor
    o('ajena', { seller_profile_id: 'id-beto', seller: 'beto@x.mx', placed_by_id: 'id-beto' }),    // ni suya ni capturada
  ]
  it('acreditadas a mí arriba; capturadas para otro aparte; lo demás no se lista', () => {
    const r = separarVentas(pedidos, { id: 'id-ale', email: 'ale@x.mx' })
    expect(r.mias.map((x) => x.id)).toEqual(['mia-id', 'mia-correo'])
    expect(r.capturadas.map((x) => x.id)).toEqual(['capturada', 'capturada-sin'])
    expect(esMiVenta(pedidos[2], { id: 'id-ale', email: 'ale@x.mx' })).toBe(false)
    expect(acreditadaA(pedidos[2])).toBe('beto@x.mx')
    expect(acreditadaA(pedidos[3])).toBe('sin vendedor')
  })
  it('sin id de sesión solo cuenta el correo y no hay capturadas', () => {
    const r = separarVentas(pedidos, { id: null, email: 'ale@x.mx' })
    expect(r.mias.map((x) => x.id)).toEqual(['mia-correo'])
    expect(r.capturadas).toEqual([])
  })
})
