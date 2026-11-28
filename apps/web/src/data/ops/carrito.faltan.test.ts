// SOBRE PEDIDO EN EL CARRITO (28 nov 2026): el renglón dice cuántas piezas llegan después.
import { describe, it, expect } from 'vitest'
import { avisoFaltan } from './carrito'
describe('avisoFaltan', () => {
  it('nada que avisar si todo está en almacén', () => { expect(avisoFaltan({ cantidad: 2, faltan: 0, hay: 7 })).toBeNull(); expect(avisoFaltan({ cantidad: 2 })).toBeNull() })
  it('parcial: hay 3, faltan 7', () => { expect(avisoFaltan({ cantidad: 10, faltan: 7, hay: 3 })).toBe('Hay 3 · 7 llegan después (sobre pedido)') })
  it('nada en almacén', () => { expect(avisoFaltan({ cantidad: 1, faltan: 1, hay: 0 })).toMatch(/^Llega después/) })
})
