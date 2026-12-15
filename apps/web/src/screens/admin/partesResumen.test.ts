import { describe, expect, it } from 'vitest'
import { partesResumen } from './ControlInventario'

describe('Por autorizar · resumen legible (15 dic 2026, David)', () => {
  it('dice el producto, el lote y las piezas; el detalle no repite el lote', () => {
    expect(partesResumen('Corrección · lote 60675155 · +38 · Conteo físico · 60675155 · INVENTARIO FISICO', 'Xelaju AH Volume 1 ml'))
      .toEqual({ titulo: 'Xelaju AH Volume 1 ml · lote 60675155 · +38 pzas', detalle: 'Conteo físico · INVENTARIO FISICO' })
  })
  it('una pieza en singular y sin producto conocido', () => {
    expect(partesResumen('Merma · lote X1 · -1 · Dañado · X1 · Esta capturado mal').titulo).toBe('lote X1 · -1 pza')
  })
  it('si no tiene la forma esperada, se muestra tal cual', () => {
    expect(partesResumen('Algo raro')).toEqual({ titulo: 'Algo raro', detalle: '' })
  })
})
