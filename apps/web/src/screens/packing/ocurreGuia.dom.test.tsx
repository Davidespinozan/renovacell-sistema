// @vitest-environment jsdom
// QUIÉN RECIBE Y OCURRE EN LA GUÍA (28 dic 2026, Alberto: «que si es un ocurre, que busque que sea un ocurre real y lo
// marque en la guía, al igual si va a nombre de dos personas»). En la ventana de la guía: un Ocurre DHL no se cotiza ni se
// genera hasta elegir una sucursal REAL de DHL; la guía va a esa sucursal con su ID; dos personas van «A y/o B».
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const SUC = { id: 'AGU004', nombre: 'DHL Express Galerías', line1: 'Av. Independencia 2351 Local 8', colonia: 'Galerías', cp: '20116', city: 'Aguascalientes', state: 'Aguascalientes', horario: 'lun–vie 09:00–19:00' }
const srv = vi.hoisted(() => ({ quote: vi.fn(), create: vi.fn(), buscar: vi.fn(), markShipped: vi.fn() }))
vi.mock('../../data/shipping/provider', async (orig) => ({ ...(await orig<typeof import('../../data/shipping/provider')>()), quoteShipment: srv.quote, createShipmentReal: srv.create, buscarSucursalesDhl: srv.buscar }))
vi.mock('../../data/shipping/shipper', () => ({ shipperFromCompany: () => ({ config: { name: 'Renovacell', addressLine1: 'Blvd 1', city: 'Culiacán', state: 'Sin', cp: '80000', country: 'MX', phone: '6671112233', email: 'a@b.mx' } }) }))
vi.mock('../../data/hooks/useShipments', () => ({ useShipments: () => ({ createShipment: vi.fn() }) }))
vi.mock('../../data/store/ordersStore', () => ({ markShipped: srv.markShipped }))
vi.mock('../../data/ops/empaques', () => ({ listarEmpaques: async () => ({ ok: true, data: [] }), medidasTexto: () => '' }))
vi.mock('../../data/store/driversStore', () => ({ getDrivers: () => [] }))
vi.mock('../../auth/RoleContext', () => { const r = { role: 'warehouse', user: { name: 'Alberto' } }; return { useRole: () => r, useRoleOpcional: () => r } })
import { AsignarModal } from './Cola'

beforeEach(() => {
  cleanup(); for (const f of Object.values(srv)) f.mockReset()
  srv.buscar.mockResolvedValue([SUC])
  srv.quote.mockResolvedValue([{ id: 'N', serviceCode: 'N', carrier: 'DHL', service: 'EXPRESS DOMESTIC', amount: 330, currency: 'MXN', etaDays: 2 }])
  srv.create.mockResolvedValue({ label: { provider: 'dhl', ambiente: 'production', carrier: 'DHL', service: 'EXPRESS DOMESTIC', serviceCode: 'N', tracking: '123', labelUrl: 'https://x/l.pdf', amount: 330, etaDays: 2, estimatedDeliveryAt: '2026-12-30T19:00:00Z' } })
})

const pedido = (address: Record<string, string>) => ({ id: 'o1', external_ref: 'S259821', status: 'packed', created_at: '2026-12-28T10:00:00Z', items: [],
  shipping_meta: { customer: { name: 'Dra. Ana Ruiz', phone: '4491112233' }, address,
    entrega: { opcion: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', texto: 'Envío por DHL', flete: 600, flete_regla: 600, salida: '2026-12-28', llega_desde: '2026-12-30', llega_hasta: '2026-12-30' } } }) as never
const medir = () => { for (const [l, v] of [['Peso en kilogramos', '1'], ['Largo en centímetros', '30'], ['Ancho en centímetros', '20'], ['Alto en centímetros', '10']]) fireEvent.change(screen.getByLabelText(l), { target: { value: v } }) }

describe('Ocurre DHL en la guía', () => {
  it('escrito a mano («OCURRE DHL GALERIAS…»): bloquea hasta elegir la sucursal real; la guía va a esa sucursal con su ID', async () => {
    render(<AsignarModal order={pedido({ line1: 'Av. Independencia 2351', cp: '20116', city: 'Aguascalientes', state: 'Aguascalientes', phone: '4491112233', refs: 'OCURRE DHL GALERIAS AGUASCALIENTES' })} onClose={() => {}} />)
    expect(screen.getByTestId('guia-recibe-ocurre_sin_sucursal')).toHaveAttribute('data-nivel', 'bloquea')
    medir()
    expect(screen.getByTestId('guia-cotizar')).toBeDisabled()
    await waitFor(() => expect(srv.buscar).toHaveBeenCalledWith(expect.objectContaining({ cp: '20116' })))
    fireEvent.click(await screen.findByTestId('guia-suc-op-AGU004'))
    expect(screen.queryByTestId('guia-recibe-ocurre_sin_sucursal')).toBeNull()
    expect(screen.getByTestId('guia-recibe-ocurre_ok')).toHaveTextContent('AGU004')
    fireEvent.click(screen.getByTestId('guia-cotizar'))
    expect(await screen.findByText(/EXPRESS DOMESTIC/)).toBeTruthy()
    fireEvent.click(screen.getByText(/EXPRESS DOMESTIC/).closest('label')!.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /Generar guía/ }))
    await waitFor(() => expect(srv.create).toHaveBeenCalledTimes(1))
    const args = srv.create.mock.calls[0][0]
    expect(args.sucursal_dhl).toBe('AGU004')
    expect(args.receiver.address).toMatchObject({ line1: SUC.line1, cp: '20116', refs: 'OCURRE DHL [AGU004] · DHL Express Galerías', phone: '4491112233' })
  })
  it('la sucursal que Ventas eligió al vender se confirma sola con DHL; si DHL no la confirma, sigue bloqueada', async () => {
    const dir = { line1: SUC.line1, cp: '20116', city: 'Aguascalientes', state: 'Aguascalientes', phone: '4491112233', refs: 'OCURRE DHL [AGU004] · DHL Express Galerías', contact: 'Juan Pérez' }
    render(<AsignarModal order={pedido(dir)} onClose={() => {}} />)
    await waitFor(() => expect(srv.buscar).toHaveBeenCalledWith({ id: 'AGU004' }))
    expect(await screen.findByTestId('guia-suc-elegida')).toHaveTextContent('AGU004')
    expect(screen.queryByTestId('guia-recibe-ocurre_sin_sucursal')).toBeNull()
    cleanup()
    srv.buscar.mockResolvedValue([])
    render(<AsignarModal order={pedido(dir)} onClose={() => {}} />)
    await waitFor(() => expect(srv.buscar).toHaveBeenCalledWith({ id: 'AGU004' }))
    expect(await screen.findByTestId('guia-recibe-ocurre_sin_sucursal')).toHaveTextContent('AGU004')
    medir()
    expect(screen.getByTestId('guia-cotizar')).toBeDisabled()
  })
})

describe('A nombre de otra persona o de dos', () => {
  it('dos personas: la guía va «A y/o B» y se avisa del teléfono del cliente puesto a otra persona', async () => {
    render(<AsignarModal order={pedido({ line1: 'Calle 5 100', cp: '20000', city: 'Aguascalientes', state: 'Aguascalientes', phone: '449 111 2233', contact: 'Wendy Martínez / Luis Soto' })} onClose={() => {}} />)
    expect(screen.getByTestId('guia-recibe-dos_personas')).toHaveTextContent('Wendy Martínez y/o Luis Soto')
    expect(screen.getByTestId('guia-recibe-tel_del_cliente')).toHaveAttribute('data-nivel', 'ojo')
    medir()
    fireEvent.click(screen.getByTestId('guia-cotizar'))
    await waitFor(() => expect(srv.quote).toHaveBeenCalled())
    expect(srv.quote.mock.calls[0][1].name).toBe('Wendy Martínez y/o Luis Soto')
    expect(srv.buscar).not.toHaveBeenCalled()   // sin Ocurre no se busca sucursal
  })
})
