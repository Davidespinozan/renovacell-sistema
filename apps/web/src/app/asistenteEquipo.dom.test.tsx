// @vitest-environment jsdom
// ASISTENTE DEL EQUIPO · el panel pregunta con el historial de la plática, muestra **negritas** y listas, y explica errores.
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { AsistenteEquipo, mensajeError, agruparPlaticas } from './AsistenteEquipo'

afterEach(cleanup)
describe('Pregúntale al sistema', () => {
  it('abre, pregunta, muestra la respuesta y manda el historial en la siguiente', async () => {
    const invocar = vi.fn()
      .mockResolvedValueOnce({ data: { ok: true, respuesta: 'Le tocó a **Alejandra** por reparto:\n- no estaba ligada a su ficha\n- Roberto no la inició a tiempo' }, error: null })
      .mockResolvedValueOnce({ data: { ok: true, respuesta: 'Usa «+ → Vincular a un cliente».' }, error: null })
    render(<AsistenteEquipo invocar={invocar} pantalla="g_conversaciones" />)
    fireEvent.click(screen.getByTestId('ae-abrir'))
    fireEvent.change(screen.getByTestId('ae-texto'), { target: { value: '¿Por qué le tocó a Alejandra?' } })
    fireEvent.click(screen.getByTestId('ae-enviar'))
    await waitFor(() => expect(invocar).toHaveBeenCalledWith('asistente-equipo', { body: { pregunta: '¿Por qué le tocó a Alejandra?', historial: [], pantalla: 'g_conversaciones', conversacion: expect.any(String) } }))
    const r = await screen.findByTestId('ae-msg-asistente')
    expect(r.querySelector('b')?.textContent).toBe('Alejandra')
    expect(r.querySelectorAll('li')).toHaveLength(2)
    fireEvent.change(screen.getByTestId('ae-texto'), { target: { value: '¿Cómo lo arreglo?' } })
    fireEvent.keyDown(screen.getByTestId('ae-texto'), { key: 'Enter' })
    await waitFor(() => expect(invocar).toHaveBeenCalledTimes(2))
    expect((invocar.mock.calls[1][1] as { body: { historial: unknown[] } }).body.historial).toEqual([
      { rol: 'persona', texto: '¿Por qué le tocó a Alejandra?' },
      { rol: 'asistente', texto: 'Le tocó a **Alejandra** por reparto:\n- no estaba ligada a su ficha\n- Roberto no la inició a tiempo' },
    ])
  })
  it('ejemplos de un toque y error del servidor en palabras (no entra al historial)', async () => {
    const invocar = vi.fn().mockResolvedValueOnce({ data: null, error: { context: { status: 429 } } }).mockResolvedValueOnce({ data: { ok: true, respuesta: 'ok' }, error: null })
    render(<AsistenteEquipo invocar={invocar} />)
    fireEvent.click(screen.getByTestId('ae-abrir'))
    fireEvent.click(screen.getAllByTestId('ae-ejemplo')[0])
    expect(await screen.findByText(/muchas preguntas seguidas/)).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('ae-texto'), { target: { value: 'otra' } })
    fireEvent.click(screen.getByTestId('ae-enviar'))
    await waitFor(() => expect(invocar).toHaveBeenCalledTimes(2))
    expect((invocar.mock.calls[1][1] as { body: { historial: unknown[] } }).body.historial).toEqual([{ rol: 'persona', texto: '¿Cómo paso una conversación a otro vendedor?' }])
  })
  it('mensajes de error', () => {
    expect(mensajeError({ context: { status: 501 } })).toMatch(/no está configurado/)
    expect(mensajeError(new Error('x'))).toMatch(/No pude responder/)
  })
  it('historial: agrupa por plática, la más reciente primero, y se retoma con su mismo id', async () => {
    const filas = [
      { conversacion: 'a', pregunta: '¿Cómo cancelo?', respuesta: 'Con «Solicitar cancelación».', error: null, created_at: '2026-12-10T10:00:00Z' },
      { conversacion: 'b', pregunta: '¿Dónde veo lo entregado?', respuesta: 'En «Entregados».', error: null, created_at: '2026-12-10T12:00:00Z' },
      { conversacion: 'a', pregunta: '¿Y si ya pagó?', respuesta: 'Se genera el reembolso.', error: null, created_at: '2026-12-10T10:05:00Z' },
      { conversacion: null, pregunta: 'vieja', respuesta: 'x', error: null, created_at: '2026-12-01T10:00:00Z' },
    ]
    const p = agruparPlaticas(filas)
    expect(p.map((x) => x.id)).toEqual(['b', 'a'])
    expect(p[1].titulo).toBe('¿Cómo cancelo?'); expect(p[1].msgs.map((m) => m.texto)).toEqual(['¿Cómo cancelo?', 'Con «Solicitar cancelación».', '¿Y si ya pagó?', 'Se genera el reembolso.'])
    const invocar = vi.fn().mockResolvedValue({ data: { ok: true, respuesta: 'Sí.' }, error: null })
    render(<AsistenteEquipo invocar={invocar} leerHistorial={async () => p} />)
    fireEvent.click(screen.getByTestId('ae-abrir'))
    fireEvent.click(screen.getByTestId('ae-historial'))
    const items = await screen.findAllByTestId('ae-platica')
    expect(items).toHaveLength(2)
    fireEvent.click(items[1])
    expect(screen.getAllByTestId('ae-msg-persona')).toHaveLength(2)
    fireEvent.change(screen.getByTestId('ae-texto'), { target: { value: '¿Y luego?' } })
    fireEvent.click(screen.getByTestId('ae-enviar'))
    await waitFor(() => expect(invocar).toHaveBeenCalled())
    expect(invocar.mock.calls[0][1].body).toMatchObject({ conversacion: 'a', historial: expect.arrayContaining([{ rol: 'persona', texto: '¿Cómo cancelo?' }]) })
    fireEvent.click(screen.getByTestId('ae-nueva'))
    expect(screen.queryAllByTestId('ae-msg-persona')).toHaveLength(0)
  })
  it('FASE 2: aviso del día una sola vez; tocar un pendiente abre y pregunta', async () => {
    localStorage.clear()
    const leerPendientes = vi.fn().mockResolvedValue([{ tema: 'por_facturar', total: 3, texto: '3 ventas por facturar', pregunta: '¿Qué ventas faltan por facturar este mes?' }])
    const invocar = vi.fn().mockResolvedValue({ data: { ok: true, respuesta: 'Son 3.' }, error: null })
    const { unmount } = render(<AsistenteEquipo invocar={invocar} rol="admin" uid="u1" nombre="Claudia" leerPendientes={leerPendientes} />)
    expect(await screen.findByTestId('ae-aviso')).toHaveTextContent('Hola, Claudia')
    fireEvent.click(screen.getByTestId('ae-aviso-item'))
    await waitFor(() => expect(invocar).toHaveBeenCalledWith('asistente-equipo', { body: expect.objectContaining({ pregunta: '¿Qué ventas faltan por facturar este mes?' }) }))
    unmount()
    render(<AsistenteEquipo invocar={invocar} rol="admin" uid="u1" nombre="Claudia" leerPendientes={leerPendientes} />)
    await waitFor(() => expect(leerPendientes).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('ae-aviso')).toBeNull()
  })
  it('FASE 3: muestra el botón que preparó el robot y lo abre', async () => {
    const abrirBoton = vi.fn()
    const invocar = vi.fn().mockResolvedValue({ data: { ok: true, respuesta: 'Abajo te dejé el botón.', botones: [{ tipo: 'abrir_factura', folio: 'S580724' }, { tipo: 'x', folio: 'S1' }] }, error: null })
    render(<AsistenteEquipo invocar={invocar} abrirBoton={abrirBoton} />)
    fireEvent.click(screen.getByTestId('ae-abrir'))
    fireEvent.change(screen.getByTestId('ae-texto'), { target: { value: 'factura S580724' } })
    fireEvent.click(screen.getByTestId('ae-enviar'))
    const b = await screen.findAllByTestId('ae-boton')
    expect(b).toHaveLength(1)
    expect(b[0]).toHaveTextContent('Abrir la factura de S580724')
    fireEvent.click(b[0])
    expect(abrirBoton).toHaveBeenCalledWith({ tipo: 'abrir_factura', folio: 'S580724' })
  })
})
