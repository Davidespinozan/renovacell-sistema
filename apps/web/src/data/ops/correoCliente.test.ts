// CORREO SUELTO A UN CLIENTE (28 nov 2026).
import { describe, it, expect, vi } from 'vitest'
import { enviarCorreoCliente, mensajeCorreo } from './correoCliente'
describe('correo a un cliente', () => {
  it('manda cliente, asunto y texto limpios', async () => {
    const rpc = vi.fn(async () => ({ data: { para: 'a@b.mx' }, error: null }))
    expect(await enviarCorreoCliente('c1', ' Hola ', ' texto ', rpc)).toEqual({ ok: true, para: 'a@b.mx' })
    expect(rpc).toHaveBeenCalledWith('correo_cliente_enviar', { p_customer: 'c1', p_asunto: 'Hola', p_texto: 'texto' })
  })
  it('errores claros', () => {
    expect(mensajeCorreo('CORREO_SIN_EMAIL: x')).toMatch(/correo válido/)
    expect(mensajeCorreo('NO_AUTORIZADO: x')).toBe('Este cliente no es de tu cartera.')
  })
})
