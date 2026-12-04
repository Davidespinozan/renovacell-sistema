// CHAT DEL EQUIPO EN CELULAR (4 dic 2026, David: «el chat del equipo no tiene buen UX en móvil»): las burbujas y la hora
// se cortaban a la derecha y el botón de enviar quedaba fuera de la pantalla porque el hilo no podía encogerse.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(__dirname, '../../styles/chat.css'), 'utf8')

describe('chat del equipo cabe en el celular', () => {
  it('el hilo, su encabezado, los mensajes y la caja de escribir pueden encogerse al ancho de la pantalla', () => {
    expect(css).toMatch(/\.tc-hilo,\.tc-hilo \.rc-head,\.tc-hilo \.rc-thread,\.tc-hilo \.rc-composer\{min-width:0\}/)
    expect(css).toMatch(/\.tc-hilo \.rc-input\{min-width:0;width:100%\}/)
  })
})
