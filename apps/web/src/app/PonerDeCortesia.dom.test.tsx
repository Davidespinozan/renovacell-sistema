// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BotonPonerDeCortesia } from './PonerDeCortesia'
import { totalConCortesia } from '../data/ops/cortesiaPedido'
import type { OrderWithItems } from '../data/hooks/useOrders'

afterEach(cleanup)
const it2 = (id: string, unit_price: number, precio_lista: number | null) => ({ id: 'i' + id, order_id: 'o', product_id: id, lot_id: 'l', qty: 1, unit_price, precio_lista })
const pedido = (x: object = {}) => ({ id: 'o', external_ref: 'S000001', status: 'shipped', total: 4740, shipping_cost: 600,
  shipping_meta: { descuento: { tipo: 'especial', pct: 10, estado: 'aplicado' } }, items: [it2('a', 2610, 2900), it2('b', 1530, 1700)], ...x }) as unknown as OrderWithItems

describe('Poner de cortesía', () => {
  it('hace la misma cuenta que el servidor, con y sin el descuento, y se puede deshacer', () => {
    expect(totalConCortesia(pedido(), ['a'], true, false)).toBe(1530)
    expect(totalConCortesia(pedido(), ['a'], true, true)).toBe(1700)
    const ya = pedido({ total: 1530, shipping_cost: 0, items: [it2('a', 0, 2900), it2('b', 1530, 1700)],
      shipping_meta: { descuento: { tipo: 'especial', pct: 10, estado: 'aplicado' }, cortesia: { productos: ['a'], envio: true, envio_normal: 600 } } })
    expect(totalConCortesia(ya, [], false, false)).toBe(4740)
  })
  it('solo Dirección lo ve, también en un pedido que ya salió', () => {
    render(<BotonPonerDeCortesia order={pedido()} role="pos" />); expect(screen.queryByTestId('cortesia-abrir')).toBeNull()
    cleanup(); render(<BotonPonerDeCortesia order={pedido({ status: 'cancelled' })} role="admin" />); expect(screen.queryByTestId('cortesia-abrir')).toBeNull()
    cleanup(); render(<BotonPonerDeCortesia order={pedido()} role="admin" />); expect(screen.getByTestId('cortesia-abrir')).toBeTruthy()
  })
  it('marca producto y envío, pide motivo y guarda', async () => {
    const guardar = vi.fn(async () => ({ ok: true as const, total: 1530 }))
    render(<BotonPonerDeCortesia order={pedido()} role="admin" guardar={guardar} />)
    fireEvent.click(screen.getByTestId('cortesia-abrir'))
    fireEvent.click(screen.getByTestId('cortesia-prod-a')); fireEvent.click(screen.getByTestId('cortesia-envio'))
    expect(screen.getByTestId('cortesia-total').textContent).toMatch(/1,530/)
    expect((screen.getByTestId('cortesia-guardar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cortesia-motivo'), { target: { value: 'Le fallamos' } })
    fireEvent.click(screen.getByTestId('cortesia-guardar'))
    await waitFor(() => expect(guardar).toHaveBeenCalledWith('o', ['a'], true, 'Le fallamos', false))
    await waitFor(() => expect(screen.getByTestId('cortesia-hecho')).toBeTruthy())
  })
  it('no deja todo gratis', () => {
    render(<BotonPonerDeCortesia order={pedido()} role="admin" />); fireEvent.click(screen.getByTestId('cortesia-abrir'))
    for (const t of ['cortesia-prod-a', 'cortesia-prod-b', 'cortesia-envio']) fireEvent.click(screen.getByTestId(t))
    fireEvent.change(screen.getByTestId('cortesia-motivo'), { target: { value: 'Le fallamos' } })
    expect((screen.getByTestId('cortesia-guardar') as HTMLButtonElement).disabled).toBe(true)
  })
})
