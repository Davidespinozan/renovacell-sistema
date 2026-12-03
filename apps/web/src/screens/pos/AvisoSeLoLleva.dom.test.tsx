// @vitest-environment jsdom
// ¿SE LO LLEVA HOY? (3 dic 2026): con cliente que tiene domicilios y «Se lo lleva ahora», la Caja lo recuerda (sin bloquear).
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { AvisoSeLoLleva } from './AvisoSeLoLleva'

beforeEach(cleanup)
const loc = (x: Record<string, unknown> = {}) => ({ id: 'l1', active: true, line1: 'Av. Obregón 123', ...x }) as never

describe('<AvisoSeLoLleva>', () => {
  it('cliente con domicilios guardados: muestra el recordatorio', async () => {
    const listar = vi.fn(async () => [loc()])
    render(<AvisoSeLoLleva customerId="c1" listar={listar} />)
    expect(await screen.findByTestId('pos-aviso-se-lo-lleva')).toHaveTextContent('¿Se lo lleva hoy? Si es envío, elige «Enviar o recoger».')
    expect(listar).toHaveBeenCalledWith('c1')
  })
  it('sin cliente, sin domicilios o solo inactivos: no dice nada', async () => {
    const listar = vi.fn(async () => [])
    const { rerender } = render(<AvisoSeLoLleva customerId={null} listar={listar} />)
    expect(listar).not.toHaveBeenCalled()
    rerender(<AvisoSeLoLleva customerId="c2" listar={listar} />)
    await waitFor(() => expect(listar).toHaveBeenCalledWith('c2'))
    expect(screen.queryByTestId('pos-aviso-se-lo-lleva')).toBeNull()
    const inactivos = vi.fn(async () => [loc({ active: false })])
    rerender(<AvisoSeLoLleva customerId="c3" listar={inactivos} />)
    await waitFor(() => expect(inactivos).toHaveBeenCalled())
    expect(screen.queryByTestId('pos-aviso-se-lo-lleva')).toBeNull()
  })
  it('la Caja lo muestra solo con «Se lo lleva ahora»', () => {
    const caja = readFileSync(resolve(__dirname, 'Caja.tsx'), 'utf8')
    expect(caja).toContain("{entrega === 'ahora' && <AvisoSeLoLleva customerId={client?.id} />}")
  })
})
