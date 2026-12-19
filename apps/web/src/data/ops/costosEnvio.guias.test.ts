import { describe, it, expect, vi } from 'vitest'
const reg = vi.hoisted(() => ({ f: [] as unknown[][], n: 0 }))
vi.mock('../../lib/supabase', () => {
  const q: Record<string, unknown> = {}
  for (const k of ['select', 'not', 'neq', 'gte', 'lt', 'order']) q[k] = (...a: unknown[]) => { reg.f.push([k, ...a]); return q }
  q.range = async (a: number, b: number) => ({ error: null, data: Array.from({ length: Math.max(0, Math.min(b + 1, reg.n) - a) }, (_, i) => ({ id: `g${a + i}`, tracking_number: 'x', provider: 'dhl', created_at: '2026-12-01T03:00:00Z' })) })
  return { hasSupabase: true, supabase: { from: () => q, rpc: vi.fn() } }
})
import { costosEnvio } from './costosEnvio'
describe('guías por costear', () => {
  it('incluye la noche del último día del mes y no se corta en 300', async () => {
    reg.n = 1500
    expect(await costosEnvio.guias('2026-11-01', '2026-11-30')).toHaveLength(1500)
    expect(reg.f).toContainEqual(['gte', 'created_at', '2026-11-01T07:00:00Z']); expect(reg.f).toContainEqual(['lt', 'created_at', '2026-12-01T07:00:00Z'])
  })
})
