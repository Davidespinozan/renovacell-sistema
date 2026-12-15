// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { recordar, recuperar, olvidarTodo } from './recuerdo'

describe('recuerdo de la pestaña', () => {
  beforeEach(() => sessionStorage.clear())
  it('devuelve lo último solo al mismo usuario', () => {
    recordar('pedidos', 'u1', [1, 2])
    expect(recuperar('pedidos', 'u1')).toEqual([1, 2])
    expect(recuperar('pedidos', 'u2')).toBeNull()
    expect(recuperar('pedidos', null)).toBeNull()
  })
  it('sin usuario no guarda nada; al salir se borra todo', () => {
    recordar('pedidos', null, [1])
    expect(sessionStorage.length).toBe(0)
    recordar('pedidos', 'u1', [1]); recordar('dinero', 'u1', [2]); sessionStorage.setItem('otra', 'x')
    olvidarTodo()
    expect(recuperar('pedidos', 'u1')).toBeNull(); expect(recuperar('dinero', 'u1')).toBeNull()
    expect(sessionStorage.getItem('otra')).toBe('x')
  })
})
