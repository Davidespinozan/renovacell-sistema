// @vitest-environment jsdom
// Lista del Inicio sin scroll interno (15 dic 2026): 5 a la vista y «Ver los N restantes» abre todas.
import React from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ListaInicio } from './primitives'

const filas = (n: number) => Array.from({ length: n }, (_, i) => <div key={i} data-testid="f">{i}</div>)
describe('ListaInicio', () => {
  it('muestra 5, abre todas y vuelve a plegar', () => {
    render(<ListaInicio testid="l">{filas(10)}</ListaInicio>)
    expect(screen.getAllByTestId('f')).toHaveLength(5)
    fireEvent.click(screen.getByText('Ver los 5 restantes'))
    expect(screen.getAllByTestId('f')).toHaveLength(10)
    fireEvent.click(screen.getByText('Ver menos'))
    expect(screen.getAllByTestId('f')).toHaveLength(5)
  })
  it('si solo sobraría una, salen todas sin botón', () => {
    render(<ListaInicio>{filas(6)}</ListaInicio>)
    expect(screen.getAllByTestId('f')).toHaveLength(6)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
