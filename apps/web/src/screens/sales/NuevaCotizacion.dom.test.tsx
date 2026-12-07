// @vitest-environment jsdom
// COTIZAR DESDE PUNTO DE VENTA (28 nov 2026, dueño: «unificar cotización en Inicio, Conversaciones y Punto de venta»):
// la misma ventana arranca con lo que se armó en la caja y el servidor pone los precios (mismas reglas que un pedido).
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: 'pos', user: { name: 'Roberto' } }) }))
vi.mock('../../data/hooks/useProducts', () => ({
  useProducts: () => ({ data: [{ id: 'p1', name: 'INNOTOX 100 UI', price: 1300, active: true, sellable: true, sku: 'TOX-004' }, { id: 'p2', name: 'Revage R PDLA', price: 2000, active: true, sellable: true, sku: 'REL-009' }] }),
  isActiveProduct: () => true,
}))
vi.mock('../../data/hooks/useReglasPrecio', () => ({ useReglasPrecio: () => [] }))
vi.mock('../../data/hooks/useInfoMayoreo', () => ({ useInfoMayoreo: () => ({}) }))
vi.mock('../../app/AvisoAhorroVolumen', () => ({ AvisoAhorroVolumen: () => null }))
import { NuevaCotizacion } from './NuevaCotizacion'
beforeEach(() => { cleanup(); localStorage.clear() })

describe('<NuevaCotizacion> desde Punto de venta', () => {
  it('arranca con el carrito de la caja y lo manda al servidor tal cual', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { id: 'c1', folio: 'C-2000', lineas: [], total: 0, vigente_hasta: new Date().toISOString(), notas: null } }))
    render(<NuevaCotizacion customer={{ id: 'cu1', name: 'Alejandro Ramírez' }} initialCart={{ p1: 7, p2: 2 }} cliente={{ crear } as never} onClose={() => {}} />)
    expect(screen.queryByText(/Recuperamos/)).toBeNull()   // no es un borrador: viene de la caja
    fireEvent.click(screen.getByTestId('cot-crear'))
    await waitFor(() => expect(crear).toHaveBeenCalled())
    expect((crear.mock.calls[0] as unknown[])[0]).toBe('cu1')
    expect(((crear.mock.calls[0] as unknown[])[1] as Array<{ product_id: string; qty: number }>).sort((a, b) => a.product_id.localeCompare(b.product_id))).toEqual([{ product_id: 'p1', qty: 7 }, { product_id: 'p2', qty: 2 }])
  })
  it('EDITAR: guarda una nueva con los cambios y cancela la anterior (5 dic, Roberto)', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { id: 'c2', folio: 'C-2001', lineas: [], total: 0, vigente_hasta: new Date().toISOString(), notas: null } }))
    const cancelar = vi.fn(async () => ({ ok: true as const, data: { idempotente: false } }))
    render(<NuevaCotizacion customer={{ id: 'cu1', name: 'Gema Macías' }} initialCart={{ p1: 1 }} reemplaza={{ id: 'c1', folio: 'C-2000' }} cliente={{ crear, cancelar } as never} onClose={() => {}} />)
    expect(screen.getByText('Editar cotización C-2000')).toBeTruthy()
    fireEvent.click(screen.getByTestId('cot-crear'))
    await waitFor(() => expect(cancelar).toHaveBeenCalledWith('c1'))
    expect(await screen.findByTestId('cot-msg')).toHaveTextContent(/C-2001.*C-2000 se canceló/)
  })
  it('la cantidad se escribe con número, no solo con clics (7 dic, Roberto)', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { id: 'c3', folio: 'C-2002', lineas: [], total: 0, vigente_hasta: new Date().toISOString(), notas: null } }))
    render(<NuevaCotizacion customer={{ id: 'cu1', name: 'Roberto' }} initialCart={{ p1: 1 }} cliente={{ crear } as never} onClose={() => {}} />)
    const campo = screen.getByLabelText('Cantidad de INNOTOX 100 UI') as HTMLInputElement
    fireEvent.change(campo, { target: { value: '' } })          // borrar para escribir: no desaparece
    expect(screen.getByLabelText('Cantidad de INNOTOX 100 UI')).toBeTruthy()
    fireEvent.change(campo, { target: { value: '50' } })
    fireEvent.blur(campo)
    expect((screen.getByLabelText('Cantidad de INNOTOX 100 UI') as HTMLInputElement).value).toBe('50')
    fireEvent.click(screen.getByTestId('cot-crear'))
    await waitFor(() => expect(crear).toHaveBeenCalled())
    expect((crear.mock.calls[0] as unknown[])[1]).toEqual([{ product_id: 'p1', qty: 50 }])
  })
})
