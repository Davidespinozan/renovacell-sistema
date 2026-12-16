// @vitest-environment jsdom
// TIENDA DEL DOCTOR (16 dic 2026, David: «no se siente de primer nivel») · lo que el rediseño promete y no debe perderse:
// la cabecera le habla al Catálogo aunque ya esté abierto, «Mi cuenta» reúne datos y verificación, el historial es una
// lista compacta que se abre, y Pagos y facturas resume antes de listar.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { RoleProvider } from '../../auth/RoleContext'
import { pedirCatalogo, tomarCatalogo, oirCatalogo } from '../../data/store/catalogoIntento'
import { getNav, getRole, resolverDestino, SUBPANTALLAS } from '../../app/roles'
import { OrderCard } from './OrderCard'
import { Historial } from './Historial'
import { MisPedidos } from './MisPedidos'
import { MisPagosFacturas, type PagosFacturas } from './MisPagosFacturas'
import { FichaProducto } from './FichaProducto'
import type { OrderWithItems } from '../../data/hooks/useOrders'
import type { ProductSafe } from '../../data/types'
import type { VolumeRule } from '../../data/ops/volumePricing'

beforeEach(() => { cleanup(); tomarCatalogo() })

describe('la cabecera le habla al Catálogo', () => {
  it('sin Catálogo abierto queda pendiente (y se junta); se toma una sola vez', () => {
    pedirCatalogo({ busca: 'botox' }); pedirCatalogo({ carrito: true })
    expect(tomarCatalogo()).toEqual({ busca: 'botox', carrito: true })
    expect(tomarCatalogo()).toBeNull()
  })
  it('con el Catálogo abierto llega en vivo y no deja nada pendiente', () => {
    const oye = vi.fn(); const soltar = oirCatalogo(oye)
    pedirCatalogo({ cat: 'Toxinas' })
    expect(oye).toHaveBeenCalledWith({ cat: 'Toxinas' })
    expect(tomarCatalogo()).toBeNull()
    soltar(); pedirCatalogo({ cat: 'Rellenos' })
    expect(oye).toHaveBeenCalledTimes(1)
    expect(tomarCatalogo()).toEqual({ cat: 'Rellenos' })
  })
})

describe('Mi cuenta', () => {
  it('reúne cuenta, direcciones y facturación, y verificación; los avisos de verificación siguen llegando', () => {
    const nav = getNav(getRole('doctor'))
    expect(nav.map((s) => s.key)).toContain('g_cuenta')
    expect(SUBPANTALLAS.g_cuenta.map((x) => x.key)).toEqual(['mi_cuenta', 'mi_datos', 'mi_verificacion'])
    expect(resolverDestino(nav, 'mi_verificacion')).toEqual({ screen: 'g_cuenta', pestana: 'mi_verificacion' })
    expect(resolverDestino(nav, 'mi_datos')).toEqual({ screen: 'g_cuenta', pestana: 'mi_datos' })
  })
})

const PEDIDO = {
  id: 'o-1', external_ref: 'S100120', doctor_id: 'doctor-1', total: 9300, currency: 'MXN', status: 'delivered', payment_method: 'transferencia', payment_ref: 'TR-1',
  payment_status: 'paid', stripe_payment_id: null, invoice_requested: true, invoice_meta: null, shipping_meta: null, created_at: '2026-12-09T10:00:00Z',
  items: [{ id: 'i-1', order_id: 'o-1', product_id: 'P1', qty: 2, unit_price: 4200, lot_id: null }, { id: 'i-2', order_id: 'o-1', product_id: 'P2', qty: 1, unit_price: 900, lot_id: null }],
} as unknown as OrderWithItems
const PRODUCTOS = { P1: { id: 'P1', name: 'Botox 100 UI', image_url: 'https://x/botox.webp' }, P2: { id: 'P2', name: 'Aethoxylerol 1%', image_url: null } } as unknown as Record<string, ProductSafe>

describe('tarjeta de pedido', () => {
  it('historial: renglón compacto con fotos, folio y total; «Ver detalle» abre los productos', () => {
    const otraVez = vi.fn()
    render(<OrderCard compacta order={PEDIDO} productsById={PRODUCTOS} showTracking={false} onReorder={otraVez} />)
    const tarjeta = screen.getByTestId('pedido-tarjeta')
    expect(tarjeta).toHaveTextContent('S100120'); expect(tarjeta).toHaveTextContent('$9,300'); expect(tarjeta).toHaveTextContent('2 productos')
    expect(tarjeta.querySelectorAll('.t-ped-fotos img')).toHaveLength(1)   // solo los que tienen foto
    expect(screen.queryByText('Aethoxylerol 1%')).toBeNull()               // cerrado: sin el detalle
    fireEvent.click(screen.getByRole('button', { name: /Volver a pedir/ })); expect(otraVez).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('pedido-ver-detalle'))
    expect(screen.getByText('Aethoxylerol 1%')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Volver a pedir/ })).toHaveLength(1)   // no se repite al abrir
    expect(screen.getByTestId('pedido-ver-detalle')).toHaveTextContent('Ocultar detalle')
  })
  it('en curso: abierta de entrada, con cada producto, su cantidad y «Pagar» cuando debe', () => {
    const pagar = vi.fn()
    render(<OrderCard order={{ ...PEDIDO, status: 'pending_payment', payment_status: 'pending', payment_ref: null } as OrderWithItems} productsById={PRODUCTOS} onPay={pagar} />)
    expect(screen.queryByTestId('pedido-ver-detalle')).toBeNull()
    expect(screen.getByText('Botox 100 UI').closest('.t-ped-item')).toHaveTextContent('2 × $4,200')
    fireEvent.click(screen.getByRole('button', { name: /Pagar \$9,300/ })); expect(pagar).toHaveBeenCalledTimes(1)
  })
  it('las pantallas usan la tarjeta: Historial compacto, Mis pedidos con lo que se debe a la vista', () => {
    const { unmount } = render(<RoleProvider><Historial /></RoleProvider>)
    expect(screen.getAllByTestId('pedido-ver-detalle').length).toBeGreaterThan(0)
    unmount()
    render(<RoleProvider><MisPedidos /></RoleProvider>)
    expect(screen.queryByTestId('pedido-ver-detalle')).toBeNull()
    expect(screen.getByTestId('estado-cuenta')).toHaveTextContent(/Por pagar · \d+ pedidos?/)
    expect(screen.getByTestId('mis-pedidos-asesor')).toBeInTheDocument()
  })
})

describe('Pagos y facturas', () => {
  const datos: PagosFacturas = {
    pagos: [
      { id: 'p1', order_id: 'o1', pedido: 'S1', tipo: 'pago', forma: 'tarjeta', importe: 1500, fecha: '2026-12-15T20:20:54Z', autorizacion: '744279', en_linea: true },
      { id: 'p2', order_id: 'o2', pedido: 'S2', tipo: 'devolucion', forma: 'transferencia', importe: 500, fecha: '2026-12-08T00:00:58Z', autorizacion: null, en_linea: false },
    ],
    facturas: [
      { id: 'f1', order_id: 'o1', pedido: 'S1', folio: 'REN-107', uuid: 'u', total: 1500, fecha: '2026-12-11T23:20:35Z', es_parte: false, estado: 'vigente' },
      { id: 'f2', order_id: 'o3', pedido: 'S3', folio: 'REN-11', uuid: 'u2', total: 100, fecha: '2026-12-05T00:39:42Z', es_parte: false, estado: 'cancelada' },
    ],
  }
  it('arriba resume: lo pagado descuenta devoluciones y solo cuentan las facturas vigentes', async () => {
    render(<MisPagosFacturas leer={async () => datos} descargar={async () => true} />)
    const p = await screen.findByTestId('mis-pagos-facturas')
    const cifras = Array.from(p.querySelectorAll('.t-cifra')).map((e) => e.textContent ?? '')
    expect(cifras[0]).toContain('Pagado en total'); expect(cifras[0]).toContain('$1,000'); expect(cifras[0]).toContain('2 movimientos')
    expect(cifras[1]).toContain('Facturas vigentes'); expect(cifras[1]).toContain('1'); expect(cifras[1]).toContain('por $1,500')
  })
})

describe('ficha del producto', () => {
  const P = { id: 'P1', name: 'Nabota 100', category: 'Toxinas', image_url: null, price: 1300, sellable: true } as unknown as ProductSafe
  const R: VolumeRule[] = [{ product_id: 'P1', min_quantity: 10, price: 1170, active: true, nivel: 'medio' }]
  const leer = vi.fn(async () => null)
  it('el precio grande es el que le toca hoy con lo que lleva: pieza, y medio mayoreo al llegar a 10', () => {
    const { unmount } = render(<FichaProducto p={P} precio={1300} verificado reglas={R} qty={0} puedeAgregar onAdd={() => {}} onDec={() => {}} onClose={() => {}} leer={leer} />)
    expect(screen.getByTestId('ficha-precio')).toHaveTextContent('$1,300')
    unmount()
    render(<FichaProducto p={P} precio={1300} verificado reglas={R} qty={10} puedeAgregar onAdd={() => {}} onDec={() => {}} onClose={() => {}} leer={leer} />)
    expect(screen.getByTestId('ficha-precio')).toHaveTextContent('$1,170')
    expect(screen.getByTestId('ficha-precio')).toHaveTextContent('$1,300')   // el de lista, tachado
    expect(document.querySelector('.t-ficha-paso--tuyo')).toHaveTextContent('Medio mayoreo')
  })
})
