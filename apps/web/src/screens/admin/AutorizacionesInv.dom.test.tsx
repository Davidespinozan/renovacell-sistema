// @vitest-environment jsdom
// 10 dic 2026 (dueño, pedido de Claudia): Alberto decide el destino de las devoluciones; mermas y correcciones de
// Almacén esperan autorización de Dirección.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const AUT = [
  { id: 'a1', tipo: 'merma', lot_id: 'l1', delta: -2, return_line_ids: null, resumen: 'Merma · lote L1 · -2 · Dañado · L1 · se rompió al bajar', estado: 'pendiente', solicitado_por: 'u1', created_at: '2026-12-10T18:00:00Z', decidido_at: null, nota_decision: null },
  { id: 'a2', tipo: 'devolucion_merma', lot_id: null, delta: null, return_line_ids: ['rl2'], resumen: 'Merma de devolución S1', estado: 'pendiente', solicitado_por: 'u1', created_at: '2026-12-10T18:00:00Z', decidido_at: null, nota_decision: null },
]
const decidir = vi.fn(async () => ({ ok: true as const }))
vi.mock('../../data/ops/autorizacionesInv', async (orig) => ({
  ...(await orig<typeof import('../../data/ops/autorizacionesInv')>()),
  useAutorizacionesInv: () => ({ data: AUT, loading: false, recargar: () => {} }),
  decidirAutorizacion: (...a: unknown[]) => decidir(...(a as [])),
}))
const RET = { id: 'r1', order_id: 'o1', origin: 'devolucion', created_at: '2026-12-08T00:00:00Z' }
const LINEAS = [
  { id: 'rl1', return_id: 'r1', lot_id: 'l1', product_id: 'p1', qty: 2, inspection: 'ok', disposition: null, notes: null },
  { id: 'rl2', return_id: 'r1', lot_id: 'l1', product_id: 'p1', qty: 1, inspection: 'ok', disposition: null, notes: null },
]
vi.mock('../../data/hooks/useStockReturns', () => ({ useStockReturns: () => ({ data: [{ ...RET, lines: LINEAS }], loading: false }) }))
vi.mock('../../data/store/stockReturnsStore', async (orig) => ({
  ...(await orig<typeof import('../../data/store/stockReturnsStore')>()),
  pendingDisposicion: () => LINEAS.map((line) => ({ ret: RET, line })),
  disponerDevolucion: vi.fn(async () => ({ ok: true, status: 'applied', data: { status: 'applied', merma_pendiente: 1 } })),
}))
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: [{ id: 'o1', external_ref: 'S464902' }] }) }))
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: [{ id: 'l1', lot_code: 'POR CAPTURAR' }] }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'NABOTA 100 UI' }] }) }))
vi.mock('../../lib/supabase', async (orig) => ({ ...(await orig<typeof import('../../lib/supabase')>()), hasSupabase: true }))
import { ControlInventario, Disposicion } from './ControlInventario'

beforeEach(() => { cleanup(); decidir.mockClear() })

describe('Dirección · Por autorizar', () => {
  it('abre en «Por autorizar» si hay solicitudes y autoriza', async () => {
    render(<ControlInventario />)
    expect(screen.getByText('Por autorizar (2)')).toBeTruthy()
    fireEvent.click(screen.getAllByTestId('inv-aut-aprobar')[0])
    await waitFor(() => expect(decidir).toHaveBeenCalledWith('a1', true, undefined))
  })
  it('rechazar pide el motivo', async () => {
    render(<ControlInventario />)
    fireEvent.click(screen.getAllByTestId('inv-aut-rechazar')[0])
    expect((screen.getByTestId('inv-aut-rechazar-ok') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('inv-aut-nota'), { target: { value: 'sí está en el anaquel' } })
    fireEvent.click(screen.getByTestId('inv-aut-rechazar-ok'))
    await waitFor(() => expect(decidir).toHaveBeenCalledWith('a1', false, 'sí está en el anaquel'))
  })
})

describe('Almacén · Destino de devoluciones', () => {
  it('ve las devoluciones; la línea con merma pedida dice que espera a Dirección', () => {
    render(<Disposicion almacen />)
    expect(screen.getByTestId('disp-almacen-ayuda').textContent).toMatch(/Merma.*autoriza Dirección/)
    expect(screen.getByTestId('disp-espera-rl2').textContent).toMatch(/esperando autorización/i)
    expect(screen.getByTestId('disp-aplicar')).toBeTruthy()
  })
})
