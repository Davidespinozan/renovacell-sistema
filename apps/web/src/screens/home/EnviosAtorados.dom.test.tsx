// @vitest-environment jsdom
// Envíos atorados en el Inicio de Ventas (16 dic 2026, Toño). Datos inventados.
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const lista = vi.hoisted(() => ({ v: [] as unknown[] }))
vi.mock('../../data/ops/enviosAtorados', async (orig) => ({
  ...(await orig<typeof import('../../data/ops/enviosAtorados')>()),
  useEnviosAtorados: () => ({ lista: lista.v, error: null, recargar: async () => {} }),
}))
import { EnviosAtorados } from './EnviosAtorados'

afterEach(cleanup)
describe('EnviosAtorados', () => {
  it('sin atorados no ocupa lugar', () => {
    lista.v = []
    const { container } = render(<EnviosAtorados />)
    expect(container.textContent).toBe('')
  })
  it('lista con motivo, guía, rastreo y vendedor solo para el equipo', () => {
    lista.v = [{ order_id: 'o1', folio: 'S000001', tipo: 'vencido', motivo: 'Ya pasó su fecha estimada (15/12) y no se ha entregado', desde: null,
      paqueteria: 'DHL (T1)', guia: '1234567890', cliente: 'ANA RUIZ', telefono: null, vendedor: 'Pedro Prueba',
      seguimiento: { rastreo: { estado: 'en_reparto', descripcion: 'Sale a entrega', synced_at: '2026-12-16T20:00:00Z' }, eventos: [{ ocurrido_at: '2026-12-16T18:00:00Z', codigo: 'OD', descripcion: 'Sale a entrega', lugar: 'Durango' }] } }]
    render(<EnviosAtorados equipo />)
    expect(screen.getByText('Envíos atorados del equipo')).toBeTruthy()
    expect(screen.getByTestId('envio-atorado').textContent).toContain('guía 1234567890')
    expect(screen.getByTestId('envio-atorado').textContent).toContain('Pedro Prueba')
    expect(screen.getByTestId('rastreo-estado').textContent).toContain('En reparto')
    expect(screen.getByTestId('rastreo-ver-historial')).toBeTruthy()
    cleanup(); render(<EnviosAtorados />)
    expect(screen.getByText('Tus envíos atorados')).toBeTruthy()
    expect(screen.getByTestId('envio-atorado').textContent).not.toContain('Pedro Prueba')
  })
})
