// @vitest-environment jsdom
// CAMBIAR UNA VENTA DE MOSTRADOR A ENVÍO (3 dic 2026): en Caja se dejó «Se lo lleva ahora» (Juan Carlos Gallardo) y la
// venta iba por DHL. Desde Ventas se cambia a envío con el domicilio y la entrega; el servidor la deja lista en Almacén.
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
import { BotonCambiarAEnvio } from './CambiarAEnvio'
import { ventaCambiableAEnvio } from '../data/ops/ventaPosAEnvio'

const venta = (x: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'POS-ABC123', status: 'delivered', payment_status: 'paid', total: 3600, shipping_cost: 0,
  customer_id: 'c1', doctor_id: null, shipping_meta: { channel: 'pos', customer: { id: 'c1', name: 'Juan Carlos Gallardo', phone: '6671112233' } },
  items: [{ id: 'i1', product_id: 'p1', qty: 2, unit_price: 1800, lot_id: 'L1' }], ...x }) as never

const OPS = { opciones: [
  { id: 'dhl', tipo: 'foraneo', paqueteria: 'dhl', flete: 250, permitido: true, disponible: true, texto: 'DHL' },
  { id: 'recoge', tipo: 'recoge', paqueteria: null, flete: 0, permitido: true, disponible: true, texto: 'Recoger en sucursal' },
] }
const Selector = ((p: { value: { opcion: string } | null; onChange: (e: unknown, o: unknown) => void; subtotal: number }) => (
  <div data-testid="sel-stub" data-subtotal={p.subtotal}>
    <button type="button" onClick={() => p.onChange({ opcion: 'dhl' }, OPS)} data-testid="sel-dhl">DHL</button>
    <button type="button" onClick={() => p.onChange({ opcion: 'recoge' }, OPS)} data-testid="sel-recoge">Recoge</button>
  </div>
)) as never
const DOM = { line1: 'Av. Obregón 123', cp: '80000', city: 'Culiacán', state: 'Sinaloa', phone: '6671112233' }
const DomCliente = ((p: { customerId: string; onChange: (d: unknown) => void }) => (
  <button type="button" onClick={() => p.onChange({ address: DOM, locationId: 'loc1' })} data-testid={`dom-stub-${p.customerId}`}>Domicilio guardado</button>
)) as never
const exito = { ok: true as const, data: { folio: 'POS-ABC123', total_antes: 3600, total: 3850, envio: 250, estado_pago: 'partial', entrega_texto: 'DHL' } }
beforeEach(cleanup)

describe('cuándo se ofrece', () => {
  it('solo en una venta de mostrador entregada, sin entrega y con cliente', () => {
    expect(ventaCambiableAEnvio(venta())).toBe(true)
    expect(ventaCambiableAEnvio(venta({ customer_id: null, doctor_id: 'd1' }))).toBe(true)
    expect(ventaCambiableAEnvio(venta({ customer_id: null }))).toBe(false)                                   // mostrador sin cliente
    expect(ventaCambiableAEnvio(venta({ shipping_meta: {} }))).toBe(false)                                    // pedido de Ventas
    expect(ventaCambiableAEnvio(venta({ shipping_meta: { channel: 'pos', entrega: { tipo: 'foraneo' } } }))).toBe(false)
    expect(ventaCambiableAEnvio(venta({ status: 'cancelled' }))).toBe(false)
    expect(ventaCambiableAEnvio(venta({ status: 'packed' }))).toBe(false)
  })
  it('en un pedido normal no aparece el botón', () => {
    render(<BotonCambiarAEnvio order={venta({ shipping_meta: {} })} />)
    expect(screen.queryByTestId('a-envio-abrir')).toBeNull()
  })
})

describe('<BotonCambiarAEnvio>', () => {
  it('pide domicilio para DHL, avisa el flete y manda entrega, domicilio y motivo', async () => {
    const cambiar = vi.fn(async () => exito)
    render(<BotonCambiarAEnvio order={venta()} cambiar={cambiar} selector={Selector} domicilioCliente={DomCliente} />)
    fireEvent.click(screen.getByTestId('a-envio-abrir'))
    expect(screen.getByTestId('sel-stub').getAttribute('data-subtotal')).toBe('3600')
    expect(screen.getByTestId('a-envio-guardar')).toBeDisabled()
    fireEvent.click(screen.getByTestId('sel-dhl'))
    expect(screen.getByTestId('a-envio-flete')).toHaveTextContent('$250')
    expect(screen.getByTestId('a-envio-flete')).toHaveTextContent('$3,850')
    fireEvent.change(screen.getByTestId('a-envio-motivo'), { target: { value: 'va por DHL' } })
    expect(screen.getByTestId('a-envio-falta')).toHaveTextContent('Falta el domicilio')
    expect(screen.getByTestId('a-envio-guardar')).toBeDisabled()
    fireEvent.click(screen.getByTestId('dom-stub-c1'))
    fireEvent.click(screen.getByTestId('a-envio-guardar'))
    await waitFor(() => expect(screen.queryByTestId('a-envio')).toBeNull())
    expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'dhl' }, DOM, 'va por DHL')
    const hecho = screen.getByTestId('a-envio-hecho')
    expect(hecho).toHaveTextContent('Almacén'); expect(hecho).toHaveTextContent('$3,600 → $3,850'); expect(hecho).toHaveTextContent('debe la diferencia')
  })
  it('recoger en sucursal no exige domicilio', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { ...exito.data, envio: 0, total: 3600, estado_pago: 'paid', entrega_texto: 'Recoger en sucursal' } }))
    render(<BotonCambiarAEnvio order={venta()} cambiar={cambiar} selector={Selector} domicilioCliente={DomCliente} />)
    fireEvent.click(screen.getByTestId('a-envio-abrir'))
    fireEvent.click(screen.getByTestId('sel-recoge'))
    fireEvent.change(screen.getByTestId('a-envio-motivo'), { target: { value: 'pasa mañana' } })
    fireEvent.click(screen.getByTestId('a-envio-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'recoge' }, null, 'pasa mañana'))
    expect(screen.getByTestId('a-envio-hecho')).not.toHaveTextContent('diferencia')
  })
  it('si el servidor no deja, lo dice y la ventana sigue abierta', async () => {
    render(<BotonCambiarAEnvio order={venta()} cambiar={async () => ({ ok: false, error: 'La factura de esta venta ya se timbró o se está timbrando.' })} selector={Selector} domicilioCliente={DomCliente} />)
    fireEvent.click(screen.getByTestId('a-envio-abrir'))
    fireEvent.click(screen.getByTestId('sel-recoge'))
    fireEvent.change(screen.getByTestId('a-envio-motivo'), { target: { value: 'se manda' } })
    fireEvent.click(screen.getByTestId('a-envio-guardar'))
    expect(await screen.findByTestId('a-envio-error')).toHaveTextContent('ya se timbró')
    expect(screen.getByTestId('a-envio')).toBeTruthy()
  })
})

describe('la orden del servidor', () => {
  const sql = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20270408640000_venta_pos_a_envio.sql'), 'utf8')
  it('solo Dirección o quien hizo la venta (misma regla que Modificar pedido)', () => {
    expect(sql).toContain("v_rol = 'admin' or (v_rol = 'pos' and public._sec_c1_pos_ve_pedido(p_order))")
    expect(sql).toContain('revoke all on function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) from public, anon')
    expect(sql).toContain('grant execute on function public.venta_pos_a_envio(uuid, jsonb, jsonb, text) to authenticated')
  })
  it('solo ventas de mostrador sin entrega, sin cancelar, sin guía, sin devolución, sin link abierto ni factura timbrada', () => {
    for (const s of ["coalesce(o.shipping_meta ->> 'channel', '') <> 'pos'", "o.shipping_meta ? 'entrega'", "o.status in ('cancelled', 'draft')",
      'from public.shipments s where s.order_id = p_order', 'from public.stock_returns r where r.order_id = p_order',
      "l.estado = 'solicitado'", "f.status in ('en_proceso', 'incierto', 'timbrado')"]) expect(sql).toContain(s)
  })
  it('la entrega con las mismas piezas que un pedido nuevo; Preparado sin volver a surtir; flete y pago recalculados; rastro', () => {
    expect(sql).toContain("public._entrega_normalizar('staff', v_sub, v_cp, v_eleccion, now())")
    expect(sql).toContain('public._entrega_aplicar(p_order, v_ent)')
    expect(sql).toContain('public._cc_chk_direccion_snapshot(p_address)')
    expect(sql).toContain("set status = 'packed'")
    expect(sql).toContain("- 'channel')")
    expect(sql).toContain("'canal_original', 'pos'")
    expect(sql).toContain('public._w2_recalc_payment_status(p_order)')
    expect(sql).toContain("public.log_audit('Venta de mostrador cambiada a envío'")
    expect(sql).not.toMatch(/inventory_movements|update public\.lots|create table|alter table|create index/i)
  })
})
