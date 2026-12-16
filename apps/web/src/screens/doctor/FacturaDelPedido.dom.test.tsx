// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FacturaDelPedido, VentanaFacturar, estadoFacturaPedido, type DepsFacturar, type FacturaPedidoInfo } from './FacturaDelPedido'
import type { VistaFactura } from '../../data/ops/autofactura'

const base: FacturaPedidoInfo = { order_id: 'o1', venta: '2026-12-08T18:00:00Z', status: 'delivered', invoice_requested: false, fiscal_status: null, ultimo_fallido: false, timbrada: false, folio: null, doc_id: null, es_parte: false, en_global: false }

describe('Factura en cada pedido del portal', () => {
  it('estados', () => {
    expect(estadoFacturaPedido({ ...base, timbrada: true }, '2026-12-16')).toBe('lista')
    expect(estadoFacturaPedido({ ...base, fiscal_status: 'pendiente' }, '2026-12-16')).toBe('solicitada')
    expect(estadoFacturaPedido({ ...base, ultimo_fallido: true }, '2026-12-16')).toBe('con_error')
    expect(estadoFacturaPedido(base, '2026-12-16')).toBe('disponible')
    expect(estadoFacturaPedido(base, '2027-01-02')).toBe('fuera_de_mes')
    expect(estadoFacturaPedido({ ...base, status: 'cancelled' }, '2026-12-16')).toBe('cancelada')
  })
  it('lista: PDF, XML (parte con doc_id) y reenviar al correo guardado', async () => {
    const descargar = vi.fn(async () => true); const reenviar = vi.fn(async () => ({ ok: true, texto: 'Listo: te la enviamos a a@b.mx.' }))
    render(<FacturaDelPedido info={{ ...base, timbrada: true, folio: 'REN-7', doc_id: 'd1', es_parte: true }} descargar={descargar} reenviar={reenviar} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('REN-7')
    fireEvent.click(screen.getByTestId('factura-pdf'))
    await waitFor(() => expect(descargar).toHaveBeenCalledWith('o1', 'pdf', 'd1'))
    fireEvent.click(screen.getByTestId('factura-reenviar'))
    await screen.findByText('Listo: te la enviamos a a@b.mx.')
    expect(reenviar).toHaveBeenCalledWith('o1', 'd1')
  })
  it('disponible y pagado: «Facturar» abre la ventana dentro del portal (ya no sale a otra página)', async () => {
    render(<FacturaDelPedido info={base} folioPedido="S100" deps={deps()} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('Genérala tú mismo aquí hasta el 31 de diciembre de 2026')
    expect(screen.queryByTestId('ventana-facturar')).toBeNull()
    fireEvent.click(screen.getByTestId('factura-pedir'))
    expect(await screen.findByTestId('ventana-facturar')).toHaveTextContent('S100')
  })
  it('disponible sin pagar: explica que se genera sola al confirmarse el pago', () => {
    render(<FacturaDelPedido info={base} pagado={false} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('se genera sola al confirmarse tu pago')
  })
  it('pedida: pagado ofrece «Generar mi factura»; sin pagar dice que se genera sola', () => {
    const { unmount } = render(<FacturaDelPedido info={{ ...base, fiscal_status: 'pendiente' }} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-generar').textContent).toBe('Generar mi factura')
    unmount()
    render(<FacturaDelPedido info={{ ...base, fiscal_status: 'pendiente' }} pagado={false} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('se genera sola en cuanto se confirme tu pago')
    expect(screen.getByTestId('factura-generar').textContent).toBe('Ver o cambiar datos')
  })
  it('con error del SAT: «Corregir y generar»', () => {
    render(<FacturaDelPedido info={{ ...base, ultimo_fallido: true }} hoy="2026-12-16" />)
    expect(screen.getByTestId('factura-pedido').textContent).toContain('El SAT no aceptó')
    expect(screen.getByTestId('factura-corregir').textContent).toBe('Corregir y generar')
  })
  it('al generarla en la ventana, la tarjeta del pedido pasa a «lista» con PDF y XML sin recargar', async () => {
    const d = deps({ pedir: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'facturada', timbrado: 'timbrado', factura: { folio: 'REN-55' }, mensaje: 'Tu factura quedó lista y te la enviamos a tu correo.' }) })) })
    render(<FacturaDelPedido info={base} deps={d} hoy="2026-12-16" />)
    fireEvent.click(screen.getByTestId('factura-pedir'))
    fireEvent.click(await screen.findByTestId('vf-facturar'))
    expect(await screen.findByTestId('vf-lista')).toHaveTextContent('¡Listo! Factura REN-55 lista')
    expect(screen.getByTestId('factura-pedido').getAttribute('data-estado')).toBe('lista')
    expect(screen.getByTestId('factura-pedido').textContent).toContain('REN-55')
  })
  it('cancelada no muestra nada', () => {
    const { container } = render(<FacturaDelPedido info={{ ...base, status: 'cancelled' }} hoy="2026-12-16" />)
    expect(container.textContent).toBe('')
  })
})

// EL DOCTOR SE FACTURA ÉL MISMO (16 dic 2026, David: «no nomás pedir factura, se tiene que poder autofacturar»).
const vista = (x: Partial<VistaFactura> = {}): VistaFactura => ({ estado: 'disponible', mensaje: '', folio: 'S100', fecha: '2026-12-08', total: 5400, limite: '2026-12-31', pagado: true, receptor: null, auto: true, ...x })
const PERFIL = { id: 'pf1', alias: 'Clínica', rfc: 'GODE561231GR8', razon_social: 'Dra. Uno', regimen: '612', cp: '80020', uso_cfdi: 'G03', email_facturacion: 'dra@x.mx', es_predeterminado: true }
const RECEPTOR = { rfc: 'GODE561231GR8', razon_social: 'Dra. Uno', regimen: '612', cp: '80020', uso_cfdi: 'G03', email_facturacion: 'dra@x.mx' }
function deps(over: Partial<DepsFacturar> & { v?: VistaFactura; perfiles?: unknown[] } = {}): DepsFacturar {
  const { v, perfiles, ...resto } = over
  return {
    llave: async () => ({ pedido: 'o1', llave: 'K' }),
    ver: async () => ({ ok: true as const, data: v ?? vista() }),
    pedir: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'solicitada' }) })),
    generar: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'facturada', factura: { folio: 'REN-1' } }) })),
    cliente: { perfilesFiscales: async () => ({ ok: true as const, data: { perfiles: (perfiles ?? [PERFIL]) as never } }) },
    descargar: vi.fn(async () => true),
    ...resto,
  }
}

describe('ventana «Facturar» del portal', () => {
  it('pagado: elige sus datos guardados y «Generar mi factura» la timbra y la deja descargar ahí mismo', async () => {
    const onCambio = vi.fn()
    const d = deps({ pedir: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'facturada', timbrado: 'timbrado', factura: { folio: 'REN-77' }, mensaje: 'Tu factura quedó lista y te la enviamos a tu correo. También puedes descargarla aquí.' }) })) })
    render(<VentanaFacturar orderId="o1" folio="S100" onClose={() => {}} onCambio={onCambio} {...d} />)
    const boton = await screen.findByTestId('vf-facturar')
    expect(screen.getByTestId('vf-datos').textContent).toContain('Tu factura se genera en este momento')
    expect(screen.getByTestId('vf-datos').textContent).toContain('31 de diciembre de 2026')
    expect(boton.textContent).toBe('Generar mi factura')
    fireEvent.click(boton)
    expect(await screen.findByTestId('vf-lista')).toHaveTextContent('¡Listo! Factura REN-77 lista')
    expect(d.pedir).toHaveBeenCalledWith('o1', 'K', RECEPTOR)
    expect(onCambio).toHaveBeenCalledWith(expect.objectContaining({ estado: 'facturada' }))
    fireEvent.click(screen.getByTestId('vf-pdf'))
    await waitFor(() => expect(d.descargar).toHaveBeenCalledWith('o1', 'pdf'))
    expect(screen.queryByTestId('vf-facturar')).toBeNull()
  })
  it('sin pagar: la deja pedida y dice que se genera sola al confirmarse el pago', async () => {
    const d = deps({ v: vista({ pagado: false }), pedir: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'solicitada', pagado: false, timbrado: 'espera_pago', receptor: { ...RECEPTOR, correo: 'd•••@x.mx' } as never }) })) })
    render(<VentanaFacturar orderId="o1" onClose={() => {}} {...d} />)
    const boton = await screen.findByTestId('vf-facturar')
    expect(boton.textContent).toBe('Dejarla pedida')
    expect(screen.getByTestId('vf-datos').textContent).toContain('todavía no tiene el pago confirmado')
    fireEvent.click(boton)
    expect(await screen.findByTestId('vf-pedida')).toHaveTextContent('Se genera sola en cuanto se confirme tu pago')
    expect(screen.queryByTestId('vf-generar')).toBeNull()
  })
  it('el SAT rechaza los datos: enseña el motivo y deja corregir y volver a generar', async () => {
    const d = deps({ pedir: vi.fn(async () => ({ ok: true as const, data: vista({ estado: 'disponible', timbrado: 'fallido', mensaje: 'El SAT no aceptó esos datos fiscales.', motivo: 'El código postal no coincide.' }) })) })
    render(<VentanaFacturar orderId="o1" onClose={() => {}} {...d} />)
    fireEvent.click(await screen.findByTestId('vf-facturar'))
    expect(await screen.findByTestId('vf-error')).toHaveTextContent('El SAT no aceptó esos datos fiscales. Respuesta del SAT: El código postal no coincide.')
    expect(screen.getByTestId('vf-facturar')).toBeTruthy()
  })
  it('ya pedida y pagada: «Generar mi factura»; con tarjeta sin tipo pregunta crédito o débito', async () => {
    const receptor = { ...RECEPTOR, correo: 'd•••@x.mx' } as never
    const generar = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, data: vista({ estado: 'solicitada', timbrado: 'requiere_tarjeta', receptor, mensaje: 'Tu compra se pagó con tarjeta.' }) })
      .mockResolvedValueOnce({ ok: true as const, data: vista({ estado: 'facturada', timbrado: 'timbrado', factura: { folio: 'REN-80' }, mensaje: 'Tu factura quedó lista.' }) })
    render(<VentanaFacturar orderId="o1" onClose={() => {}} {...deps({ v: vista({ estado: 'solicitada', receptor }), generar })} />)
    expect(await screen.findByTestId('vf-pedida')).toHaveTextContent('A nombre de Dra. Uno · RFC GODE561231GR8')
    fireEvent.click(screen.getByTestId('vf-generar'))
    expect(await screen.findByTestId('vf-tarjeta')).toHaveTextContent('crédito o de débito')
    expect(generar).toHaveBeenNthCalledWith(1, 'o1', 'K')
    fireEvent.click(screen.getByTestId('vf-credito'))
    expect(await screen.findByTestId('vf-lista')).toHaveTextContent('REN-80')
    expect(generar).toHaveBeenNthCalledWith(2, 'o1', 'K', 'credito')
  })
  it('datos guardados incompletos: no llama al servidor y dice qué falta', async () => {
    const d = deps({ perfiles: [{ ...PERFIL, cp: '' }] })
    render(<VentanaFacturar orderId="o1" onClose={() => {}} {...d} />)
    fireEvent.click(await screen.findByTestId('vf-facturar'))
    expect(await screen.findByTestId('vf-error')).toHaveTextContent('El código postal fiscal debe tener 5 números.')
    expect(d.pedir).not.toHaveBeenCalled()
  })
  it('si no se pudo abrir, lo dice y no ofrece facturar', async () => {
    render(<VentanaFacturar orderId="o1" onClose={() => {}} {...deps({ llave: async () => null })} />)
    expect(await screen.findByTestId('vf-falla')).toHaveTextContent('No pudimos abrir la factura')
    expect(screen.queryByTestId('vf-facturar')).toBeNull()
  })
})
