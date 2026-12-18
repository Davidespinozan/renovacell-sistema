// @vitest-environment jsdom
// 18 dic 2026 (Toño: «me sigue apareciendo el inventario sin descontar lo que ya se vendió; a Alejandra y Roberto sí les
// sale»): en Inventario > Existencias el número grande es lo disponible, igual que en Herramientas de Ventas.
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: [
  { id: 'l1', product_id: 'p1', lot_code: 'A1', quantity: 100, expiry_date: '2028-06-30' },
  { id: 'l2', product_id: 'p1', lot_code: 'A2', quantity: 24, expiry_date: '2028-09-30' },
] }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'Producto de prueba', line: 'prof', price: 1000, active: true }] }) }))
vi.mock('../../data/ops/apartados', () => ({ useApartados: () => ({ p1: { product_id: 'p1', apartado: 42, existencia: 124, disponible: 82 } }) }))
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: 'admin' }), useRole: () => ({ role: 'admin', user: { id: 'u1', name: 'Prueba' } }) }))
import { Existencias } from './Existencias'

describe('Existencias descuenta lo vendido que aún no sale', () => {
  it('124 en almacén con 42 vendidas → 82 disponibles', () => {
    render(<Existencias />)
    expect(screen.getByTestId('inv-disponibles').textContent).toBe('82 pzas disponibles')
    expect(screen.getByTestId('inv-apartadas').textContent).toBe('42 ya vendidas, por salir')
    expect(screen.getByText('124 en almacén')).toBeTruthy()
    expect(screen.getByTestId('inv-kpi-todos').textContent).toContain('82 pzas para vender')
  })
})
