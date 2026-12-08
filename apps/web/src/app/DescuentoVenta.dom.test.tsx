// @vitest-environment jsdom
// DESCUENTOS (8 dic 2026, Toño) · se pica como lo haría el equipo: elegir %, escribir motivo, ver el total y el aviso.
import React, { useState } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ info: null as unknown }))
vi.mock('../data/ops/descuentos', async (orig) => ({ ...(await orig<typeof import('../data/ops/descuentos')>()), descuentosCliente: async () => h.info }))
import { DescuentoVenta } from './DescuentoVenta'
import { totalConDescuento, type PeticionDescuento } from '../data/ops/descuentos'
import { ResumenVenta } from './ResumenVenta'
import type { OrderWithItems } from '../data/hooks/useOrders'

beforeEach(() => { cleanup(); h.info = null })
function Caja({ rol, cliente = null }: { rol: string; cliente?: string | null }) {
  const [d, setD] = useState<PeticionDescuento | null>(null)
  const sub = 3000
  return <><DescuentoVenta customerId={cliente} rol={rol} subtotal={sub} totalConDesc={d ? totalConDescuento([{ precio: 1500, qty: 2 }], d.pct) : sub} value={d} onChange={setD} /><pre data-testid="valor">{JSON.stringify(d)}</pre></>
}

describe('Apartado de descuento al vender', () => {
  it('vendedor: 10 % con motivo → total rebajado y aviso de que Dirección lo aprueba', () => {
    render(<Caja rol="pos" />)
    fireEvent.click(screen.getByTestId('np-desc-10'))
    fireEvent.change(screen.getByTestId('np-desc-motivo'), { target: { value: 'Cliente de laboratorio de bótox' } })
    expect(screen.getByTestId('np-desc-resumen').textContent).toContain('2,700')
    expect(screen.getByTestId('np-desc-permiso')).toBeTruthy()
    expect(JSON.parse(screen.getByTestId('valor').textContent!)).toEqual({ tipo: 'especial', pct: 10, motivo: 'Cliente de laboratorio de bótox' })
  })
  it('Dirección: se aplica sin pedir permiso; «Otro» deja escribir el %', () => {
    render(<Caja rol="admin" />)
    fireEvent.click(screen.getByTestId('np-desc-otro'))
    fireEvent.change(screen.getByTestId('np-desc-pct'), { target: { value: '7' } })
    expect(screen.queryByTestId('np-desc-permiso')).toBeNull()
    expect(JSON.parse(screen.getByTestId('valor').textContent!).pct).toBe(7)
    fireEvent.click(screen.getByTestId('np-desc-ninguno'))
    expect(screen.getByTestId('valor').textContent).toBe('null')
  })
  it('empleado y cortesía aparecen solos cuando el cliente los tiene', async () => {
    h.info = { empleado: true, empleado_pct: 10, cortesias: [{ id: 'c1', pct: 10, motivo: 'Le llegó tarde', estado: 'vigente' }] }
    render(<Caja rol="pos" cliente="cus-1" />)
    await waitFor(() => screen.getByTestId('np-desc-empleado'))
    fireEvent.click(screen.getByTestId('np-desc-cortesia'))
    expect(JSON.parse(screen.getByTestId('valor').textContent!)).toEqual({ tipo: 'cortesia', pct: 10, cortesia_id: 'c1' })
    expect(screen.queryByTestId('np-desc-permiso')).toBeNull()
  })
  it('el resumen de la venta enseña el descuento y cuánto ahorró', () => {
    const o = { id: 'o1', external_ref: 'S1', status: 'pending_payment', payment_status: 'pending', total: 2700, shipping_cost: 0, created_at: '2026-12-08T18:00:00Z', invoice_requested: false,
      items: [{ id: 'i1', order_id: 'o1', product_id: 'p', lot_id: null, qty: 2, unit_price: 1350, precio_lista: 1500, created_at: '' }],
      shipping_meta: { customer: { name: 'Cliente' }, descuento: { tipo: 'especial', pct: 10, motivo: 'Laboratorio', estado: 'aplicado' } } } as unknown as OrderWithItems
    render(<ResumenVenta o={o} />)
    expect(screen.getByTestId('resumen-descuento').textContent).toContain('especial 10 %')
    expect(screen.getByTestId('resumen-descuento').textContent).toContain('300')
  })
})
