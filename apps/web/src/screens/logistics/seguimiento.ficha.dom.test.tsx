// @vitest-environment jsdom
// FICHA DEL PEDIDO (19 dic 2026, Alberto: «cuando busco un pedido en el buscador me manda a esto… le falta información y
// acomodo»; «el contacto de llamar y WhatsApp no lo debería de ver yo, ni el costo, solo lo que va en el paquete»).
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({ orders: [] as unknown[], envios: [] as unknown[] }))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'warehouse', setScreen: vi.fn(), user: { name: 'Alberto', email: 'a@x' } }), useRoleOpcional: () => ({ role: 'warehouse', user: { name: 'Alberto' } }) }))
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: h.orders }) }))
vi.mock('../../data/hooks/useMoney', () => ({ useOrderMoney: () => ({ byOrder: {} }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'Toxina botulínica tipo A', unit: null }, { id: 'p2', name: 'Botaone 100 UI', unit: null }] }) }))
vi.mock('../../data/hooks/useDoctors', () => ({ useDoctors: () => ({ data: [] }) }))
vi.mock('../../data/hooks/useShipments', () => ({ useShipments: () => ({ data: h.envios, resolveIncident: vi.fn(), regresarAlAlmacen: vi.fn(), cambiarChofer: vi.fn() }) }))
vi.mock('../../data/hooks/useCorteEntrega', () => ({ useCorteEntrega: () => '15:30' }))
vi.mock('../../data/hooks/useRastreo', () => ({ useRastreo: () => ({ rastreo: null, cargando: false, actualizar: vi.fn() }) }))
import { Seguimiento } from './Seguimiento'
import { pedirFiltro } from '../../data/store/filtroInicial'

const dia = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan' }).format(new Date(Date.now() + n * 86_400_000))

beforeEach(() => {
  cleanup()
  h.orders = [{
    id: 'o1', external_ref: 'S083145', doctor_id: null, payment_status: 'paid', status: 'shipped', total: 62400, created_at: `${dia(-3)}T18:00:00Z`,
    items: [{ id: 'i1', product_id: 'p1', qty: 44, unit_price: 1200 }, { id: 'i2', product_id: 'p2', qty: 6, unit_price: 1600 }],
    shipping_meta: {
      seller: 'roberto@x.com', customer: { name: 'LUZ VALERIA GUERRERO ANGULO', phone: '6621234567' },
      address: { line1: 'Sistema Ibérico 12', city: 'Hermosillo', state: 'Sonora', postal_code: '83106', phone: '6621234567', refs: '1074# para el acceso a la entrada', contact: 'Luz Valeria Guerrero' },
      entrega: { opcion: 'foraneo', tipo: 'foraneo', paqueteria: 'dhl', texto: 'DHL', flete: 0, salida: dia(-2), llega_desde: dia(-1), llega_hasta: dia(-1) },
    },
  }]
  h.envios = [{ id: 'e1', order_id: 'o1', driver_id: null, carrier: 'DHL (T1)', tracking_number: '1905371930', status: 'in_transit', created_at: `${dia(-2)}T19:00:00Z`, estimated_delivery_at: null, incident: null }]
})

describe('<Seguimiento> · ficha del pedido desde el buscador', () => {
  it('abre el pedido completo: avance, entrega con referencias y quién recibe, lo que va en el paquete y sus botones', () => {
    pedirFiltro('seguimiento', 'pedido:o1')
    render(<Seguimiento />)
    expect(screen.getByTestId('seg-ficha-nombre')).toHaveTextContent('Luz Valeria Guerrero Angulo')
    expect(screen.getByTestId('seg-ficha-estado')).toHaveTextContent('1 día tarde')
    expect(screen.getByTestId('seg-ficha-aviso')).toHaveTextContent('Debía llegar el')
    expect(within(screen.getByTestId('seg-ficha-aviso')).getByTestId('rastreo-actualizar')).toBeTruthy()
    expect(screen.getByTestId('seg-avance').querySelectorAll('li')).toHaveLength(5)
    const entrega = screen.getByTestId('seg-ficha-entrega')
    expect(entrega).toHaveTextContent('Sistema Ibérico 12')
    expect(screen.getByTestId('seg-ficha-refs')).toHaveTextContent('1074# para el acceso a la entrada')
    expect(entrega).toHaveTextContent('Luz Valeria Guerrero')
    expect(entrega).toHaveTextContent('guía 1905371930')
    const prod = screen.getByTestId('seg-ficha-productos')
    expect(prod).toHaveTextContent('Toxina botulínica tipo A')
    expect(prod).toHaveTextContent('×44')
    expect(prod).toHaveTextContent('Botaone 100 UI')
  })
  it('sin precios ni teléfono del cliente', () => {
    pedirFiltro('seguimiento', 'pedido:o1')
    render(<Seguimiento />)
    const ficha = screen.getByTestId('seg-fila-S083145')
    expect(ficha.textContent).not.toMatch(/\$|62,400|62400|1,200|1,600/)
    expect(ficha.textContent).not.toMatch(/662\s?123\s?4567|6621234567/)
    expect(screen.queryByRole('button', { name: /Llamar|WhatsApp/ })).toBeNull()
  })
  // 21 dic 2026 (Alberto): «que me lo muestre como lo diseñaste, la diferencia que me lo muestre al momento de darle clic».
  it('en la lista el pedido es un renglón; al darle clic se abre su ficha y «Cerrar» lo regresa', () => {
    render(<Seguimiento />)
    const fila = screen.getByTestId('seg-fila-S083145')
    expect(screen.queryByTestId('seg-ficha-nombre')).toBeNull()
    // Un clic en un botón del renglón no abre la ficha.
    fireEvent.click(within(fila).getByTestId('rastreo-actualizar'))
    expect(screen.queryByTestId('seg-ficha-nombre')).toBeNull()
    fireEvent.click(within(fila).getByText('Luz Valeria Guerrero Angulo'))
    expect(screen.getByTestId('seg-ficha-nombre')).toHaveTextContent('Luz Valeria Guerrero Angulo')
    expect(screen.getByTestId('seg-ficha-productos')).toHaveTextContent('×44')
    expect(screen.getByTestId('seg-fila-S083145').textContent).not.toMatch(/\$|62,400/)
    fireEvent.click(screen.getByTestId('seg-ficha-cerrar'))
    expect(screen.queryByTestId('seg-ficha-nombre')).toBeNull()
    // «ver detalle» también la abre (con teclado).
    fireEvent.click(screen.getByTestId('seg-ver-detalle'))
    expect(screen.getByTestId('seg-ficha-nombre')).toBeTruthy()
  })
})
