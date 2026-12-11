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
  it('avisa si la factura ya estaba timbrada', () => {
    expect(textoResultado({ antes: 'Efectivo', despues: 'Transferencia', factura_timbrada: true, factura_en_partes: false, facturas_actualizadas: 0 })).toMatch(/cancelarla/)
  })
})
