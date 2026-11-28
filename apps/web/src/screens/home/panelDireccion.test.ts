// PANEL DE DIRECCIÓN (28 nov 2026): las cifras salen con las MISMAS cuentas que el Tablero (salesSummary/isSale), el
// libro de dinero (cobrado_neto, saldo) y Metas y comisiones (ventasPorVendedor).
import { describe, it, expect } from 'vitest'
import { cifrasDireccion } from './PanelDireccion'
import { salesSummary } from '../../data/metrics'

const o = (id: string, dia: string, total: number, status = 'paid', seller?: string) => ({ id, created_at: `${dia}T18:00:00Z`, total, status, items: [], shipping_meta: seller ? { seller } : {} }) as never

describe('cifrasDireccion', () => {
  const pedidos = [
    o('a', '2026-11-25', 1000, 'paid', 'roberto@x.mx'), o('b', '2026-11-27', 500, 'shipped', 'ale@x.mx'),
    o('c', '2026-11-28', 300, 'pending_payment', 'ale@x.mx'),   // por pagar: no cuenta como vendido (igual que el Tablero)
    o('d', '2026-11-26', 9999, 'cancelled'),
    o('e', '2026-10-20', 800, 'delivered'), o('f', '2026-10-29', 700, 'delivered'),   // octubre: solo f queda después del corte 28
  ]
  const dinero = { a: { cobrado_neto: 1000, saldo: 0 }, b: { cobrado_neto: 0, saldo: 500 }, c: { cobrado_neto: 0, saldo: 300 } }
  const equipo = [{ id: '1', email: 'roberto@x.mx', name: 'Roberto Ibarra' }, { id: '2', email: 'ale@x.mx', name: 'Alejandra Cázarez' }]
  const c = cifrasDireccion(pedidos, dinero, equipo, '2026-11-28')

  it('vendido del mes = lo mismo que el Tablero para esos pedidos', () => {
    expect(c.vendido).toBe(salesSummary(pedidos.slice(0, 4)).revenue)
    expect(c.vendido).toBe(1500); expect(c.pedidos).toBe(2); expect(c.mes).toBe('noviembre')
  })
  it('compara contra el MISMO corte del mes pasado (1 al 28 de octubre)', () => {
    expect(c.vendidoPrevio).toBe(800)
  })
  it('cobrado del libro de dinero; por cobrar = saldos de pedidos vivos', () => {
    expect(c.cobrado).toBe(1000)
    expect(c.porCobrar).toBe(800); expect(c.pedidosPorCobrar).toBe(2)
  })
  it('ventas de los últimos 7 días terminando hoy', () => {
    expect(c.dias).toHaveLength(7)
    expect(c.dias[6]).toMatchObject({ dia: '2026-11-28', hoy: true, total: 0 })
    expect(c.dias.find((x) => x.dia === '2026-11-25')?.total).toBe(1000)
  })
  it('quién vendió, con la atribución de Metas y comisiones', () => {
    expect(c.vendedores.map((v) => [v.nombre, v.revenue])).toEqual([['Roberto Ibarra', 1000], ['Alejandra Cázarez', 500]])
  })
})
