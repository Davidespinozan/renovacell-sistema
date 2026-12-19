// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { paqueteriaDe, leerXmlGasto, porPaqueteria, gasolinaPorPersona } from './gastosPorSeparado'
import type { Gasto } from '../store/gastosStore'
const xml = (o: { tipo?: string; moneda?: string } = {}) => `<?xml version="1.0"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Serie="A" Folio="77" Fecha="2026-12-10T10:00:00" SubTotal="1000.00" Total="1120.00" Moneda="${o.moneda ?? 'MXN'}" TipoDeComprobante="${o.tipo ?? 'I'}"><cfdi:Emisor Rfc="XEX010101AB1" Nombre="DHL EJEMPLO"/><cfdi:Conceptos><cfdi:Concepto Cantidad="1" Descripcion="Flete" ValorUnitario="1000" Importe="1000"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="160.00"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos><cfdi:Impuestos TotalImpuestosRetenidos="40.00" TotalImpuestosTrasladados="160.00"><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="160.00"/></cfdi:Traslados></cfdi:Impuestos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="aaaaaaaa-1111-4111-8111-111111111111"/></cfdi:Complemento></cfdi:Comprobante>`
const g = (o: Partial<Gasto>): Gasto => ({ id: Math.random().toString(), fecha: '2026-12-10', categoria: 'Logística', concepto: 'x', monto: 100, created_at: '', ...o })

describe('gastos por separado', () => {
  it('reconoce de quién es la factura', () => {
    expect(paqueteriaDe('DHL EXPRESS MEXICO')).toBe('DHL'); expect(paqueteriaDe('Estafeta Mexicana')).toBe('Estafeta')
    expect(paqueteriaDe('LOGISTICA ADAPTABLE SA')).toBe('Logística Adaptable'); expect(paqueteriaDe('T1 COMERCIOS')).toBe('T1'); expect(paqueteriaDe('OTRA EMPRESA')).toBeNull()
  })
  it('lee total con retención y el IVA sin contarlo dos veces', () => {
    const r = leerXmlGasto(xml()); if (!r.ok) throw new Error(r.error)
    expect(r.leida.factura).toMatchObject({ folio: 'A-77', fecha: '2026-12-10', total: 1120, uuid: 'AAAAAAAA-1111-4111-8111-111111111111' }); expect(r.leida.iva).toBe(160)
  })
  it('no acepta como factura un complemento de pago, una nota de crédito u otra moneda', () => {
    for (const o of [{ tipo: 'P' }, { tipo: 'E' }, { moneda: 'USD' }]) expect(leerXmlGasto(xml(o)).ok).toBe(false)
    expect(leerXmlGasto('<a/>').ok).toBe(false)
  })
  it('suma cada paquetería y la gasolina de cada persona; cancelados fuera; lo que no tiene nombre al final', () => {
    const l = [g({ pagado_a: 'DHL', monto: 500 }), g({ pagado_a: 'DHL', monto: 250.5, por_pagar: true }), g({ pagado_a: 'T1', monto: 900 }), g({ pagado_a: 'T1', monto: 1, cancelado: true }),
      g({ tipo_envio: 'gasolina', persona_id: 'a', persona: 'Persona A', monto: 700 }), g({ tipo_envio: 'gasolina', persona_id: 'b', persona: 'Persona B', monto: 800 }), g({ tipo_envio: 'gasolina', monto: 5000 }), g({ tipo_envio: 'caseta', persona_id: 'a', monto: 60 })]
    expect(porPaqueteria(l).map((r) => [r.nombre, r.monto, r.veces, r.porPagar])).toEqual([['T1', 900, 1, 0], ['DHL', 750.5, 2, 250.5]])
    expect(gasolinaPorPersona(l).map((r) => [r.nombre, r.monto])).toEqual([['Persona B', 800], ['Persona A', 700], ['Sin decir de quién', 5000]])
  })
})
