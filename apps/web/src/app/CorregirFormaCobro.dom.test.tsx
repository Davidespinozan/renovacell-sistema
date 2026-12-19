// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
vi.mock('../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'b1', bank_name: 'BanBajío', clabe: '1234', account_number: null, active: true, is_default: true }] }) }))
import { CorregirFormaCobro, textoResultado } from './CorregirFormaCobro'

describe('<CorregirFormaCobro>', () => {
  it('pide forma, canal, tipo y motivo antes de guardar; manda el cobro corregido', async () => {
    const corregir = vi.fn().mockResolvedValue({ ok: true, r: { antes: 'Transferencia', despues: 'Tarjeta de débito', factura_timbrada: false, factura_en_partes: false, facturas_actualizadas: 1 } })
    const onListo = vi.fn()
    render(<CorregirFormaCobro entryId="e1" monto={2400} formaActual="Transferencia" onListo={onListo} onCerrar={() => {}} corregir={corregir} />)
    const guardar = screen.getByTestId('cfc-guardar') as HTMLButtonElement
    expect(guardar.disabled).toBe(true)
    fireEvent.click(screen.getByTestId('cfc-forma-tarjeta'))
    fireEvent.click(screen.getByTestId('cfc-canal-terminal'))
    fireEvent.click(screen.getByTestId('cfc-tipo-debito'))
    fireEvent.change(screen.getByTestId('cfc-motivo'), { target: { value: 'corto' } })
    expect(guardar.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cfc-motivo'), { target: { value: 'pagó con tarjeta en la terminal' } })
    expect(guardar.disabled).toBe(false)
    fireEvent.click(guardar)
    await waitFor(() => expect(corregir).toHaveBeenCalledWith(expect.any(String), 'e1', { forma: 'tarjeta', canal: 'terminal', tipo_tarjeta: 'debito', cuenta: 'b1' }, 'pagó con tarjeta en la terminal'))
    expect(onListo.mock.calls[0][0]).toMatch(/factura pendiente ya toma la forma corregida/)
  })
  it('MONTO (19 dic 2026, Roberto, S330931): efectivo $2,400 que fueron $1,800 → solo cambia el monto, la forma se queda', async () => {
    const corregir = vi.fn().mockResolvedValue({ ok: true, r: { antes: 'Efectivo $2,400.00', despues: 'Efectivo $1,800.00', factura_timbrada: false, factura_en_partes: false, facturas_actualizadas: 0, saldo: 0 } })
    const onListo = vi.fn()
    render(<CorregirFormaCobro entryId="e2" monto={2400} formaActual="Efectivo" metodo="efectivo" onListo={onListo} onCerrar={() => {}} corregir={corregir} />)
    expect((screen.getByTestId('cfc-monto') as HTMLInputElement).value).toBe('2400')
    fireEvent.change(screen.getByTestId('cfc-monto'), { target: { value: '1,800' } })
    expect(screen.getByTestId('cfc-monto-aviso')).toHaveTextContent(/Antes \$2,400.00, ahora \$1,800.00/)
    fireEvent.change(screen.getByTestId('cfc-motivo'), { target: { value: 'se capturó 2400 y fueron 1800' } })
    fireEvent.click(screen.getByTestId('cfc-guardar'))
    await waitFor(() => expect(corregir).toHaveBeenCalledWith(expect.any(String), 'e2', { forma: 'efectivo', monto: 1800 }, 'se capturó 2400 y fueron 1800'))
    expect(onListo.mock.calls[0][0]).toMatch(/Efectivo \$1,800.00 \(antes Efectivo \$2,400.00\)/)
    expect(textoResultado({ antes: 'a', despues: 'b', factura_timbrada: false, factura_en_partes: false, facturas_actualizadas: 0, saldo: 600 })).toMatch(/ahora debe \$600.00/)
  })
  it('monto vacío o en cero no deja guardar', () => {
    render(<CorregirFormaCobro entryId="e3" monto={500} formaActual="Efectivo" metodo="efectivo" onListo={() => {}} onCerrar={() => {}} corregir={vi.fn()} />)
    fireEvent.change(screen.getAllByTestId('cfc-motivo').at(-1)!, { target: { value: 'motivo suficiente aquí' } })
    fireEvent.change(screen.getAllByTestId('cfc-monto').at(-1)!, { target: { value: '0' } })
    expect((screen.getAllByTestId('cfc-guardar').at(-1) as HTMLButtonElement).disabled).toBe(true)
  })
  it('avisa si la factura ya estaba timbrada', () => {
    expect(textoResultado({ antes: 'Efectivo', despues: 'Transferencia', factura_timbrada: true, factura_en_partes: false, facturas_actualizadas: 0 })).toMatch(/cancelarla/)
  })
})
