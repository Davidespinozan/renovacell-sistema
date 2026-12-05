// AUTOBÚS CON HORARIO (4 dic 2026, Roberto): ETN / Unidos de Sinaloa / Norte de Sinaloa los lleva el chofer a la central de
// autobuses en uno de SUS horarios (mismo cupo y reglas que la entrega local); salida = día del horario y llegada con el
// tránsito del autobús; el chofer los ve en su ruta y los deja en la central; Almacén captura la guía.
import { describe, it, expect, vi } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408850000_autobus_horario_chofer.sql?raw'
import { esAutobusConChofer, grupoDeSalida, promesaDe, requiereHorario, salidaDePedido, textoErrorHorario, textoLlevarACentral, type EntregaPedido } from './entrega'
import { dejarEnCentral, envioDeChofer, esEnvioACentral, mensajeCentral, paqDeEnvio } from './autobusCentral'

vi.mock('../../lib/supabase', () => ({ hasSupabase: false, supabase: {} }))

const bus: EntregaPedido = {
  opcion: 'foraneo_tns', tipo: 'foraneo', paqueteria: 'tns', texto: 'Paquetería de autobús Norte de Sinaloa', flete: 0, flete_regla: 0, local: false,
  salida: '2026-12-07', antes_de_corte: true, llega_desde: '2026-12-08', llega_hasta: '2026-12-09',
  horario: { fecha: '2026-12-07', inicio: '10:30', fin: '11:00' },
}

describe('reglas de pantalla', () => {
  it('autobús exige horario; DHL, Estafeta y recoger no; local sigue igual', () => {
    expect(requiereHorario({ tipo: 'foraneo', paqueteria: 'etn' })).toBe(true)
    expect(requiereHorario({ tipo: 'foraneo', paqueteria: 'tus' })).toBe(true)
    expect(requiereHorario({ tipo: 'foraneo', paqueteria: 'tns' })).toBe(true)
    expect(requiereHorario({ tipo: 'foraneo', paqueteria: 'dhl' })).toBe(false)
    expect(requiereHorario({ tipo: 'foraneo', paqueteria: 'estafeta' })).toBe(false)
    expect(requiereHorario({ tipo: 'recoge', paqueteria: null })).toBe(false)
    expect(requiereHorario({ tipo: 'local', paqueteria: 'chofer' })).toBe(true)
    expect(esAutobusConChofer({ tipo: 'local', paqueteria: 'chofer' })).toBe(false)
  })
  it('la promesa dice cuándo va a la central y cuándo llega en autobús', () => {
    expect(promesaDe(bus, '2026-12-04')).toBe('El chofer lo lleva a la central el lunes 7 dic entre 10:30 y 11:00 · llega entre el martes 8 dic y el miércoles 9 dic')
    // en el selector (llegada aún de la regla, anterior al horario) solo se dice el día de la central
    expect(promesaDe({ ...bus, llega_desde: '2026-12-05', llega_hasta: '2026-12-06', horario: { fecha: '2026-12-07', inicio: '10:30', fin: '' } }, '2026-12-04')).toBe('El chofer lo lleva a la central el lunes 7 dic a las 10:30')
  })
  it('sale con el chofer a la hora de su horario y se agrupa con el chofer', () => {
    expect(salidaDePedido(bus, '2026-12-07')).toMatchObject({ cuando: 'hoy', hora: '10:30' })
    expect(grupoDeSalida(bus, '2026-12-07').titulo).toBe('Sale hoy antes de las 10:30 a.m. · chofer a la central Norte de Sinaloa')
    // un pedido de autobús de antes (sin horario) sigue con la hora de corte de paquetería
    expect(salidaDePedido({ ...bus, horario: null }, '2026-12-07')?.hora).toBe('15:30')
  })
  it('textos', () => {
    expect(textoLlevarACentral('tns', 'Los Mochis')).toBe('Llevar a central · Norte de Sinaloa · Los Mochis')
    expect(textoLlevarACentral('etn', null)).toBe('Llevar a central · ETN')
    expect(textoErrorHorario('HORARIO_NO_APLICA: x')).toMatch(/central de autobuses/)
  })
})

describe('envío del chofer', () => {
  it('con autobús lleva la paquetería y la marca de llevar a la central; local no', () => {
    const e = envioDeChofer('o1', bus, 'd1')
    expect(e).toMatchObject({ order_id: 'o1', driver_id: 'd1', status: 'por_despachar', carrier: 'Norte de Sinaloa', provider: 'tns', tracking_number: null, provider_meta: { autobus_central: true, autobus: true, manual: true } })
    expect(e.estimated_delivery_at).toBe(new Date('2026-12-09T18:00:00-07:00').toISOString())   // la llegada del autobús
    const l = envioDeChofer('o2', { ...bus, opcion: 'local_chofer', tipo: 'local', paqueteria: 'chofer' }, 'd1')
    expect(l).toMatchObject({ carrier: null, driver_id: 'd1' }); expect(l.provider_meta).toBeUndefined()
    expect(esEnvioACentral({ provider_meta: { autobus_central: true } })).toBe(true)
    expect(esEnvioACentral({ provider_meta: { manual: true } })).toBe(false)
    expect(paqDeEnvio({ provider: 'etn' })).toBe('etn')
  })
  it('dejar en la central llama al servidor con la guía o null', async () => {
    const rpc = vi.fn(async () => ({ data: { guia: 'X123' }, error: null }))
    expect(await dejarEnCentral('sh', '  X123 ', rpc)).toEqual({ ok: true, guia: 'X123' })
    expect(rpc).toHaveBeenCalledWith('entrega_autobus_en_central', { p_shipment: 'sh', p_guia: 'X123' })
    await dejarEnCentral('sh', '', rpc)
    expect(rpc).toHaveBeenLastCalledWith('entrega_autobus_en_central', { p_shipment: 'sh', p_guia: null })
    const mal = await dejarEnCentral('sh', null, async () => ({ data: null, error: { message: 'ESTADO_INVALIDO: confirma tu carga antes de dejarla en la central' } }))
    expect(mal).toEqual({ ok: false, error: 'Confirma tu carga antes de dejarla en la central.' })
    expect(mensajeCentral('GUIA_INVALIDA: x')).toMatch(/4 a 30/)
  })
})

describe('migración 20270408850000', () => {
  it('solo parcha y agrega funciones (sin tablas ni índices) y empieza con pre-chequeos', () => {
    expect(mig).not.toMatch(/alter table|create index|drop table|create table/i)
    expect(mig).toMatch(/do \$pre\$/)
    expect(mig).toMatch(/AUTOBUS-HORARIO: ya aplicada/)
    expect(mig).toMatch(/ck_enth_estado/)   // las reservas solo usan estados que ya permite el CHECK
  })
  it('_entrega_normalizar: autobús exige el horario del chofer; salida y llegada desde ese día', () => {
    expect(mig).toMatch(/\(o ->> ''tipo'' = ''local'' and o ->> ''paqueteria'' = ''chofer''\) or public\._entrega_paq_autobus\(o ->> ''id''\) is not null then/)
    expect(mig).toMatch(/_entrega_sumar_dias\(p_fecha, c\.autobus_transito_min, c\.dias_entrega_foranea\)/)
    expect(mig).toMatch(/_entrega_sumar_dias\(p_fecha, c\.autobus_transito_max, c\.dias_entrega_foranea\)/)
    expect(mig).toMatch(/public\._entrega_paq_autobus\(v_id\) is null and \(o ->> ''salida''\)::date <> v_prog/)
    expect(mig).toMatch(/pg_get_functiondef\('public\._entrega_normalizar/)
  })
  it('reprogramar, agenda y WhatsApp aceptan autobús', () => {
    expect(mig).toMatch(/entrega_horario_reprogramar[\s\S]*_entrega_paq_autobus\(o\.shipping_meta -> ''entrega'' ->> ''opcion''\) is null/)
    expect(mig).toMatch(/''paqueteria'', o\.shipping_meta -> ''entrega'' ->> ''paqueteria''/)
    expect(mig).toMatch(/cc_ia_pedido_revisar[\s\S]*_entrega_paq_autobus\(p_entrega\) is not null/)
  })
  it('chofer: compuerta del candado, el chofer no cierra como entregado, nueva función con permisos', () => {
    expect(mig).toMatch(/current_setting\(''app\.autobus_central'', true\)/)
    expect(mig).toMatch(/NEW\.status = ''in_transit''/)
    expect(mig).toMatch(/AUTOBUS_CENTRAL: este paquete se deja en la central/)
    expect(mig).toMatch(/create function public\.entrega_autobus_en_central\(p_shipment uuid, p_guia text default null\)/)
    expect(mig).toMatch(/security definer/)
    expect(mig).toMatch(/revoke all on function public\.entrega_autobus_en_central\(uuid, text\) from public, anon;/)
    expect(mig).toMatch(/set status = 'in_transit'/)
    // nada escribe 'delivered' ni un estado nuevo de reserva
    expect(mig).not.toMatch(/status = 'delivered'/)
  })
  it('autoprueba al final', () => {
    expect(mig).toMatch(/do \$t\$[\s\S]*HORARIO_REQUERIDO[\s\S]*end \$t\$;\s*$/)
  })
})
