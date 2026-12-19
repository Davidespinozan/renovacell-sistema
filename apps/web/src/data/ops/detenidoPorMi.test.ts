// 18 dic 2026 (Alberto): «cuando yo sea el que le pico No dar salida, que sí me siga saliendo a mí, pero cuando el
// vendedor le dé, que no me salga».
import { describe, expect, it } from 'vitest'
import { ocultoEnAlmacen, detenidoPorMi, resumirNotas, type NotaPedido } from './notasPedido'

const nota = (autor: string, esperar = true): NotaPedido => ({ id: autor + Math.random(), order_id: 'o1', texto: 'x', esperar, autor_id: autor, created_at: '2026-12-18T10:00:00Z', resuelta_at: null, resuelta_por: null })

describe('detenciones de Almacén', () => {
  it('si yo lo detuve, lo sigo viendo (marcado); los demás no', () => {
    const r = resumirNotas([nota('alberto')]).o1
    expect(ocultoEnAlmacen(r, 'packed', 'alberto')).toBe(false)
    expect(detenidoPorMi(r, 'packed', 'alberto')).toBe(true)
    expect(ocultoEnAlmacen(r, 'packed', 'blanca')).toBe(true)
  })
  it('si lo detuvo el vendedor (o él y yo), no me sale', () => {
    expect(ocultoEnAlmacen(resumirNotas([nota('roberto')]).o1, 'paid', 'alberto')).toBe(true)
    expect(ocultoEnAlmacen(resumirNotas([nota('alberto'), nota('roberto')]).o1, 'paid', 'alberto')).toBe(true)
  })
  it('una nota sin «esperar» no esconde nada; un pedido que ya salió tampoco', () => {
    expect(ocultoEnAlmacen(resumirNotas([nota('roberto', false)]).o1, 'paid', 'alberto')).toBe(false)
    expect(ocultoEnAlmacen(resumirNotas([nota('roberto')]).o1, 'shipped', 'alberto')).toBe(false)
  })
})
