// @vitest-environment jsdom
// COBRO AL ENTREGAR (19 nov 2026)
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CobroEntrega, avisoCobro } from './CobroEntrega'
import sql from '../../../../../supabase/migrations/20270407280000_cobro_chofer.sql?raw'

afterEach(cleanup)
const est = (sobre = {}) => ({ order_id: 'o1', total: 1500, cobrado: 0, saldo: 1500, payment_status: 'pending', credito: false, cancelado: false, ...sobre })
const api = (registrar = vi.fn(async () => ({ ok: true as const, data: { saldo: 0, payment_status: 'paid' } })), e = est()) => ({ estado: vi.fn(async () => ({ ok: true as const, data: e })), registrar }) as never

describe('Cobro al entregar', () => {
  it('muestra el saldo, registra el efectivo y queda pagado', async () => {
    const reg = vi.fn(async () => ({ ok: true as const, data: { saldo: 0, payment_status: 'paid' } }))
    render(<CobroEntrega shipmentId="s1" cliente={api(reg)} />)
    expect(await screen.findByTestId('cobro-entrega')).toHaveTextContent(/Cobrar .*1,500/)
    fireEvent.click(screen.getByTestId('cobro-efectivo'))
    await waitFor(() => expect(reg).toHaveBeenCalledWith('s1', 'efectivo', 1500, null, expect.any(String), null, null))
    expect(await screen.findByTestId('cobro-pagado')).toHaveTextContent('Quedó pagado')
  })
  it('pagado o cancelado: no cobra', async () => {
    render(<CobroEntrega shipmentId="s1" cliente={api(undefined, est({ saldo: 0, payment_status: 'paid' }))} />)
    expect(await screen.findByTestId('cobro-pagado')).toHaveTextContent('no cobres')
    cleanup()
    render(<CobroEntrega shipmentId="s1" cliente={api(undefined, est({ cancelado: true }))} />)
    expect(await screen.findByTestId('cobro-cancelado')).toBeTruthy()
  })
  it('un reintento sin señal usa el MISMO id (no cobra doble)', async () => {
    const reg = vi.fn().mockResolvedValueOnce({ ok: false, error: 'Sin conexión' }).mockResolvedValueOnce({ ok: true, data: { saldo: 0, payment_status: 'paid' } })
    render(<CobroEntrega shipmentId="s1" cliente={api(reg as never)} />)
    fireEvent.click(await screen.findByTestId('cobro-efectivo'))
    await screen.findByTestId('cobro-error')
    fireEvent.click(screen.getByTestId('cobro-efectivo'))
    await waitFor(() => expect(reg).toHaveBeenCalledTimes(2))
    expect(reg.mock.calls[0][4]).toBe(reg.mock.calls[1][4])
  })
  it('la base: solo su entrega, nunca más del saldo, nunca cancelado', () => {
    expect(sql).toMatch(/s\.driver_id is distinct from auth\.uid\(\)/)
    expect(sql).toMatch(/MONTO_MAYOR/); expect(sql).toMatch(/PEDIDO_CANCELADO/); expect(sql).toMatch(/YA_PAGADO/)
  })
  // POR DEFINIR (19 dic 2026, Roberto): lo que dijo el cliente es una pista; se registra lo que dé, parte y parte si hace falta.
  it('dijo efectivo pero paga parte y parte: cada parte con su botón, y al final queda pagado', async () => {
    const reg = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { saldo: 100, payment_status: 'parcial' } })
      .mockResolvedValueOnce({ ok: true, data: { saldo: 0, payment_status: 'paid' } })
    render(<CobroEntrega shipmentId="s1" con="efectivo" cliente={api(reg as never, est({ total: 3600, saldo: 3600, credito: true }))} />)
    expect(await screen.findByTestId('cobro-entrega')).toHaveTextContent(/Cobrar .*3,600 en efectivo/)
    expect(screen.getByTestId('cobro-aviso')).toHaveTextContent('Dijo que pagaría en efectivo. Registra lo que de verdad te dé')
    expect(screen.getByTestId('cobro-aviso')).not.toHaveTextContent('crédito autorizado')   // el crédito técnico de «paga al recibir» no se le dice al chofer
    fireEvent.change(screen.getByTestId('cobro-monto'), { target: { value: '3500' } })
    fireEvent.click(screen.getByTestId('cobro-efectivo'))
    expect(await screen.findByTestId('cobro-hecho')).toHaveTextContent(/Cobraste .*3,500 en efectivo\. Aún debe .*100: si te lo paga de otra forma, regístralo abajo/)
    expect(screen.getByTestId('cobro-monto')).toHaveProperty('value', '100')   // el resto ya viene puesto
    fireEvent.click(screen.getByTestId('cobro-transferencia'))
    await waitFor(() => expect(reg).toHaveBeenLastCalledWith('s1', 'transferencia', 100, null, expect.any(String), null, null))
    expect(await screen.findByTestId('cobro-pagado')).toHaveTextContent('Quedó pagado')
    for (const b of ['cobro-efectivo', 'cobro-tarjeta', 'cobro-clip', 'cobro-transferencia']) expect(screen.queryByTestId(b)).toBeNull()
  })
  it('«por definir»: el cliente decide; los cuatro botones pesan igual; crédito de verdad sí se avisa', async () => {
    render(<CobroEntrega shipmentId="s1" con="por_definir" cliente={api()} />)
    expect(await screen.findByTestId('cobro-entrega')).toHaveTextContent(/Cobrar .*1,500/)
    expect(screen.getByTestId('cobro-aviso')).toHaveTextContent('El cliente decide cómo pagar')
    for (const b of ['cobro-efectivo', 'cobro-tarjeta', 'cobro-clip', 'cobro-transferencia']) expect(screen.getByTestId(b).className).toBe('btn')
    expect(avisoCobro(null, true)).toMatch(/crédito autorizado/)
    expect(avisoCobro(null, false)).toMatch(/parte y parte/)
    expect(avisoCobro('tarjeta', true)).toMatch(/Dijo que pagaría con terminal/)
  })
  it('con terminal o Clip pide crédito o débito y lo manda (2 dic 2026, Claudia)', async () => {
    const reg = vi.fn(async () => ({ ok: true as const, data: { saldo: 0, payment_status: 'paid' } }))
    render(<CobroEntrega shipmentId="s1" cliente={api(reg)} />)
    fireEvent.click(await screen.findByTestId('cobro-clip'))
    expect(await screen.findByTestId('cobro-error')).toHaveTextContent('crédito o de débito')
    expect(reg).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cobro-tipo-debito'))
    fireEvent.click(screen.getByTestId('cobro-clip'))
    await waitFor(() => expect(reg).toHaveBeenCalledWith('s1', 'tarjeta', 1500, null, expect.any(String), 'clip', 'debito'))
  })
})
