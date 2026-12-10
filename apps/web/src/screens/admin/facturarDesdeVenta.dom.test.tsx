// @vitest-environment jsdom
// FACTURAR DESDE LA VENTA (10 dic 2026): el botón de la venta abre la misma ventana de factura de Facturación.
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { mkOrder, mkItem } from '../../test/factories'

vi.mock('./Facturacion', () => ({ BillDetail: ({ order, onClose }: { order: { external_ref: string }; onClose: () => void }) => <div data-testid="bill">{order.external_ref}<button onClick={onClose}>cerrar</button></div> }))
afterEach(cleanup)

describe('Facturar desde la venta', () => {
  it('abre la ventana de factura del pedido y se cierra', async () => {
    const { BotonFacturar } = await import('./FacturarDesdeVenta')
    render(<BotonFacturar order={mkOrder({ external_ref: 'S777', payment_status: 'paid', items: [mkItem()] })} />)
    fireEvent.click(screen.getByTestId('venta-facturar'))
    expect(screen.getByTestId('bill')).toHaveTextContent('S777')
    fireEvent.click(screen.getByText('cerrar'))
    expect(screen.queryByTestId('bill')).toBeNull()
  })
  it('no aparece en pedidos cancelados', async () => {
    const { BotonFacturar } = await import('./FacturarDesdeVenta')
    render(<BotonFacturar order={mkOrder({ status: 'cancelled', items: [mkItem()] })} />)
    expect(screen.queryByTestId('venta-facturar')).toBeNull()
  })
})
