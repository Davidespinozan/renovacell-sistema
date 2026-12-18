// @vitest-environment jsdom
// Envíos por definir en el Inicio de Ventas (16 dic 2026, Toño). Datos inventados.
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const lista = vi.hoisted(() => ({ v: [] as unknown[] }))
vi.mock('../../data/ops/enviosPorDefinir', () => ({ useEnviosPorDefinir: () => ({ lista: lista.v, recargar: async () => {} }) }))
import { EnviosPorDefinir } from './EnviosPorDefinir'

afterEach(cleanup)
describe('EnviosPorDefinir', () => {
  it('sin pendientes no ocupa lugar', () => {
    lista.v = []
    expect(render(<EnviosPorDefinir />).container.textContent).toBe('')
  })
  it('lista el pedido; el vendedor solo se muestra al equipo', () => {
    lista.v = [{ order_id: 'o1', folio: 'S000001', desde: '2026-12-16T20:00:00Z', status: 'paid', entrega: 'Envío por DHL', cliente: 'ANA RUIZ', vendedor: 'Pedro Prueba', esperando_mercancia: true }]
    render(<EnviosPorDefinir equipo />)
    expect(screen.getByText('Envíos detenidos del equipo')).toBeTruthy()   // DETENIDOS (18 dic 2026)
    expect(screen.getByTestId('envio-por-definir').textContent).toContain('Pedro Prueba')
    expect(screen.getByTestId('envio-por-definir').textContent).toContain('esperando mercancía')
    cleanup(); render(<EnviosPorDefinir />)
    expect(screen.getByText('Tus envíos detenidos')).toBeTruthy()
    expect(screen.getByTestId('envio-por-definir').textContent).not.toContain('Pedro Prueba')
  })
})
