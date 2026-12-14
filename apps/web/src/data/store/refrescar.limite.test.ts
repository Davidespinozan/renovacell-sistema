// RENDIMIENTO (14 dic 2026): las recargas completas se juntan (a lo más una cada 30 s), cambiar de pantalla no recarga
// si lo cargado es reciente y los avisos de chat/caducidad no recargan pedidos.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
const h = vi.hoisted(() => ({ n: 0 }))
vi.mock('../../lib/supabase', () => ({ hasSupabase: true, supabase: {} }))
vi.mock('./notificationsStore', () => ({ alLlegarAviso: () => () => {} }))
vi.mock('./ordersStore', () => ({ reloadOrders: () => { h.n++ } }))
vi.mock('./moneyStore', () => ({ reloadMoney: async () => {} }))
vi.mock('./shipmentsStore', () => ({ reloadShipments: () => {} }))
vi.mock('./lotsStore', () => ({ reloadInventory: () => {} }))
vi.mock('./custodyStore', () => ({ reloadDisponible: () => {} }))
import { refrescarDatos, refrescarAlCambiarPantalla, avisoTocaDatos, _reiniciarRefresco } from './refrescar'

beforeEach(() => { vi.useFakeTimers(); h.n = 0; _reiniciarRefresco() })
afterEach(() => vi.useRealTimers())

describe('refresco con límite', () => {
  it('10 avisos seguidos = 1 recarga; otra petición antes de 30 s espera a que se cumplan', () => {
    for (let i = 0; i < 10; i++) refrescarDatos()
    vi.advanceTimersByTime(1500); expect(h.n).toBe(1)
    refrescarDatos(); vi.advanceTimersByTime(5000); expect(h.n).toBe(1)
    vi.advanceTimersByTime(30_000); expect(h.n).toBe(2)
  })
  it('cambiar de pantalla recién recargado no recarga; pasado un minuto sí', () => {
    refrescarDatos(); vi.advanceTimersByTime(1500); expect(h.n).toBe(1)
    refrescarAlCambiarPantalla(); vi.advanceTimersByTime(40_000); expect(h.n).toBe(1)
    vi.advanceTimersByTime(30_000); refrescarAlCambiarPantalla(); vi.advanceTimersByTime(1500); expect(h.n).toBe(2)
  })
  it('chat, caducidades y asesorías no tocan pedidos; un pago o una entrega sí', () => {
    expect(avisoTocaDatos({ screen: 'chat' })).toBe(false)
    expect(avisoTocaDatos({ screen: 'caduc' })).toBe(false)
    expect(avisoTocaDatos({ kind: 'cliente_escribe', screen: 'asesorias' })).toBe(false)
    expect(avisoTocaDatos({ conversationId: 'c1' })).toBe(false)
    expect(avisoTocaDatos({ screen: 'surtido', kind: 'nota_pedido' })).toBe(true)
    expect(avisoTocaDatos({ kind: 'pedido_entregado' })).toBe(true)
  })
})
