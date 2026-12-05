import { describe, it, expect, vi } from 'vitest'
import { deshacerEntrega, deshacible } from './deshacerEntrega'

describe('DESHACER ENTREGA (5 dic 2026, Alberto: «le piqué a uno por error»)', () => {
  it('solo se ofrece en pedidos entregados y a Almacén o Dirección', () => {
    expect(deshacible({ status: 'delivered' }, 'warehouse')).toBe(true)
    expect(deshacible({ status: 'delivered' }, 'admin')).toBe(true)
    expect(deshacible({ status: 'delivered' }, 'packing')).toBe(true)
    expect(deshacible({ status: 'delivered' }, 'pos')).toBe(false)
    expect(deshacible({ status: 'delivered' }, 'driver')).toBe(false)
    expect(deshacible({ status: 'shipped' }, 'warehouse')).toBe(false)
  })
  it('pide motivo y llama al servidor con el pedido y el motivo', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { folio: 'S580724', status: 'packed' }, error: null })
    expect(await deshacerEntrega('o1', ' ', rpc)).toEqual({ ok: false, error: 'Escribe por qué deshaces la entrega.' })
    expect(rpc).not.toHaveBeenCalled()
    expect(await deshacerEntrega('o1', 'le piqué por error', rpc)).toEqual({ ok: true, folio: 'S580724' })
    expect(rpc).toHaveBeenCalledWith('deshacer_entrega', { p_order: 'o1', p_motivo: 'le piqué por error' })
  })
  it('traduce los candados del servidor a palabras simples', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'COBRO_AL_ENTREGAR: ya se registró un cobro' } })
    const r = await deshacerEntrega('o1', 'error', rpc)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/pide a Dirección que corrija el cobro/)
  })
})
