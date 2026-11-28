// CORRECCIÓN DE ATRIBUCIÓN (28 nov 2026): una venta que salió sin vendedor se atribuye por la corrección de Dirección;
// nunca reemplaza a un vendedor que el pedido sí traía.
import { describe, it, expect, afterEach } from 'vitest'
import { fijarCorrecciones } from './atribucion'
import { vendedorDe } from '../comisiones'

const V = [{ id: 'toño', email: 'antonio@x.mx', name: 'Antonio' }, { id: 'ale', email: 'ale@x.mx', name: 'Alejandra' }]
afterEach(() => fijarCorrecciones([]))

describe('corrección de atribución', () => {
  it('el pedido sin vendedor pasa a ser del vendedor corregido', () => {
    const o = { id: 'S410770', shipping_meta: { seller_origen: 'no_resoluble', placed_by_id: 'claudia' } } as never
    expect(vendedorDe(o, V)).toBeNull()
    fijarCorrecciones([{ order_id: 'S410770', seller_profile_id: 'toño', email: 'antonio@x.mx', motivo: 'cliente de Antonio' }])
    expect(vendedorDe(o, V)).toBe('antonio@x.mx')
  })
  it('nunca reemplaza a un vendedor que el pedido ya traía', () => {
    fijarCorrecciones([{ order_id: 'P1', seller_profile_id: 'toño', email: 'antonio@x.mx', motivo: 'x' }])
    expect(vendedorDe({ id: 'P1', shipping_meta: { seller_profile_id: 'ale', seller: 'ale@x.mx' } } as never, V)).toBe('ale@x.mx')
  })
})
