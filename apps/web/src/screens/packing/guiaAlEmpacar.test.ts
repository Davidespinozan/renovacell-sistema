// LA GUÍA SIN ESPERAR A QUE SE EMPAQUE (28 dic 2026, David: «en Por enviar que deje subir la guía aunque Blanca siga
// empacando, que una vez subida la guía Blanca la pueda imprimir»).
//
// «Por enviar» solo enseñaba lo ya preparado, así que para adelantar la guía había que irse a Preparar o al Inicio de
// Almacén. Aquí se fija QUÉ pedidos salen ahora en esa pantalla para cargarles la guía: los que siguen en el empaque y
// van por paquetería, sin los detenidos por una nota de Ventas.
import { describe, it, expect } from 'vitest'
import { seEstaEmpacando } from './Cola'
import type { OrderWithItems } from '../../data/hooks/useOrders'

const ENTREGA_PAQ = { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 600, flete_regla: 600, salida: '2026-12-28', llega_desde: '2026-12-30', llega_hasta: '2026-12-30' }
const ENTREGA_LOCAL = { opcion: 'local', tipo: 'local', paqueteria: 'chofer', texto: 'Entrega local', flete: 0, flete_regla: 0, salida: '2026-12-28', llega_desde: '2026-12-28', llega_hasta: '2026-12-28' }
const pedido = (status: string, entrega: unknown = ENTREGA_PAQ): OrderWithItems =>
  ({ id: 'o1', external_ref: 'S1', status, created_at: '2026-12-28T10:00:00Z', items: [], shipping_meta: { entrega } }) as unknown as OrderWithItems

describe('a qué pedidos se les puede adelantar la guía desde «Por enviar»', () => {
  it('sí: los que siguen en el empaque y van por paquetería', () => {
    expect(seEstaEmpacando(pedido('paid'))).toBe(true)
    expect(seEstaEmpacando(pedido('picking'))).toBe(true)
    expect(seEstaEmpacando(pedido('pending_payment'))).toBe(true)   // aún sin pagar: la guía se adelanta, no sale
  })

  it('no: los que ya se empacaron o ya salieron (esos ya están en la lista de arriba)', () => {
    for (const s of ['packed', 'shipped', 'delivered', 'fulfilled', 'cancelled']) expect(seEstaEmpacando(pedido(s))).toBe(false)
  })

  it('no: los que no van por paquetería', () => {
    expect(seEstaEmpacando(pedido('paid', ENTREGA_LOCAL))).toBe(false)
    expect(seEstaEmpacando(pedido('paid', null))).toBe(false)
  })

  it('no: los detenidos por Ventas con «no darle salida»', () => {
    expect(seEstaEmpacando(pedido('paid'), { esperar: true })).toBe(false)
  })
})
