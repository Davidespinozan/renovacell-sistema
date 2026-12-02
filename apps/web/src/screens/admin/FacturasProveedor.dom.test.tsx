// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FacturasProveedor, pagoDe, type FacturaProveedor } from './FacturasProveedor'

const f = (over: Partial<FacturaProveedor>): FacturaProveedor => ({
  id: 'a', proveedor: 'ARAMIX COMERCIALIZADORA', rfc: 'ACO150813FA4', folio: '5972', uuid: null, fecha: '2026-11-27',
  subtotal: 100, total: 116, origen: 'pdf', archivo: 'u/x.pdf', notas: null, creada: '2026-11-27T10:00:00Z', registro: 'Claudia',
  productos: [{ producto: 'Hidrolizado 8 ml', pedido: 10, llego: 10, estado: 'recibida' }], recepcion: 'recibida', pagado: 116, ...over,
})

describe('Facturas de proveedores (historial)', () => {
  it('pago: pagada, parcial o por pagar', () => {
    expect(pagoDe({ total: 116, pagado: 116 }).t).toBe('Pagada')
    expect(pagoDe({ total: 116, pagado: 50 }).t).toMatch(/Pagado/)
    expect(pagoDe({ total: 116, pagado: 0 }).t).toBe('Por pagar')
  })
  it('lista las facturas, busca por proveedor o producto y muestra el detalle', async () => {
    const cargar = vi.fn(async () => ({ data: [f({}), f({ id: 'b', proveedor: 'BODY FILLERS', folio: '1055', productos: [{ producto: 'Radiesse', pedido: 4, llego: 0, estado: 'pendiente' }], recepcion: 'por_recibir', pagado: 0 })], error: null }))
    const abrir = vi.fn(async () => null)
    render(<FacturasProveedor cargar={cargar} abrir={abrir} />)
    await waitFor(() => expect(screen.getAllByTestId('factura-proveedor-fila')).toHaveLength(2))
    expect(screen.getByText('Por recibir')).toBeTruthy()
    fireEvent.change(screen.getByTestId('facturas-proveedor-buscar'), { target: { value: 'radiesse' } })
    expect(screen.getAllByTestId('factura-proveedor-fila')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('factura-proveedor-fila'))
    expect(screen.getByTestId('factura-proveedor-detalle').textContent).toMatch(/llegaron 0 de 4/)
    fireEvent.click(screen.getByTestId('factura-proveedor-ver'))
    await waitFor(() => expect(abrir).toHaveBeenCalledWith('u/x.pdf'))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})
