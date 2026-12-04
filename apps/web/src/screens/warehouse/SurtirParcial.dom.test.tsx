// @vitest-environment jsdom
// ENTREGAS PARCIALES (4 dic 2026): en «Preparar», si no alcanza, se ofrece «Preparar lo que hay» con confirmación.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const LOTES = [{ id: 'l1', product_id: 'A', quantity: 20, lot_code: 'L1', expiry_date: '2030-01-01' }]
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: LOTES }) }))
vi.mock('../../data/hooks/useOpId', () => ({ useOpId: () => ({ opId: 'op-1', renew: () => {} }) }))
const surtirParcial = vi.fn(async () => ({ ok: true, complementoFolio: 'S100-2', faltan: 30 }))
vi.mock('../../data/ops/surtir', async (orig) => ({ ...(await orig<typeof import('../../data/ops/surtir')>()), surtirParcial: (...a: unknown[]) => surtirParcial(...(a as [])), mapaEnCustodia: () => ({}) }))
import { SurtirModal } from './Surtido'

const pedido = { id: 'o1', external_ref: 'S100', status: 'paid', payment_status: 'paid', shipping_meta: {}, items: [{ id: 'i1', product_id: 'A', qty: 50, unit_price: 100 }] } as never
beforeEach(cleanup)

describe('Preparar lo que hay', () => {
  it('avisa cuánto sale y cuánto queda pendiente, pide confirmar y prepara', async () => {
    render(<SurtirModal order={pedido} productsById={{ A: { id: 'A', name: 'INNOTOX 100 UI' } as never }} onClose={() => {}} />)
    expect(screen.getByTestId('surtir-parcial-aviso').textContent).toMatch(/preparar lo que hay \(20 piezas\).*lo que falta \(30\).*S100-2.*sin costo/i)
    fireEvent.click(screen.getByTestId('surtir-parcial'))
    fireEvent.click(screen.getByTestId('surtir-parcial-confirmar'))
    await waitFor(() => expect(surtirParcial).toHaveBeenCalled())
    expect((await screen.findByTestId('surtir-parcial-hecho')).textContent).toMatch(/S100-2.*Esperando mercancía.*sin costo/)
  })
})
