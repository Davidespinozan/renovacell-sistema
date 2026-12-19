// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
const d = vi.hoisted(() => ({ avisar: vi.fn(), confirmar: vi.fn(async () => true) }))
vi.mock('../../app/dialogos', () => ({ avisar: d.avisar, confirmar: d.confirmar, pedirTexto: vi.fn() }))
import { CancelarFactura, NotaCredito } from './FacturasRelacionadas'
import { normalizeFiscalProfile } from '../../data/ops/fiscal'

const receptor = normalizeFiscalProfile({ rfc: 'CPR010101AB1', razon_social: 'CLINICA PRUEBA', regimen: '601', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'f@p.mx' })
const cli = () => ({ sustituir: vi.fn(), notaPreparar: vi.fn(), nota: vi.fn(), conciliar: vi.fn(), cancelarNota: vi.fn() })
beforeEach(() => { cleanup(); d.avisar.mockReset() })

describe('cancelar con motivo 01', () => {
  const abrir = (c: ReturnType<typeof cli>, cancelar: ReturnType<typeof vi.fn>) => {
    const onCerrar = vi.fn(), onEstado = vi.fn()
    render(<CancelarFactura orderId="o1" docId="d1" receptor={receptor} formaInicial="" nuevaYaTimbrada={null} onCerrar={onCerrar} onCambio={vi.fn()} onEstado={onEstado} cliente={c as never} cancelar={cancelar as never} />)
    fireEvent.click(screen.getByTestId('motivo-01'))
    return { onCerrar, onEstado }
  }
  it('timbra la nueva y después cancela la anterior; pide la forma de pago', async () => {
    const c = cli(); c.sustituir.mockResolvedValue({ status: 'timbrado', serie: 'REN', folio: '190' }); const cancelar = vi.fn(async () => 'cancelada')
    const r = abrir(c, cancelar)
    fireEvent.click(screen.getByTestId('cancelar-confirmar'))
    expect(await screen.findByTestId('cancelar-error')).toHaveTextContent('forma de pago'); expect(c.sustituir).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('rel-forma'), { target: { value: '03' } })
    fireEvent.click(screen.getByTestId('cancelar-confirmar'))
    await waitFor(() => expect(r.onCerrar).toHaveBeenCalled())
    expect(c.sustituir).toHaveBeenCalledWith('d1', expect.objectContaining({ rfc: 'CPR010101AB1' }), '03')
    expect(cancelar).toHaveBeenCalledWith('o1', '01'); expect(r.onEstado).toHaveBeenCalledWith('cancelada')
  })
  it('si la nueva no se timbra, NO se cancela la anterior', async () => {
    const c = cli(); c.sustituir.mockResolvedValue({ status: 'fallido', message: 'Facturama la rechazó: el CP no corresponde' }); const cancelar = vi.fn()
    abrir(c, cancelar)
    fireEvent.change(screen.getByTestId('rel-forma'), { target: { value: '03' } }); fireEvent.click(screen.getByTestId('cancelar-confirmar'))
    expect(await screen.findByTestId('cancelar-error')).toHaveTextContent('el CP no corresponde'); expect(cancelar).not.toHaveBeenCalled()
  })
  it('si falla la cancelación, el reintento no timbra otra', async () => {
    const c = cli(); c.sustituir.mockResolvedValue({ status: 'timbrado', serie: 'REN', folio: '190' }); const cancelar = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('cancelada')
    abrir(c, cancelar)
    fireEvent.change(screen.getByTestId('rel-forma'), { target: { value: '03' } }); fireEvent.click(screen.getByTestId('cancelar-confirmar'))
    expect(await screen.findByTestId('cancelar-error')).toHaveTextContent('REN-190')
    await waitFor(() => expect(screen.getByTestId('cancelar-confirmar')).not.toBeDisabled())
    fireEvent.click(screen.getByTestId('cancelar-confirmar'))
    await waitFor(() => expect(cancelar).toHaveBeenCalledTimes(2)); expect(c.sustituir).toHaveBeenCalledTimes(1)
  })
})
describe('nota de crédito', () => {
  it('primero enseña los importes y solo al confirmar timbra; no pasa de lo que queda', async () => {
    const c = cli(); c.notaPreparar.mockResolvedValue({ resumen: { subtotal: 336.21, iva: 53.79, total: 390, forma_pago: '04' } }); c.nota.mockResolvedValue({ status: 'timbrado', message: 'La nota quedó timbrada.' })
    const onCerrar = vi.fn()
    render(<NotaCredito docId="d1" folio="REN-67" totalFactura={1000} yaEnNotas={500} formaInicial="" onCerrar={onCerrar} onCambio={vi.fn()} cliente={c as never} />)
    fireEvent.change(screen.getByTestId('nota-concepto'), { target: { value: 'Descuento que faltó' } }); fireEvent.change(screen.getByTestId('rel-forma'), { target: { value: '04' } })
    fireEvent.change(screen.getByTestId('nota-monto'), { target: { value: '600' } }); fireEvent.click(screen.getByTestId('nota-seguir'))
    expect(await screen.findByTestId('nota-error')).toHaveTextContent('$500.00')
    fireEvent.change(screen.getByTestId('nota-monto'), { target: { value: '390' } }); fireEvent.click(screen.getByTestId('nota-seguir'))
    expect(await screen.findByTestId('nota-resumen')).toHaveTextContent('$336.21'); expect(c.nota).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('nota-seguir')); await waitFor(() => expect(onCerrar).toHaveBeenCalled())
    expect(c.nota).toHaveBeenCalledWith('d1', 390, 'Descuento que faltó', '04')
  })
})
