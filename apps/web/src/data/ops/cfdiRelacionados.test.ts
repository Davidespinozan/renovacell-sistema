// NOTA DE CRÉDITO, MOTIVO 01 Y NUMERACIÓN (18 dic 2026, Claudia).
import { describe, it, expect } from 'vitest'
import { armarConceptos, type Preparado } from '../../../../../supabase/functions/_shared/cfdiConceptos'
import { armarNota, comprobanteNota, comprobanteSustitucion, usoDeNota } from '../../../../../supabase/functions/_shared/cfdiRelacionados'
import { revisaSustitucion } from '../../../../../supabase/functions/cfdi-cancel/rules'
import cancelSrc from '../../../../../supabase/functions/cfdi-cancel/index.ts?raw'
import mig from '../../../../../supabase/migrations/20270415550000_notas_credito_sustitucion_folios.sql?raw'
import { estadoComprobante, hayHistorial, type ComprobantePedido } from './cfdiRelacionados'

const g = { clave_prod_serv: '51182001', clave_unidad: 'H87', objeto_imp: '02', tratamiento_iva: 'gravado', iva_tasa: 0.16, descripcion_fiscal: 'SUERO', validado: true }
const cero = { ...g, tratamiento_iva: 'tasa_cero', iva_tasa: 0 }
const p = (over: Partial<Preparado> = {}): Preparado => ({
  doc_id: 'd1', status: 'timbrado', receiver: { rfc: 'CPR010101AB1', razon_social: 'CLINICA PRUEBA', regimen: '601', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'f@p.mx' },
  order: { id: 'o1', folio: 'S1', status: 'paid', payment_status: 'paid', total: 1000, shipping_cost: 0, currency: 'MXN' },
  lineas: [{ product_id: 'a', sku: null, nombre: 'A', qty: 1, unit_price: 700, ...g }, { product_id: 'b', sku: null, nombre: 'B', qty: 1, unit_price: 300, ...cero }],
  envio: null, cobros: [{ method: 'transferencia', amount: 1000 }], emisor: { rfc: 'REN160406PSA', razon_social: 'R', regimen_fiscal: '601', cp: '80020' }, faltantes: [], listo: true, ...over })
const id = { serie: 'REN', folio: '190', provider_date_sent: '2026-12-18T10:00:00', order_number: 'x', uuid_origen: '45ab1a98-1709-446a-8759-e45a8d76b557' }
const armado = (x: Preparado) => { const a = armarConceptos(x, '03'); if (!a.ok) throw new Error(a.faltantes.join()); return a }

describe('nota de crédito', () => {
  it('reparte el importe entre las tasas de la factura y cuadra al centavo', () => {
    for (const m of [100, 390, 33.33, 0.5, 1000]) {
      const n = armarNota(armado(p()), m, 'Descuento que faltó'); if (!n.ok) throw new Error(n.error)
      expect(Math.round(n.items.reduce((s, i) => s + i.Total, 0) * 100) / 100).toBe(m)
      expect(Math.abs(n.subtotal + n.iva - m)).toBeLessThanOrEqual(0.011)
    }
    const n = armarNota(armado(p()), 100, 'x'); if (!n.ok) throw new Error()
    expect(n.items.map((i) => [i.Taxes![0].Rate, i.Total])).toEqual([[0.16, 70], [0, 30]])
  })
  it('no pasa de la factura y exige importe y motivo', () => {
    expect(armarNota(armado(p()), 1000.01, 'x').ok).toBe(false)
    expect(armarNota(armado(p()), 0, 'x').ok).toBe(false)
    expect(armarNota(armado(p()), 10, ' ').ok).toBe(false)
  })
  it('sale como egreso ligado con 01 a la factura', () => {
    const n = armarNota(armado(p()), 100, 'Descuento'); if (!n.ok) throw new Error()
    const c = comprobanteNota(id, p(), n, '03') as Record<string, any>
    expect(c).toMatchObject({ CfdiType: 'E', NameId: '2', Folio: '190', PaymentMethod: 'PUE', PaymentForm: '03', Relations: { Type: '01', Cfdis: [{ Uuid: id.uuid_origen }] } })
    expect(c.Receiver.CfdiUse).toBe('G02'); expect(c.Items[0]).toMatchObject({ ProductCode: '84111506', UnitCode: 'ACT', Description: 'Descuento' })
    expect(usoDeNota('616')).toBe('S01'); expect(usoDeNota('605')).toBe('S01')
  })
})
describe('motivo 01', () => {
  it('la factura nueva es de ingreso, con relación 04 a la anterior', () => {
    expect(comprobanteSustitucion(id, p(), armado(p()))).toMatchObject({ CfdiType: 'I', Relations: { Type: '04', Cfdis: [{ Uuid: id.uuid_origen }] } })
  })
  it('01 exige la nueva timbrada; con la nueva hecha no se cancela con otro motivo', () => {
    expect(revisaSustitucion('01', null, false, false)).toMatchObject({ ok: false, error: 'falta_sustitucion' })
    expect(revisaSustitucion('01', 'u2', false, false)).toEqual({ ok: true, reemplazo: 'u2' })
    expect(revisaSustitucion('02', 'u2', false, false)).toMatchObject({ ok: false, error: 'usar_01' })
    expect(revisaSustitucion('02', null, false, false)).toEqual({ ok: true, reemplazo: null })
    expect(revisaSustitucion('01', 'u2', true, false)).toMatchObject({ ok: false, error: 'sustitucion_incierta' })
    expect(revisaSustitucion('01', null, false, true)).toMatchObject({ ok: false })
  })
  it('solo el 01 manda el folio que reemplaza (mandarlo en otro motivo hace fallar a Facturama)', () => {
    expect(cancelSrc).toContain('...(sust.reemplazo ? { uuidReplacement: sust.reemplazo } : {})')
  })
})
describe('numeración', () => {
  it('solo un rechazo confirmado devuelve su número; lo dudoso nunca', () => {
    expect(mig).toContain("if p_resultado = 'fallido' and d.folio is not null then")
    expect(mig).toContain("old.status = 'fallido' and new.status = 'fallido' and new.folio is null and new.serie is null")
    expect(mig).toContain('for update skip locked')
  })
})
describe('historial del pedido', () => {
  const c = (o: Partial<ComprobantePedido>): ComprobantePedido => ({ id: '1', tipo: 'factura', status: 'timbrado', serie: 'REN', folio: '1', uuid: 'u', total: 1, parte: null, razon_social: null, fecha: '2026-12-18', descargable: true, concepto: null, motivo: null, relacionada: null, cancel_status: null, error: null, ...o })
  it('la cancelada se ve con su motivo, y una sola factura vigente no abre historial', () => {
    expect(estadoComprobante(c({ status: 'cancelado', motivo: '02' })).estado).toBe('Cancelada · motivo 02')
    expect(hayHistorial([c({})])).toBe(false)
    expect(hayHistorial([c({ status: 'cancelado' }), c({ id: '2' })])).toBe(true)
  })
})
