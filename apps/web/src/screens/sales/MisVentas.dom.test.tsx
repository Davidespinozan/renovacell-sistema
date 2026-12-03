// @vitest-environment jsdom
// MIS VENTAS · SOLO LO SUYO (3 dic 2026, caso Elfego: «está asignado a mí, pero le aparece a Roberto»). El vendedor ve en
// su lista lo ACREDITADO a él (misma regla que el Panel de Inicio y Comisiones); lo que capturó para otro va aparte y
// rotulado, sin sumar a su total. Dirección ve todo como antes.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'

const sesion = vi.hoisted(() => ({ actual: { role: 'pos', user: { name: 'Roberto', email: 'beto@x.mx' } } as { role: string; user: { name: string; email: string } } }))
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => sesion.actual, useRole: () => sesion.actual }))
vi.mock('../../lib/supabase', async (orig) => ({ ...(await orig<typeof import('../../lib/supabase')>()), currentUserId: () => 'id-' + sesion.actual.user.email.split('@')[0] }))
vi.mock('../../data/ops/seguimientoVenta', async (orig) => ({ ...(await orig<typeof import('../../data/ops/seguimientoVenta')>()), useSeguimiento: () => ({}) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [] }) }))
const hoy = new Date().toISOString()
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ loading: false, data: [
  { id: 'p1', external_ref: 'S1', created_at: hoy, status: 'paid', payment_status: 'paid', total: 1000, doctor_id: null, items: [],
    shipping_meta: { customer: { name: 'Cliente de Roberto' }, seller_profile_id: 'id-beto', seller: 'beto@x.mx', placed_by_id: 'id-beto' } },
  { id: 'p2', external_ref: 'S2', created_at: hoy, status: 'paid', payment_status: 'paid', total: 5000, doctor_id: null, items: [],
    shipping_meta: { customer: { name: 'Elfego' }, seller_profile_id: 'id-ale', seller: 'ale@x.mx', placed_by_id: 'id-beto' } },
  { id: 'p3', external_ref: 'S3', created_at: hoy, status: 'paid', payment_status: 'paid', total: 7000, doctor_id: null, items: [],
    shipping_meta: { customer: { name: 'Cliente de Ale' }, seller_profile_id: 'id-ale', seller: 'ale@x.mx', placed_by_id: 'id-ale' } },
] }) }))
import { MisVentas } from './MisVentas'
beforeEach(cleanup)

describe('<MisVentas>', () => {
  it('vendedor: arriba solo lo acreditado a él; lo que capturó para otro va aparte y rotulado', () => {
    sesion.actual = { role: 'pos', user: { name: 'Roberto', email: 'beto@x.mx' } }
    render(<MisVentas />)
    const filas = screen.getAllByTestId('mis-ventas-fila')
    expect(filas).toHaveLength(1)
    expect(filas[0]).toHaveTextContent('Cliente de Roberto')
    expect(screen.getByTestId('mis-ventas-total')).toHaveTextContent('1 pedido · $1,000')   // Elfego (de Ale) no suma
    const capt = screen.getByTestId('mis-ventas-capturadas')
    expect(capt).toHaveTextContent('Capturadas por ti para otro vendedor')
    const fc = within(capt).getAllByTestId('mis-ventas-fila-capturada')
    expect(fc).toHaveLength(1)
    expect(fc[0]).toHaveTextContent('Elfego')
    expect(within(capt).getByTestId('mis-ventas-acreditada')).toHaveTextContent('venta de ale@x.mx')
    expect(screen.queryByText('Cliente de Ale')).toBeNull()   // ni suya ni capturada por él
  })
  it('sin capturas para otro no aparece el grupo', () => {
    sesion.actual = { role: 'pos', user: { name: 'Alejandra', email: 'ale@x.mx' } }
    render(<MisVentas />)
    expect(screen.getAllByTestId('mis-ventas-fila')).toHaveLength(2)   // p2 (Elfego) y p3: acreditadas a Ale
    expect(screen.queryByTestId('mis-ventas-capturadas')).toBeNull()
  })
  it('Dirección ve todo, sin separar', () => {
    sesion.actual = { role: 'admin', user: { name: 'Toño', email: 'direccion@x.mx' } }
    render(<MisVentas />)
    expect(screen.getAllByTestId('mis-ventas-fila')).toHaveLength(3)
    expect(screen.queryByTestId('mis-ventas-capturadas')).toBeNull()
  })
})
