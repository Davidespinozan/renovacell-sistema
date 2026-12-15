// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MisPagosFacturas, textoForma, type PagosFacturas } from './MisPagosFacturas'

const datos: PagosFacturas = {
  pagos: [
    { id: 'p1', order_id: 'o1', pedido: 'S100041', tipo: 'pago', forma: 'tarjeta', importe: 2, fecha: '2026-12-15T20:20:54Z', autorizacion: '744279', en_linea: true },
    { id: 'p2', order_id: 'o2', pedido: 'S056917', tipo: 'devolucion', forma: 'transferencia', importe: 500, fecha: '2026-12-08T00:00:58Z', autorizacion: null, en_linea: false },
  ],
  facturas: [
    { id: 'f1', order_id: 'o2', pedido: 'S056917', folio: 'REN-107', uuid: 'u', total: 13125, fecha: '2026-12-11T23:20:35Z', es_parte: false, estado: 'vigente' },
    { id: 'f2', order_id: 'o3', pedido: 'S1', folio: 'REN-11', uuid: 'u2', total: 100, fecha: '2026-12-05T00:39:42Z', es_parte: true, estado: 'cancelada' },
  ],
}

describe('Mis pagos y facturas (portal del doctor)', () => {
  it('lista pagos con forma y autorización, devoluciones en negativo, y facturas con su estado', async () => {
    render(<MisPagosFacturas leer={async () => datos} descargar={async () => true} />)
    await screen.findByTestId('mis-pagos-facturas')
    const pagos = screen.getAllByTestId('mpf-pago').map((e) => e.textContent ?? '')
    expect(pagos[0]).toContain('Tarjeta en línea'); expect(pagos[0]).toContain('744279'); expect(pagos[0]).toContain('S100041')
    expect(pagos[1]).toContain('Devolución'); expect(pagos[1]).toContain('−')
    const facts = screen.getAllByTestId('mpf-factura').map((e) => e.textContent ?? '')
    expect(facts[0]).toContain('REN-107'); expect(facts[0]).toContain('Vigente')
    expect(facts[1]).toContain('Cancelada')
  })
  it('descarga: factura completa sin doc_id; parte con su doc_id', async () => {
    const descargar = vi.fn(async () => true)
    render(<MisPagosFacturas leer={async () => datos} descargar={descargar} />)
    await screen.findByTestId('mis-pagos-facturas')
    fireEvent.click(screen.getAllByTestId('mpf-pdf')[0])
    await waitFor(() => expect(descargar).toHaveBeenCalledWith('o2', 'pdf', undefined))
    fireEvent.click(screen.getAllByTestId('mpf-xml')[1])
    await waitFor(() => expect(descargar).toHaveBeenCalledWith('o3', 'xml', 'f2'))
  })
  it('vacío y error', async () => {
    const { unmount } = render(<MisPagosFacturas leer={async () => ({ pagos: [], facturas: [] })} />)
    await screen.findByText('Aún no hay pagos registrados.'); screen.getByText('Aún no tienes facturas.'); unmount()
    render(<MisPagosFacturas leer={async () => { throw new Error('x') }} />)
    await screen.findByText('No pudimos cargar tus pagos y facturas.')
  })
  it('textoForma', () => { expect(textoForma({ forma: 'efectivo', en_linea: false })).toBe('Efectivo') })
})
