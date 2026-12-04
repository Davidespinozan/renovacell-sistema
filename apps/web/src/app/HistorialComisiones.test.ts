// 4 dic 2026 (dueño): comisiones pagadas históricas y por pagar; fechas exactas en Metas y comisiones; Inicio dice de cuándo.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mesesHistorial, estadoDelMes, miComisionDelMes } from './HistorialComisiones'
import { periodoRango } from '../screens/admin/Comisiones'

const f = (x: Record<string, unknown>) => ({ estado: 'pagada', total: 100, pagada_el: '2026-12-03', ...x }) as never
describe('historial de comisiones', () => {
  it('meses desde el inicio oficial (nov 2026) hasta hoy, el más reciente primero', () => {
    expect(mesesHistorial('2027-02-10')).toEqual(['2027-02', '2027-01', '2026-12', '2026-11'])
  })
  it('estado: pagada / en revisión / por pagar (mes cerrado) / mes en curso / sin comisión', () => {
    expect(estadoDelMes(f({}), '2026-11', 50, '2026-12-04')).toBe('pagada')
    expect(estadoDelMes(f({ estado: 'recibida' }), '2026-11', 50, '2026-12-04')).toBe('revision')
    expect(estadoDelMes(null, '2026-11', 50, '2026-12-04')).toBe('por_pagar')
    expect(estadoDelMes(f({ estado: 'rechazada' }), '2026-11', 50, '2026-12-04')).toBe('por_pagar')
    expect(estadoDelMes(null, '2026-12', 50, '2026-12-04')).toBe('en_curso')
    expect(estadoDelMes(null, '2026-11', 0, '2026-12-04')).toBe('sin_comision')
  })
  it('comisión propia del mes: % sobre productos de ventas del mes ya cobradas', () => {
    const p = (id: string, created_at: string, payment_status: string) => ({ id, created_at, status: 'paid', payment_status, total: 1100, shipping_meta: { seller: 'ale@x.com' }, items: [{ unit_price: 500, qty: 2 }] })
    const pedidos = [p('a', '2026-11-20T18:00:00Z', 'paid'), p('b', '2026-11-21T18:00:00Z', 'pending'), p('c', '2026-12-02T18:00:00Z', 'paid')]
    expect(miComisionDelMes(pedidos as never, 'ale@x.com', 'Ale', 0.015, '2026-11')).toBe(15)
  })
})
describe('fechas exactas', () => {
  it('rango con los dos días incluidos y en orden', () => {
    expect(periodoRango('2026-11-15', '2026-12-04')).toMatchObject({ desde: '2026-11-15', hasta: '2026-12-04' })
    expect(periodoRango('2026-12-04', '2026-11-15')).toMatchObject({ desde: '2026-11-15', hasta: '2026-12-04' })
  })
  it('Inicio del vendedor dice de cuándo es su comisión', () => {
    const src = readFileSync(resolve(__dirname, '../screens/home/PanelVentas.tsx'), 'utf8')
    expect(src).toMatch(/Tu comisión de \{nombreMes\}/)
    expect(src).toMatch(/Ventas del \{fmtDate\(periodo\.desde!\)\} a hoy/)
  })
})
