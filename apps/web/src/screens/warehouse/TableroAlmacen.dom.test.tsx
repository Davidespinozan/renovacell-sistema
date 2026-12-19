// @vitest-environment jsdom
// TABLERO DE ALMACÉN · la auxiliar (Blanca) no ve costos (18 dic 2026, Alberto: «ella solo debe ver paquetes que han
// salido y cómo van, nada de costos»); el gerente sí. Lo que ella no tiene en su menú se muestra sin enlace.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const h = vi.hoisted(() => ({ role: 'warehouse' }))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: h.role, setScreen: vi.fn(), user: { name: 'Prueba', email: 'p@x' }, capabilities: [] }) }))
import { TableroAlmacen, KpisAlmacen, useKpisAlmacen } from './TableroAlmacen'

function Pantalla() { const k = useKpisAlmacen(); return <><KpisAlmacen k={k} /><TableroAlmacen k={k} /></> }

beforeEach(() => { cleanup(); try { localStorage.clear() } catch { /* sin almacenamiento */ } })

describe('<TableroAlmacen>', () => {
  it('el gerente ve los costos de envío y cada cifra abre su lista', () => {
    h.role = 'warehouse'
    render(<Pantalla />)
    expect(screen.getByTestId('tab-costos')).toBeTruthy()
    expect(screen.getByTestId('tab-kpi-camino').tagName).toBe('BUTTON')
  })
  it('la auxiliar ve paquetes y paqueterías, sin costos; «En camino» no es enlace porque no está en su menú', () => {
    h.role = 'packing'
    render(<Pantalla />)
    expect(screen.queryByTestId('tab-costos')).toBeNull()
    expect(screen.queryByText(/Costos de envío/)).toBeNull()
    expect(screen.getByTestId('tab-paquetes')).toBeTruthy()
    expect(screen.getByTestId('tab-paqueterias')).toBeTruthy()
    expect(screen.getByTestId('tab-kpi-camino').tagName).toBe('DIV')
    expect(screen.getByTestId('tab-kpi-enviar').tagName).toBe('BUTTON')
  })
})
