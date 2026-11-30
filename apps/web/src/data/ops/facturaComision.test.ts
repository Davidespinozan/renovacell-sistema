// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
vi.mock('../../lib/supabase', () => ({ hasSupabase: false, supabase: {}, currentUserId: () => null }))
import { avisosFactura, leerXmlComision, nombreMes } from './facturaComision'

// Honorarios de persona física a persona moral: ISR 10 % y 2/3 del IVA retenidos.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="A" Folio="12" Fecha="2026-12-02T10:00:00" SubTotal="1000.00" Total="953.33" TipoDeComprobante="I">
  <cfdi:Emisor Rfc="IARR800101AB1" Nombre="ROBERTO IBARRA" RegimenFiscal="612"/>
  <cfdi:Receptor Rfc="REN200101AAA" Nombre="RENOVACELL" UsoCFDI="G03"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="80141600" Cantidad="1" Descripcion="Comisión por ventas" ValorUnitario="1000.00" Importe="1000.00">
    <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="1000" Impuesto="002" Importe="160.00"/></cfdi:Traslados>
    <cfdi:Retenciones><cfdi:Retencion Base="1000" Impuesto="001" Importe="100.00"/><cfdi:Retencion Base="1000" Impuesto="002" Importe="106.67"/></cfdi:Retenciones></cfdi:Impuestos>
  </cfdi:Concepto></cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosRetenidos="206.67" TotalImpuestosTrasladados="160.00">
    <cfdi:Retenciones><cfdi:Retencion Impuesto="001" Importe="100.00"/><cfdi:Retencion Impuesto="002" Importe="106.67"/></cfdi:Retenciones>
    <cfdi:Traslados><cfdi:Traslado Base="1000" Impuesto="002" Importe="160.00"/></cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="11111111-2222-3333-4444-555555555555"/></cfdi:Complemento>
</cfdi:Comprobante>`

describe('Facturas de comisión', () => {
  it('lee importes, retenciones del comprobante (no las de cada concepto dobles), emisor, receptor y UUID', () => {
    const d = leerXmlComision(XML)!
    expect(d).toMatchObject({ subtotal: 1000, iva: 160, ret_isr: 100, ret_iva: 106.67, total: 953.33, rfc_emisor: 'IARR800101AB1', rfc_receptor: 'REN200101AAA', folio: 'A-12', uuid: '11111111-2222-3333-4444-555555555555', tipo: 'I' })
    expect(avisosFactura(d, 1000)).toEqual([])
  })
  it('RESICO sin IVA: solo ISR 1.25 %', () => {
    const x = XML.replace(/<cfdi:Impuestos TotalImpuestosRetenidos[\s\S]*?<\/cfdi:Impuestos>\n  <cfdi:Complemento>/, '<cfdi:Impuestos TotalImpuestosRetenidos="12.50"><cfdi:Retenciones><cfdi:Retencion Impuesto="001" Importe="12.50"/></cfdi:Retenciones></cfdi:Impuestos><cfdi:Complemento>').replace('Total="953.33"', 'Total="987.50"')
    const d = leerXmlComision(x)!
    expect(d).toMatchObject({ iva: 0, ret_isr: 12.5, ret_iva: 0, total: 987.5 })
    expect(avisosFactura(d, 1000)).toEqual([])
  })
  it('avisa: no cuadra con la comisión, sin timbre, no es de ingreso, importes que no suman', () => {
    const d = leerXmlComision(XML.replace(/<cfdi:Complemento>[\s\S]*<\/cfdi:Complemento>/, '').replace('TipoDeComprobante="I"', 'TipoDeComprobante="E"').replace('Total="953.33"', 'Total="900"'))!
    const av = avisosFactura(d, 1200).join(' | ')
    expect(av).toMatch(/tipo E/); expect(av).toMatch(/timbre/); expect(av).toMatch(/no da el total/); expect(av).toMatch(/no coincide con la comisión/)
  })
  it('no es XML de factura → null', () => {
    expect(leerXmlComision('<hola/>')).toBeNull(); expect(leerXmlComision('no es xml <')).toBeNull()
  })
  it('nombre del mes', () => { expect(nombreMes('2026-11-01')).toMatch(/noviembre/) })
})
