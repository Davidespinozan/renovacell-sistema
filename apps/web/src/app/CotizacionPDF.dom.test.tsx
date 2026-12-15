// @vitest-environment jsdom
// COTIZACIÓN EN PDF (14 dic 2026, Alejandra): la cotización sale en una hoja con marca para imprimir o guardar en PDF.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'Linurase 100 UI', unit: null }, { id: 'u1', name: 'ULTRAFILTRADO MOBILIS 2.5 ml', unit: 'Media caja/10 viales' }] }) }))
vi.mock('../data/store/companyStore', () => ({ currentCompany: () => ({ direccion: 'Av. Ejemplo 100, Culiacán', telefono: '6670000000' }) }))
import { CotizacionView, BotonCotizacionPDF } from './CotizacionPDF'

const cot = { folio: 'COT-0042', created_at: '2026-12-14T18:00:00Z', vigente_hasta: '2026-12-21T18:00:00Z', total: 11760, notas: 'Precio especial por volumen',
  lineas: [{ product_id: 'p1', nombre: 'Linurase', sku: null, qty: 3, unit_price: 1800, precio_lista: 1800, subtotal: 5400 },
    { product_id: 'u1', nombre: 'Ultra', sku: null, qty: 2, unit_price: 3180, precio_lista: 3180, subtotal: 6360 }] }

beforeEach(() => cleanup())

describe('<CotizacionView>', () => {
  it('lleva marca, folio, cliente, productos con precio, total, vigencia y nota', () => {
    render(<CotizacionView cot={cot} cliente="FERNANDA ROJO IBARRA" />)
    const n = screen.getByTestId('cotizacion-pdf')
    expect(n).toHaveTextContent('Renovacell'); expect(n).toHaveTextContent('Cotización'); expect(n).toHaveTextContent('COT-0042')
    expect(n).toHaveTextContent('Fernanda Rojo Ibarra'); expect(n).toHaveTextContent('Linurase 100 UI'); expect(n).toHaveTextContent('$5,400')
    expect(screen.getByTestId('cotizacion-pdf-total')).toHaveTextContent('$11,760')
    expect(screen.getByTestId('cotizacion-pdf-vigencia')).toHaveTextContent(/21 de diciembre/)
    expect(screen.getByTestId('cotizacion-pdf-notas')).toHaveTextContent('Precio especial por volumen')
    expect(n).toHaveTextContent('El envío se confirma al hacer tu pedido.')
    expect(n.textContent).not.toMatch(/sistema operativo/i)
  })
  it('la media caja se lee en cajas con su precio por caja', () => {
    render(<CotizacionView cot={cot} cliente="X" />)
    const fila = screen.getByText('ULTRAFILTRADO MOBILIS 2.5 ml').closest('tr')!
    expect(fila).toHaveTextContent('1 caja'); expect(fila).toHaveTextContent('$6,360')
  })
})

describe('<BotonCotizacionPDF>', () => {
  it('descarga el PDF membretado como archivo con el folio en el nombre', async () => {
    const urls: string[] = []
    URL.createObjectURL = vi.fn(() => { urls.push('blob:x'); return 'blob:x' }) as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()
    const clics: string[] = []
    const orig = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { clics.push(this.download) }
    globalThis.fetch = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch
    render(<BotonCotizacionPDF cot={cot} cliente="Fernanda" />)
    fireEvent.click(screen.getByTestId('cotizacion-pdf-boton'))
    await waitFor(() => expect(clics).toHaveLength(1), { timeout: 5000 })
    expect(clics[0]).toBe('Cotizacion COT-0042 Fernanda.pdf')
    HTMLAnchorElement.prototype.click = orig
  })
})
