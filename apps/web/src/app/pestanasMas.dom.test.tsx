// @vitest-environment jsdom
// MENOS PESTAÑAS (5 dic 2026, botones con lógica parte 3): las menos usadas van en «Más ▾» sin perder nada.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
vi.mock('../data/ops/usoPantallas', () => ({ registrarUso: () => {} }))
import { Pestanas, pedirPestana, type PestanaDef } from './Pestanas'

const P = (k: string, mas = false): PestanaDef => ({ key: k, label: k.toUpperCase(), mas, render: () => <div data-testid={`pantalla-${k}`}>{k}</div> })
const PESTANAS = [P('a'), P('b'), P('c', true), P('d', true)]
beforeEach(() => { cleanup(); localStorage.clear() })

describe('Pestanas con «Más»', () => {
  it('a la vista solo las principales; «Más» abre el menú y elige otra', () => {
    render(<Pestanas grupo="gm" pestanas={PESTANAS} />)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['A', 'B', 'Más ▾'])
    expect(screen.getByTestId('pestana-mas-menu')).not.toBeVisible()
    fireEvent.click(screen.getByTestId('pestana-mas'))
    expect(screen.getByTestId('pestana-mas-menu')).toBeVisible()
    fireEvent.click(screen.getByTestId('pestana-d'))
    expect(screen.getByTestId('pantalla-d')).toBeInTheDocument()
    expect(screen.getByTestId('pestana-mas')).toHaveTextContent('Más: D')
    expect(screen.getByTestId('pestana-mas').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('pestana-mas-menu')).not.toBeVisible()
    expect(localStorage.getItem('rc_pestana_gm')).toBe('d')
  })
  it('un aviso o enlace a una pestaña de «Más» la abre igual', () => {
    pedirPestana('gm', 'c')
    render(<Pestanas grupo="gm" pestanas={PESTANAS} />)
    expect(screen.getByTestId('pantalla-c')).toBeInTheDocument()
    expect(screen.getByTestId('pestana-mas')).toHaveTextContent('Más: C')
  })
})
