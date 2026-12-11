import { describe, it, expect } from 'vitest'
import { cambiosPorRecibir, type CambioRegistrado } from './cambios'

const c = (id: string, order_id: string, qty: number, regreso: CambioRegistrado['regreso_paga'] = 'cliente'): CambioRegistrado =>
  ({ id, order_id, items: [{ producto: 'Dysport 500 UI', qty }], regreso_paga: regreso, created_at: '2026-12-11T10:00:00Z', motivo: 'llegó tarde' })

describe('cambiosPorRecibir (11 dic · Alberto)', () => {
  it('pendiente mientras no se recibe lo que regresa', () => {
    expect(cambiosPorRecibir([c('a', 'o1', 4)], []).map((x) => x.id)).toEqual(['a'])
  })
  it('sale de la lista cuando la devolución alcanza las piezas', () => {
    const dev = [{ order_id: 'o1', origin: 'devolucion', lines: [{ qty: 3 }, { qty: 1 }] }]
    expect(cambiosPorRecibir([c('a', 'o1', 4)], dev)).toEqual([])
  })
  it('ignora cancelaciones y cambios sin regreso', () => {
    const dev = [{ order_id: 'o1', origin: 'cancelacion', lines: [{ qty: 4 }] }]
    expect(cambiosPorRecibir([c('a', 'o1', 4), c('b', 'o2', 1, 'sin_regreso')], dev).map((x) => x.id)).toEqual(['a'])
  })
})
