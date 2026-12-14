// @vitest-environment jsdom
// RESUMEN DE LA VENTA (7 dic 2026, Roberto: «revisar una venta y validar que puse correctamente todos los datos»).
import React from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ResumenVenta } from './ResumenVenta'
import type { OrderWithItems } from '../data/hooks/useOrders'

beforeEach(cleanup)
const base = (x: Partial<OrderWithItems>): OrderWithItems => ({
  id: 'o-res-1', external_ref: 'S1', status: 'pending_payment', payment_status: 'pending', payment_method: 'transferencia', total: 7400, shipping_cost: 0,
  created_at: '2026-12-05T18:00:00Z', invoice_requested: true, customer_id: null, doctor_id: null, items: [],
  shipping_meta: {
    customer: { name: 'SANDRA SANDOVAL ALFARO' },
    address: { line1: 'Av. Obregón 123', colonia: 'Centro', cp: '80000', city: 'Culiacán', state: 'Sinaloa', phone: '6671234567', refs: 'Portón negro' },
    entrega: { opcion: 'local', tipo: 'local', paqueteria: 'chofer', texto: 'Entrega local con chofer', flete: 0, flete_regla: 0, local: true, salida: '2026-12-08', antes_de_corte: true, llega_desde: '2026-12-08', llega_hasta: '2026-12-08', horario: { fecha: '2026-12-08', inicio: '10:30', fin: '11:00' } },
  },
  ...x,
} as unknown as OrderWithItems)

describe('Resumen de la venta', () => {
  it('muestra pago, entrega con horario, dirección, factura y total en un vistazo', () => {
    render(<ResumenVenta o={base({})} />)
    expect(screen.getByTestId('resumen-pago').textContent).toBe('Por cobrar')
    expect(screen.getByTestId('resumen-entrega').textContent).toContain('Entrega local con chofer')
    expect(screen.getByTestId('resumen-entrega').textContent).toContain('10:30')
    expect(screen.getByTestId('resumen-direccion').textContent).toContain('Av. Obregón 123')
    expect(screen.getByTestId('resumen-direccion').textContent).toContain('Portón negro')
    expect(screen.getByTestId('resumen-factura').textContent).toBe('Sí, la pidió')
    expect(screen.getByTestId('resumen-venta').textContent).toContain('$7,400')
  })
  it('avisa si falta la dirección de un envío y dice «Pagado» cuando ya se pagó', () => {
    render(<ResumenVenta o={base({ payment_status: 'paid', shipping_meta: { entrega: { opcion: 'dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'DHL', flete: 0, flete_regla: 0, local: false, salida: '2026-12-08', antes_de_corte: true, llega_desde: '2026-12-09', llega_hasta: '2026-12-10' } } as never })} />)
    expect(screen.getByTestId('resumen-pago').textContent).toBe('Pagado')
    expect(screen.getByTestId('resumen-entrega').textContent).toContain('Paquetería · DHL')
    expect(screen.getByTestId('resumen-direccion').textContent).toBe('Falta la dirección')
  })
})
