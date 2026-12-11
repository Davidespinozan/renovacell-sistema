// @vitest-environment jsdom
// CORREGIR FACTURA: VENDEDORES Y PARTES (4 dic 2026). Ale (Ventas) corrige y vuelve a timbrar las facturas de SUS pedidos
// (Ethel, POS-3VTQNUSA) y cambia a transferencia una factura en partes de S786580 que decía «Tarjeta de crédito (04)».
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CorregirFactura, type ClienteCorregir } from './CorregirFactura'
import type { SolicitudParaCorregir } from '../../data/ops/facturaCorregir'
import type { ParteFiscal } from '../../data/ops/facturaPartes'
import type { EstadoFiscalPedido } from '../../data/ops/fiscalIntent'
import { mkOrder, mkItem } from '../../test/factories'

const ctx = vi.hoisted(() => ({ role: 'pos', fis: null as unknown }))
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: ctx.role, setScreen: () => {} }) }))
vi.mock('../../data/ops/fiscalIntent', async (orig) => {
  const real = await orig<typeof import('../../data/ops/fiscalIntent')>()
  return { ...real, estadoFiscalPedido: vi.fn(async () => ctx.fis ?? real.SIN_SOLICITUD) }
})
vi.mock('./TimbrarCFDI', () => ({ TimbrarCFDI: ({ docId }: { docId: string }) => <div data-testid={`timbrar-${docId}`} /> }))

beforeEach(() => { cleanup(); ctx.role = 'pos'; ctx.fis = null })

const receiver = { rfc: 'DOGD900101AB1', razon_social: 'DANIA LIZETH DOMINGUEZ GUTIERREZ', regimen: '612', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'd@x.mx' }
const parteSol = (over: Partial<SolicitudParaCorregir> = {}): SolicitudParaCorregir => ({
  doc_id: 'p2', order_id: 'o1', status: 'pendiente', en_partes: true, parte: { n: 2, total: 1500, envio: 0, forma_pago: '04' },
  receiver, forma_pago: '04', metodo_pago: 'PUE', error_code: null, error_message: null,
  pedido: { folio: 'S786580', pagado: true, payment_status: 'paid', total: 4000, status: 'delivered' },
  cobros: [{ method: 'tarjeta', amount: 2500, tarjeta: 'credito' }, { method: 'tarjeta', amount: 1500, tarjeta: 'credito' }], ...over,
})
const cliente = (s: SolicitudParaCorregir) => ({ leer: vi.fn(async () => s), corregir: vi.fn(async () => ({ ok: true as const, docId: s.doc_id })) }) as unknown as ClienteCorregir & { corregir: ReturnType<typeof vi.fn> }

describe('<CorregirFactura> · una factura en partes', () => {
  it('prefill con la forma de la parte (04), se cambia a transferencia (03) con aviso de que el cobro dice otra cosa, y se guarda PUE', async () => {
    const c = cliente(parteSol()); const listo = vi.fn()
    render(<CorregirFactura docId="p2" onListo={listo} onCerrar={() => {}} cliente={c} />)
    expect(await screen.findByText(/Factura 2 de la división/)).toBeInTheDocument()
    const sel = screen.getByTestId('corregir-forma') as HTMLSelectElement
    expect(sel.value).toBe('04')
    expect(screen.queryByTestId('corregir-forma-difiere')).toBeNull()
    fireEvent.change(sel, { target: { value: '03' } })
    expect(screen.getByTestId('corregir-forma-difiere')).toHaveTextContent('el cobro registrado dice 04 · Tarjeta de crédito')
    expect(screen.getByTestId('corregir-forma-difiere')).toHaveTextContent('Puedes continuar')
    expect(screen.getByTestId('corregir-metodo')).toHaveTextContent('PUE')
    fireEvent.click(screen.getByTestId('corregir-guardar'))
    await waitFor(() => expect(listo).toHaveBeenCalled())
    expect(c.corregir).toHaveBeenCalledWith(expect.objectContaining({ docId: 'p2', forma: '03', metodo: 'PUE' }))
  })

  it('parte de un pedido que ya no aparece pagado: no se corrige aquí', async () => {
    render(<CorregirFactura docId="p2" onListo={() => {}} onCerrar={() => {}} cliente={cliente(parteSol({ pedido: { folio: 'S1', pagado: false, payment_status: 'parcial', total: 4000, status: 'delivered' } }))} />)
    expect(await screen.findByTestId('corregir-partes-sin-pago')).toBeInTheDocument()
    expect(screen.queryByTestId('corregir-guardar')).toBeNull()
  })
})

const parte = (over: Partial<ParteFiscal>): ParteFiscal => ({
  doc_id: 'x', n: 1, status: 'pendiente', uuid: null, serie: null, folio: null, total: 1000, envio: 0, forma_pago: '04',
  lineas: [{ product_id: 'p1', qty: 1, importe: 1000 }], receiver, descargable: false, cancel: null, error: null, corregible: true, ...over,
})

describe('<FacturarEnPartes> · corregir cada parte', () => {
  it('pendiente: «Timbrar» y «Corregir y volver a timbrar»; fallida corregible: motivo + corregir; no corregible u timbrada: sin corregir', async () => {
    const { FacturarEnPartes } = await import('./FacturarEnPartes')
    const partes = [
      parte({ doc_id: 'a', n: 1, status: 'timbrado', uuid: '11111111-1111-1111-1111-111111111111', corregible: false }),
      parte({ doc_id: 'b', n: 2, status: 'pendiente' }),
      parte({ doc_id: 'c', n: 3, status: 'fallido', error_code: 'validacion', error: 'CFDI40147 - El campo DomicilioFiscalReceptor no coincide', corregible: true }),
      parte({ doc_id: 'd', n: 4, status: 'fallido', error_code: 'descartada', error: 'reemplazada', corregible: false }),
    ]
    render(<FacturarEnPartes orderId="o1" renglones={[{ product_id: 'p1', nombre: 'Botox', qty: 4, importe: 4000 }]} envio={0} receptorPedido={receiver}
      partes={partes} pagado onCambio={() => {}} />)
    expect(screen.getByTestId('timbrar-b')).toBeInTheDocument()
    expect(screen.getByTestId('fact-parte-2-corregir')).toHaveTextContent('Corregir datos de la factura')
    expect(screen.getByTestId('fact-parte-3-corregir')).toHaveTextContent('Corregir y volver a timbrar')
    expect(screen.getByTestId('fact-parte-3-fallo')).toHaveTextContent('código postal fiscal')
    expect(screen.getByTestId('fact-parte-3-corregir')).toBeInTheDocument()
    expect(screen.queryByTestId('fact-parte-4')).toBeNull()              // la reemplazada no se ve
    expect(screen.queryByTestId('fact-parte-1-corregir')).toBeNull()     // timbrada: nunca
  })
})

describe('<BillDetail> · Ventas (vendedor del pedido)', () => {
  const fis = (status: EstadoFiscalPedido['status'], over: Partial<EstadoFiscalPedido> = {}): EstadoFiscalPedido => ({
    doc_id: 'doc-1', status, puede_solicitar: false, puede_reintentar: false, requiere_conciliacion: false, timbrado_habilitado: false, ...over,
  })
  const props = { productsById: { p1: { id: 'p1', name: 'Golden Serum' } as never }, clientName: 'Ethel', onClose: () => {} }
  const ethel = { rfc: 'AIEB800101AB1', razon_social: 'ETHEL BERENICE AISPURO', regimen: '612', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'e@x.mx' }

  it('Ventas también ve «Corregir y volver a timbrar» en una rechazada (el servidor comprueba que es su pedido)', async () => {
    const { BillDetail } = await import('./Facturacion')
    ctx.fis = fis('fallido', { error_code: 'validacion', error_message: 'CFDI40145 - El campo Nombre del receptor no coincide' })
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { receiver: ethel } as never })} {...props} />)
    expect(await screen.findByTestId('fact-corregir-btn')).toBeInTheDocument()
    expect(screen.getByTestId('fact-corregir')).toHaveTextContent('nombre o razón social')
  })

  it('Ventas en una pendiente: corregir y el timbrado de siempre', async () => {
    const { BillDetail } = await import('./Facturacion')
    ctx.fis = fis('pendiente')
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { receiver: ethel } as never })} {...props} />)
    expect(await screen.findByTestId('fact-corregir-btn')).toBeInTheDocument()
    expect(screen.getByTestId('timbrar-doc-1')).toBeInTheDocument()
  })
})
