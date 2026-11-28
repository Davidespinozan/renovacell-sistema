// @vitest-environment jsdom
// AL CERRAR SESIÓN el dispositivo deja de recibir los avisos de esa cuenta (28 nov 2026).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { bajaAvisosDeEsteDispositivo } from './push'

const conSuscripcion = (sub: unknown) => {
  Object.defineProperty(window, 'PushManager', { value: function () {}, configurable: true })
  Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) }, configurable: true })
}
afterEach(() => { vi.useRealTimers() })

describe('bajaAvisosDeEsteDispositivo', () => {
  it('manda la baja con la dirección de este dispositivo', async () => {
    conSuscripcion({ toJSON: () => ({ endpoint: 'https://push.example/abc' }) })
    const invocar = vi.fn(async () => ({ data: { ok: true }, error: null }))
    expect(await bajaAvisosDeEsteDispositivo(invocar)).toBe(true)
    expect(invocar).toHaveBeenCalledWith('push', { body: { action: 'baja', suscripcion: { endpoint: 'https://push.example/abc' } } })
  })
  it('sin suscripción no hace nada', async () => {
    conSuscripcion(null)
    const invocar = vi.fn()
    expect(await bajaAvisosDeEsteDispositivo(invocar)).toBe(false)
    expect(invocar).not.toHaveBeenCalled()
  })
  it('si el servidor tarda, no detiene la salida', async () => {
    conSuscripcion({ toJSON: () => ({ endpoint: 'https://push.example/abc' }) })
    const invocar = vi.fn(() => new Promise<never>(() => {}))
    expect(await bajaAvisosDeEsteDispositivo(invocar as never, 20)).toBe(false)
  })
})
