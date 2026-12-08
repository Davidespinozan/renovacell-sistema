import { describe, it, expect } from 'vitest'
import { urlBusquedaPublicaEstafeta, leerPaginaEstafeta, eventosHistorialEstafeta, resumenEstafetaPublico } from '../../../../../supabase/functions/shipping/rastreo'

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
    expect(r.eventos.at(-1)?.description).toBe('Destinatario ausente')
    expect(resumenEstafetaPublico({ waybill: null, recibio: null, actual: null }, [{ at: '2026-12-08T17:00:00.000Z', description: 'Domicilio cerrado' }]).estado).toBe('incidencia')
  })

  it('guía que Estafeta no conoce o página cambiada → sin eventos (nunca entregado)', () => {
    expect(resumenEstafetaPublico(leerPaginaEstafeta('<html>¿Por qué no hay información de este número de guía?</html>'), []).estado).toBe('sin_eventos')
  })
})
