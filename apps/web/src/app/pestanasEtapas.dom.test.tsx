// @vitest-environment jsdom
// ETAPAS (1 dic 2026) · Pedidos por etapa: los avisos y la pestaña recordada que apuntan a una pantalla de dentro abren su etapa.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
vi.mock('../data/ops/usoPantallas', () => ({ registrarUso: () => {} }))
import { Pestanas, pedirPestana, type PestanaDef } from './Pestanas'

const P = (k: string) => ({ key: k, label: k, render: () => <div data-testid={`pantalla-${k}`}>{k}</div> })
const PESTANAS: PestanaDef[] = [P('surtido'), { key: 'etapa_enviar', label: 'Por enviar', hijos: [P('cola'), P('guia'), P('despacho')] }, { key: 'etapa_camino', label: 'En camino', hijos: [P('seguimiento')] }, P('para_recoger')]
beforeEach(() => { cleanup(); localStorage.clear() })

describe('Pestanas por etapa', () => {
  it('un aviso a «guia» abre «Por enviar» con Guías elegida', () => {
    pedirPestana('gx', 'guia')
    render(<Pestanas grupo="gx" pestanas={PESTANAS} />)
    expect(screen.getByTestId('pestana-etapa_enviar').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('pantalla-guia')).toBeInTheDocument()
  })
  it('la pestaña recordada de antes («despacho») abre su etapa', () => {
    localStorage.setItem('rc_pestana_gx', 'despacho')
    render(<Pestanas grupo="gx" pestanas={PESTANAS} />)
    expect(screen.getByTestId('pantalla-despacho')).toBeInTheDocument()
  })
  it('la etapa muestra su segunda fila y se cambia entre pantallas', () => {
    render(<Pestanas grupo="gx" pestanas={PESTANAS} />)
    fireEvent.click(screen.getByTestId('pestana-etapa_camino'))
    expect(screen.getByTestId('pantalla-seguimiento')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('pestana-etapa_enviar'))
    fireEvent.click(screen.getByTestId('pestana-despacho'))
    expect(screen.getByTestId('pantalla-despacho')).toBeInTheDocument()
  })
})
