// PREPARAR POR GRUPO (4 dic 2026, Alberto: «que se organicen por grupo, DHL, Estafeta y Local, con su fecha»).
import { describe, it, expect } from 'vitest'
import { fechasDelPedido, grupoDePreparar, medioDePreparar } from './entrega'

describe('grupos de Preparar', () => {
  it('medio: DHL (también T1 de DHL), Estafeta, Local, Recoge', () => {
    expect(medioDePreparar({ tipo: 'foraneo', paqueteria: 'dhl' }).nombre).toBe('DHL')
    expect(medioDePreparar({ tipo: 'foraneo', paqueteria: 't1', texto: 'DHL (T1)' }).nombre).toBe('DHL')
    expect(medioDePreparar({ tipo: 'foraneo', paqueteria: 'estafeta' }).nombre).toBe('Estafeta')
    expect(medioDePreparar({ tipo: 'local' }).nombre).toBe('Local (chofer)')
    expect(medioDePreparar({ tipo: 'recoge' }).nombre).toBe('Recoge en sucursal')
  })
  it('título con su fecha y orden DHL → Estafeta → Local, y por fecha dentro', () => {
    const hoy = '2026-12-04'
    const a = grupoDePreparar({ tipo: 'foraneo', paqueteria: 'dhl', salida: '2026-12-04' } as never, hoy)
    const b = grupoDePreparar({ tipo: 'foraneo', paqueteria: 'estafeta', salida: '2026-12-03' } as never, hoy)
    const c = grupoDePreparar({ tipo: 'local', salida: '2026-12-04', horario: { fecha: '2026-12-05', inicio: '10:00' } } as never, hoy)
    expect(a.titulo).toBe('DHL · salen hoy, viernes 4 dic')
    expect(b.titulo).toBe('Estafeta · atrasados · debían salir el jueves 3 dic (hace 1 día)')
    expect(c.titulo).toBe('Local (chofer) · salen mañana, sábado 5 dic')
    expect([c, b, a].sort((x, y) => (x.orden < y.orden ? -1 : 1)).map((x) => x.titulo)).toEqual([a.titulo, b.titulo, c.titulo])
  })
  it('fechas del pedido: sale (con estado), se va por, llega', () => {
    const f = fechasDelPedido({ tipo: 'foraneo', paqueteria: 'dhl', salida: '2026-12-09', llega_desde: '2026-12-10', llega_hasta: '2026-12-10' } as never, '2026-12-15')!
    expect(f.estado).toEqual({ texto: 'Atrasado · hace 6 días', tono: 'dang' })
    expect(f.sale).toEqual({ etiqueta: 'Debió salir', dia: 'Miércoles 9 dic', hora: 'antes de las 3:30 p.m.' })
    expect(f.medio).toBe('DHL'); expect(f.llega).toBe('Jueves 10 dic')
    const h = fechasDelPedido({ tipo: 'foraneo', paqueteria: 'estafeta', salida: '2026-12-15', llega_desde: '2026-12-16', llega_hasta: '2026-12-17' } as never, '2026-12-15')!
    expect(h.sale!.dia).toBe('Hoy, martes 15 dic'); expect(h.sale!.hora).toBe('antes de las 5:00 p.m.'); expect(h.estado!.texto).toBe('Sale hoy')
  })
})
