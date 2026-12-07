// FACTURAS POR FOLIO (7 dic 2026, Claudia): casos reales de producción.
import { describe, it, expect } from 'vitest'
import { coincide, estadoFolio, folioFactura, porFolio, resumenFolios, type DocFiscal } from './facturasEmitidas'

const d = (folio: string | null, status: string, x: Partial<DocFiscal> = {}): DocFiscal => ({
  id: `d${folio}-${status}`, order_id: 'o1', status, serie: 'REN', folio, uuid: status === 'timbrado' ? 'u' : null, total: 100, rfc: null,
  razon_social: null, error_message: null, parte: null, created_at: '2026-12-01T00:00:00Z', timbrada_at: null, ...x,
})

describe('facturas por folio', () => {
  const docs = [
    d('10', 'timbrado', { parte: 3 }), d('11', 'timbrado', { parte: 4 }),     // DANIA: 2 facturas del mismo pedido
    d('2', 'fallido', { error_message: "El atributo 'Serie' debe existir en la sucursal" }),
    d('1', 'fallido', { error_message: "El atributo 'Serie' debe existir en la sucursal" }),
    d('3', 'timbrado'), d('7', 'fallido', { error_message: 'Para PUE La Forma de pago no puede ser 99' }), d('9', 'timbrado'),
    d(null, 'fallido', { error_message: 'reemplazada por la factura en partes' }),   // nunca tuvo folio: no cuenta
  ]
  it('ordena por número de folio (no como texto) y deja fuera lo que nunca tuvo folio', () => {
    expect(porFolio(docs).map((x) => x.folio)).toEqual(['1', '2', '3', '7', '9', '10', '11'])
  })
  it('cuenta facturas timbradas (las 2 en partes cuentan 2) y los folios que no se timbraron', () => {
    expect(resumenFolios(docs)).toEqual({ timbradas: 4, canceladas: 0, sinTimbrar: 3, ultimo: 'REN-11' })
  })
  it('explica en palabras por qué un folio no se timbró', () => {
    expect(estadoFolio(d('7', 'fallido', { error_message: 'Para PUE La Forma de pago no puede ser 99' })).detalle).toMatch(/Por definir/)
    expect(estadoFolio(d('1', 'fallido', { error_message: "El atributo 'Serie' debe existir en la sucursal" })).detalle).toMatch(/serie REN/)
    expect(estadoFolio(d('3', 'timbrado')).label).toBe('Timbrada')
  })
  it('folio con serie y el buscador ignora acentos y mayúsculas', () => {
    expect(folioFactura(d('24', 'timbrado'))).toBe('REN-24')
    expect(coincide('ren-24', ['REN-24'])).toBe(true)
    expect(coincide('dominguez', ['DANIA LIZETH DOMÍNGUEZ'])).toBe(true)
    expect(coincide('', [null])).toBe(true)
    expect(coincide('xyz', ['S123', null])).toBe(false)
  })
})
