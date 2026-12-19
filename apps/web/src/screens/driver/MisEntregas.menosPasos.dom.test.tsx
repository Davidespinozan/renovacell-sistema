// @vitest-environment jsdom
// CHOFER · MENOS PASOS (27 nov 2026): toda la carga de un toque, y el nombre de quien recibe se toca en vez de escribirse.
// Lo de antes sigue: el botón de confirmar por pedido y el de reportar un problema con la carga.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  envios: [] as Array<Record<string, unknown>>,
  confirmLoad: vi.fn(async () => ({ ok: true })),
  vista: null as string | null,
}))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'driver', user: { name: 'Beto', email: 'chofer@renovacell.mx' }, vistaPrevia: h.vista }) }))
vi.mock('../../data/hooks/useShipments', () => ({ useShipments: () => ({ data: h.envios, reportIncident: vi.fn(async () => ({ ok: true })), confirmLoad: h.confirmLoad }) }))
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan' }).format(new Date())
const OTRO_DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan' }).format(new Date(Date.now() + 3 * 86_400_000))
const conHora = (fecha: string, inicio: string) => ({ tipo: 'local', salida: fecha, llega_desde: fecha, llega_hasta: fecha, horario: { fecha, inicio, fin: inicio.replace(':00', ':30') } })
const pedido = (id: string, folio: string, nombre: string, entrega: unknown = null, refs?: string) => ({ id, external_ref: folio, doctor_id: null, payment_status: 'paid', total: 1000, items: [{ product_id: 'p1', qty: 1, unit_price: 1000 }],
  shipping_meta: { customer: { name: nombre, phone: '6671234567' }, address: { line1: 'Av. Obregón 1200', city: 'Culiacán', phone: '6671234567', refs }, entrega } })
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: [
  pedido('o1', 'S101', 'Dra. Ana Morales', conHora(HOY, '12:00')), pedido('o2', 'S102', 'Dr. Luis Vega', conHora(HOY, '10:00'), 'Portón negro'),
  pedido('o3', 'S103', 'Dr. Raúl Ruiz'), pedido('o4', 'S104', 'Dra. Eva Soto', conHora(OTRO_DIA, '09:00')),
] }) }))
const notas = vi.hoisted(() => ({ lista: [] as Array<Record<string, unknown>> }))
vi.mock('../../data/ops/notasPedido', async (orig) => ({ ...(await orig<typeof import('../../data/ops/notasPedido')>()),
  leerNotas: async (id: string) => ({ ok: true, data: notas.lista.filter((n) => n.order_id === id) }),
  useNotasAbiertas: () => Object.fromEntries(notas.lista.map((n) => [n.order_id, { notas: 1, esperar: false, ultima: '' }])) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'Producto' }] }) }))
vi.mock('../../data/hooks/useRastreoRuta', () => ({ useRastreoRuta: () => 'inactivo', usePantallaEncendida: () => false, leerPantallaEncendida: () => false, guardarPantallaEncendida: vi.fn() }))
vi.mock('./MiEfectivo', () => ({ MiEfectivo: () => null }))
vi.mock('./CobroEntrega', () => ({ CobroEntrega: () => null }))
vi.mock('./FirmaEntrega', () => ({ FirmaEntrega: () => <div data-testid="firma" /> }))
import { MisEntregas } from './MisEntregas'

const envio = (id: string, order: string, status: string) => ({ id, order_id: order, driver_id: 'drv-1', status, incident: null, estimated_delivery_at: null, dispatched_by: 'Alberto' })

beforeEach(() => { cleanup(); h.confirmLoad.mockClear(); h.vista = null; notas.lista = []; try { localStorage.clear() } catch { /* sin almacenamiento */ } })

describe('<MisEntregas> · recibir toda la carga', () => {
  it('con varios pedidos despachados, un toque los confirma todos', async () => {
    h.envios = [envio('e1', 'o1', 'despachado'), envio('e2', 'o2', 'despachado'), envio('e3', 'o3', 'out_for_delivery')]
    render(<MisEntregas />)
    const boton = screen.getByTestId('carga-toda-confirmar')
    expect(boton.textContent).toContain('Recibí mi carga (2 pedidos)')
    fireEvent.click(boton)
    await waitFor(() => expect(h.confirmLoad).toHaveBeenCalledTimes(2))
    expect(h.confirmLoad.mock.calls.map((c) => c[2])).toEqual(['S102', 'S101'])   // en el orden del horario (S102 a las 10:00)
    // lo de antes no se pierde: cada pedido conserva su botón y su reporte de problema, dentro de la entrega abierta
    expect(screen.queryByTestId('parada-tarjeta')).toBeNull()
    fireEvent.click(screen.getByTestId('ruta-abrir-e1'))
    expect(screen.getAllByText(/Confirmar que recibí mi carga/)).toHaveLength(1)
    expect(screen.getAllByText(/Reportar problema con la carga/)).toHaveLength(1)
    expect(screen.getByTestId('parada-tarjeta').closest('[data-testid="ruta-fila"]')).toHaveTextContent('S101')
    fireEvent.click(screen.getByTestId('ruta-abrir-e2'))
    expect(screen.getByTestId('parada-tarjeta').closest('[data-testid="ruta-fila"]')).toHaveTextContent('S102')
    expect(screen.getAllByText(/Confirmar que recibí mi carga/)).toHaveLength(1)
    expect(screen.getAllByText(/Reportar problema con la carga/)).toHaveLength(1)
  })

  it('con un solo pedido despachado no se duplica el botón: basta el del pedido', () => {
    h.envios = [envio('e1', 'o1', 'despachado'), envio('e3', 'o3', 'out_for_delivery')]
    render(<MisEntregas />)
    expect(screen.queryByTestId('carga-toda')).toBeNull()
    fireEvent.click(screen.getByTestId('ruta-abrir-e1'))
    expect(screen.getAllByText(/Confirmar que recibí mi carga/)).toHaveLength(1)
  })
})

describe('<MisEntregas> · quién recibe', () => {
  it('ofrece el nombre del cliente para tocarlo y, al tocarlo, lo llena', () => {
    h.envios = [envio('e3', 'o3', 'out_for_delivery')]
    render(<MisEntregas />)
    const sug = screen.getByTestId('recibe-sugerido')
    expect(sug.textContent).toBe('Recibe Dr. Raúl Ruiz')
    fireEvent.click(sug)
    expect((screen.getByLabelText('Quién recibió') as HTMLInputElement).value).toBe('Dr. Raúl Ruiz')
    expect(screen.queryByTestId('recibe-sugerido')).toBeNull()
  })

  it('se puede seguir escribiendo otro nombre', () => {
    h.envios = [envio('e3', 'o3', 'out_for_delivery')]
    render(<MisEntregas />)
    fireEvent.change(screen.getByLabelText('Quién recibió'), { target: { value: 'Recepción' } })
    expect((screen.getByLabelText('Quién recibió') as HTMLInputElement).value).toBe('Recepción')
    expect(screen.queryByTestId('recibe-sugerido')).toBeNull()
  })
})

// LA RUTA COMO HORARIOS (19 dic 2026, Alberto): la lista va por día y hora, como Horarios; al tocar una entrega se abre ahí
// mismo con su información, sus notas, la firma, «Marcar entregado» y «No se pudo entregar».
describe('<MisEntregas> · la ruta como Horarios', () => {
  const ruta = () => { h.envios = [envio('e1', 'o1', 'out_for_delivery'), envio('e2', 'o2', 'out_for_delivery'), envio('e3', 'o3', 'despachado'), envio('e4', 'o4', 'out_for_delivery')] }
  it('ordena por día y hora: hoy 10:00, hoy 12:00, otro día 09:00 y al final la que no tiene fecha', () => {
    ruta()
    render(<MisEntregas />)
    const filas = screen.getAllByTestId('ruta-fila')
    expect(filas.map((f) => f.textContent?.match(/S10\d/)?.[0])).toEqual(['S102', 'S101', 'S104', 'S103'])
    expect(filas[0]).toHaveTextContent('10:00'); expect(filas[0]).toHaveTextContent('10:30')
    expect(filas[3]).toHaveTextContent('Sin hora'); expect(filas[3]).toHaveTextContent('Confirma tu carga')
    expect(screen.getByTestId(`ch-dia-${HOY}`)).toHaveTextContent(/^Hoy · /)
    expect(screen.getByTestId('ch-dia-sin-fecha')).toHaveTextContent('Sin fecha')
    expect(screen.queryByTestId('parada-tarjeta')).toBeNull()                 // de entrada, todas cerradas
  })
  it('al tocar una entrega se abre con su horario, referencias, firma, entregar y «No se pudo entregar»; tocarla otra vez la cierra', () => {
    ruta()
    render(<MisEntregas />)
    fireEvent.click(screen.getByTestId('ruta-abrir-e2'))
    const det = screen.getByTestId('parada-tarjeta')
    expect(screen.getByTestId('chofer-promesa')).toHaveTextContent('entre 10:00 y 10:30')
    expect(screen.getByTestId('parada-refs')).toHaveTextContent('Portón negro')
    expect(det).toContainElement(screen.getByTestId('firma'))
    expect(det).toContainElement(screen.getByTestId('entrega-marcar'))
    fireEvent.click(screen.getByTestId('parada-no-entregar'))
    expect(screen.getByTestId('parada-falla-form')).toHaveTextContent('¿Por qué no se pudo entregar?')
    fireEvent.click(screen.getByTestId('ruta-abrir-e2'))
    expect(screen.queryByTestId('parada-tarjeta')).toBeNull()
  })
  it('muestra las notas del pedido al abrirla, y la fila avisa que tiene nota', async () => {
    ruta(); notas.lista = [{ id: 'n1', order_id: 'o1', texto: 'Tocar en la puerta de atrás', esperar: false, autor_id: 'u', created_at: '2026-12-19T16:00:00Z', resuelta_at: null, resuelta_por: null, autor_nombre: 'Roberto' }]
    render(<MisEntregas />)
    expect(screen.getByTestId('ruta-abrir-e1')).toHaveTextContent('Tiene nota')
    fireEvent.click(screen.getByTestId('ruta-abrir-e1'))
    expect(await screen.findByTestId('parada-notas')).toHaveTextContent('Tocar en la puerta de atrás')
    expect(screen.getByTestId('parada-notas')).toHaveTextContent('Roberto')
  })
  it('lo escrito en una entrega no se pierde al abrir otra y volver', () => {
    ruta()
    render(<MisEntregas />)
    fireEvent.click(screen.getByTestId('ruta-abrir-e1'))
    fireEvent.change(screen.getByLabelText('Quién recibió'), { target: { value: 'Recepción' } })
    fireEvent.click(screen.getByTestId('ruta-abrir-e2'))
    expect((screen.getByLabelText('Quién recibió') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByTestId('ruta-abrir-e1'))
    expect((screen.getByLabelText('Quién recibió') as HTMLInputElement).value).toBe('Recepción')
  })
  it('con una sola entrega pendiente ya sale abierta', () => {
    h.envios = [envio('e3', 'o3', 'out_for_delivery')]
    render(<MisEntregas />)
    expect(screen.getAllByTestId('parada-tarjeta')).toHaveLength(1)
  })
  it('el dueño viendo todas las rutas ve la misma lista, con el chofer de cada entrega', () => {
    ruta(); h.vista = 'driver'
    render(<MisEntregas />)
    expect(screen.getAllByTestId('ruta-fila')).toHaveLength(4)
  })
})
