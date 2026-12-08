// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { CoberturaCP } from './CoberturaCP'

beforeEach(cleanup)
describe('<CoberturaCP>', () => {
  it('consulta y muestra DHL y Estafeta', async () => {
    const consultar = vi.fn().mockResolvedValue({ ok: true, cobertura: {
      cp: '61600', salida: '2026-12-08',
      dhl: { ok: true, servicios: [{ codigo: 'N', nombre: 'EXPRESS DOMESTIC', costo: 300, llega_fecha: '2026-12-10', llega_at: '2026-12-10T18:00:00' }] },
      estafeta: { ok: true, municipio: 'PATZCUARO', estado: 'MICHOACAN', dias: ['Lunes', 'Martes'], servicios: ['Día Sig.'], diaSiguiente: true, ocurreForzoso: true },
    } })
    render(<CoberturaCP consultar={consultar} />)
    fireEvent.change(screen.getByTestId('cobertura-cp'), { target: { value: '61600' } })
    fireEvent.click(screen.getByTestId('cobertura-buscar'))
    await waitFor(() => expect(screen.getByTestId('cobertura-dhl').textContent).toContain('No llega al día siguiente'))
    expect(screen.getByTestId('cobertura-dhl').textContent).toContain('18:00')
    expect(screen.getByTestId('cobertura-estafeta').textContent).toContain('Tiene día siguiente')
    expect(screen.getByTestId('cobertura-estafeta').textContent).toContain('Ocurre forzoso')
    expect(consultar).toHaveBeenCalledWith('61600')
  })
  it('muestra el error', async () => {
    render(<CoberturaCP consultar={vi.fn().mockResolvedValue({ ok: false, error: 'No se pudo consultar la cobertura.' })} />)
    fireEvent.change(screen.getByTestId('cobertura-cp'), { target: { value: '58000' } })
    fireEvent.click(screen.getByTestId('cobertura-buscar'))
    await waitFor(() => expect(screen.getByTestId('cobertura-error')).toBeTruthy())
  })
})
