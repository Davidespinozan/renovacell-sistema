// @vitest-environment jsdom
// PANEL DE VENTAS (28 nov 2026): lo vendido (solo lo suyo, sin «por pagar» ni envío), su comisión con SU tasa, por
// cobrar y meta. Reglas del dueño: Alejandra 1.5 %.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'

vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ user: { name: 'Alejandra', email: 'ale@x.mx' }, capabilities: [] }) }))
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: [
  { id: 'a', status: 'paid', payment_status: 'paid', created_at: new Date().toISOString(), total: 101000, shipping_meta: { seller: 'ale@x.mx' }, items: [{ product_id: 'p', qty: 2, unit_price: 50000 }] },
  { id: 'b', status: 'pending_payment', payment_status: 'pending', created_at: new Date().toISOString(), total: 7000, shipping_meta: { seller: 'ale@x.mx' }, items: [{ product_id: 'p', qty: 1, unit_price: 7000 }] },
  { id: 'c', status: 'paid', created_at: new Date().toISOString(), total: 300000, shipping_meta: { seller: 'otro@x.mx' }, items: [{ product_id: 'p', qty: 1, unit_price: 300000 }] },
] }) }))
vi.mock('../../data/hooks/useMoney', () => ({ useOrderMoney: () => ({ byOrder: { a: { saldo: 0 }, b: { saldo: 7000 } } }) }))
import { PanelVentas } from './PanelVentas'
beforeEach(cleanup)

describe('<PanelVentas>', () => {
  it('lo suyo del mes, su comisión con su tasa, por cobrar y meta', async () => {
    render(<PanelVentas onVer={() => {}} leer={async () => ({ email: 'ale@x.mx', tasa: 0.015, meta: 200000, tasa_jefe: null })} />)
    expect(screen.getByTestId('cifra-vendido')).toHaveTextContent('$108,000')   // total de sus pedidos (con envío, igual que Inicio), incluido el «por pagar»; sin lo de otro
    await waitFor(() => expect(screen.getByTestId('pv-comision')).toHaveTextContent('$1,500.00'))
    expect(screen.getByTestId('pv-comision')).toHaveTextContent('1.5 % de lo cobrado de tus ventas')   // la comisión: solo lo pagado ($100,000)
    expect(screen.getByTestId('cifra-por-cobrar')).toHaveTextContent('$7,000')
    expect(screen.getByTestId('pv-meta')).toHaveTextContent('54 % · te faltan $92,000')
  })
  it('sin tasa definida lo dice; con 0 % dice que no genera comisión', async () => {
    const { unmount } = render(<PanelVentas onVer={() => {}} leer={async () => ({ email: 'ale@x.mx', tasa: null, meta: null, tasa_jefe: null })} />)
    await waitFor(() => expect(screen.getByTestId('pv-comision')).toHaveTextContent('Dirección aún no define tu %'))
    unmount()
    render(<PanelVentas onVer={() => {}} leer={async () => ({ email: 'ale@x.mx', tasa: 0, meta: null, tasa_jefe: null })} />)
    await waitFor(() => expect(screen.getByTestId('pv-comision')).toHaveTextContent('no generas comisión'))
  })
})
