import { describe, it, expect } from 'vitest'
import { cambiosPorRecibir, piezasDelCambioPorLote, type CambioRegistrado } from './cambios'

const c = (id: string, order_id: string, qty: number, regreso: CambioRegistrado['regreso_paga'] = 'cliente'): CambioRegistrado =>
  ({ id, order_id, items: [{ product_id: 'p1', producto: 'Dysport 500 UI', qty }], regreso_paga: regreso, created_at: '2026-12-11T10:00:00Z', motivo: 'llegó tarde' })

describe('cambiosPorRecibir (11 dic · Alberto)', () => {
  it('pendiente mientras ninguna devolución está ligada al cambio', () => {
    expect(cambiosPorRecibir([c('a', 'o1', 4)], []).map((x) => x.id)).toEqual(['a'])
  })
  it('sale de la lista cuando se recibe ligada al cambio', () => {
    expect(cambiosPorRecibir([c('a', 'o1', 4), c('b', 'o1', 1)], ['a']).map((x) => x.id)).toEqual(['b'])
  })
  it('los cambios sin regreso no esperan nada', () => {
    expect(cambiosPorRecibir([c('b', 'o2', 1, 'sin_regreso')], [])).toEqual([])
  })
})

describe('piezasDelCambioPorLote', () => {
  it('reparte entre lotes del mismo producto sin pasar lo disponible', () => {
    const lotes = [{ lot_id: 'L1', product_id: 'p1', disponible: 2 }, { lot_id: 'L2', product_id: 'p1', disponible: 5 }, { lot_id: 'L3', product_id: 'p2', disponible: 9 }]
    expect(piezasDelCambioPorLote([{ product_id: 'p1', producto: 'x', qty: 3 }], lotes)).toEqual({ L1: 2, L2: 1 })
  })
})
