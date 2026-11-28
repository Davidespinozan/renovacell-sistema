// NOTA DE VENTA POR EL WHATSAPP DE RENOVACELL (28 nov 2026).
import { describe, it, expect, vi } from 'vitest'
import { enviarNotaPorWhatsApp, mensajeNotaWA } from './notaVentaWhatsApp'
describe('nota de venta por WhatsApp de Renovacell', () => {
  it('manda pedido, texto y enlace; dice si fue mensaje o plantilla', async () => {
    const rpc = vi.fn(async () => ({ data: { via: 'mensaje' }, error: null }))
    const r = await enviarNotaPorWhatsApp('o1', 'texto', 'https://x', rpc)
    expect(rpc).toHaveBeenCalledWith('nota_venta_whatsapp', expect.objectContaining({ p_order: 'o1', p_texto: 'texto', p_enlace: 'https://x' }))
    expect(r).toMatchObject({ ok: true, via: 'mensaje' })
    const r2 = await enviarNotaPorWhatsApp('o1', 't', null, async () => ({ data: { via: 'plantilla' }, error: null }))
    expect(r2.ok && r2.texto).toMatch(/24 horas/)
  })
  it('errores en palabras claras', () => {
    expect(mensajeNotaWA('NOTA_PLANTILLA_PENDIENTE: x')).toMatch(/aprobación/)
    expect(mensajeNotaWA('NO_AUTORIZADO: este cliente no es de tu cartera')).toBe('Este cliente no es de tu cartera.')
    expect(mensajeNotaWA('PLANTILLA_SIN_CELULAR: x')).toMatch(/celular/)
  })
})
