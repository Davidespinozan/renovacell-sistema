// @vitest-environment jsdom
// AVISOS EN EL HILO (2 dic 2026, dueño: «solo veo a partir del gracias») · los avisos automáticos de WhatsApp que se le
// mandaron a la persona (pedido recibido, pago confirmado) aparecen en el hilo del personal, antes de su respuesta.
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChatCanonico } from './ChatCanonico'
import { ClienteChat } from '../../data/ops/chat'

afterEach(cleanup)
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

function montar(asesor = true) {
  const c = new ClienteChat(async (_f, { body }) => {
    if (body.action === 'leer') return { data: { conversation_id: 'WA', estado: 'abierta', modo: 'ai_active', rol: asesor ? 'asesor' : 'visitante', ultimo_seq: 2,
      mensajes: [{ id: 'm1', seq: 1, actor: 'visitor', content: 'Gracias', created_at: hace(10), propio: false },
                 { id: 'm2', seq: 2, actor: 'ai', content: 'Con gusto', created_at: hace(9), propio: false }] }, error: null }
    return { data: { ok: true }, error: null }
  }, () => null)
  const avisos = async () => [
    { id: 'a1', titulo: 'Pedido recibido S065354', plantilla: 'aviso_pedido_recibido', created_at: hace(17) },
    { id: 'a2', titulo: 'Pago confirmado S065354', plantilla: 'aviso_pago_confirmado', created_at: hace(17) },
  ]
  render(<ChatCanonico asesor={asesor} embebido conversationId="WA" cliente={c} conCarrito={false} respuestas={null} suscribir={null} intervaloMs={600_000} hiloDePersona={null} avisosDe={avisos} />)
}

describe('Avisos automáticos en el hilo', () => {
  it('el personal ve los avisos que se le mandaron, antes del «Gracias»', async () => {
    montar()
    expect(await screen.findByText(/Pedido recibido S065354/)).toBeTruthy()
    expect(screen.getAllByTestId('msg-aviso')).toHaveLength(2)
    const texto = screen.getByTestId('chat-canonico').textContent ?? ''
    expect(texto.indexOf('Pago confirmado S065354')).toBeLessThan(texto.indexOf('Gracias'))
  })
})
