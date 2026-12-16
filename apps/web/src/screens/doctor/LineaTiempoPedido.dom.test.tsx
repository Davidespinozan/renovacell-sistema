// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LineaTiempoPedido } from './LineaTiempoPedido'

describe('Línea de tiempo del pedido', () => {
  it('carga al abrir (una vez), muestra cada paso con fecha; "creado" dice Pedido registrado', async () => {
    const leer = vi.fn(async () => [
      { fecha: '2026-12-08T00:00:58Z', tipo: 'creado', texto: 'Hiciste el pedido' },
      { fecha: '2026-12-08T00:00:59Z', tipo: 'pago', texto: 'Pago recibido: $13,125.00 con tarjeta' },
      { fecha: null, tipo: 'cancelado', texto: 'Pedido cancelado' },
    ])
    render(<LineaTiempoPedido orderId="o1" leer={leer} />)
    expect(leer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('linea-tiempo-abrir'))
    const ev = await screen.findAllByTestId('linea-tiempo-evento')
    expect(ev.map((e) => e.textContent)).toEqual([expect.stringContaining('Pedido registrado'), expect.stringContaining('13,125.00'), 'Pedido cancelado'])
    fireEvent.click(screen.getByTestId('linea-tiempo-abrir')); fireEvent.click(screen.getByTestId('linea-tiempo-abrir'))
    expect(leer).toHaveBeenCalledTimes(1)
  })
  it('error al cargar', async () => {
    render(<LineaTiempoPedido orderId="o1" leer={async () => { throw new Error('x') }} />)
    fireEvent.click(screen.getByTestId('linea-tiempo-abrir'))
    await screen.findByText('No pudimos cargar el historial. Intenta de nuevo.')
  })
})
