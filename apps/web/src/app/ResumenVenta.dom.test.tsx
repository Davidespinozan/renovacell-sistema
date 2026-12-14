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
  it('un pedido repartido en 2 paquetes muestra cada domicilio y lo que lleva (Alejandra, 14 dic)', () => {
    const ent = { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 0, flete_regla: 0, local: false, salida: '2026-12-14', antes_de_corte: true, llega_desde: '2026-12-15', llega_hasta: '2026-12-15', extras_flete: 600,
      extras: [{ paquete: 1, flete: 600, paqueteria: 'dhl', contacto: null, address: { line1: 'Norte 164 500', colonia: 'Pensador Mexicano', cp: '15510', city: 'Venustiano Carranza', state: 'Ciudad de México', phone: '5585374904' },
        lineas: [{ product_id: 'b', qty: 10, nombre: 'Botox 100 UI' }, { product_id: 't', qty: 30, nombre: 'TOXINA BOTULINICA TIPO A' }] }] }
    render(<ResumenVenta o={base({ items: [{ id: 'i1', product_id: 't', qty: 30, unit_price: 1350 }, { id: 'i2', product_id: 'b', qty: 20, unit_price: 3500 }] as never,
      shipping_meta: { customer: { name: 'Beatriz' }, address: { line1: 'Calle Adolfo de la Huerta 245', cp: '32310', city: 'Juárez', state: 'Chihuahua' }, entrega: ent } as never })} />)
    expect(screen.getByTestId('resumen-paquetes').textContent).toContain('Va en 2 paquetes')
    const p1 = screen.getByTestId('resumen-paquete-1').textContent ?? '', p2 = screen.getByTestId('resumen-paquete-2').textContent ?? ''
    expect(p1).toContain('Juárez'); expect(p1).toContain('10 × '); expect(p1).not.toContain('30 × ')
    expect(p2).toContain('Norte 164 500'); expect(p2).toContain('Paquetería · DHL'); expect(p2).toContain('30 × TOXINA'); expect(p2).toContain('10 × Botox')
  })
})
