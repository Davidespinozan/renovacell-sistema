// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
const guardar = vi.hoisted(() => vi.fn())
const pagar = vi.hoisted(() => vi.fn())
vi.mock('../../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'c1', bank_name: 'Banco Uno', clabe: '1234', active: true }], tarjetas: [{ id: 't1', bank_name: 'Tarjeta Dos', active: true }] }) }))
vi.mock('../../data/ops/gastosPorSeparado', async (o) => ({ ...(await o() as object), registrarFacturaGasto: guardar, pagarGasto: pagar }))
import { FacturaPaqueteria, PagarGasto } from './FacturaPaqueteria'
beforeEach(() => { cleanup(); guardar.mockReset().mockResolvedValue(null); pagar.mockReset().mockResolvedValue(null) })

describe('<FacturaPaqueteria>', () => {
  it('pide quién, total y cuenta; guarda el pago', async () => {
    const listo = vi.fn(); render(<FacturaPaqueteria onCerrar={() => {}} onListo={listo} />)
    const b = screen.getByTestId('fp-guardar'); expect(b).toBeDisabled(); expect(b).toHaveTextContent('Elige de quién es la factura')
    fireEvent.click(screen.getByRole('button', { name: 'Estafeta' })); fireEvent.change(screen.getByTestId('fp-total'), { target: { value: '1,160' } })
    expect(b).toHaveTextContent('Elige de qué cuenta'); fireEvent.change(screen.getByTestId('fp-cuenta'), { target: { value: 'c1' } })
    fireEvent.click(b); await waitFor(() => expect(listo).toHaveBeenCalled())
    expect(guardar.mock.calls[0][1]).toMatchObject({ pagado_a: 'Estafeta', monto: 1160, por_pagar: false, pagado_con: 'transferencia', cuenta_id: 'c1' })
  })
  it('sin pagar no pide cuenta; si el servidor la rechaza no se cierra y reintenta con el mismo id', async () => {
    guardar.mockResolvedValueOnce('esa factura ya está registrada'); const listo = vi.fn(); render(<FacturaPaqueteria onCerrar={() => {}} onListo={listo} />)
    fireEvent.click(screen.getByRole('button', { name: 'T1' })); fireEvent.change(screen.getByTestId('fp-total'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Todavía no se paga' })); fireEvent.click(screen.getByTestId('fp-guardar'))
    expect(await screen.findByRole('alert')).toHaveTextContent('ya está registrada'); expect(listo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('fp-guardar')); await waitFor(() => expect(listo).toHaveBeenCalled())
    expect(guardar.mock.calls[0][0]).toBe(guardar.mock.calls[1][0]); expect(guardar.mock.calls[0][1]).toMatchObject({ por_pagar: true, pagado_con: null, cuenta_id: null })
  })
  it('registrar pago: con tarjeta salen las tarjetas', async () => {
    const listo = vi.fn(); render(<PagarGasto g={{ id: 'g1', fecha: '2026-12-10', categoria: 'Logística', concepto: 'x', monto: 500, created_at: '', pagado_a: 'T1' }} onCerrar={() => {}} onListo={listo} />)
    expect(screen.queryByText('Tarjeta Dos')).toBeNull(); fireEvent.change(screen.getByTestId('fp-forma'), { target: { value: 'tarjeta' } }); fireEvent.change(screen.getByTestId('fp-cuenta'), { target: { value: 't1' } })
    fireEvent.click(screen.getByTestId('pg-guardar')); await waitFor(() => expect(listo).toHaveBeenCalled()); expect(pagar.mock.calls[0][1]).toMatchObject({ con: 'tarjeta', cuenta: 't1' })
  })
})
