// FACTURAR EN PARTES (28 nov 2026) · las Edges de cancelar/descargar/enviar ven a una parte como si fuera la factura.
import { describe, it, expect } from 'vitest'
import { armarVistaParte, conCancelParte } from '../../../../../supabase/functions/_shared/cfdiParte'
import cancelSrc from '../../../../../supabase/functions/cfdi-cancel/index.ts?raw'
import sendSrc from '../../../../../supabase/functions/cfdi-send/index.ts?raw'
import downSrc from '../../../../../supabase/functions/cfdi-download/index.ts?raw'
import statusSrc from '../../../../../supabase/functions/cfdi-cancel-status/index.ts?raw'

const doc = { status: 'timbrado', uuid: 'u-1', provider_ref: 'FAC9', receiver: { rfc: 'AAA010101AAA', email_facturacion: 'a@b.mx' }, parte: { n: 2 } }
describe('vista de una parte', () => {
  it('timbrada con su facturama_id y su receptor; la cancelación sale de cancel_partes.p<n>', () => {
    const v = armarVistaParte(doc, { cancel: { status: 'cancelada' }, cancel_partes: { p2: { status: 'pendiente' } } })
    expect(v.clave).toBe('p2')
    expect(v.meta).toMatchObject({ status: 'timbrada', uuid: 'u-1', facturama_id: 'FAC9', simulated: false, cancel: { status: 'pendiente' } })
    expect(armarVistaParte(doc, { cancel: { status: 'cancelada' } }).meta.cancel).toBeUndefined()   // la de la factura completa no se hereda
  })
  it('conCancelParte toca solo su parte y conserva lo demás', () => {
    const m = conCancelParte({ partes: [1], cancel_partes: { p1: { status: 'cancelada' } } }, 'p2', { status: 'solicitada' })
    expect(m).toEqual({ partes: [1], cancel_partes: { p1: { status: 'cancelada' }, p2: { status: 'solicitada' } } })
    expect(conCancelParte(m, 'p2', undefined)).toEqual({ partes: [1], cancel_partes: { p1: { status: 'cancelada' } } })
  })
  it('las 4 Edges aceptan doc_id y responden 404 si la parte no es del pedido', () => {
    for (const s of [cancelSrc, sendSrc, downSrc, statusSrc]) { expect(s).toMatch(/vista(Parte|Comprobante)\(admin, payload\.order_id, payload\.doc_id/); expect(s).toMatch(/parte_no_encontrada/) }
  })
})
