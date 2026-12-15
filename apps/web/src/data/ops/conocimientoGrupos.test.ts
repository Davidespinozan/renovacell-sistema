import { describe, expect, it } from 'vitest'
import { agruparCobertura, aprobadasEfectivas, filtrarGrupos, resumenCobertura, type Cobertura } from './conocimiento'

const c = (id: string, nombre: string, o: Partial<Cobertura> = {}): Cobertura => ({ product_id: id, nombre, familia: null, categoria: null, es_padre: false, aprobadas: [], borradores: [], faltantes_t0: [], faltantes_t1: [], padre: null, ...o })
const cob = [
  c('emla', 'EMLA', { es_padre: true, aprobadas: ['resumen', 'uso_comercial'] }),
  c('e30', 'EMLA 30g', { padre: 'emla' }),
  c('e5', 'EMLA 5g', { padre: 'emla', aprobadas: ['presentacion'], borradores: ['resumen'] }),
  c('suelto', 'Gasas', {}),
]

describe('conocimiento por familia', () => {
  it('agrupa presentaciones bajo su producto', () => {
    const g = agruparCobertura(cob)
    expect(g.map((x) => x.prod.product_id)).toEqual(['emla', 'suelto'])
    expect(g[0].hijos.map((h) => h.product_id)).toEqual(['e30', 'e5'])
  })
  it('la presentación hereda lo aprobado del padre', () => {
    expect(aprobadasEfectivas(cob[1], cob[0])).toEqual(['resumen', 'uso_comercial'])
    expect(aprobadasEfectivas(cob[2], cob[0])).toEqual(['presentacion', 'resumen', 'uso_comercial'])
  })
  it('resumen cuenta productos y presentaciones por separado', () => {
    expect(resumenCobertura(agruparCobertura(cob))).toEqual({ productos: 2, presentaciones: 2, conFicha: 1, conBorrador: 1 })
  })
  it('buscar una presentación muestra su producto con esa presentación', () => {
    const r = filtrarGrupos(agruparCobertura(cob), '5g', false)
    expect(r).toHaveLength(1)
    expect(r[0].prod.product_id).toBe('emla')
    expect(r[0].hijos.map((h) => h.product_id)).toEqual(['e5'])
  })
  it('«sin ficha» no cuenta como faltante lo heredado', () => {
    const r = filtrarGrupos(agruparCobertura(cob), '', true)
    expect(r.map((x) => x.prod.product_id)).toEqual(['suelto'])
  })
  it('una presentación cuyo padre no viene en la lista queda como producto', () => {
    expect(agruparCobertura([c('x', 'X', { padre: 'falta' })])).toHaveLength(1)
  })
})
