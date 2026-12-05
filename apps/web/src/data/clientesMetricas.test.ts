// MÉTRICAS DE CLIENTES (5 dic 2026): nuevos vs. ya eran, volvieron, repitieron, concentración y quién dejó de comprar.
import { describe, it, expect } from 'vitest'
import { clientesPorVendedor, clientesSinComprar, metricasClientes } from './clientesMetricas'

const o = (id: string, cli: string, dia: string, total: number, status = 'paid', vend = 'v1') =>
  ({ id, customer_id: cli, doctor_id: null, created_at: `${dia}T18:00:00Z`, total, status, items: [], shipping_meta: {}, vend }) as never
const pedidos = [
  o('a', 'odoo1', '2026-12-02', 1000),                    // de Odoo, primera compra en el sistema → ya era cliente
  o('b', 'viejo', '2026-11-25', 500), o('c', 'viejo', '2026-12-03', 700),   // compró en nov. y volvió en dic.
  o('d', 'nuevo', '2026-12-04', 300), o('e', 'nuevo', '2026-12-05', 200),  // alta en dic., 2 compras → nuevo y repitió
  o('f', 'nuevo', '2026-12-05', 999, 'cancelled'),         // cancelado: no cuenta
]
const altas: Record<string, string> = { odoo1: '2026-10-10', viejo: '2026-11-20', nuevo: '2026-12-04' }
const m = metricasClientes(pedidos, { desde: '2026-12-01', hasta: '2026-12-05' }, (k) => altas[k] ?? null)

describe('metricasClientes', () => {
  it('cuenta clientes, nuevos y los que ya eran (Odoo cuenta como ya era)', () => {
    expect(m.clientes).toBe(3); expect(m.nuevos).toBe(1); expect(m.yaEran).toBe(2)
    expect([...m.clavesNuevas]).toEqual(['nuevo'])
  })
  it('volvieron = compraron antes del periodo; repitieron = 2 o más en el periodo', () => {
    expect(m.volvieron).toBe(1); expect(m.repitieron).toBe(1)
  })
  it('ventas, ticket por pedido y por cliente, concentración', () => {
    expect(m.ventas).toBe(2200); expect(m.pedidos).toBe(4)
    expect(m.ticketPedido).toBe(550); expect(Math.round(m.ticketCliente)).toBe(733)
    expect(m.concentracionTop10).toBe(100)
  })
  it('clientes por vendedor con sus nuevos', () => {
    const r = clientesPorVendedor(pedidos.filter((x) => (x as { created_at: string }).created_at >= '2026-12'), (x) => (x as unknown as { vend: string }).vend, m.clavesNuevas)
    expect(r.v1).toEqual({ clientes: 3, nuevos: 1 })
  })
})

describe('clientesSinComprar', () => {
  it('compraban y llevan 45 días o más sin pedir, los de más valor primero', () => {
    const lista = clientesSinComprar([o('x', 'ana', '2026-09-01', 100), o('y', 'luis', '2026-10-01', 900), o('z', 'eva', '2026-12-01', 50)], '2026-12-05', () => 'N')
    expect(lista.map((c) => [c.clave, c.diasSinComprar])).toEqual([['luis', 65], ['ana', 95]])
  })
})
