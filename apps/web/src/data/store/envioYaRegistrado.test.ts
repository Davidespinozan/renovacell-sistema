// REINTENTO TRAS UN CORTE (3 dic 2026, S862999): la misma guía del mismo pedido se reconoce como ya registrada.
import { describe, it, expect } from 'vitest'
import { createShipment, envioYaRegistrado } from './shipmentsStore'

describe('envioYaRegistrado', () => {
  it('encuentra la guía viva del pedido y no confunde otro pedido, otra guía ni un envío extra', async () => {
    const r = await createShipment({ order_id: 'o-corte', carrier: 'DHL (T1)', tracking_number: '2887085143', driver_id: null, label_url: null, estimated_delivery_at: null, status: 'in_transit' } as never)
    expect(r.ok).toBe(true)
    expect((await envioYaRegistrado('o-corte', '2887085143'))?.tracking_number).toBe('2887085143')
    expect(await envioYaRegistrado('o-otro', '2887085143')).toBeNull()
    expect(await envioYaRegistrado('o-corte', '9999')).toBeNull()
    expect(await envioYaRegistrado('o-corte', '2887085143', 1)).toBeNull()
  })
})
