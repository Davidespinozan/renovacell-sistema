// @vitest-environment jsdom
// QUÉ HACER (10 dic 2026): un pendiente de Inicio con casos abre una hoja con qué hacer y los casos exactos; cada caso abre
// su pedido (pantalla + filtro) y «Ver todo» abre la pantalla completa. Sin casos, va directo como antes.
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
vi.mock('./admin/FacturarDesdeVenta', () => ({ VentanaFactura: ({ order }: { order: { external_ref: string } }) => <div data-testid="ventana-factura-falsa">{order.external_ref}</div> }))
import { ListaTareas, type Task } from './Bandeja'
import { tomarFiltro } from '../data/store/filtroInicial'

afterEach(cleanup)
const atorados: Task = { id: 'atorados', icon: 'truck', title: 'Envíos atorados', detail: 'x', count: 2, tone: 'dang', screen: 'seguimiento',
  queHacer: 'Abre cada uno y revisa el rastreo.', verTodo: 'Ver todo el seguimiento',
  items: [{ id: 'o1', titulo: 'S1 · Ana', motivo: 'Entrega vencida', abrir: { screen: 'seguimiento', filtro: 'pedido:o1' } }, { id: 'o2', titulo: 'S2 · Beto', motivo: 'Sin salir' }] }

describe('pendientes de Inicio con qué hacer', () => {
  it('abre la hoja con qué hacer y los casos; un caso abre su pedido', () => {
    const onGo = vi.fn()
    render(<ListaTareas tareas={[atorados]} onGo={onGo} />)
    fireEvent.click(screen.getByText('Envíos atorados'))
    expect(onGo).not.toHaveBeenCalled()
    expect(screen.getByTestId('tarea-quehacer')).toHaveTextContent('Abre cada uno y revisa el rastreo.')
    expect(screen.getAllByTestId('tarea-caso')).toHaveLength(2)
    expect(screen.getByText('Entrega vencida')).toBeTruthy()
    fireEvent.click(screen.getByText('S1 · Ana'))
    expect(onGo).toHaveBeenCalledWith('seguimiento')
    expect(tomarFiltro('seguimiento')).toBe('pedido:o1')
  })
  it('«Ver todo» abre la pantalla; sin casos va directo', () => {
    const onGo = vi.fn()
    render(<ListaTareas tareas={[atorados, { id: 'fiscal', icon: 'shield', title: 'Productos sin validar', detail: 'y', count: 1, tone: 'neu', screen: 'av_fiscal' }]} onGo={onGo} />)
    fireEvent.click(screen.getByText('Productos sin validar'))
    expect(onGo).toHaveBeenCalledWith('av_fiscal')
    fireEvent.click(screen.getByText('Envíos atorados'))
    fireEvent.click(screen.getByTestId('tarea-ver-todo'))
    expect(onGo).toHaveBeenLastCalledWith('seguimiento')
  })
  it('«Ventas por facturar»: tocar una venta abre su factura ahí mismo, sin cambiar de pantalla', async () => {
    const onGo = vi.fn()
    const pedido = { id: 'o9', external_ref: 'S9' } as never
    render(<ListaTareas tareas={[{ id: 'cfdi', icon: 'receipt', title: 'Ventas por facturar', detail: 'z', count: 1, tone: 'warn', screen: 'mis_ventas', queHacer: 'Toca cada venta.',
      items: [{ id: 'o9', titulo: 'S9 · Carla', motivo: 'Pagada · lista para timbrar', facturar: pedido }] }]} onGo={onGo} />)
    fireEvent.click(screen.getByText('Ventas por facturar'))
    fireEvent.click(screen.getByText('S9 · Carla'))
    expect(await screen.findByTestId('ventana-factura-falsa')).toHaveTextContent('S9')
    expect(onGo).not.toHaveBeenCalled()
  })
})
