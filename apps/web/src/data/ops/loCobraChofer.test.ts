import { describe, it, expect } from 'vitest'
import { loCobraChofer } from './porConfirmar'

const local = (extra: Record<string, unknown> = {}) => ({ status: 'pending_payment', payment_status: 'pending', shipping_meta: { cobro_al_recibir: 'efectivo', entrega: { tipo: 'local' } }, ...extra })

describe('loCobraChofer (paga al recibir: confirma el chofer)', () => {
  it('entrega local con cobro al recibir, sin entregar → lo cobra el chofer', () => {
    expect(loCobraChofer(local())).toBe(true)
    expect(loCobraChofer(local({ status: 'shipped' }))).toBe(true)
  })
  it('ya entregado, pagado o cancelado → vuelve a ser cobro normal', () => {
    expect(loCobraChofer(local({ status: 'delivered' }))).toBe(false)
    expect(loCobraChofer(local({ payment_status: 'paid' }))).toBe(false)
    expect(loCobraChofer(local({ status: 'cancelled' }))).toBe(false)
  })
  it('recoge en sucursal o sin cobro al recibir → no', () => {
    expect(loCobraChofer({ status: 'paid', payment_status: 'pending', shipping_meta: { cobro_al_recibir: 'efectivo', entrega: { tipo: 'mostrador' } } })).toBe(false)
    expect(loCobraChofer({ status: 'paid', payment_status: 'pending', shipping_meta: { entrega: { tipo: 'local' } } })).toBe(false)
  })
})
