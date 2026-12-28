// @vitest-environment jsdom
// PAQUETES DEL PEDIDO (14 dic 2026, Alejandra/Alberto): cada paquete con a nombre de quién, domicilio y piezas exactas.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
const sub = vi.hoisted(() => ({ fn: vi.fn(async () => ({ ok: true as const })) }))
vi.mock('../data/ops/enviosExtra', async (orig) => ({ ...(await orig<object>()), subirGuiaCliente: sub.fn }))
vi.mock('../data/hooks/useShipments', () => ({ useShipments: () => ({ data: [{ id: 's0', order_id: 'o1', paquete: 0, status: 'in_transit', carrier: 'DHL (T1)', tracking_number: '6289307850', created_at: '2026-12-14T22:00:00Z' }, { id: 's1', order_id: 'o1', paquete: 1, status: 'in_transit', carrier: 'DHL (T1)', tracking_number: '4279414403', created_at: '2026-12-14T22:01:00Z' }] }) }))
vi.mock('../data/store/ordersStore', () => ({ reloadOrders: () => {} }))
// OCURRE DHL (28 dic 2026) · la sucursal sale de la lista real de DHL (aquí, una de ejemplo).
const suc = vi.hoisted(() => ({ fn: vi.fn(async () => [{ id: 'CJS002', nombre: 'DHL Express Tecnológico', line1: 'Av. Tecnológico 1770 Local 2', colonia: 'Partido Escobedo', cp: '32330', city: 'Juárez', state: 'Chihuahua', horario: 'lun–vie 09:00–19:00' }]) }))
vi.mock('../data/shipping/provider', async (orig) => ({ ...(await orig<object>()), buscarSucursalesDhl: suc.fn }))
vi.mock('../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'b', name: 'Botox 100 UI', unit: null }, { id: 't', name: 'TOXINA BOTULINICA TIPO A', unit: null }] }) }))
import { PaquetesDelPedido } from './PaquetesDelPedido'

beforeEach(cleanup)
const pedido = (extras: unknown[]) => ({ id: 'o1', external_ref: 'S623124', status: 'paid', doctor_id: null, created_at: '2026-12-14T21:43:00Z',
  items: [{ id: 'i1', product_id: 't', qty: 30, unit_price: 1350 }, { id: 'i2', product_id: 'b', qty: 20, unit_price: 3500 }],
  shipping_meta: { customer: { name: 'BEATRIZ ANDREA LARRAZOLO ORTEGA' }, address: { line1: 'Calle Adolfo de la Huerta 245', colonia: 'Del Colegio', cp: '32310', city: 'Juárez', state: 'Chihuahua', phone: '656 395 8133', refs: 'Wendy Martínez' },
    entrega: { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 0, extras } } }) as never

describe('<PaquetesDelPedido>', () => {
  it('cada paquete dice a nombre de quién va, su domicilio y las piezas exactas', () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, paqueteria: 'dhl', contacto: 'Dra. Laura Pérez', address: { line1: 'Norte 164 500', colonia: 'Pensador Mexicano', cp: '15510', city: 'Venustiano Carranza', state: 'Ciudad de México', phone: '5585374904' },
      lineas: [{ product_id: 'b', qty: 10, nombre: 'Botox 100 UI' }, { product_id: 't', qty: 30, nombre: 'TOXINA' }] }])} />)
    expect(screen.getByTestId('paquetes-pedido')).toHaveTextContent('va en 2 paquetes')
    const p1 = screen.getByTestId('paquete-1').textContent ?? '', p2 = screen.getByTestId('paquete-2').textContent ?? ''
    expect(p1).toContain('Paquete 1 de 2'); expect(p1).toContain('Beatriz Andrea Larrazolo Ortega'); expect(p1).toContain('Juárez'); expect(p1).toContain('Wendy Martínez')
    expect(p1).toContain('10 Botox 100 UI'); expect(p1).not.toContain('TOXINA')
    expect(p2).toContain('Dra. Laura Pérez'); expect(p2).toContain('Norte 164 500'); expect(p2).toContain('5585374904'); expect(p2).toContain('30 TOXINA BOTULINICA TIPO A'); expect(p2).toContain('10 Botox 100 UI')
  })
  it('sin quién recibe, va a nombre del cliente; sin envíos extra no muestra nada', () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, contacto: null, address: { line1: 'Norte 164', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 5 }] }])} />)
    expect(screen.getByTestId('paquete-2')).toHaveTextContent('A nombre de Beatriz Andrea Larrazolo Ortega')
    cleanup()
    render(<PaquetesDelPedido o={pedido([])} />)
    expect(screen.queryByTestId('paquetes-pedido')).toBeNull()
  })
  it('«Cambiar quién recibe o domicilio» por paquete: Ocurre DHL elegido de la lista real de DHL', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const }))
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, contacto: null, address: { line1: 'Norte 164', cp: '15510', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 10 }] }])} cambiar={cambiar} />)
    fireEvent.click(screen.getByTestId('paquete-cambiar-1'))
    fireEvent.change(screen.getByTestId('cp-recibe'), { target: { value: 'Wendy Martínez Nevarez' } })
    fireEvent.click(screen.getByTestId('cp-ocurre'))
    await waitFor(() => expect(suc.fn).toHaveBeenCalledWith(expect.objectContaining({ cp: '32310', city: 'Juárez' })))
    fireEvent.click(await screen.findByTestId('cp-suc-op-CJS002'))
    expect(screen.getByTestId('cp-suc-elegida')).toHaveTextContent('Confirmada en la lista de DHL')
    expect((screen.getByTestId('cp-refs') as HTMLInputElement).value).toBe('OCURRE DHL [CJS002] · DHL Express Tecnológico')
    expect((screen.getByTestId('cp-line1') as HTMLInputElement).value).toBe('Av. Tecnológico 1770 Local 2')
    fireEvent.click(screen.getByText('Lo pidió el cliente'))
    fireEvent.click(screen.getByTestId('cp-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalled())
    const args = cambiar.mock.calls[0] as unknown as [string, number, string, string | null, Record<string, string>, string]
    expect(args[1]).toBe(0); expect(args[2]).toBe('Wendy Martínez Nevarez')
    expect(args[4].line1).toBe('Av. Tecnológico 1770 Local 2'); expect(args[4].cp).toBe('32330'); expect(args[4].refs).toBe('OCURRE DHL [CJS002] · DHL Express Tecnológico')
    expect(await screen.findByTestId('paquete-cambiado')).toHaveTextContent('paquete 1')
  })
  it('solo el nombre del paquete 2 manda el domicilio sin tocar', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const }))
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, contacto: null, address: { line1: 'Norte 164', cp: '15510', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 10 }] }])} cambiar={cambiar} />)
    fireEvent.click(screen.getByTestId('paquete-cambiar-2'))
    fireEvent.change(screen.getByTestId('cp-recibe'), { target: { value: 'Dra. Laura Pérez' } })
    fireEvent.change(screen.getByTestId('cp-motivo'), { target: { value: 'Corrección de captura' } })
    fireEvent.click(screen.getByTestId('cp-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalled())
    const args = cambiar.mock.calls[0] as unknown as unknown[]
    expect(args[1]).toBe(1); expect(args[4]).toBeNull()
  })
  it('guía del cliente: la vendedora sube el PDF en la tarjeta del paquete', async () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 0, guia_cliente: true, contacto: null, address: { line1: 'Norte 164', cp: '15510', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 5 }] }])} />)
    expect(screen.getByTestId('paquete-guia-cliente-2')).toHaveTextContent('Falta la guía del cliente')
    const f = new File(['%PDF'], 'guia.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('paquete-subir-guia-2'), { target: { files: [f] } })
    await waitFor(() => expect(sub.fn).toHaveBeenCalledWith('o1', 1, f))
    expect(await screen.findByText(/Almacén ya tiene la guía del cliente/)).toBeTruthy()
    expect(screen.getByTestId('paquete-guia-cliente-2')).toHaveTextContent('Guía del cliente subida')
  })
  it('cada paquete muestra su propia guía, su estado y el enlace para rastrearla (Alberto, 14 dic)', () => {
    render(<PaquetesDelPedido o={pedido([{ paquete: 1, flete: 600, contacto: null, address: { line1: 'Norte 164', cp: '15510', city: 'CDMX' }, lineas: [{ product_id: 'b', qty: 10 }] }])} />)
    expect(screen.getByTestId('paquete-1')).toHaveTextContent('6289307850'); expect(screen.getByTestId('paquete-1')).toHaveTextContent('En camino')
    expect(screen.getByTestId('paquete-2')).toHaveTextContent('4279414403'); expect(screen.getByTestId('paquete-2')).not.toHaveTextContent('6289307850')
    expect(screen.getAllByText('Rastrear')).toHaveLength(2)
  })
})
