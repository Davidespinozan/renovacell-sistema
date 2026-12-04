// @vitest-environment jsdom
// AUTOBÚS SOLO CIUDAD (4 dic 2026, Roberto: «por Norte de Sinaloa no necesitamos código postal ni calle ni número; la
// ciudad sí»). El formulario corto de la terminal (ciudad sugerida con un toque, estado, quién recoge, teléfono) y su uso
// en «Cambiar entrega» y «Cambiar a envío»: con autobús no se pide domicilio y la terminal viaja al servidor.
import React, { useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
vi.mock('../lib/supabase', () => ({ hasSupabase: false, supabase: { rpc: vi.fn() } }))
import { DestinoTerminalForm, destinoVacio } from './DestinoTerminalForm'
import { BotonCambiarEntrega } from './CambiarEntrega'
import { BotonCambiarAEnvio } from './CambiarAEnvio'
import type { DestinoTerminal } from '../data/ops/terminalAutobus'

const CIUDADES = [{ ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 7 }, { ciudad: 'Guasave', estado: 'Sinaloa', usos: 3 }, { ciudad: 'Navojoa', estado: 'Sonora', usos: 1 }]
const cargarCiudades = vi.fn(async () => CIUDADES)
beforeEach(() => { cleanup(); cargarCiudades.mockClear() })

function Arnes({ inicial }: { inicial: DestinoTerminal }) {
  const [v, setV] = useState(inicial)
  return <div><DestinoTerminalForm paqueteria="tns" value={v} onChange={setV} cargarCiudades={cargarCiudades} /><pre data-testid="valor">{JSON.stringify(v)}</pre></div>
}
const valor = () => JSON.parse(screen.getByTestId('valor').textContent || 'null') as DestinoTerminal

describe('formulario de la terminal', () => {
  it('arranca con quién recoge y teléfono del cliente, estado Sinaloa, y sugiere las ciudades ya usadas de esa paquetería', async () => {
    render(<Arnes inicial={destinoVacio('Ana López', '668 123 4567')} />)
    expect(valor()).toEqual({ ciudad: '', estado: 'Sinaloa', recibe: 'Ana López', telefono: '668 123 4567' })
    await waitFor(() => expect(screen.getAllByTestId('terminal-rapida').map((b) => b.textContent)).toEqual(['Los Mochis', 'Guasave', 'Navojoa']))
    expect(cargarCiudades).toHaveBeenCalledWith('tns')
    expect(screen.getByTestId('terminal-sugerencias').querySelectorAll('option')).toHaveLength(3)   // también en la lista del campo
    expect(screen.getByTestId('terminal-falta').textContent).toContain('la ciudad de la terminal')
  })
  it('un toque elige la ciudad (con su estado) y ya no falta nada', async () => {
    render(<Arnes inicial={destinoVacio('Ana López', '6681234567')} />)
    await waitFor(() => expect(screen.getAllByTestId('terminal-rapida')).toHaveLength(3))
    fireEvent.click(screen.getAllByTestId('terminal-rapida')[2])
    expect(valor()).toMatchObject({ ciudad: 'Navojoa', estado: 'Sonora' })
    expect(screen.queryByTestId('terminal-falta')).toBeNull()
    expect(screen.queryByTestId('terminal-rapidas')).toBeNull()
  })
  it('una ciudad nueva se escribe libre y se deja limpia al salir del campo', async () => {
    render(<Arnes inicial={destinoVacio('Ana', '6681234567')} />)
    const c = screen.getByTestId('terminal-ciudad')
    fireEvent.change(c, { target: { value: '  el   FUERTE ' } })
    fireEvent.blur(c)
    expect(valor().ciudad).toBe('El Fuerte')
  })
  it('Culiacán no (es entrega local) y el teléfono debe tener 10 dígitos', async () => {
    render(<Arnes inicial={{ ciudad: 'Culiacán', estado: 'Sinaloa', recibe: 'Ana', telefono: '668 12' }} />)
    const f = screen.getByTestId('terminal-falta').textContent ?? ''
    expect(f).toContain('Culiacán es entrega local')
    expect(f).toContain('10 dígitos')
  })
})

// ── «Cambiar entrega» de un pedido: con autobús se captura/confirma la terminal y viaja en la elección ──
const pedido = (x: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'S300001', status: 'paid', payment_status: 'paid', total: 2400, shipping_cost: 0,
  customer_id: 'c1', doctor_id: null, shipping_meta: { address: { line1: 'Calle 1', cp: '81200', city: 'Los Mochis', state: 'Sinaloa', phone: '6681234567' }, customer: { name: 'Ana López', phone: '6681234567' },
    entrega: { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 0, salida: '2026-12-04', llega_desde: '2026-12-05', llega_hasta: '2026-12-06' } },
  items: [{ id: 'i1', product_id: 'p1', qty: 1, unit_price: 2400, lot_id: null }], ...x }) as never
const OPS = { opciones: [
  { id: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', flete: 0, permitido: true, disponible: true, texto: 'Envío por DHL' },
  { id: 'foraneo_tns', tipo: 'foraneo', paqueteria: 'tns', flete: 0, permitido: true, disponible: true, texto: 'Paquetería de autobús Norte de Sinaloa' },
  { id: 'recoge', tipo: 'recoge', paqueteria: null, flete: 0, permitido: true, disponible: true, texto: 'Recoger en sucursal' },
] }
const Selector = ((p: { onChange: (e: unknown, o: unknown) => void; cp: string | null }) => (
  <div data-testid="sel-stub" data-cp={p.cp ?? ''}>
    <button type="button" onClick={() => p.onChange({ opcion: 'foraneo_tns' }, OPS)} data-testid="sel-tns">Norte de Sinaloa</button>
    <button type="button" onClick={() => p.onChange({ opcion: 'foraneo_dhl' }, OPS)} data-testid="sel-dhl">DHL</button>
  </div>
)) as never

describe('cambiar entrega a Norte de Sinaloa', () => {
  it('muestra la terminal ya llenada con lo del pedido y la manda al servidor (sin pedir calle ni C.P.)', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { folio: 'S300001', entrega: { texto: 'Paquetería de autobús Norte de Sinaloa', tipo: 'foraneo', salida: '2026-12-04', llega_desde: '2026-12-05', llega_hasta: '2026-12-06' } as never, envio_antes: 0, envio: 0, total_antes: 2400, total: 2400, estado_pago: 'paid' } }))
    render(<BotonCambiarEntrega order={pedido()} cambiar={cambiar} selector={Selector} cargarCiudades={cargarCiudades} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    expect(screen.queryByTestId('cambiar-entrega-terminal')).toBeNull()   // con DHL no
    fireEvent.click(screen.getByTestId('sel-tns'))
    expect((screen.getByTestId('cambiar-entrega-terminal-ciudad') as HTMLInputElement).value).toBe('Los Mochis')
    expect((screen.getByTestId('cambiar-entrega-terminal-recibe') as HTMLInputElement).value).toBe('Ana López')
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'la recoge en la central' } })
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'foraneo_tns', terminal: { tipo: 'terminal', ocurre: true, paqueteria: 'tns',
      line1: 'Recoge en terminal Norte de Sinaloa', city: 'Los Mochis', state: 'Sinaloa', recibe: 'Ana López', phone: '6681234567' } }, 'la recoge en la central'))
  })
  it('sin teléfono válido no deja guardar y dice qué falta', () => {
    render(<BotonCambiarEntrega order={pedido({ shipping_meta: { address: { city: 'Guasave' }, customer: { name: 'Ana' } } })} cambiar={vi.fn()} selector={Selector} cargarCiudades={cargarCiudades} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-tns'))
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'la recoge en la central' } })
    expect((screen.getByTestId('cambiar-entrega-guardar') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('cambiar-entrega-falta').textContent).toContain('teléfono de quien recoge')
  })
})

// ── «Cambiar a envío» (venta de Caja): con autobús el domicilio se oculta y la terminal es el destino ──
const venta = { id: 'o2', external_ref: 'POS-XYZ', status: 'delivered', payment_status: 'paid', total: 1800, shipping_cost: 0,
  customer_id: 'c1', doctor_id: null, shipping_meta: { channel: 'pos', customer: { id: 'c1', name: 'Ana López', phone: '668 123 4567' } },
  items: [{ id: 'i1', product_id: 'p1', qty: 1, unit_price: 1800, lot_id: 'L1' }] } as never
const DomCliente = (() => <div data-testid="dom-stub">Domicilio</div>) as never

describe('cambiar venta de Caja a envío por autobús', () => {
  it('pide solo la terminal y la manda como domicilio', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { folio: 'POS-XYZ', total_antes: 1800, total: 1800, envio: 0, estado_pago: 'paid', entrega_texto: 'Norte de Sinaloa' } }))
    render(<BotonCambiarAEnvio order={venta} cambiar={cambiar} selector={Selector} domicilioCliente={DomCliente} cargarCiudades={cargarCiudades} />)
    fireEvent.click(screen.getByTestId('a-envio-abrir'))
    expect(screen.getByTestId('a-envio-domicilio').hidden).toBe(false)
    fireEvent.click(screen.getByTestId('sel-tns'))
    expect(screen.getByTestId('a-envio-domicilio').hidden).toBe(true)
    await waitFor(() => expect(screen.getAllByTestId('a-envio-terminal-rapida')).toHaveLength(3))
    fireEvent.click(screen.getAllByTestId('a-envio-terminal-rapida')[1])   // Guasave, un toque
    fireEvent.change(screen.getByTestId('a-envio-motivo'), { target: { value: 'va por autobús' } })
    fireEvent.click(screen.getByTestId('a-envio-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o2', { opcion: 'foraneo_tns' }, { tipo: 'terminal', ocurre: true, paqueteria: 'tns',
      line1: 'Recoge en terminal Norte de Sinaloa', city: 'Guasave', state: 'Sinaloa', recibe: 'Ana López', phone: '6681234567' }, 'va por autobús'))
  })
})
