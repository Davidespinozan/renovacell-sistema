// @vitest-environment jsdom
// GASTOS SOLO DIRECCIÓN (28 dic 2026, David: «quitar los gastos dentro de repartidores y que todos los gastos los
// capture Dirección»). Se verifica lo que se le quita a quién y que la migración cierre el servidor, no solo la vista.
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const rol = { v: 'admin' as string }
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: rol.v }) }))
vi.mock('../../data/ops/costosEnvio', async (orig) => {
  const real = await orig<typeof import('../../data/ops/costosEnvio')>()
  return { ...real, costosEnvio: { resumen: async () => null, gastos: async () => [], guias: async () => [] } }
})
vi.mock('../../app/DeQuienEs', () => ({ DeQuienEs: () => null, usePersonasDeGasto: () => [] }))

import { CostosEnvio } from './CostosEnvio'

const leer = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8')

afterEach(cleanup)

describe('los gastos los captura Dirección', () => {
  it('Dirección sí ve «Registrar gasto de ruta»', async () => {
    rol.v = 'admin'
    render(<CostosEnvio />)
    expect(await screen.findByTestId('ce-registrar-gasto')).toBeTruthy()
    expect(screen.queryByTestId('ce-solo-direccion')).toBeNull()
  })

  it('Almacén y el chofer ya no lo ven, y la pantalla dice por qué', async () => {
    for (const r of ['warehouse', 'packing', 'driver']) {
      rol.v = r
      render(<CostosEnvio />)
      expect(screen.queryByTestId('ce-registrar-gasto')).toBeNull()
      expect((await screen.findByTestId('ce-solo-direccion')).textContent).toContain('Dirección')
      cleanup()
    }
  })

  it('«Mis entregas» del chofer ya no tiene «Registrar gasolina»', () => {
    const src = leer('../driver/MisEntregas.tsx')
    expect(src).not.toContain('chofer-registrar-gasolina')
    expect(src).not.toContain('RegistrarGasto')
  })

  it('la ventana de registrar ya no tiene modo chofer (se pregunta de quién es siempre)', () => {
    const src = leer('./CostosEnvio.tsx')
    expect(src).not.toContain('esChofer')
    expect(src).toContain('gasto-envio-chofer')
  })

  it('el servidor también lo cierra: capturar y cancelar piden Dirección', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415880000_gastos_solo_direccion.sql'), 'utf8')
    expect(mig).toContain('gasto_envio_registrar')
    expect(mig).toContain('gasto_envio_cancelar')
    expect(mig).toContain('GASTOS_SOLO_DIRECCION')
    expect(mig).toContain("v_rol <> ''admin''")
    // los gastos ya capturados siguen viéndose: la lista no se toca (solo se nombra en el comentario)
    expect(mig).toContain('todos siguen VIENDO los gastos')
    expect(mig.split('\n').filter((l) => l.includes('gastos_envio_lista') && !l.trimStart().startsWith('--'))).toEqual([])
  })
})
