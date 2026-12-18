import { describe, it, expect } from 'vitest'
import { faltaEnDescuento, precioConDescuento, seAplicaAlCrear, totalConDescuento, descuentoDelPedido, textoDescuento } from './descuentos'

describe('DESCUENTOS (8 dic 2026, Toño)', () => {
  it('redondea por unidad como el servidor', () => {
    expect(precioConDescuento(1500, 10)).toBe(1350)
    expect(precioConDescuento(999.99, 5)).toBe(949.99)
    expect(totalConDescuento([{ precio: 1500, qty: 2 }, { precio: 333.33, qty: 3 }], 10)).toBe(2700 + 300 * 3)
  })
  it('empleado y cortesía se aplican siempre; el especial de Ventas espera a Dirección', () => {
    expect(seAplicaAlCrear({ tipo: 'empleado', pct: 10 }, 'pos')).toBe(true)
    expect(seAplicaAlCrear({ tipo: 'cortesia', pct: 10, cortesia_id: 'x' }, 'pos')).toBe(true)
    expect(seAplicaAlCrear({ tipo: 'especial', pct: 10, motivo: 'cliente nuevo' }, 'pos')).toBe(false)
    expect(seAplicaAlCrear({ tipo: 'especial', pct: 10, motivo: 'cliente nuevo' }, 'admin')).toBe(true)
    expect(seAplicaAlCrear(null, 'admin')).toBe(false)
  })
  it('el especial pide porcentaje y motivo', () => {
    expect(faltaEnDescuento({ tipo: 'especial', pct: 0, motivo: 'x' })).toMatch(/1 a 50/)
    expect(faltaEnDescuento({ tipo: 'especial', pct: 10, motivo: 'ok' })).toMatch(/por qué/)
    expect(faltaEnDescuento({ tipo: 'especial', pct: 10, motivo: 'cliente del laboratorio' })).toBeNull()
    expect(faltaEnDescuento(null)).toBeNull()
  })
  it('lee el descuento guardado en el pedido', () => {
    const d = descuentoDelPedido({ descuento: { tipo: 'especial', pct: 5, estado: 'pendiente', motivo: 'm' } })!
    expect(textoDescuento(d)).toMatch(/especial 5 %.*aprobación/)
    expect(descuentoDelPedido({})).toBeNull()
  })
  it('regalo: solo los productos marcados van en $0 y llega hasta 100 %', () => {
    expect(totalConDescuento([{ precio: 2900, qty: 1, id: 'a' }, { precio: 1700, qty: 2, id: 'b' }], 100, ['b'])).toBe(2900)
    expect(faltaEnDescuento({ tipo: 'especial', pct: 100, motivo: 'cortesía al doctor', productos: [] })).toMatch(/regalo/)
    expect(faltaEnDescuento({ tipo: 'especial', pct: 100, motivo: 'cortesía al doctor', productos: ['b'] })).toBeNull()
    expect(faltaEnDescuento({ tipo: 'especial', pct: 99, motivo: 'cortesía al doctor' })).toMatch(/1 a 50/)
    expect(textoDescuento({ tipo: 'especial', pct: 100, productos: ['b'], estado: 'aplicado' })).toBe('Regalo: 1 producto va sin costo')
  })
})
