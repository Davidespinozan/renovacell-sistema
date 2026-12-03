// CAMBIAR UNA VENTA DE MOSTRADOR A ENVÍO (3 dic 2026) · llamada al servidor y errores en palabras claras.
import { describe, it, expect, vi } from 'vitest'
import { cambiarVentaAEnvio, mensajeAEnvio } from './ventaPosAEnvio'
import { efectivoEsperado } from './finanzas'
import { calcularPorCobrar } from '../kpis'

const DOM = { line1: 'Av. Obregón 123', cp: '80000', city: 'Culiacán', phone: '6671112233' }

describe('cambiarVentaAEnvio', () => {
  it('manda pedido, entrega, domicilio y motivo; devuelve el resultado', async () => {
    const rpc = vi.fn(async () => ({ data: { folio: 'POS-1', total_antes: 3600, total: 3850, envio: 250, estado_pago: 'partial', entrega: { texto: 'DHL' } }, error: null }))
    const r = await cambiarVentaAEnvio('o1', { opcion: 'dhl' }, DOM, ' va por DHL ', rpc)
    expect(rpc).toHaveBeenCalledWith('venta_pos_a_envio', { p_order: 'o1', p_eleccion: { opcion: 'dhl' }, p_address: DOM, p_motivo: 'va por DHL' })
    expect(r).toEqual({ ok: true, data: { folio: 'POS-1', total_antes: 3600, total: 3850, envio: 250, estado_pago: 'partial', entrega_texto: 'DHL' } })
  })
  it('sin entrega o sin motivo no llama al servidor', async () => {
    const rpc = vi.fn()
    expect(await cambiarVentaAEnvio('o1', null, DOM, 'va por DHL', rpc)).toEqual({ ok: false, error: 'Elige cómo se entrega.' })
    expect(await cambiarVentaAEnvio('o1', { opcion: 'dhl' }, DOM, ' x ', rpc)).toEqual({ ok: false, error: 'Escribe por qué se cambia a envío.' })
    expect(rpc).not.toHaveBeenCalled()
  })
  it('el rechazo del servidor llega en palabras; una caída de red también', async () => {
    const no = vi.fn(async () => ({ data: null, error: { message: 'ENTREGA_SIN_DIRECCION: ese tipo de entrega necesita calle y código postal de 5 dígitos' } }))
    expect(await cambiarVentaAEnvio('o1', { opcion: 'dhl' }, null, 'va por DHL', no)).toEqual({ ok: false, error: 'Falta el domicilio: calle y código postal de 5 dígitos.' })
    const cae = vi.fn(async () => { throw new Error('fetch failed') })
    expect(await cambiarVentaAEnvio('o1', { opcion: 'dhl' }, DOM, 'va por DHL', cae)).toEqual({ ok: false, error: 'No hay conexión con el servidor. Intenta de nuevo.' })
  })
})

describe('mensajeAEnvio', () => {
  it('traduce los códigos y conserva el texto claro del servidor sin el código', () => {
    expect(mensajeAEnvio('NO_AUTORIZADO: solo Dirección o quien hizo la venta la puede cambiar a envío')).toBe('Solo Dirección o quien hizo la venta la puede cambiar a envío.')
    expect(mensajeAEnvio('ENTREGA_YA_FIJADA: la entrega de esta venta ya quedó registrada')).toBe('Esta venta ya tiene su entrega registrada.')
    expect(mensajeAEnvio('NO_ES_MOSTRADOR: solo una venta de mostrador se cambia a envío')).toMatch(/no es de mostrador/)
    expect(mensajeAEnvio('HORARIO_OCUPADO: ese horario de entrega ya está ocupado; elige otro')).toBe('Ese horario de entrega se acaba de ocupar; elige otro.')
    expect(mensajeAEnvio('VENTA_NO_CAMBIABLE: la venta ya tiene guía o envío')).toBe('La venta ya tiene guía o envío.')
    expect(mensajeAEnvio('ENTREGA_MINIMO_SIN_MOTIVO: abajo del mínimo la entrega con chofer es cortesía; escribe el motivo')).toBe('Abajo del mínimo la entrega con chofer es cortesía; escribe el motivo.')
    expect(mensajeAEnvio('ENTREGA_NO_PERMITIDA: la entrega local es a partir del mínimo')).toBe('La entrega local es a partir del mínimo.')
  })
  it('sin la función en el servidor o sin texto: frase genérica, nunca un código', () => {
    expect(mensajeAEnvio('Could not find the function public.venta_pos_a_envio(p_address, p_eleccion, p_motivo, p_order) in the schema cache')).toMatch(/aún no está activa/)
    expect(mensajeAEnvio('ENTREGA_FLETE_INVALIDO')).toBe('El costo del envío no es válido (de $0 a $99,999).')
    expect(mensajeAEnvio('')).toBe('No se pudo cambiar la venta a envío.')
    expect(mensajeAEnvio('ALGO_RARO')).toBe('No se pudo cambiar la venta a envío.')
  })
})

describe('después del cambio, el dinero cuadra', () => {
  const pos = (x: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'POS-1', status: 'packed', payment_method: 'efectivo', payment_status: 'partial', total: 3850, shipping_cost: 250,
    created_at: '2026-12-03T17:00:00Z', shipping_meta: { canal_original: 'pos', entrega: { tipo: 'foraneo' } }, items: [], ...x }) as never
  it('la caja espera solo lo cobrado en mostrador (sin el flete)', () => {
    expect(efectivoEsperado([pos()], {})).toBe(3600)
    expect(efectivoEsperado([pos({ total: 1000, shipping_cost: null, shipping_meta: { channel: 'pos' } })], {})).toBe(1000)
  })
  it('el flete que debe el cliente sí cuenta como por cobrar; una venta de mostrador normal no', () => {
    const money = { o1: { saldo: 250, cobrado_neto: 3600, total: 3850 } } as never
    expect(calcularPorCobrar([pos()], money).total).toBe(250)
    expect(calcularPorCobrar([pos({ shipping_meta: { channel: 'pos' } })], money).total).toBe(0)
  })
})
