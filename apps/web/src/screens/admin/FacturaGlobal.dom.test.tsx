// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { FacturaGlobal, mesAnterior } from './FacturaGlobal'

vi.mock('../../lib/supabase', () => ({ hasSupabase: true, supabase: { functions: { invoke: vi.fn() } } }))
beforeEach(cleanup)

describe('pantalla factura global', () => {
  it('propone el mes anterior (enero → diciembre del año pasado)', () => {
    expect(mesAnterior('2026-12-02')).toEqual({ anio: 2026, mes: 11 })
    expect(mesAnterior('2027-01-03')).toEqual({ anio: 2026, mes: 12 })
  })
  it('muestra ventas, lo que falta y no deja timbrar si no está listo', async () => {
    const cliente = { globalPreparar: vi.fn(async () => ({ listo: false, configurado: true, entorno: 'produccion' as const, ventas: 34, ventas_total: 502560, faltantes: ['NABOTA 200 UI: su configuración fiscal no está validada.'], globales: [] })), globalTimbrar: vi.fn(), globalConciliar: vi.fn() }
    render(<FacturaGlobal cliente={cliente as never} />)
    await waitFor(() => expect(screen.getByTestId('fg-resumen').textContent).toMatch(/0 de 0 ventas marcadas/))
    expect(screen.getByTestId('fg-faltantes').textContent).toMatch(/no está validada/)
    expect((screen.getByTestId('fg-timbrar') as HTMLButtonElement).disabled).toBe(true)
  })
  it('solo entran las ventas marcadas: marca, recalcula y timbra con esas', async () => {
    const eleg = [{ order_id: 'o1', folio: 'S1', total: 100 }, { order_id: 'o2', folio: 'S2', total: 250 }]
    const globalPreparar = vi.fn(async (_a: number, _m: number, _f: unknown, sel: string[]) => ({ listo: sel.length > 0, configurado: true, entorno: 'produccion' as const, elegibles: eleg,
      ventas: sel.length, resumen: sel.length ? { conceptos: sel.length, subtotal: 1, iva: 0, total: 250, forma_pago: '01' } : null, faltantes: sel.length ? [] : ['Marca las ventas que entran a la factura global.'], globales: [] }))
    const globalTimbrar = vi.fn(async () => ({ status: 'timbrado', message: 'ok' }))
    render(<FacturaGlobal cliente={{ globalPreparar, globalTimbrar, globalConciliar: vi.fn() } as never} />)
    await waitFor(() => expect(screen.getAllByTestId('fg-venta')).toHaveLength(2))
    expect((screen.getByTestId('fg-timbrar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getAllByTestId('fg-venta')[1].querySelector('input')!)
    await waitFor(() => expect(globalPreparar).toHaveBeenLastCalledWith(expect.any(Number), expect.any(Number), null, ['o2']))
    expect(screen.getByTestId('fg-resumen').textContent).toMatch(/1 de 2 ventas marcadas/)
    expect(screen.getByTestId('fg-resumen').textContent).toMatch(/\$250/)
    await waitFor(() => expect((screen.getByTestId('fg-timbrar') as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByTestId('fg-timbrar').textContent).toMatch(/1 venta$/)
  })
})
