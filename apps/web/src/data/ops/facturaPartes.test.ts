import { describe, it, expect } from 'vitest'
import { dividirPorMonto, dividirPorProductos, porFacturar, type ParteFiscal, type PlanParte } from './facturaPartes'

const R = [{ product_id: 'a', nombre: 'A', qty: 50, importe: 55000 }, { product_id: 'b', nombre: 'B', qty: 10, importe: 14500 }]
const sum = (ps: PlanParte[]) => Math.round(ps.reduce((s, p) => s + p.total, 0) * 100) / 100

describe('dividirPorMonto', () => {
  it('dos tarjetas: cuadra al centavo y solo parte el renglón de la frontera', () => {
    const ps = dividirPorMonto(R, 1200, [40000, 30700]) as PlanParte[]
    expect(sum(ps)).toBe(70700)
    expect(ps[0].lineas).toEqual([{ product_id: 'a', qty: 36.363636, importe: 40000 }])
    expect(ps[1].lineas.map((l) => [l.product_id, l.importe])).toEqual([['a', 15000], ['b', 14500]])
    expect(ps[1].envio).toBe(1200)
    // la cantidad del producto partido suma exacto lo vendido
    expect(Math.round((ps[0].lineas[0].qty + ps[1].lineas[0].qty) * 1e6) / 1e6).toBe(50)
  })
  it('montos que no suman la venta → motivo', () => {
    expect(dividirPorMonto(R, 1200, [40000, 30000])).toEqual({ error: 'Faltan 700.00 por repartir.' })
    expect(dividirPorMonto(R, 1200, [70700])).toHaveProperty('error')
  })
  it('centavos: 3 partes de 100.01 + 100 + 99.99', () => {
    const ps = dividirPorMonto([{ product_id: 'x', nombre: 'X', qty: 3, importe: 300 }], 0, [100.01, 100, 99.99]) as PlanParte[]
    expect(ps.map((p) => p.lineas[0].importe)).toEqual([100.01, 100, 99.99])
    expect(Math.round(ps.reduce((s, p) => s + p.lineas[0].qty, 0) * 1e6) / 1e6).toBe(3)
  })
})

describe('dividirPorProductos', () => {
  it('cada renglón completo a su factura; el envío donde se elija', () => {
    const ps = dividirPorProductos(R, 1200, [0, 1], 1, 2) as PlanParte[]
    expect(ps[0]).toEqual({ lineas: [{ product_id: 'a', qty: 50, importe: 55000 }], envio: 0, total: 55000 })
    expect(ps[1].total).toBe(15700)
  })
  it('una factura vacía → motivo', () => { expect(dividirPorProductos(R, 0, [0, 0], 0, 2)).toHaveProperty('error') })
})

describe('porFacturar', () => {
  it('descuenta solo las partes timbradas; las pendientes se rehacen', () => {
    const p = (status: ParteFiscal['status'], lineas: ParteFiscal['lineas'], envio = 0) => ({ doc_id: status, n: 1, status, uuid: null, serie: null, folio: null, total: 0, envio, forma_pago: '04', lineas, receiver: null, descargable: false, cancel: null, error: null }) as ParteFiscal
    const r = porFacturar(R, 1200, [p('timbrado', [{ product_id: 'a', qty: 36.363636, importe: 40000 }]), p('pendiente', [{ product_id: 'b', qty: 10, importe: 14500 }], 1200), p('cancelado', [{ product_id: 'b', qty: 10, importe: 14500 }])])
    expect(r.total).toBe(30700)
    expect(r.renglones.map((x) => [x.product_id, x.importe, x.qty])).toEqual([['a', 15000, 13.636364], ['b', 14500, 10]])
    expect(r.envio).toBe(1200)
  })
})
