// @vitest-environment jsdom
// EXAMEN DEL ROBOTSITO · corre la lista pregunta por pregunta, muestra Bien/Mal por rol y el detalle de la respuesta.
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ExamenRobot } from './ExamenRobot'
import { EXAMEN_EQUIPO, leerVeredicto, promptJuez } from '../../../../../supabase/functions/_shared/ia/examenEquipo'

afterEach(cleanup)
describe('Examen del robot', () => {
  it('corre todas, califica y resume por rol', async () => {
    const lista = [{ id: 'd1', rol: 'admin', pregunta: '¿Cuánto vendimos?' }, { id: 'a1', rol: 'warehouse', pregunta: '¿Qué surto?' }]
    const invocar = vi.fn(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      if (body.lista) return { data: { ok: true, total: 2, preguntas: lista }, error: null }
      const i = body.indice as number
      return { data: { ...lista[i], respuesta: 'Respuesta **ok**', herramientas: ['operacion'], aprobado: i === 0, motivo: i === 0 ? 'Cumple' : 'Inventa' }, error: null }
    })
    render(<ExamenRobot invocar={invocar} />)
    fireEvent.click(screen.getByTestId('ex-correr'))
    await waitFor(() => expect(screen.getAllByTestId('ex-fila')).toHaveLength(2))
    expect(screen.getByTestId('ex-avance')).toHaveTextContent('2 de 2 · 1 bien · 1 por corregir')
    fireEvent.click(screen.getByText('¿Qué surto?'))
    expect(screen.getByText(/Consultó:/).parentElement).toHaveTextContent('operacion')
  })
  it('piezas del juez', () => {
    expect(EXAMEN_EQUIPO.length).toBeGreaterThanOrEqual(35)
    expect(new Set(EXAMEN_EQUIPO.map((p) => p.id)).size).toBe(EXAMEN_EQUIPO.length)
    expect(leerVeredicto('ok {"aprobado": false, "motivo": "Inventa un botón"}')).toEqual({ aprobado: false, motivo: 'Inventa un botón' })
    expect(leerVeredicto('nada')).toBeNull()
    expect(promptJuez(EXAMEN_EQUIPO[0], 'x', [])).toMatch(/HERRAMIENTAS CONSULTADAS: ninguna/)
  })
})
