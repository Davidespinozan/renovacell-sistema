// @vitest-environment jsdom
// GASTOS FIJOS DEL MES (28 dic 2026). En producción había 6 gastos en toda la historia y los 6 eran gasolina: la
// utilidad salía inflada y nada avisaba. Se prueba que recuerde lo que falta, que prellene, que no invente montos y
// que no asiente nada por su cuenta.
import React from 'react'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const FIJOS = {
  v: [
    { id: 'f1', concepto: 'Renta', categoria: 'Renta', monto: 12000, dia: 1, nota: null, activo: true, orden: 100, capturado: 12500, veces: 1, falta: false },
    { id: 'f2', concepto: 'Nómina', categoria: 'Nómina', monto: 14000, dia: 15, nota: null, activo: true, orden: 100, capturado: 0, veces: 0, falta: true },
    { id: 'f3', concepto: 'Luz', categoria: 'Servicios', monto: null, dia: null, nota: null, activo: true, orden: 100, capturado: 0, veces: 0, falta: true },
  ] as unknown[],
}
const h = {
  guardar: vi.fn(async (_p?: Record<string, unknown>) => ({ ok: true as const, data: { id: 'x' } })),
  gasto: vi.fn(async (_p?: Record<string, unknown>) => ({ ok: true as const, gasto: {} as never })),
}
vi.mock('../../data/ops/gastosFijos', async (orig) => ({
  ...(await orig<typeof import('../../data/ops/gastosFijos')>()),
  listarGastosFijos: async () => ({ ok: true, data: FIJOS.v }),
  guardarGastoFijo: (p: never) => h.guardar(p),
}))
vi.mock('../../data/store/gastosStore', async (orig) => ({
  ...(await orig<typeof import('../../data/store/gastosStore')>()),
  addGasto: (p: never) => h.gasto(p),
}))

import { GastosFijos } from './GastosFijos'
import { avisoDelMes, type GastoFijo } from '../../data/ops/gastosFijos'

const pintar = () => render(<GastosFijos mes="2026-12-28" etiqueta="este mes" />)
beforeEach(() => { h.guardar.mockClear(); h.gasto.mockClear() })
afterEach(cleanup)

describe('gastos fijos del mes', () => {
  it('dice cuáles faltan y cuáles ya están, con lo que de verdad se pagó', async () => {
    pintar()
    expect(await screen.findAllByTestId('fijo-fila')).toHaveLength(3)
    const t = screen.getByTestId('gastos-fijos').textContent ?? ''
    expect(t).toContain('$12,500')       // la renta se pagó más de lo que suele ser
    expect(screen.getAllByTestId('fijo-falta')).toHaveLength(2)
    expect(t).toContain('la utilidad sale más alta de lo que es')
  })

  it('«Registrarlo» prellena con lo que suele ser, y lo que se guarda es el monto real', async () => {
    pintar()
    fireEvent.click((await screen.findAllByTestId('fijo-registrar'))[0])   // Nómina
    const monto = screen.getByTestId('fijo-registrar-monto') as HTMLInputElement
    expect(monto.value).toBe('14000')
    expect(screen.getByTestId('fijo-registrar-hoja').textContent).toContain('Suele ser $14,000')
    fireEvent.change(monto, { target: { value: '14350' } })
    fireEvent.click(screen.getByTestId('fijo-registrar-guardar'))
    await waitFor(() => expect(h.gasto).toHaveBeenCalled())
    expect(h.gasto.mock.calls[0][0]).toMatchObject({ concepto: 'Nómina', categoria: 'Nómina', monto: 14350, gasto_fijo_id: 'f2' })
  })

  it('un fijo sin monto no inventa nada: pide capturar lo que se pagó', async () => {
    pintar()
    fireEvent.click((await screen.findAllByTestId('fijo-registrar'))[1])   // Luz, sin monto
    expect((screen.getByTestId('fijo-registrar-monto') as HTMLInputElement).value).toBe('')
    expect(screen.getByTestId('fijo-registrar-hoja').textContent).toContain('Captura lo que se pagó')
  })

  it('sin gastos fijos sugiere los de siempre, sin inventar cuánto cuestan', async () => {
    const antes = FIJOS.v
    FIJOS.v = []
    pintar()
    expect(await screen.findByTestId('fijos-vacio')).toBeTruthy()
    fireEvent.click(screen.getByTestId('fijo-sugerido-renta'))
    expect((screen.getByTestId('fijo-concepto') as HTMLInputElement).value).toBe('Renta')
    expect((screen.getByTestId('fijo-monto') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByTestId('fijo-guardar'))
    await waitFor(() => expect(h.guardar).toHaveBeenCalled())
    expect(h.guardar.mock.calls[0][0]).toMatchObject({ concepto: 'Renta', categoria: 'Renta' })
    FIJOS.v = antes
  })

  it('el aviso de arriba nombra lo que falta, y calla cuando no falta nada', () => {
    const f = FIJOS.v as GastoFijo[]
    expect(avisoDelMes(f, 'Este mes')).toContain('falta capturar Nómina y Luz')
    expect(avisoDelMes(f.filter((x) => !x.falta), 'Este mes')).toBeNull()
    expect(avisoDelMes([], 'Este mes')).toBeNull()
  })

  it('el servidor: solo Dirección, y un gasto fijo no asienta nada por su cuenta', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415980000_gastos_fijos.sql'), 'utf8')
    expect(mig).toContain("public.auth_role() <> 'admin'")
    expect(mig).toContain('gasto_fijo_id')
    expect(mig).not.toContain('insert into public.expenses')      // nada se asienta solo
    expect(mig).toContain('no un cargo automático')
  })
})
