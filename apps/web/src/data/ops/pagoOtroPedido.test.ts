import { describe, expect, it } from 'vitest'
import { accionesDestino, type PedidoDestino } from './revisionEconomica'

const p = (o: Partial<PedidoDestino>): PedidoDestino => ({ order_id: 'b', folio: 'S2', fecha: '2026-12-07', estado: 'delivered', total: 1800, cobrado: 0, debe: 0, coincide: true, cobros: [], ...o })

describe('qué se puede hacer con el pago de un cancelado', () => {
  it('pedido nuevo ya pagado: solo «es el mismo pago»', () => expect(accionesDestino(p({ cobrado: 1800 }), 1800)).toEqual(['duplicado']))
  it('pedido nuevo que lo debe: «pasar el pago»', () => expect(accionesDestino(p({ debe: 1800 }), 1800)).toEqual(['pasar']))
  it('pagado en parte: las dos', () => expect(accionesDestino(p({ debe: 800, cobrado: 1000 }), 1800)).toEqual(['pasar', 'duplicado']))
  it('sin dinero por aplicar: nada', () => expect(accionesDestino(p({ debe: 1800 }), 0)).toEqual([]))
})
