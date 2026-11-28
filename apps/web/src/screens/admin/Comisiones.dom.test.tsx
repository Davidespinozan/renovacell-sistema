// @vitest-environment jsdom
// Prueba de humo del panel de Metas y comisiones (modo mock: roster de vendedores +
// metas sembradas). Verifica que renderiza, muestra la tasa y calcula por vendedor.
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { Comisiones } from './Comisiones'

beforeEach(cleanup)

describe('<Comisiones>', () => {
  it('renderiza el encabezado, la regla en palabras, los periodos y la tabla por vendedor (ya no por línea)', () => {
    render(<Comisiones />)
    expect(screen.getByText('Comercial · Metas y comisiones')).toBeInTheDocument()
    expect(screen.getByTestId('comisiones-regla')).toHaveTextContent('Cada vendedor cobra su % sobre los productos de sus ventas ya pagadas')
    expect(screen.queryByText(/Home Care:/)).toBeNull()
    for (const k of ['mes', 'pasado', 'trimestre', 'semestre', 'anio']) expect(screen.getByTestId(`periodo-${k}`)).toBeInTheDocument()
    expect(screen.getByText('Por vendedor')).toBeInTheDocument()
  })

  it('lista a los vendedores activos con su meta editable', () => {
    render(<Comisiones />)
    // Roster mock: Lucía · Ventas y Diego · Ventas (rol pos, activos).
    expect(screen.getAllByText(/Lucía/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Diego/).length).toBeGreaterThan(0)
    // La meta sembrada de ventas1 es 80000 → aparece en su input editable.
    expect(screen.getByDisplayValue('80000')).toBeInTheDocument()
  })
})
