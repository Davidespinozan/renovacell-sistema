// Envío por definir (16 dic 2026, Toño): la nota abierta hace que las fechas del pedido digan «Por definir».
import { describe, it, expect } from 'vitest'
import { resumirNotas, esNotaPorDefinir, TEXTO_POR_DEFINIR, type NotaPedido } from './notasPedido'

const nota = (x: Partial<NotaPedido>): NotaPedido => ({ id: 'n', order_id: 'o1', texto: '', esperar: false, autor_id: 'a', created_at: '', resuelta_at: null, resuelta_por: null, ...x })
describe('notas · por definir', () => {
  it('solo cuenta la nota abierta que pide esperar y dice envío por definir', () => {
    expect(esNotaPorDefinir(TEXTO_POR_DEFINIR)).toBe(true)
    expect(esNotaPorDefinir('CONFIRMAR DIRECCIÓN')).toBe(false)
    expect(resumirNotas([nota({ texto: TEXTO_POR_DEFINIR, esperar: true })]).o1.porDefinir).toBe(true)
    expect(resumirNotas([nota({ texto: TEXTO_POR_DEFINIR, esperar: false })]).o1.porDefinir).toBeFalsy()
    expect(resumirNotas([nota({ texto: TEXTO_POR_DEFINIR, esperar: true, resuelta_at: '2026-12-16' })]).o1).toBeUndefined()
  })
})
