// @vitest-environment jsdom
// NOTAS DEL PEDIDO (7 dic 2026, Roberto: «una manera de ponerle una nota a los pedidos para avisarle a Almacén algo, por
// ejemplo que no le den salida porque van a aumentar el pedido»). En modo demostración las notas viven en memoria.
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { NotasDelPedido, MarcaNota } from './NotasDelPedido'
import { resumirNotas, type NotaPedido } from '../data/ops/notasPedido'

beforeEach(cleanup)

describe('Notas del pedido', () => {
  // DETENIDOS (18 dic 2026, Alberto): «No darle salida» ya no se cierra con un botón en la nota; el pedido se libera al
  // confirmar el envío con su fecha (ConfirmarEnvio). Las notas normales sí se marcan resueltas.
  it('agrega una nota que pide no darle salida; no trae botón para liberarlo (se libera al confirmar el envío)', async () => {
    render(<NotasDelPedido orderId="o-nota-1" />)
    fireEvent.click(await screen.findByTestId('notas-agregar'))
    fireEvent.change(screen.getByTestId('notas-texto'), { target: { value: 'No le den salida, va a aumentar el pedido' } })
    fireEvent.click(screen.getByTestId('notas-check-esperar'))
    fireEvent.click(screen.getByTestId('notas-guardar'))
    await waitFor(() => expect(screen.getByTestId('notas-esperar').textContent).toBe('No darle salida'))
    expect(screen.getByTestId('notas-fila').textContent).toContain('va a aumentar el pedido')
    expect(screen.queryByTestId('notas-resolver')).toBeNull()
  })

  it('una nota normal se marca resuelta', async () => {
    render(<NotasDelPedido orderId="o-nota-3" />)
    fireEvent.click(await screen.findByTestId('notas-agregar'))
    fireEvent.change(screen.getByTestId('notas-texto'), { target: { value: 'El doctor pidió factura' } })
    fireEvent.click(screen.getByTestId('notas-guardar'))
    fireEvent.click(await screen.findByTestId('notas-resolver'))
    await waitFor(() => expect(screen.getByText('1 resuelta')).toBeTruthy())
  })

  it('no guarda una nota vacía', async () => {
    render(<NotasDelPedido orderId="o-nota-2" abrirForm />)
    expect((screen.getByTestId('notas-guardar') as HTMLButtonElement).disabled).toBe(true)
  })

  it('resume por pedido: cuenta abiertas y «esperar» gana', () => {
    const n = (x: Partial<NotaPedido>): NotaPedido => ({ id: Math.random().toString(), order_id: 'a', texto: 't', esperar: false, autor_id: 'u', created_at: '2026-12-07T10:00:00Z', resuelta_at: null, resuelta_por: null, ...x })
    const r = resumirNotas([n({}), n({ esperar: true, texto: 'espera' }), n({ order_id: 'b' }), n({ order_id: 'c', esperar: true, resuelta_at: '2026-12-07T11:00:00Z' })])
    expect(r.a).toMatchObject({ notas: 2, esperar: true, ultima: 'espera', detencion: 'otro', desde: '2026-12-07T10:00:00Z' })
    expect(r.b.esperar).toBe(false)
    expect(r.c).toBeUndefined()
  })

  it('marca del renglón: roja si pide esperar', () => {
    render(<MarcaNota r={{ notas: 1, esperar: true, ultima: 'x' }} />)
    expect(screen.getByTestId('marca-nota-esperar').textContent).toBe('No darle salida')
  })

  it('Almacén no puede preparar ni meter al lote un pedido con «No darle salida»', () => {
    const surtido = readFileSync(resolve(__dirname, '../screens/warehouse/Surtido.tsx'), 'utf8')
    expect(surtido).toContain('notas[o.id]?.esperar')
    expect(surtido).toMatch(/enLote = \(o: OrderWithItems\) => fulfillable\[o\.id\] && !notas\[o\.id\]\?\.esperar/)
    const hoy = readFileSync(resolve(__dirname, '../screens/warehouse/HoyAlmacen.tsx'), 'utf8')
    expect(hoy).toContain("if (notas[o.id]?.esperar) return <span")
    expect(hoy).toContain("&& !notas[o.id]?.esperar)")
  })
})
