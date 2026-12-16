import { describe, it, expect } from 'vitest'
import { restarApartados } from './apartados'

// APARTADO (16 dic 2026, Toño): la segunda venta de lo mismo ya no ve disponible lo que la primera apartó.
describe('Disponible = existencia − apartado', () => {
  const ex = { A: { qty: 5, tracked: true, status: 'low' as const }, B: { qty: 30, tracked: true, status: 'ok' as const } }
  it('resta lo vendido que aún no sale de Almacén y nunca queda negativo', () => {
    const m = restarApartados(ex, { A: { product_id: 'A', apartado: 5, existencia: 5, disponible: 0 }, B: { product_id: 'B', apartado: 3, existencia: 30, disponible: 27 } })
    expect(m.A).toMatchObject({ qty: 0, status: 'out' })
    expect(m.B).toMatchObject({ qty: 27, status: 'ok' })
  })
  it('sin apartados no cambia nada', () => expect(restarApartados(ex, {})).toBe(ex))
})
