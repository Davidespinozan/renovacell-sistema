// PREPARAR POR GRUPO (4 dic 2026, Alberto: «que se organicen por grupo, DHL, Estafeta y Local, con su fecha»).
import { describe, it, expect } from 'vitest'
import { grupoDePreparar, medioDePreparar } from './entrega'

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
    expect(a.titulo).toBe('DHL · sale hoy 04/12')
    expect(b.titulo).toBe('Estafeta · atrasados (debió salir el 03/12)')
    expect(c.titulo).toBe('Local (chofer) · sale el 05/12')
    expect([c, b, a].sort((x, y) => (x.orden < y.orden ? -1 : 1)).map((x) => x.titulo)).toEqual([a.titulo, b.titulo, c.titulo])
  })
})
