// @vitest-environment jsdom
// ENTREGAS PARCIALES (4 dic 2026): en «Preparar», si no alcanza, se ofrece «Preparar lo que hay» con confirmación.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const LOTES = [{ id: 'l1', product_id: 'A', quantity: 20, lot_code: 'L1', expiry_date: '2030-01-01' }]
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: LOTES }) }))
vi.mock('../../data/hooks/useOpId', () => ({ useOpId: () => ({ opId: 'op-1', renew: () => {} }) }))
const surtirParcial = vi.fn(async () => ({ ok: true, complementoFolio: 'S100-2', faltan: 30 }))
vi.mock('../../data/ops/surtir', async (orig) => ({ ...(await orig<typeof import('../../data/ops/surtir')>()), surtirParcial: (...a: unknown[]) => surtirParcial(...(a as [])), mapaEnCustodia: () => ({}) }))
import { SurtirModal } from './Surtido'

const pedido = { id: 'o1', external_ref: 'S100', status: 'paid', payment_status: 'paid', shipping_meta: {}, items: [{ id: 'i1', product_id: 'A', qty: 50, unit_price: 100 }] } as never
beforeEach(cleanup)

describe('Preparar lo que hay', () => {
  it('avisa cuánto sale y cuánto queda pendiente, pide confirmar y prepara', async () => {
    render(<SurtirModal order={pedido} productsById={{ A: { id: 'A', name: 'INNOTOX 100 UI' } as never }} onClose={() => {}} />)
    expect(screen.getByTestId('surtir-parcial-aviso').textContent).toMatch(/preparar lo que hay \(20 piezas\).*lo que falta \(30\).*S100-2.*sin costo/i)
    fireEvent.click(screen.getByTestId('surtir-parcial'))
    fireEvent.click(screen.getByTestId('surtir-parcial-confirmar'))
    await waitFor(() => expect(surtirParcial).toHaveBeenCalled())
    expect((await screen.findByTestId('surtir-parcial-hecho')).textContent).toMatch(/S100-2.*Esperando mercancía.*sin costo/)
  })
})

// 4 dic 2026 (Alberto, «sigue igual»): el sistema ve existencia (lotes POR CAPTURAR) pero en el anaquel no alcanza.
describe('Entregar menos', () => {
  const completo = { ...(pedido as object), items: [{ id: 'i1', product_id: 'A', qty: 5, unit_price: 100 }, { id: 'i2', product_id: 'A', qty: 2, unit_price: 100 }] } as never
  it('con existencia suficiente se puede escribir cuántas sí le das y lo demás queda pendiente', async () => {
    surtirParcial.mockClear()
    render(<SurtirModal order={completo} productsById={{ A: { id: 'A', name: 'NABOTA 200 UI' } as never }} onClose={() => {}} />)
    expect(screen.queryByTestId('surtir-parcial')).toBeNull()
    fireEvent.click(screen.getByTestId('surtir-entregar-menos'))
    fireEvent.change(screen.getByTestId('surtir-menos-i1'), { target: { value: '3' } })
    expect(screen.getByTestId('surtir-parcial-aviso').textContent).toMatch(/Le das 5 piezas.*lo que falta \(2\)/)
    fireEvent.click(screen.getByTestId('surtir-parcial'))
    fireEvent.click(screen.getByTestId('surtir-parcial-confirmar'))
    await waitFor(() => expect(surtirParcial).toHaveBeenCalledWith(completo, 'op-1', { i1: 3 }))
  })
  // 10 dic (Alberto): cuando no alcanza para todo, también debe dejar cambiar cuántas piezas da.
  it('cuando no alcanza para todo, también deja cambiar las piezas', async () => {
    surtirParcial.mockClear()
    render(<SurtirModal order={pedido} productsById={{ A: { id: 'A', name: 'INNOTOX 100 UI' } as never }} onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('surtir-entregar-menos'))
    fireEvent.change(screen.getByTestId('surtir-menos-i1'), { target: { value: '12' } })
    expect(screen.getByTestId('surtir-parcial-aviso').textContent).toMatch(/Le das 12 piezas.*lo que falta \(38\)/)
    fireEvent.click(screen.getByTestId('surtir-parcial'))
    fireEvent.click(screen.getByTestId('surtir-parcial-confirmar'))
    await waitFor(() => expect(surtirParcial).toHaveBeenCalledWith(pedido, 'op-1', { i1: 12 }))
  })
})

// SI FALTA ALGO (16 dic 2026, David): lo que eligió el vendedor al levantar el pedido manda en Almacén.
describe('Lo que pidió el vendedor si falta algo', () => {
  it('«todo junto»: no ofrece mandar una parte y dice que espere', () => {
    render(<SurtirModal order={{ ...(pedido as object), shipping_meta: { si_falta: 'completo' } } as never} productsById={{ A: { id: 'A', name: 'INNOTOX 100 UI' } as never }} onClose={() => {}} />)
    expect(screen.queryByTestId('surtir-parcial')).toBeNull()
    expect(screen.queryByTestId('surtir-entregar-menos')).toBeNull()
    expect(screen.getByTestId('surtir-todo-junto').textContent).toMatch(/mandar todo junto/)
  })
  it('«lo que hay ya»: ofrece «Preparar lo que hay» y dice que así lo pidió', () => {
    render(<SurtirModal order={{ ...(pedido as object), shipping_meta: { si_falta: 'parcial' } } as never} productsById={{ A: { id: 'A', name: 'INNOTOX 100 UI' } as never }} onClose={() => {}} />)
    expect(screen.getByTestId('surtir-parcial')).toBeTruthy()
    expect(screen.getByTestId('surtir-pide-parcial').textContent).toMatch(/mandar lo que hay ya/)
  })
})
