import { describe, it, expect } from 'vitest'
import { textoEnCamino, disponibilidad } from './enCamino'

describe('En camino para Ventas (15 dic 2026)', () => {
  it('dice cuántas vienen, cuántas ya se vendieron y cuántas quedan libres', () => {
    expect(textoEnCamino({ product_id: 'p', en_camino: 300, vendidas: 35, libres: 265, desde: '2026-12-14' })).toBe('Vienen en camino 300 · sin fecha de llegada · ya vendidas 35 · libres para vender 265')
    expect(textoEnCamino({ product_id: 'p', en_camino: 100, vendidas: 0, libres: 100, desde: null })).toBe('Vienen en camino 100 · sin fecha de llegada · libres para vender 100')
    expect(textoEnCamino({ product_id: 'p', en_camino: 0, vendidas: 5, libres: 0, desde: null })).toBe('No hay compra en camino · ya se vendieron 5 esperando mercancía')
    expect(textoEnCamino(undefined)).toBeNull()
  })
})

import { textoIncidente } from './seguimientoVenta'
describe('Incidente del chofer como texto (15 dic 2026, S432284 tumbaba la ventana)', () => {
  it('objeto → texto; texto → igual; nada → null', () => {
    expect(textoIncidente({ at: '2026-12-08T00:39:07Z', note: null, type: 'Cliente ausente', resolved: true, resolved_on_delivery: true })).toBe('Cliente ausente (resuelto al entregar)')
    expect(textoIncidente({ type: 'Dirección incorrecta', note: 'no hay número', resolved: false })).toBe('Dirección incorrecta · no hay número')
    expect(textoIncidente('Paquete dañado')).toBe('Paquete dañado')
    expect(textoIncidente(null)).toBeNull()
  })
})

describe('Disponibilidad antes de ofrecer (22 dic 2026, Roberto)', () => {
  const ec = { product_id: 'p', en_camino: 50, vendidas: 10, libres: 40, desde: null, llega: '2026-12-28', proveedor: 'Farmacon' }
  it('si hay, lo dice en verde', () => {
    expect(disponibilidad(12, ec)).toEqual({ texto: 'Hay 12 en almacén', tono: 'ok' })
  })
  it('si no hay pero viene, dice cuántas, cuándo llegan y de quién', () => {
    expect(disponibilidad(0, ec)).toEqual({ texto: 'Sin existencia · vienen 50 · llega aprox. 28 dic (Farmacon) · libres para vender 40', tono: 'aviso' })
    expect(disponibilidad(0, { ...ec, llega: null }).texto).toContain('sin fecha de llegada (Farmacon)')
    expect(disponibilidad(0, { ...ec, libres: 0 }).tono).toBe('malo')
  })
  it('si no hay ni viene, lo dice en rojo', () => {
    expect(disponibilidad(0, undefined)).toEqual({ texto: 'Sin existencia y no hay compra a proveedor en camino', tono: 'malo' })
  })
})
