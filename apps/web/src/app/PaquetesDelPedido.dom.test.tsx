// @vitest-environment jsdom
// PAQUETES DEL PEDIDO (14 dic 2026, Alejandra/Alberto): cada paquete con a nombre de quién, domicilio y piezas exactas.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
vi.mock('../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'b', name: 'Botox 100 UI', unit: null }, { id: 't', name: 'TOXINA BOTULINICA TIPO A', unit: null }] }) }))
import { PaquetesDelPedido } from './PaquetesDelPedido'

beforeEach(cleanup)
const pedido = (extras: unknown[]) => ({ id: 'o1', external_ref: 'S623124', status: 'paid', doctor_id: null, created_at: '2026-12-14T21:43:00Z',
  items: [{ id: 'i1', product_id: 't', qty: 30, unit_price: 1350 }, { id: 'i2', product_id: 'b', qty: 20, unit_price: 3500 }],
  shipping_meta: { customer: { name: 'BEATRIZ ANDREA LARRAZOLO ORTEGA' }, address: { line1: 'Calle Adolfo de la Huerta 245', colonia: 'Del Colegio', cp: '32310', city: 'Juárez', state: 'Chihuahua', phone: '656 395 8133', refs: 'Wendy Martínez' },
    entrega: { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 0, extras } } }) as never

describe('<PaquetesDelPedido>', () => {
  it('cada paquete dice a nombre de quién va, su domicilio y las piezas exactas', () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, paqueteria: 'dhl', contacto: 'Dra. Laura Pérez', address: { line1: 'Norte 164 500', colonia: 'Pensador Mexicano', cp: '15510', city: 'Venustiano Carranza', state: 'Ciudad de México', phone: '5585374904' },
      lineas: [{ product_id: 'b', qty: 10, nombre: 'Botox 100 UI' }, { product_id: 't', qty: 30, nombre: 'TOXINA' }] }])} />)
    expect(screen.getByTestId('paquetes-pedido')).toHaveTextContent('va en 2 paquetes')
    const p1 = screen.getByTestId('paquete-1').textContent ?? '', p2 = screen.getByTestId('paquete-2').textContent ?? ''
    expect(p1).toContain('Paquete 1 de 2'); expect(p1).toContain('Beatriz Andrea Larrazolo Ortega'); expect(p1).toContain('Juárez'); expect(p1).toContain('Wendy Martínez')
    expect(p1).toContain('10 Botox 100 UI'); expect(p1).not.toContain('TOXINA')
    expect(p2).toContain('Dra. Laura Pérez'); expect(p2).toContain('Norte 164 500'); expect(p2).toContain('5585374904'); expect(p2).toContain('30 TOXINA BOTULINICA TIPO A'); expect(p2).toContain('10 Botox 100 UI')
  })
  it('sin quién recibe, va a nombre del cliente; sin envíos extra no muestra nada', () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, contacto: null, address: { line1: 'Norte 164', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 5 }] }])} />)
    expect(screen.getByTestId('paquete-2')).toHaveTextContent('A nombre de Beatriz Andrea Larrazolo Ortega')
    cleanup()
    render(<PaquetesDelPedido o={pedido([])} />)
    expect(screen.queryByTestId('paquetes-pedido')).toBeNull()
  })
})
