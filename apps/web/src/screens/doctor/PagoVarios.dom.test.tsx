// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'b1', active: true, is_default: true, display_order: 0, bank_name: 'BanBajío', beneficiary_name: 'Renovacell', clabe: '030000000000000000', account_number: null }] }) }))
import { PagoVarios } from './PagoVarios'
import { ultimoRechazo } from './MisPedidos'

const pedidos = [{ id: 'o1', folio: 'S1', saldo: 100 }, { id: 'o2', folio: 'S2', saldo: 250 }]

describe('Pagar varios pedidos con una transferencia', () => {
  it('suma lo elegido y avisa un pago por pedido con su saldo, el mismo comprobante y la cuenta', async () => {
    const enviar = vi.fn(async () => ({ ok: true }))
    render(<PagoVarios pedidos={pedidos} onClose={() => {}} enviar={enviar} />)
    expect(screen.getByTestId('pago-varios-total').textContent).toContain('350')
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    expect(screen.getByTestId('pago-varios-total').textContent).toContain('250')
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    fireEvent.click(screen.getByTestId('pago-varios-avisar'))
    await screen.findByTestId('pago-varios-listo')
    expect(enviar).toHaveBeenCalledTimes(2)
    const b = (enviar.mock.calls as unknown as Array<[Record<string, unknown>]>).map((c) => c[0])
    expect(b.map((x) => [x.orderId, x.amount, x.bank_account_id, x.reference])).toEqual([['o1', 100, 'b1', 'S1, S2'], ['o2', 250, 'b1', 'S1, S2']])
  })
  it('si uno falla lo dice; reintentar usa el mismo op_id (no duplica)', async () => {
    let n = 0
    const enviar = vi.fn(async (body: Record<string, unknown>) => (body.orderId === 'o2' && n++ === 0 ? { ok: false, error: 'red' } : { ok: true }))
    render(<PagoVarios pedidos={pedidos} onClose={() => {}} enviar={enviar} />)
    fireEvent.click(screen.getByTestId('pago-varios-avisar'))
    await screen.findByTestId('pago-varios-error')
    fireEvent.click(screen.getByTestId('pago-varios-avisar'))
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(4))
    const ops = (enviar.mock.calls as unknown as Array<[Record<string, unknown>]>).map((c) => c[0].opId)
    expect(ops[0]).toBe(ops[2]); expect(ops[1]).toBe(ops[3])
  })
})

describe('ultimoRechazo', () => {
  it('solo cuenta si el ÚLTIMO aviso del pedido fue rechazado', () => {
    const c = (status: string, declared_at: string) => ({ order_id: 'o1', status, declared_at, resolved_at: null, reject_reason: 'no llegó' })
    expect(ultimoRechazo([c('rechazado', '2026-12-01')], 'o1')).toEqual({ motivo: 'no llegó', fecha: '2026-12-01' })
    expect(ultimoRechazo([c('rechazado', '2026-12-01'), c('reportado', '2026-12-02')], 'o1')).toBeNull()
    expect(ultimoRechazo([], 'o1')).toBeNull()
  })
})
