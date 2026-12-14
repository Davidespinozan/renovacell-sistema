// GUÍA DEL CLIENTE (14 dic 2026, Roberto): un envío extra con la guía del cliente no se cobra y viaja marcado al servidor.
import { describe, it, expect } from 'vitest'
import { costoDeExtras, extrasParaServidor } from './enviosExtra'

const dir = { line1: 'Norte 164', cp: '15510' }
describe('envío extra con guía del cliente', () => {
  it('solo se cobran los que no traen guía del cliente', () => {
    expect(costoDeExtras([{ address: dir, lineas: { a: 1 } }, { address: dir, lineas: { a: 1 }, guia_cliente: true }], 600)).toBe(600)
    expect(costoDeExtras([{ address: dir, lineas: { a: 1 }, guia_cliente: true }], 600)).toBe(0)
  })
  it('la marca viaja al servidor', () => {
    const [x, y] = extrasParaServidor([{ address: dir, lineas: { a: 2 }, paqueteria: 'dhl', guia_cliente: true }, { address: dir, lineas: { a: 1 }, paqueteria: 'dhl' }])
    expect(x.guia_cliente).toBe(true); expect(y.guia_cliente).toBeUndefined()
  })
})
