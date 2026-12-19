// @vitest-environment jsdom
// FACTURA EN OTRA MONEDA (18 dic 2026, Claudia): factura en euros que se paga en pesos.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react'
const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ hasSupabase: true, supabase: { rpc: (fn: string, a: unknown) => h.rpc(fn, a), from: () => ({ select: () => ({ in: async () => ({ data: [{ id: 'c9', proveedor: 'Laboratorio Europa', factura_folio: '77', subtotal: 1000, total: 1000, moneda: 'MXN' }], error: null }) }) }) } }))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'billing', user: { name: 'X' } }), useRoleOpcional: () => ({ role: 'billing', screen: 'compras', capabilities: [] }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'Suero', price: 900, unit: null }] }) }))
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: [] }) }))
vi.mock('../../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'b1', bank_name: 'Banco', clabe: null, account_number: '1234', active: true, is_default: true }], tarjetas: [] }) }))
vi.mock('../../data/hooks/useCompras', () => ({ useCompras: () => ({ data: [{ id: 'r1', compra_id: 'c9', product_id: 'p1', product_name: 'Suero', qty: 10, unit_cost: 2000, kind: 'compra', supplier: 'Laboratorio Europa', status: 'recibida', paid: false, created_at: '2026-12-08T10:00:00Z', received_qty: 10 }], createReplenishment: vi.fn(), reloadCompras: vi.fn() }) }))
vi.mock('../../app/GuiaInventario', () => ({ GuiaInventario: () => null }))
vi.mock('../../data/store/nivelesStockStore', () => ({ useNivelesStock: () => ({}), guardarNivel: vi.fn() }))
import { Reabastecimiento } from './Reabastecimiento'
import { pagoDe } from './FacturasProveedor'
beforeEach(() => { cleanup(); h.rpc.mockReset(); h.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'compra_registrar_pago_factura' ? { monto: 20500.5 } : [], error: null })) })

describe('pagar en pesos una factura en euros', () => {
  it('al elegir Euros propone el costo en pesos, dice el tipo de cambio y manda la moneda', async () => {
    render(<Reabastecimiento />)
    await waitFor(() => expect(screen.getAllByTestId('btn-pagado')[0]).toBeTruthy())
    await new Promise((r) => setTimeout(r, 0))
    fireEvent.click(screen.getAllByTestId('btn-pagado')[0])
    const m = screen.getByTestId('pago-modal')
    const monto = within(m).getByTestId('pago-monto-factura') as HTMLInputElement
    expect(monto.value).toBe('1000.00')
    fireEvent.click(within(m).getByTestId('pago-moneda-EUR'))
    expect(monto.value).toBe('20000.00')
    expect(within(m).getByTestId('pago-extranjera')).toHaveTextContent('€1,000.00 euros')
    fireEvent.change(monto, { target: { value: '20500.50' } })
    expect(within(m).getByTestId('pago-tipo-cambio')).toHaveTextContent('$20.5005 por euro')
    fireEvent.click(within(m).getByTestId('pago-forma-transferencia'))
    fireEvent.change(within(m).getByTestId('pago-referencia'), { target: { value: 'SPEI 1' } })
    fireEvent.click(within(m).getByTestId('pago-guardar'))
    await waitFor(() => expect(h.rpc.mock.calls.find((c) => c[0] === 'compra_registrar_pago_factura')?.[1]).toMatchObject({ p_compra: 'c9', p_monto: 20500.5, p_moneda: 'EUR' }))
  })
  it('una factura en euros pagada en pesos sale «Pagada», no con diferencia', () => {
    expect(pagoDe({ total: 1000, total_mxn: 20500.5, pagado: 20500.5 }).t).toBe('Pagada')
    expect(pagoDe({ total: 1000, total_mxn: 20000, pagado: 0 }).t).toBe('Por pagar')
  })
})
