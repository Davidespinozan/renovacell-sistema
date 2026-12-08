import { describe, it, expect } from 'vitest'
import { urlBusquedaPublicaEstafeta, leerPaginaEstafeta, eventosHistorialEstafeta, resumenEstafetaPublico, motivoRetraso, resumenDhl } from '../../../../../supabase/functions/shipping/rastreo'

// Fragmentos con la misma forma que la página pública de Estafeta (cs.estafeta.com), datos inventados.
const barra = (actual: string, msg: string, recibio = '') => `
  <button class="showHistory" data-shipment-index="1015908109616600012350">Ver detalles</button>
  ${recibio ? `<p class="fontRoman">Recibió: <span class="fontBold"> ${recibio} </span></p>` : ''}
  <p class="stateDescription stateDescriptionWidth_5Items fontColorProcessed">Recibido por Estafeta</p>
  <p class="stateDescription stateDescriptionWidth_5Items fontColorProcessed">En Tr&#225;nsito</p>
  <p class="stateDescription stateDescriptionWidth_5Items fontColorCurrentProcess">
     ${actual}
  </p>
  <p class="stateDescription stateDescriptionWidth_5Items fontColorCurrentProcessMessage" style="color:#003050">
     ${msg}
  </p>`
const fila = (hora: string, lugar: string, que: string) => `<div class="row eventInfo">
    <div class="col-sm-2 col-xs-3">${hora} hrs.</div>
    <div class="col-sm-3 col-xs-3">${lugar}</div>
    <div class="col-sm-7 col-xs-7">${que}</div>
</div>`
const historial = `
  <div class="historyEventBottom ">30/11/2026</div>
  <div class="col-xs-9">${fila('15:03', 'Ensenada', 'Entregado')}<div class="collapse">${fila('14:25', 'Estafeta Reforma', 'Disponible en oficina')}</div></div>
  <div class="historyEventBottom ">25/11/2026</div>
  <div class="col-xs-9">${fila('18:15', 'Culiacán', 'Recibido por estafeta')}</div>`

describe('Estafeta · página pública de rastreo', () => {
  it('arma la búsqueda: 10 dígitos = código de rastreo, 22 = número de guía', () => {
    expect(urlBusquedaPublicaEstafeta('3439218456')).toContain('wayBill=3439218456&wayBillType=1')
    expect(urlBusquedaPublicaEstafeta('1015908109616600012350')).toContain('wayBillType=0')
    expect(urlBusquedaPublicaEstafeta('abc')).toBeNull()
  })

  it('entregado: estado, quién recibió (sin prefijo) y hora de entrega', () => {
    const p = leerPaginaEstafeta(barra('Entregado', '15:03 <br /> 30/11/2026 <br /> Ensenada', 'PDV3:JUAN PEREZ'))
    expect(p).toMatchObject({ waybill: '1015908109616600012350', recibio: 'JUAN PEREZ', actual: { nombre: 'Entregado', lugar: 'Ensenada' } })
    const r = resumenEstafetaPublico(p, eventosHistorialEstafeta(historial))
    expect(r.estado).toBe('entregado')
    expect(r.firmadoPor).toBe('JUAN PEREZ')
    expect(r.entregadoAt).toBe('2026-11-30T21:03:00.000Z')
    expect(r.eventos.map((e) => e.description)).toEqual(['Recibido por estafeta', 'Disponible en oficina', 'Entregado'])
  })

  it('en camino no se cierra; «PDV3:» vacío no cuenta como firma', () => {
    const r = resumenEstafetaPublico(leerPaginaEstafeta(barra('En Tr&#225;nsito', '08:30 <br /> 08/12/2026 <br /> ESTACION AEREA HMO', 'PDV3:')), [])
    expect(r).toMatchObject({ estado: 'en_transito', firmadoPor: null, entregadoAt: null })
  })

  it('motivo de la paquetería = incidencia', () => {
    const r = resumenEstafetaPublico(leerPaginaEstafeta(barra('En Tr&#225;nsito', '10:00 <br /> 08/12/2026 <br /> SLP')),
      eventosHistorialEstafeta(`<div class="historyEventBottom ">08/12/2026</div>${fila('11:00', 'SLP', 'Destinatario ausente')}`))
    expect(r.eventos[r.eventos.length - 1]?.description).toBe('Destinatario ausente')
    expect(resumenEstafetaPublico({ waybill: null, recibio: null, actual: null }, [{ at: '2026-12-08T17:00:00.000Z', description: 'Domicilio cerrado' }]).estado).toBe('incidencia')
  })

  it('guía que Estafeta no conoce o página cambiada → sin eventos (nunca entregado)', () => {
    expect(resumenEstafetaPublico(leerPaginaEstafeta('<html>¿Por qué no hay información de este número de guía?</html>'), []).estado).toBe('sin_eventos')
  })

  it('en sucursal: «Disponible en oficina» = listo para recoger; «en proceso de entrega a oficina» sigue en tránsito', () => {
    const p = leerPaginaEstafeta(barra('Disponible en Oficina', '14:03 <br /> 24/11/2026 <br /> Metepec'))
    expect(resumenEstafetaPublico(p, []).estado).toBe('en_sucursal')
    expect(resumenEstafetaPublico(leerPaginaEstafeta(barra('En Proceso de Entrega a Oficina', '12:15 <br /> 24/11/2026 <br /> Toluca')), []).estado).toBe('en_transito')
  })

  it('etapa en rojo o movimiento raro = incidencia (regla de Alberto)', () => {
    const rojo = barra('En Tr&#225;nsito', '10:00 <br /> 08/12/2026 <br /> SLP') + '<div class="stateStatus errorStatusBg"></div>'
    expect(resumenEstafetaPublico(leerPaginaEstafeta(rojo), []).estado).toBe('incidencia')
    const raro = eventosHistorialEstafeta(`<div class="historyEventBottom ">08/12/2026</div>${fila('11:00', 'SLP', 'Faltan datos del destinatario')}`)
    expect(resumenEstafetaPublico(leerPaginaEstafeta(barra('En Tr&#225;nsito', '10:00 <br /> 08/12/2026 <br /> SLP')), raro).estado).toBe('incidencia')
  })

  it('fecha programada de Estafeta = promesa', () => {
    const html = barra('En Tr&#225;nsito', '10:00 <br /> 08/12/2026 <br /> SLP') + '<a class="scheduledDate" id="date" name="date">\n 09/12/2026 </a>'
    expect(resumenEstafetaPublico(leerPaginaEstafeta(html), []).promesa).toBe('2026-12-09')
  })

  it('DHL «ready for collection» = en sucursal', () => {
    const r = resumenDhl({ shipments: [{ events: [{ date: '2026-12-08', time: '10:00:00', typeCode: '', description: 'Shipment is ready for collection at DHL Service Point' }] }] })
    expect(r.estado).toBe('en_sucursal')
  })
})

describe('Retraso (regla de Alberto)', () => {
  const culiacan = (iso: string) => new Date(Date.parse(iso + '-07:00'))
  it('día prometido después de las 3:30 pm sin salir a reparto', () => {
    const base = { estado: 'en_transito' as const, ultimoEventoAt: '2026-12-08T15:00:00Z', despachadoAt: null, promesa: '2026-12-08' }
    expect(motivoRetraso(base, culiacan('2026-12-08T15:00:00'))).toBeNull()
    expect(motivoRetraso(base, culiacan('2026-12-08T15:31:00'))).toMatch(/3:30/)
    expect(motivoRetraso({ ...base, estado: 'en_reparto' }, culiacan('2026-12-08T16:00:00'))).toBeNull()
    expect(motivoRetraso(base, culiacan('2026-12-09T09:00:00'))).toMatch(/Debía llegar el 08\/12\/2026/)
  })
  it('un día sin movimiento (sin contar domingo); entregado, sucursal e incidencia no cuentan', () => {
    const b = { estado: 'en_transito' as const, ultimoEventoAt: '2026-12-08T17:00:00Z', despachadoAt: null, promesa: null }
    expect(motivoRetraso(b, new Date('2026-12-09T16:00:00Z'))).toBeNull()
    expect(motivoRetraso(b, new Date('2026-12-09T18:00:00Z'))).toMatch(/sin movimiento/)
    // sábado 12 dic 10:00 Culiacán → lunes 14 dic 9:00: el domingo no cuenta (menos de 24 h hábiles)
    expect(motivoRetraso({ ...b, ultimoEventoAt: '2026-12-12T17:00:00Z' }, new Date('2026-12-14T16:00:00Z'))).toBeNull()
    for (const estado of ['entregado', 'en_sucursal', 'incidencia'] as const) expect(motivoRetraso({ ...b, estado }, new Date('2026-12-20T00:00:00Z'))).toBeNull()
    expect(motivoRetraso({ ...b, ultimoEventoAt: null }, new Date('2026-12-20T00:00:00Z'))).toBeNull()
  })
})
