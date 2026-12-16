// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FacturaDelPedido, estadoFacturaPedido, type FacturaPedidoInfo } from './FacturaDelPedido'

const base: FacturaPedidoInfo = { order_id: 'o1', venta: '2026-12-08T18:00:00Z', status: 'delivered', invoice_requested: false, fiscal_status: null, ultimo_fallido: false, timbrada: false, folio: null, doc_id: null, es_parte: false, en_global: false }

describe('Factura en cada pedido del portal', () => {
  it('estados', () => {
    expect(estadoFacturaPedido({ ...base, timbrada: true }, '2026-12-16')).toBe('lista')
    expect(estadoFacturaPedido({ ...base, fiscal_status: 'pendiente' }, '2026-12-16')).toBe('solicitada')
    expect(estadoFacturaPedido({ ...base, ultimo_fallido: true }, '2026-12-16')).toBe('con_error')
    expect(estadoFacturaPedido(base, '2026-12-16')).toBe('disponible')
    expect(estadoFacturaPedido(base, '2027-01-02')).toBe('fuera_de_mes')
    expect(estadoFacturaPedido({ ...base, status: 'cancelled' }, '2026-12-16')).toBe('cancelada')
  })
  it('lista: PDF, XML (parte con doc_id) y reenviar al correo guardado', async () => {
    const descargar = vi.fn(async () => true); const reenviar = vi.fn(async () => ({ ok: true, texto: 'Listo: te la enviamos a a@b.mx.' }))
    render(<FacturaDelPedido info={{ ...base, timbrada: true, folio: 'REN-7', doc_id: 'd1', es_parte: true }} descargar={descargar} reenviar={reenviar} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('REN-7')
    fireEvent.click(screen.getByTestId('factura-pdf'))
    await waitFor(() => expect(descargar).toHaveBeenCalledWith('o1', 'pdf', 'd1'))
    fireEvent.click(screen.getByTestId('factura-reenviar'))
    await screen.findByText('Listo: te la enviamos a a@b.mx.')
    expect(reenviar).toHaveBeenCalledWith('o1', 'd1')
  })
  it('disponible: dice hasta cuándo y abre su página de factura', () => {
    const abrir = vi.fn()
    render(<FacturaDelPedido info={base} abrir={abrir} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('31 de diciembre de 2026')
    fireEvent.click(screen.getByTestId('factura-pedir'))
    expect(abrir).toHaveBeenCalledWith('o1')
  })
  it('cancelada no muestra nada', () => {
    const { container } = render(<FacturaDelPedido info={{ ...base, status: 'cancelled' }} hoy="2026-12-16" />)
    expect(container.textContent).toBe('')
  })
})
