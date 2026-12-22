// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { BotonCambioProducto, TrazaCambios } from './CambiosPedido'
import { cambioPosible, reenvioDeCambio, type TrazaCambios as Traza } from '../data/ops/cambios'
import type { OrderWithItems } from '../data/hooks/useOrders'

vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
vi.mock('../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: [] }) }))
const rol = vi.hoisted(() => ({ role: 'admin' }))
vi.mock('../auth/RoleContext', () => ({ useRoleOpcional: () => rol }))

const TRAZA: Traza = {
  cambios: [{
    id: 'c1', creado: '2026-12-09T20:00:00Z', por: 'Dirección', motivo: 'Llegó tarde y pidió producto nuevo.', nota: null,
    regreso_paga: 'cliente', reenvio_cobro: 'gratis', flete: 0,
    items: [{ order_item_id: 'i1', product_id: 'p1', producto: 'Dysport 500 UI', qty: 3 }],
    original: { id: 'o1', folio: 'S527983' },
    reenvio: { id: 'r1', folio: 'S527983-C1', status: 'delivered', payment_status: 'paid', tracking: '5780117755', carrier: 'DHL (T1)', salio_con: 'S160988',
      preparado_at: '2026-12-09T23:25:00Z', salio_at: '2026-12-09T23:33:00Z', entregado_at: '2026-12-10T11:35:00Z' },
    junto_con: { id: 'h1', folio: 'S160988', status: 'delivered' },
    devoluciones: [{ at: '2026-12-09T20:00:00Z', notas: null, por: 'Dirección', lineas: [{ producto: 'Dysport 500 UI', qty: 3, inspeccion: 'ok', destino: 'vendible', destino_at: null }] }],
  }],
  reembolsos_anulados: [{ monto: 19300, motivo: 'quiere cambio', usuario: 'Claudia', autorizado_at: null, motivo_anulacion: 'Fue cambio, no devolución de dinero.', anulado_por: 'Dirección', anulado_at: '2026-12-10T18:00:00Z' }],
}
const pedido = (o: Partial<OrderWithItems>): OrderWithItems => ({ id: 'o1', external_ref: 'S527983', status: 'delivered', total: 19300, shipping_meta: {}, customer_id: 'cu1',
  items: [{ id: 'i1', product_id: 'p1', qty: 3, unit_price: 5900 }], ...o } as unknown as OrderWithItems)

describe('Cambio de producto', () => {
  it('reglas: solo pedidos originales que ya salieron; el reenvío se reconoce', () => {
    expect(cambioPosible({ status: 'delivered', shipping_meta: {} })).toBe(true)
    expect(cambioPosible({ status: 'packed', shipping_meta: {} })).toBe(false)
    expect(cambioPosible({ status: 'delivered', shipping_meta: { complemento_de: 'x' } })).toBe(false)
    expect(reenvioDeCambio({ shipping_meta: { complemento_tipo: 'cambio', complemento_folio: 'S527983', junto_con_folio: 'S160988' } })).toEqual({ de: 'S527983', juntoCon: 'S160988' })
    expect(reenvioDeCambio({ shipping_meta: { complemento_de: 'x' } })).toBeNull()
  })
  it('la trazabilidad cuenta todo: regreso, reenvío, con qué pedido salió, guía, entrega y el reembolso anulado', async () => {
    const cliente = { traza: vi.fn(async () => ({ ok: true as const, data: TRAZA })), crear: vi.fn(), anularReembolso: vi.fn() }
    render(<TrazaCambios orderId="o1" cliente={cliente as never} />)
    const caja = await screen.findByTestId('cambio-pedido')
    expect(caja.textContent).toMatch(/reenvío S527983-C1/)
    expect(caja.textContent).toMatch(/vuelve a venta/)
    expect(caja.textContent).toMatch(/junto con S160988/)
    expect(caja.textContent).toMatch(/guía 5780117755/)
    expect(caja.textContent).toMatch(/Entregado al cliente/)
    expect(screen.getByTestId('reembolso-anulado').textContent).toMatch(/\$19,300/)
  })
  it('abrir un cambio: piezas, motivo, envío cobrado y manda todo al servidor', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { folio: 'S527983-C1', flete: 350 } }))
    const cliente = { traza: vi.fn(), crear, anularReembolso: vi.fn() }
    render(<BotonCambioProducto order={pedido({})} cliente={cliente as never} nombreProducto={{ p1: 'Dysport 500 UI' }} />)
    fireEvent.click(screen.getByTestId('cambio-abrir'))
    expect((screen.getByTestId('cambio-guardar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cambio-motivo'), { target: { value: 'Llegó tarde' } })
    fireEvent.change(screen.getByTestId('cambio-cobro'), { target: { value: 'cobrar' } })
    fireEvent.change(screen.getByTestId('cambio-flete'), { target: { value: '350' } })
    fireEvent.click(screen.getByTestId('cambio-guardar'))
    await waitFor(() => expect(crear).toHaveBeenCalled())
    expect(crear.mock.calls[0][0]).toMatchObject({ orderId: 'o1', items: [{ order_item_id: 'i1', qty: 3 }], motivo: 'Llegó tarde', regresoPaga: 'cliente', flete: 350, cortesia: false, juntoCon: null })
    expect((await screen.findByTestId('cambio-hecho')).textContent).toMatch(/S527983-C1.*\$350/)
  })
  it('un pedido que no ha salido no ofrece cambio', () => {
    render(<BotonCambioProducto order={pedido({ status: 'packed' })} />)
    expect(screen.queryByTestId('cambio-abrir')).toBeNull()
  })
  it('Almacén registra el cambio pero no puede cobrar el envío (11 dic)', () => {
    rol.role = 'warehouse'
    render(<BotonCambioProducto order={pedido({})} cliente={{ traza: vi.fn(), crear: vi.fn(), anularReembolso: vi.fn() } as never} />)
    fireEvent.click(screen.getByTestId('cambio-abrir'))
    const opciones = Array.from((screen.getByTestId('cambio-cobro') as HTMLSelectElement).options).map((o) => o.value)
    expect(opciones).toEqual(['gratis', 'cortesia'])
    rol.role = 'admin'
  })
})

describe('Fecha del reenvío (21 dic 2026, Toño · S755848: «la doctora lo ocupa el 4 de enero»)', () => {
  const foraneo = { entrega: { tipo: 'foraneo', opcion: 'foraneo_estafeta', paqueteria: 'estafeta', salida: '2026-12-14', cp: '30700', flete: 600 } }
  it('al registrar el cambio se agenda la salida del reenvío en la fecha elegida', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { folio: 'S755848-C1', flete: 0, reenvioId: 'r9' } }))
    const programar = vi.fn(async () => ({ ok: true as const, entrega: { salida: '2027-01-02', programada: true } as never }))
    render(<BotonCambioProducto order={pedido({ shipping_meta: foraneo })} cliente={{ traza: vi.fn(), crear, anularReembolso: vi.fn() } as never} programar={programar} nombreProducto={{ p1: 'Wondertox' }} />)
    fireEvent.click(screen.getByTestId('cambio-abrir'))
    fireEvent.change(screen.getByTestId('cambio-motivo'), { target: { value: 'Llegó tarde y ya no lo pudo recoger' } })
    fireEvent.change(screen.getByTestId('cambio-salida'), { target: { value: '2027-01-02' } })
    fireEvent.click(screen.getByTestId('cambio-guardar'))
    await waitFor(() => expect(programar).toHaveBeenCalledWith('r9', '2027-01-02', null, expect.stringMatching(/cliente lo quiere/)))
    expect((await screen.findByTestId('cambio-hecho')).textContent).toMatch(/sale el/)
  })
  it('sin fecha sale lo antes posible y no se agenda nada', async () => {
    const crear = vi.fn(async () => ({ ok: true as const, data: { folio: 'S755848-C1', flete: 0, reenvioId: 'r9' } }))
    const programar = vi.fn()
    render(<BotonCambioProducto order={pedido({ shipping_meta: foraneo })} cliente={{ traza: vi.fn(), crear, anularReembolso: vi.fn() } as never} programar={programar as never} />)
    fireEvent.click(screen.getByTestId('cambio-abrir'))
    fireEvent.change(screen.getByTestId('cambio-motivo'), { target: { value: 'Llegó tarde' } })
    fireEvent.click(screen.getByTestId('cambio-guardar'))
    await screen.findByTestId('cambio-hecho')
    expect(programar).not.toHaveBeenCalled()
  })
})
