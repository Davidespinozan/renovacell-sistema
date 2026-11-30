// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

const m = vi.hoisted(() => ({ lista: [] as unknown[], pagar: vi.fn(), subir: vi.fn(), archivo: vi.fn() }))
vi.mock('../data/ops/facturaComision', async (orig) => ({
  ...(await orig() as object),
  listarFacturasComision: async () => m.lista,
  pagarFacturaComision: m.pagar, subirFacturaComision: m.subir, subirArchivoComision: m.archivo,
}))
vi.mock('../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'CTA', bank_name: 'Scotiabank', account_number: '1234', active: true, is_default: true }] }) }))
vi.mock('../lib/supabase', () => ({ hasSupabase: true, supabase: {}, currentUserId: () => 'R1' }))
import { FacturasComisionDireccion, MiFacturaComision } from './FacturasComision'
import { mesNegocio, primerDiaMes, sumarMeses } from '../data/periodo'

const F = (x: Record<string, unknown>) => ({ id: 'F1', vendedor_id: 'R1', mes: '2026-11-01', comision_calculada: 1000, uuid_cfdi: 'u', rfc_emisor: 'IARR800101AB1', nombre_emisor: 'R', rfc_receptor: null, nombre_receptor: null, folio: 'A-12', fecha_factura: null, subtotal: 1000, iva: 160, ret_isr: 100, ret_iva: 106.67, total: 953.33, xml_path: 'R1/a.xml', pdf_path: null, estado: 'recibida', motivo_rechazo: null, pagada_el: null, pagado_con: null, created_at: '', ...x })
beforeEach(() => { cleanup(); m.lista = []; m.pagar.mockReset(); m.subir.mockReset(); m.archivo.mockReset() })

describe('Facturas de comisión · pantallas', () => {
  it('Dirección: sin factura ofrece subirla; con factura por revisar muestra desglose y paga con la cuenta', async () => {
    m.lista = [F({})]
    m.pagar.mockResolvedValue({ ok: true, data: { expense_id: 'E' } })
    render(<FacturasComisionDireccion mes="2026-11-01" filas={[{ id: 'R1', nombre: 'Roberto', comision: 1000 }, { id: 'A1', nombre: 'Alejandra', comision: 800 }]} />)
    await waitFor(() => expect(screen.getByTestId('fc-fila-R1')).toHaveTextContent('Por revisar'))
    expect(screen.getByTestId('fc-fila-R1')).toHaveTextContent('Retención ISR'); expect(screen.getByTestId('fc-fila-R1')).toHaveTextContent('953.33')
    expect(screen.queryByTestId('fc-diferencia')).toBeNull()
    expect(screen.getByTestId('fc-subir-A1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('fc-pagar-R1')); fireEvent.click(screen.getByTestId('fc-pagar-ok'))
    await waitFor(() => expect(m.pagar).toHaveBeenCalledWith('F1', expect.any(String), 'transferencia', 'CTA'))
  })
  it('Dirección: avisa si la factura no coincide con lo calculado', async () => {
    m.lista = [F({ subtotal: 1200, total: 1150 })]
    render(<FacturasComisionDireccion mes="2026-11-01" filas={[{ id: 'R1', nombre: 'Roberto', comision: 1000 }]} />)
    await waitFor(() => expect(screen.getByTestId('fc-diferencia')).toHaveTextContent('mayor'))
  })
  it('Vendedor: rechazada muestra qué corregir y deja subir otra', async () => {
    m.lista = [F({ estado: 'rechazada', motivo_rechazo: 'Falta la retención de ISR', mes: primerDiaMes(sumarMeses(mesNegocio(new Date()), -1)) })]
    render(<MiFacturaComision vendedorId="R1" nombre="Roberto" />)
    await waitFor(() => expect(screen.getByTestId('fc-mia')).toHaveTextContent('Corrige: Falta la retención de ISR'))
    fireEvent.click(screen.getByTestId('fc-mia-subir'))
    expect(screen.getByTestId('fc-subir')).toBeInTheDocument()
  })
})
