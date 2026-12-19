import { describe, expect, it } from 'vitest'
import type { Lot, Shipment } from '../types'
import type { OrderWithItems } from '../store/ordersStore'
import { bajosEnInventario, porCaducar, resumenPaquetes, yaSalio } from './tableroAlmacen'

const env = (p: Partial<Shipment>): Shipment => ({
  id: Math.random().toString(36).slice(2), order_id: 'o1', carrier: null, tracking_number: null, driver_id: null,
  status: 'in_transit', created_at: '2026-12-15T18:00:00Z', dispatched_at: null, delivered_at: null, ...p,
} as Shipment)
const lote = (p: Partial<Lot>): Lot => ({ id: Math.random().toString(36).slice(2), product_id: 'p1', quantity: 10, expiry_date: '2030-01-01', ...p } as Lot)
const semana = { desde: '2026-12-12', hasta: '2026-12-18' }

describe('tablero de almacén', () => {
  it('cuenta lo que salió en el periodo; no lo cancelado ni lo que espera salida', () => {
    expect(yaSalio({ status: 'cancelado' })).toBe(false)
    expect(yaSalio({ status: 'por_despachar' })).toBe(false)
    const r = resumenPaquetes([
      env({ carrier: 'Estafeta' }),
      env({ carrier: 'Estafeta', dispatched_at: '2026-12-16T18:00:00Z' }),
      env({ driver_id: 'drv-1' }),
      env({ status: 'cancelado', carrier: 'Estafeta' }),
      env({ status: 'por_despachar', carrier: 'DHL' }),
      env({ carrier: 'DHL', created_at: '2026-11-01T18:00:00Z' }),   // fuera del periodo
    ], [] as OrderWithItems[], semana)
    expect(r.salieron).toBe(3)
    expect(r.porMedio).toEqual({ paqueteria: 2, chofer: 1 })
    expect(r.porPaqueteria[0]).toEqual({ nombre: 'Estafeta', paquetes: 2 })
  })

  it('entregados del periodo y días promedio de la salida a la entrega', () => {
    const r = resumenPaquetes([
      env({ status: 'delivered', dispatched_at: '2026-12-14T18:00:00Z', delivered_at: '2026-12-16T18:00:00Z' }),
      env({ status: 'delivered', dispatched_at: '2026-12-15T18:00:00Z', delivered_at: '2026-12-16T18:00:00Z' }),
    ], [] as OrderWithItems[], semana)
    expect(r.entregados).toBe(2)
    expect(r.diasPromedio).toBe(1.5)
  })

  it('sin entregas no inventa un promedio', () => {
    expect(resumenPaquetes([], [] as OrderWithItems[], semana).diasPromedio).toBeNull()
  })

  it('bajo en inventario: en su mínimo o menos, lo más urgente arriba', () => {
    const productos = [{ id: 'p1', name: 'Uno', price: 1 }, { id: 'p2', name: 'Dos', price: 1 }, { id: 'p3', name: 'Tres', price: 1 }]
    const lotes = [lote({ product_id: 'p1', quantity: 15 }), lote({ product_id: 'p2', quantity: 100 })]
    const r = bajosEnInventario(productos, lotes, null)
    expect(r.map((x) => x.id)).toEqual(['p3', 'p1'])   // p3 en 0, p1 en 15 de 20; p2 sobrado
    expect(r[0].existencia).toBe(0)
  })

  it('lotes por caducar: solo los que tienen existencia', () => {
    const lotes = [lote({ expiry_date: '2027-01-10' }), lote({ expiry_date: '2027-01-10', quantity: 0 }), lote({ expiry_date: '2028-01-01' })]
    expect(porCaducar(lotes, '2026-12-18')).toBe(1)
  })
})
