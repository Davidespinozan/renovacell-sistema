// 4 dic 2026 (Alberto: «no lo deja ver»): «Chofer local» + «Sin confirmar entrega» en 0 dejaba la lista vacía sin salida.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const src = readFileSync(resolve(__dirname, 'Seguimiento.tsx'), 'utf8')
describe('Seguimiento: siempre hay cómo ver todo', () => {
  it('la fila de etapas tiene «Todos»', () => {
    expect(src).toMatch(/onClick=\{\(\) => setEtapa\('todas'\)\} data-testid="seg-etapa-todas">Todos/)
  })
  it('el vacío por filtro explica y ofrece «Ver todos»', () => {
    expect(src).toMatch(/data-testid="seg-ver-todos">Ver todos/)
    expect(src).toMatch(/No hay pedidos en «\$\{etiquetaEtapa\(etapa\)\}»/)
  })
})
