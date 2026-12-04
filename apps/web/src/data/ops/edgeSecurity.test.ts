// Blindaje de Edge Functions (auditoría A-03/A-04/A-05). Verifica en el fuente que las
// funciones exigen autenticación/rol y no confían en datos del cliente. Sin llamadas reales.
import { describe, it, expect } from 'vitest'
import shippingSrc from '../../../../../supabase/functions/shipping/index.ts?raw'
import assistantSrc from '../../../../../supabase/functions/assistant/index.ts?raw'

describe('A-03 · shipping exige usuario + rol de logística antes de llamar al agregador', () => {
  it('resuelve al llamante (W6-A1: resolverQuien) y whitelist admin/warehouse/packing', () => {
    expect(shippingSrc).toMatch(/resolverQuien\(/)
    expect(shippingSrc).toMatch(/\['admin', 'warehouse', 'packing'\]/)
    expect(shippingSrc).toMatch(/401/)
    expect(shippingSrc).toMatch(/403/)
  })
  it('la autenticación ocurre ANTES del fetch al proveedor', () => {
    // 4 dic 2026 · el rastreo automático (cron) entra sin usuario pero con el secreto del cron (comparación de tiempo
    // constante); las consultas a la paquetería viven en un helper. En el handler, nada sale antes de una de las dos puertas.
    const handler = shippingSrc.slice(shippingSrc.indexOf('Deno.serve('))
    const cron = handler.indexOf("await iguales(req.headers.get('x-cron-secret')")
    const salida = (h: string) => Math.min(...['fetch(', 'consultarPaqueteria('].map((k) => h.indexOf(k)).filter((i) => i >= 0))
    expect(cron).toBeGreaterThan(-1)
    expect(salida(handler)).toBeGreaterThan(cron)
    const usuario = handler.slice(handler.indexOf('return json(200, { revisados'))
    const auth = usuario.indexOf('resolverQuien(')
    expect(auth).toBeGreaterThan(-1)
    expect(salida(usuario)).toBeGreaterThan(auth)
  })
})

describe('A-04 · assistant: modo doctor exige sesión, topa entradas y no filtra el error', () => {
  it('modo doctor requiere sesión (W6-A1: resolverQuien responde 401/403)', () => {
    expect(assistantSrc).toMatch(/mode === 'doctor'/)
    expect(assistantSrc).toMatch(/resolverQuien\(/)
    expect(assistantSrc).toMatch(/if \(!q\.ok\) return json\(q\.status, q\.body\)/)
  })
  it('topa el contenido de cada turno y el catálogo', () => {
    expect(assistantSrc).toMatch(/slice\(0, 4000\)/)
    expect(assistantSrc).toMatch(/slice\(0, 80\)/)
  })
  it('el catch NO devuelve el mensaje interno del error', () => {
    expect(assistantSrc).not.toMatch(/\(e as Error\)\.message/)
    expect(assistantSrc).toMatch(/No se pudo contactar al asistente/)
  })
})
