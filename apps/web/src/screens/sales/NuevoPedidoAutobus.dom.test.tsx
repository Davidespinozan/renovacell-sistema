// @vitest-environment jsdom
// AUTOBÚS SOLO CIUDAD (4 dic 2026, Roberto: «A una cliente le quiero agregar entrega por Norte de Sinaloa, pero como no
// doy de alta toda la dirección no me deja»). En «Levantar pedido», con una paquetería de autobús el domicilio se oculta
// y se pide la terminal (ciudad, quién recoge, teléfono); la preferida del cliente la trae lista, sin teclear.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ pedidos: [] as Array<Record<string, unknown>>, rpcs: [] as Array<[string, unknown]>, preferida: null as unknown }))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'pos', user: { name: 'Roberto' } }) }))
vi.mock('../../app/useAnchoMinimo', () => ({ useAnchoMinimo: () => false }))
vi.mock('../../lib/supabase', () => ({ hasSupabase: true, currentUserId: () => 'U-1', supabase: {
  from: () => { const c: Record<string, unknown> = {}; for (const k of ['select', 'eq']) c[k] = () => c; c.maybeSingle = async () => ({ data: null, error: null }); return c },
  rpc: async (fn: string, args: unknown) => {
    h.rpcs.push([fn, args])
    if (fn === 'cliente_entrega_preferida_detalle') return { data: h.preferida, error: null }
    if (fn === 'entrega_ciudades_terminal') return { data: [{ ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 4 }, { ciudad: 'Guasave', estado: 'Sinaloa', usos: 2 }], error: null }
    return { data: null, error: null }
  } } }))
vi.mock('../../data/store/customersStore', () => ({ customerFiscal: () => ({}), upsertCustomerFiscal: async () => ({ ok: true }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'P1', name: 'Producto Uno', price: 100, sellable: true }] }), isActiveProduct: () => true }))
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: [] }) }))
vi.mock('../../data/ops/stock', () => ({ stockByProduct: () => ({}), stockInfoFor: () => ({ tracked: true, qty: 10, status: 'ok' }) }))
vi.mock('../../data/hooks/useOrders', () => ({ useOrders: () => ({ createOrder: async (i: Record<string, unknown>) => { h.pedidos.push(i); return { ok: true, order: { id: 'o1', external_ref: 'S2001' } } } }) }))
vi.mock('../../app/DomicilioClientePicker', () => ({ DomicilioClientePicker: () => <div data-testid="domicilio-picker">domicilio completo</div> }))
vi.mock('../../app/FormaDePago', () => ({ FormaDePago: ({ onChange }: { onChange: (c: unknown) => void }) => { React.useEffect(() => { onChange({ forma: 'efectivo' }) }, []); return <div /> } }))   // eslint-disable-line react-hooks/exhaustive-deps
const OPS = { corte: { hoy: '2026-12-04' }, opciones: [{ id: 'foraneo_tns', tipo: 'foraneo', paqueteria: 'tns', flete: 600, permitido: true, disponible: true, texto: 'Paquetería de autobús Norte de Sinaloa' }] }
vi.mock('../../app/SelectorEntrega', () => ({
  SelectorEntrega: ({ onChange, cp }: { onChange: (e: unknown, ops: unknown) => void; cp: string | null }) => { React.useEffect(() => { onChange({ opcion: 'foraneo_tns' }, OPS) }, []); return <div data-testid="sel-entrega" data-cp={cp ?? ''} /> },   // eslint-disable-line react-hooks/exhaustive-deps
  eleccionCompleta: (v: unknown) => !!v,
}))
import { NuevoPedido } from './NuevoPedido'

const CLIENTE = { id: '22222222-2222-4222-8222-222222222222', name: 'Ana López', phone: '668 123 4567' }
const TERMINAL = { tipo: 'terminal', ocurre: true, paqueteria: 'tns', line1: 'Recoge en terminal Norte de Sinaloa', city: 'Los Mochis', state: 'Sinaloa', recibe: 'Ana López', phone: '6681234567' }
const montar = () => render(<NuevoPedido customer={CLIENTE} placedBy="Roberto (Ventas)" onClose={() => {}} />)
const agregar = () => fireEvent.click(screen.getAllByRole('button', { hidden: true }).filter((b) => b.className === 'btn sm')[0])
const continuar = () => fireEvent.click(screen.getByTestId('np-continuar'))
beforeEach(() => { cleanup(); h.pedidos = []; h.rpcs = []; h.preferida = null })

describe('Levantar pedido por Norte de Sinaloa', () => {
  it('sin calle ni C.P.: se elige la ciudad con un toque y el pedido lleva la terminal como destino', async () => {
    montar(); agregar(); continuar()
    expect(screen.getByTestId('np-domicilio').hidden).toBe(true)                       // el domicilio completo no se pide
    expect((screen.getByTestId('np-terminal-recibe') as HTMLInputElement).value).toBe('Ana López')   // del cliente
    expect(screen.getByTestId('np-falta')).toHaveTextContent('la ciudad de la terminal')
    await waitFor(() => expect(screen.getAllByTestId('np-terminal-rapida')).toHaveLength(2))
    fireEvent.click(screen.getAllByTestId('np-terminal-rapida')[0])
    continuar()
    fireEvent.click(screen.getByRole('button', { name: /crear pedido/i }))
    await waitFor(() => expect(h.pedidos).toHaveLength(1))
    expect(h.pedidos[0].shipping).toEqual(TERMINAL)
    expect(h.pedidos[0].location_id).toBeNull()
    expect(h.pedidos[0].entrega).toEqual({ opcion: 'foraneo_tns' })
  })
  it('la terminal preferida del cliente llega lista (cero tecleo)', async () => {
    h.preferida = { opcion: 'foraneo_tns', destino: { ...TERMINAL, city: 'Guasave' } }
    montar(); agregar(); continuar()
    await waitFor(() => expect((screen.getByTestId('np-terminal-ciudad') as HTMLInputElement).value).toBe('Guasave'))
    expect((screen.getByTestId('np-entrega-preferida-check') as HTMLInputElement).checked).toBe(true)
    continuar()
    fireEvent.click(screen.getByRole('button', { name: /crear pedido/i }))
    await waitFor(() => expect(h.pedidos).toHaveLength(1))
    expect(h.pedidos[0].shipping).toEqual({ ...TERMINAL, city: 'Guasave' })
  })
  it('«Usar siempre esta entrega y esta terminal» guarda la terminal con la preferencia', async () => {
    montar(); agregar(); continuar()
    const check = screen.getByTestId('np-entrega-preferida-check') as HTMLInputElement
    expect(check.disabled).toBe(true)                                                   // sin terminal completa no se puede fijar
    await waitFor(() => expect(screen.getAllByTestId('np-terminal-rapida')).toHaveLength(2))
    fireEvent.click(screen.getAllByTestId('np-terminal-rapida')[0])
    expect(screen.getByTestId('np-entrega-preferida')).toHaveTextContent('Usar siempre esta entrega y esta terminal')
    fireEvent.click(screen.getByTestId('np-entrega-preferida-check'))
    await waitFor(() => expect(h.rpcs.find(([f]) => f === 'cliente_entrega_preferida_guardar_destino')?.[1])
      .toEqual({ p_customer: CLIENTE.id, p_opcion: 'foraneo_tns', p_destino: TERMINAL }))
  })
})
