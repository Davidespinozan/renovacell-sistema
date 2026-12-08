import { describe, it, expect, vi } from 'vitest'
import { leerFrecuenciaEstafeta } from '../../../../../supabase/functions/_shared/coberturaEstafeta'
import { consultarCobertura, dhlDiaSiguiente, horaLlegada, siguienteHabil } from './cobertura'

// Misma forma que la página «Frecuencia de entrega» de Estafeta (datos de ejemplo).
const ok = '<img src="/shared/img/palomitaBloque2.jpg" alt="">'
const par = (et: string, si: boolean) => `<div class="col-md-6 col-xs-6">${et}</div><div class="col-md-6 col-xs-6">${si ? ok : ''}</div>`
const pagina = (o: { sab: boolean; sig: boolean; ocurre?: boolean }) => `
  <div class="resultsFre">Servicios ofrecidos entre Código Postal Origen <span>80197</span>
  <p class="textoAz"><strong>C&#243;digo Postal:</strong></p><div class="col-md-12 noEsInput">61600</div>
  <p class="textoAz"><strong>Estado</strong></p><div class="col-md-12 noEsInput">MICHOACAN   </div>
  <p class="textoAz"><strong>Delegaci&#243;n:</strong></p><div class="col-md-12 noEsInput">PATZCUARO</div>
  <p class="textoAz"><strong>Plaza<sup>1</sup>:</strong></p><div class="col-md-12 noEsInput">Morelia</div>
  <h4 class="text-primary">Modalidad de entrega</h4>
  <p class="textoAz"><strong>Frecuencia</strong></p><div class="col-md-12 noEsInput"> Diaria </div>
  <p class="textoAz"><strong>Ocurre Forzoso</strong></p><div class="col-md-12 noEsInput">${o.ocurre ? 'Si' : 'No'}</div>
  <h4 class="text-primary">D&#237;as de Entrega</h4>${par('Lunes', true)}${par('Martes', true)}${par('S&#225;bado', o.sab)}
  <h4 class="text-primary">Servicios Ofrecidos</h4>${par('12:30', false)}${par('Día Sig.', o.sig)}${par('Terrestre', true)}
  <h4>Costos Adicionales</h4><h5 class="subtitulo">Costos de Reexpedici&#243;n</h5><div class="col-md-12 noEsInput"> No </div>`

describe('Cobertura Estafeta (frecuencia de entrega)', () => {
  it('lee destino, días y servicios con palomita', () => {
    expect(leerFrecuenciaEstafeta(pagina({ sab: false, sig: true }))).toEqual({
      ok: true, cp: '61600', estado: 'MICHOACAN', municipio: 'PATZCUARO', plaza: 'Morelia', frecuencia: 'Diaria', ocurreForzoso: false, reexpedicion: false,
      dias: ['Lunes', 'Martes'], servicios: ['Día Sig.', 'Terrestre'], diaSiguiente: true,
    })
  })
  it('sin día siguiente y ocurre forzoso', () => {
    expect(leerFrecuenciaEstafeta(pagina({ sab: true, sig: false, ocurre: true }))).toMatchObject({ diaSiguiente: false, ocurreForzoso: true, dias: ['Lunes', 'Martes', 'Sábado'] })
  })
  it('C.P. inválido o página cambiada → ok:false', () => {
    expect(leerFrecuenciaEstafeta('<div>[99999] No existe o es inválido</div>')).toMatchObject({ ok: false })
    expect(leerFrecuenciaEstafeta('<html>otra cosa</html>')).toMatchObject({ ok: false })
  })
})

describe('Cobertura DHL', () => {
  it('día siguiente hábil (viernes → lunes) y hora prometida', () => {
    expect(siguienteHabil('2026-12-11')).toBe('2026-12-14')
    expect(siguienteHabil('2026-12-08')).toBe('2026-12-09')
    expect(horaLlegada({ llega_at: '2026-12-09T10:30:00' })).toBe('10:30')
    const base = { salida: '2026-12-08' }
    expect(dhlDiaSiguiente({ ...base, dhl: { ok: true, servicios: [{ codigo: 'N', nombre: 'EXPRESS DOMESTIC', costo: 1, llega_fecha: '2026-12-09' }] } })).toBe(true)
    expect(dhlDiaSiguiente({ ...base, dhl: { ok: true, servicios: [{ codigo: 'N', nombre: 'EXPRESS DOMESTIC', costo: 1, llega_fecha: '2026-12-10' }] } })).toBe(false)
  })
  it('consultar: valida C.P. y manda modo cobertura', async () => {
    expect(await consultarCobertura('123', vi.fn())).toMatchObject({ ok: false })
    const invocar = vi.fn().mockResolvedValue({ data: { cp: '58000', salida: '2026-12-08', dhl: { ok: true, servicios: [] }, estafeta: { ok: true } }, error: null })
    expect(await consultarCobertura('58000', invocar)).toMatchObject({ ok: true })
    expect(invocar).toHaveBeenCalledWith({ cobertura: true, cp: '58000', piezas: 1 })
  })
})
