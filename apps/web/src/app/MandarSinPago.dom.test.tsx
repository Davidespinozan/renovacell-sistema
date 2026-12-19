// @vitest-environment jsdom
// MANDAR A ALMACÉN SIN PAGO (4 dic 2026): «al recibir» o «cliente de confianza» desde el pedido que espera pago.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
vi.mock('../data/store/moneyStore', () => ({ reloadMoney: vi.fn() }))
import { ModalSinPago, puedeAlRecibir } from './MandarSinPago'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
beforeEach(cleanup)

const local = { id: 'o1', external_ref: 'S1', shipping_meta: { entrega: { tipo: 'local' } } }
describe('Mandar a Almacén sin pago', () => {
  it('al recibir: pide cómo paga y manda al_recibir con ese medio', async () => {
    const cobrar = vi.fn(async () => ({ ok: true as const, data: {} }))
    const hecho = vi.fn()
    render(<ModalSinPago o={local} cobrar={cobrar} onClose={() => {}} onHecho={hecho} />)
    expect(screen.getByTestId('sin-pago-confirmar')).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByTestId('sin-pago-recibir'))
    fireEvent.click(screen.getByTestId('sin-pago-con-transferencia'))
    fireEvent.click(screen.getByTestId('sin-pago-confirmar'))
    await waitFor(() => expect(cobrar).toHaveBeenCalledWith('o1', { forma: 'al_recibir', con: 'transferencia' }, expect.any(String)))
    expect(hecho.mock.calls[0][0]).toMatch(/chofer cobra al entregar/)
  })
  it('POR DEFINIR (19 dic 2026, Roberto): si aún no se sabe cómo pagará, manda al_recibir por definir', async () => {
    const cobrar = vi.fn(async () => ({ ok: true as const, data: {} }))
    render(<ModalSinPago o={local} cobrar={cobrar} onClose={() => {}} onHecho={vi.fn()} />)
    fireEvent.click(screen.getByTestId('sin-pago-recibir'))
    fireEvent.click(screen.getByTestId('sin-pago-con-por_definir'))
    fireEvent.click(screen.getByTestId('sin-pago-confirmar'))
    await waitFor(() => expect(cobrar).toHaveBeenCalledWith('o1', { forma: 'al_recibir', con: 'por_definir' }, expect.any(String)))
  })
  it('cliente de confianza: por_cobrar con confianza', async () => {
    const cobrar = vi.fn(async () => ({ ok: true as const, data: {} }))
    render(<ModalSinPago o={local} cobrar={cobrar} onClose={() => {}} onHecho={() => {}} />)
    fireEvent.click(screen.getByTestId('sin-pago-confianza'))
    fireEvent.click(screen.getByTestId('sin-pago-confirmar'))
    await waitFor(() => expect(cobrar).toHaveBeenCalledWith('o1', { forma: 'por_cobrar', confianza: true }, expect.any(String)))
  })
  it('paquetería: no ofrece al recibir', () => {
    const foraneo = { id: 'o2', external_ref: 'S2', shipping_meta: { entrega: { tipo: 'foraneo' } } }
    expect(puedeAlRecibir(foraneo)).toBe(false); expect(puedeAlRecibir(local)).toBe(true)
    render(<ModalSinPago o={foraneo} onClose={() => {}} onHecho={() => {}} />)
    expect(screen.queryByTestId('sin-pago-recibir')).toBeNull()
    expect(screen.getByTestId('sin-pago-confirmar')).toHaveProperty('disabled', false)
  })
  it('está en el Inicio de Ventas y en «Cobrar pedidos»', () => {
    const lp = readFileSync(resolve(__dirname, '../screens/cobros/LinksPago.tsx'), 'utf8')
    expect(lp).toMatch(/\{cobra && <BotonMandarSinPago o=\{o\}/)
    expect(readFileSync(resolve(__dirname, '../screens/home/RoleHome.tsx'), 'utf8')).toMatch(/<BotonMandarSinPago o=\{o\}/)
  })
})
