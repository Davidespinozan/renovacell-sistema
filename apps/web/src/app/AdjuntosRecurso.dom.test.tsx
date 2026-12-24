// @vitest-environment jsdom
// ADJUNTOS EN SOLICITUDES DE RECURSO (18 dic 2026, Roberto): adjuntar formatos o referencias al pedir un arte.
import React, { useState } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../lib/supabase', () => ({ hasSupabase: false, supabase: {} }))
vi.mock('../lib/uploads', () => ({ comprimirImagen: async (f: File) => f }))
import { ElegirAdjuntos } from './AdjuntosRecurso'
import type { AdjuntoRecurso } from '../data/store/resourcesStore'

beforeEach(() => { cleanup(); (URL as unknown as { createObjectURL: (f: File) => string }).createObjectURL = (f: File) => `blob:${f.name}` })
function Prueba() {
  const [a, setA] = useState<AdjuntoRecurso[]>([])
  return <><ElegirAdjuntos value={a} onChange={setA} /><pre data-testid="valor">{JSON.stringify(a)}</pre></>
}

describe('Adjuntar archivos a una solicitud de recurso', () => {
  it('sube una imagen y un PDF, los muestra y se pueden quitar', async () => {
    render(<Prueba />)
    const img = new File(['x'], 'referencia.png', { type: 'image/png' })
    const pdf = new File(['%PDF'], 'formato.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('rr-adjuntar'), { target: { files: [img, pdf] } })
    await waitFor(() => expect(screen.getAllByTestId('rr-adjunto')).toHaveLength(2))
    expect(screen.getByRole('img').getAttribute('alt')).toBe('referencia.png')
    expect(screen.getByText('formato.pdf')).toBeTruthy()
    fireEvent.click(screen.getAllByTestId('rr-adjunto-quitar')[0])
    expect(JSON.parse(screen.getByTestId('valor').textContent!)).toEqual([{ url: 'blob:formato.pdf', nombre: 'formato.pdf', tipo: 'application/pdf' }])
  })
  it('no acepta archivos de más de 10 MB y lo dice', async () => {
    render(<Prueba />)
    const grande = new File(['x'], 'enorme.pdf', { type: 'application/pdf' })
    Object.defineProperty(grande, 'size', { value: 11 * 1024 * 1024 })
    fireEvent.change(screen.getByTestId('rr-adjuntar'), { target: { files: [grande] } })
    await waitFor(() => expect(screen.getByTestId('rr-adjuntos-error').textContent).toMatch(/10 MB/))
    expect(screen.queryAllByTestId('rr-adjunto')).toHaveLength(0)
  })
  it('acepta hasta 10 archivos de una vez y avisa de los que no caben', async () => {
    render(<Prueba />)
    const muchos = Array.from({ length: 12 }, (_, i) => new File(['x'], `ref${i + 1}.png`, { type: 'image/png' }))
    fireEvent.change(screen.getByTestId('rr-adjuntar'), { target: { files: muchos } })
    await waitFor(() => expect(screen.getAllByTestId('rr-adjunto')).toHaveLength(10))
    expect(screen.getByTestId('rr-adjuntos-error').textContent).toMatch(/hasta 10 archivos: 2 se quedaron fuera/)
    expect(screen.queryByTestId('rr-adjuntar')).toBeNull()
  })
})
