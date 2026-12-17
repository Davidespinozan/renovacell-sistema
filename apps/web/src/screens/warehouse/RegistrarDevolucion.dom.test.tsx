// @vitest-environment jsdom
// Registrar devolución desde la venta (16 dic 2026, Toño): solo Dirección y Almacén, solo pedidos que ya salieron.
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { BotonRegistrarDevolucion } from './Devoluciones'

afterEach(cleanup)
describe('BotonRegistrarDevolucion', () => {
  it('Dirección y Almacén lo ven en pedidos entregados o enviados', () => {
    render(<BotonRegistrarDevolucion order={{ status: 'delivered', external_ref: 'S000001' }} role="admin" />)
    expect(screen.getByTestId('registrar-devolucion-abrir')).toBeTruthy()
    cleanup(); render(<BotonRegistrarDevolucion order={{ status: 'shipped', external_ref: 'S000001' }} role="warehouse" />)
    expect(screen.getByTestId('registrar-devolucion-abrir')).toBeTruthy()
  })
  it('Ventas no, y tampoco pedidos que no han salido', () => {
    render(<BotonRegistrarDevolucion order={{ status: 'delivered', external_ref: 'S000001' }} role="pos" />)
    expect(screen.queryByTestId('registrar-devolucion-abrir')).toBeNull()
    cleanup(); render(<BotonRegistrarDevolucion order={{ status: 'paid', external_ref: 'S000001' }} role="admin" />)
    expect(screen.queryByTestId('registrar-devolucion-abrir')).toBeNull()
  })
})
