// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FacturasProveedor, pagoDe, type FacturaProveedor } from './FacturasProveedor'

vi.mock('../../app/dialogos', () => ({ pedirTexto: vi.fn(async () => 'Pedimento'), avisar: vi.fn() }))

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
  it('8 dic · Claudia: varios documentos por compra (pedimento, aduana…) y se ven todos', async () => {
    const cargar = vi.fn(async () => ({ data: [f({ documentos: [{ path: 'u/aduana.pdf', nombre: 'Aduana' }] })], error: null }))
    const abrir = vi.fn(async () => null)
    const agregar = vi.fn(async () => ({ ok: true as const, documentos: [{ path: 'u/aduana.pdf', nombre: 'Aduana' }, { path: 'u/ped.pdf', nombre: 'Pedimento' }] }))
    render(<FacturasProveedor cargar={cargar} abrir={abrir} agregar={agregar} />)
    fireEvent.click(await screen.findByTestId('factura-proveedor-fila'))
    expect(screen.getAllByTestId('factura-proveedor-doc')).toHaveLength(1)
    const input = screen.getByTestId('factura-proveedor-agregar').querySelector('input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'ped.pdf', { type: 'application/pdf' })] } })
    await waitFor(() => expect(screen.getAllByTestId('factura-proveedor-doc')).toHaveLength(2))
    expect(agregar).toHaveBeenCalledWith('a', expect.any(File), 'Pedimento')
    fireEvent.click(screen.getAllByTestId('factura-proveedor-doc')[1])
    await waitFor(() => expect(abrir).toHaveBeenCalledWith('u/ped.pdf'))
  })
  it('14 dic · Claudia: compra sin factura → «Sin factura» y se sube después', async () => {
    const cargar = vi.fn(async () => ({ data: [f({ uuid: null, folio: null, archivo: null, origen: 'manual' })], error: null }))
    const adjuntar = vi.fn(async () => ({ ok: true as const, mensaje: 'Factura A1 guardada en la compra.' }))
    render(<FacturasProveedor cargar={cargar} abrir={vi.fn(async () => null)} adjuntar={adjuntar} />)
    expect(await screen.findByTestId('factura-proveedor-sin')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('factura-proveedor-fila'))
    const input = screen.getByTestId('factura-proveedor-subir').querySelector('input') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['<x/>'], 'fac.xml', { type: 'text/xml' })] } })
    await waitFor(() => expect(adjuntar).toHaveBeenCalledWith('a', expect.any(File)))
  })
})
