// SOBRE PEDIDO EN EL CORREO (28 nov 2026): «Recibimos tu pedido / tu pago» dicen qué no está en almacén.
import { describe, it, expect } from 'vitest'
import { renderizar, listaSobrePedido } from '../../../../../supabase/functions/_shared/plantillas'
describe('correo sobre pedido', () => {
  it('lista legible', () => {
    expect(listaSobrePedido({ sobre_pedido: [{ nombre: 'Botox 100 UI', faltan: 2 }, { nombre: 'Nabota', faltan: 1 }] })).toBe('Botox 100 UI (2 piezas) y Nabota (1 pieza)')
    expect(listaSobrePedido({})).toBeNull()
  })
  it('pedido recibido lo avisa; sin sobre pedido queda igual', () => {
    expect(renderizar('pedido_recibido', { folio: 'S1', total: 100, sobre_pedido: [{ nombre: 'Botox', faltan: 2 }] }, 'Ana').texto).toMatch(/Botox \(2 piezas\) no está en nuestro almacén/)
    expect(renderizar('pedido_recibido', { folio: 'S1', total: 100 }, 'Ana').texto).not.toMatch(/almacén/)
  })
  it('pago recibido no promete que ya se prepara', () => {
    const t = renderizar('pago_recibido', { folio: 'S1', monto: 100, sobre_pedido: [{ nombre: 'Botox', faltan: 2 }] }, 'Ana').texto
    expect(t).toMatch(/todavía no llega/); expect(t).not.toMatch(/Ya estamos preparando/)
  })
})
