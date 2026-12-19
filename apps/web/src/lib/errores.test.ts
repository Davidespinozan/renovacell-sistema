import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn(async () => ({ data: 'nuevo', error: null }))
vi.mock('./supabase', () => ({ hasSupabase: true, supabase: { rpc: (...a: unknown[]) => rpc(...(a as [])) } }))

describe('alertas de errores (cliente)', () => {
  beforeEach(() => { rpc.mockClear(); vi.resetModules() })
  it('manda un error real una sola vez por sesión (mismo error con otros números = el mismo)', async () => {
    const { registrarError } = await import('./errores')
    registrarError('cliente', new TypeError('x is undefined at 12'))
    registrarError('cliente', new TypeError('x is undefined at 99'))
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0][0]).toBe('registrar_error')
  })
  it('ignora el ruido (extensiones, red caída, ResizeObserver)', async () => {
    const { registrarError } = await import('./errores')
    registrarError('cliente', new Error('Failed to fetch'))
    registrarError('cliente', 'ResizeObserver loop completed with undelivered notifications.')
    registrarError('cliente', new Error('boom at chrome-extension://abc/x.js'))
    expect(rpc).not.toHaveBeenCalled()
  })
  it('no manda credenciales', async () => {
    const { registrarError } = await import('./errores')
    registrarError('escritura', 'fallo con Bearer abcdefghijklmnop1234')
    const args = rpc.mock.calls[0]?.[1] as { p_mensaje: string } | undefined
    expect(args?.p_mensaje ?? '').not.toMatch(/abcdefghijklmnop1234/)
  })
  it('RECHAZOS: manda el comando y el motivo, sin datos de persona, y no repite en 10 segundos', async () => {
    const { registrarRechazo } = await import('./errores')
    const r = () => new Response(JSON.stringify({ message: 'HORARIO_OCUPADO: elige otro · ana@correo.com' }), { status: 400 })
    await registrarRechazo('pedido_cambiar_entrega', r()); await registrarRechazo('pedido_cambiar_entrega', r())
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_origen: 'rechazo', p_mensaje: 'pedido_cambiar_entrega · HORARIO_OCUPADO: elige otro · [correo]' })
  })
  it('RECHAZOS: ni la sesión vencida ni su propio registro se mandan', async () => {
    const { registrarRechazo } = await import('./errores')
    await registrarRechazo('crear_pedido', new Response('{"message":"JWT expired"}', { status: 401 }))
    await registrarRechazo('registrar_error', new Response('{"message":"X: y"}', { status: 400 }))
    expect(rpc).not.toHaveBeenCalled()
  })
  it('VIGÍA: solo mira comandos rechazados y la pantalla recibe su respuesta intacta', async () => {
    const { avisarRechazo, fijarVigia } = await import('./supabase.region')
    const v = vi.fn(); fijarVigia(v)
    const mala = new Response('{"message":"A: b"}', { status: 400 })
    expect(avisarRechazo('https://x/rest/v1/rpc/crear_pedido', mala)).toBe(mala)
    expect(await mala.json()).toEqual({ message: 'A: b' })
    avisarRechazo('https://x/rest/v1/rpc/crear_pedido', new Response('{}', { status: 200 }))
    avisarRechazo('https://x/rest/v1/orders?select=*', new Response('{}', { status: 400 }))
    expect(v).toHaveBeenCalledTimes(1); expect(v.mock.calls[0][0]).toBe('crear_pedido'); fijarVigia(null)
  })
})
