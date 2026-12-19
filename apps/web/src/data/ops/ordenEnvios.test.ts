import { describe, expect, it } from 'vitest'
import { dentroDe, fechaEntregaDe, porDiaDeEntrega, quienRecibio, rangoEntregados, tituloDia } from './entregados'
import { diasTarde, llegadaDe, porDiaDeLlegada, salidaDe } from './ordenEnCamino'

const HOY = '2026-12-18'

describe('Entregados · orden', () => {
  it('lo recogido en sucursal cuenta el día en que lo recogieron, no el día en que se pidió', () => {
    const o = { created_at: '2026-11-02T18:00:00Z', shipping_meta: { recogido_at: '2026-12-17T20:00:00Z', recogio: 'Dra. Ana' } }
    expect(fechaEntregaDe(o, null)).toBe('2026-12-17T20:00:00Z')
    expect(quienRecibio(o, null)).toBe('Dra. Ana')
  })
  it('con envío, manda la entrega del envío', () => {
    expect(fechaEntregaDe({ created_at: '2026-12-01T00:00:00Z' }, { delivered_at: '2026-12-16T22:00:00Z', created_at: '2026-12-14T00:00:00Z' })).toBe('2026-12-16T22:00:00Z')
  })
  it('títulos de día: hoy, ayer y el día de la semana', () => {
    expect(tituloDia('2026-12-18', HOY)).toMatch(/^Hoy · viernes 18 dic/)
    expect(tituloDia('2026-12-17', HOY)).toMatch(/^Ayer · jueves 17 dic/)
    expect(tituloDia('2026-12-15', HOY)).toMatch(/^Martes 15 dic/)
    expect(tituloDia('2025-12-15', HOY)).toMatch(/2025/)
  })
  it('agrupa del día más reciente al más viejo y, dentro del día, lo último entregado arriba', () => {
    const xs = ['2026-12-16T15:00:00Z', '2026-12-18T16:00:00Z', '2026-12-18T22:00:00Z', '2026-12-17T18:00:00Z']
    const g = porDiaDeEntrega(xs, (x) => x, HOY)
    expect(g.map((x) => x.dia)).toEqual(['2026-12-18', '2026-12-17', '2026-12-16'])
    expect(g[0].filas).toEqual(['2026-12-18T22:00:00Z', '2026-12-18T16:00:00Z'])
  })
  it('periodos', () => {
    expect(rangoEntregados('semana', HOY)).toEqual({ desde: '2026-12-12', hasta: HOY })
    expect(rangoEntregados('mes_pasado', HOY)).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' })
    expect(rangoEntregados('todo', HOY)).toBeNull()
    expect(dentroDe('2026-12-11T20:00:00Z', rangoEntregados('semana', HOY))).toBe(false)
  })
})

describe('En camino · orden', () => {
  const fila = (ref: string, est: string | null, guia: string) => ({ ref, est, guia })
  const llegada = (x: { est: string | null }) => x.est
  it('primero lo que ya debió llegar; luego hoy, mañana y los días siguientes; al final sin fecha', () => {
    const xs = [fila('S183223', '2026-12-22', '2026-12-17'), fila('S295882-2', null, '2026-12-17'), fila('S234076', '2026-12-01', '2026-12-07'),
      fila('S083145', '2026-12-19', '2026-12-17'), fila('S755848', '2026-12-16', '2026-12-14'), fila('X', '2026-12-18', '2026-12-16')]
    const g = porDiaDeLlegada(xs, llegada, (x) => x.guia, HOY)
    expect(g.map((x) => x.titulo.split(' · ')[0])).toEqual(['Ya debió llegar', 'Llega hoy', 'Llega mañana', 'Llega el martes 22 dic', 'Sin fecha estimada de llegada'])
    expect(g[0].tarde).toBe(true)
    expect(g[2].titulo).toBe('Llega mañana · sábado 19 dic')
    expect(g[0].filas.map((x) => x.ref)).toEqual(['S234076', 'S755848'])   // lo más viejo primero
  })
  it('la fecha de llegada: la de la paquetería; si no, lo prometido al cliente', () => {
    expect(llegadaDe({ shipping_meta: { entrega: { llega_hasta: '2026-12-21' } } }, { estimated_delivery_at: '2026-12-22T18:00:00Z' })).toBe('2026-12-22')
    expect(llegadaDe({ shipping_meta: { entrega: { llega_hasta: '2026-12-21' } } }, { estimated_delivery_at: null })).toBe('2026-12-21')
  })
  it('sin salida registrada se dice que es la fecha de la guía', () => {
    expect(salidaDe({ created_at: '2026-12-17T18:00:00Z', dispatched_at: null })).toEqual({ dia: '2026-12-17', esGuia: true })
    expect(salidaDe({ created_at: '2026-12-17T18:00:00Z', dispatched_at: '2026-12-18T15:00:00Z' })).toEqual({ dia: '2026-12-18', esGuia: false })
  })
  it('días tarde', () => {
    expect(diasTarde('2026-12-01', HOY)).toBe(17)
    expect(diasTarde('2026-12-22', HOY)).toBe(0)
  })
})

describe('Ruta del chofer · como Horarios', async () => {
  const { agruparParadas, horaDeParada, ordenarParadas } = await import('./rutaChofer')
  const p = (id: string, dia: string | null, inicio: string | null) => ({ id, h: { dia, inicio, fin: null } })
  it('el horario manda; a la misma hora, el orden que el chofer ya tenía', () => {
    const xs = [p('a', HOY, '12:00'), p('b', HOY, null), p('c', HOY, '10:00'), p('d', null, null), p('e', '2026-12-17', '18:00'), p('f', HOY, '10:00')]
    expect(ordenarParadas(xs, (x) => x.h, (x) => x.id, ['f']).map((x) => x.id)).toEqual(['e', 'f', 'c', 'a', 'b', 'd'])
    const g = agruparParadas(xs, (x) => x.h, (x) => x.id, HOY)
    expect(g.map((x) => x.clave)).toEqual(['atrasadas', HOY, 'sin-fecha'])
    expect(g[0].tarde).toBe(true)
  })
  it('sin horario usa el día prometido', () => {
    expect(horaDeParada({ horario: { fecha: HOY, inicio: '10:00', fin: '10:30' } })).toEqual({ dia: HOY, inicio: '10:00', fin: '10:30' })
    expect(horaDeParada({ llega_desde: '2026-12-21' })).toEqual({ dia: '2026-12-21', inicio: null, fin: null })
    expect(horaDeParada(null, '2026-12-22T18:00:00Z')).toEqual({ dia: '2026-12-22', inicio: null, fin: null })
  })
})
