// @vitest-environment jsdom
// CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia). Una solicitud que no se timbró se corrige (datos fiscales + forma/método
// de pago) y vuelve a la fila de «Timbrar factura». Nunca se ofrece sobre una factura timbrada, en proceso o por conciliar.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { CorregirFactura, type ClienteCorregir } from './CorregirFactura'
import type { SolicitudParaCorregir } from '../../data/ops/facturaCorregir'
import type { EstadoFiscalPedido } from '../../data/ops/fiscalIntent'
import { mkOrder, mkItem } from '../../test/factories'

const estado = vi.hoisted(() => ({ actual: null as unknown }))
vi.mock('../../data/ops/fiscalIntent', async (orig) => {
  const real = await orig<typeof import('../../data/ops/fiscalIntent')>()
  return { ...real, estadoFiscalPedido: vi.fn(async () => estado.actual ?? real.SIN_SOLICITUD) }
})
// La vista previa de timbrado no se prueba aquí.
vi.mock('./TimbrarCFDI', () => ({ TimbrarCFDI: () => <div data-testid="timbrar-stub" /> }))

beforeEach(() => { cleanup(); estado.actual = null })

const receiver = { rfc: 'AIEB800101AB1', razon_social: 'ETHEL BERENICE AISPURO', regimen: '612', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'e@x.mx' }
const sol = (over: Partial<SolicitudParaCorregir> = {}): SolicitudParaCorregir => ({
  doc_id: 'doc-1', order_id: 'o1', status: 'fallido', en_partes: false, receiver, forma_pago: null, metodo_pago: null,
  error_code: 'validacion', error_message: 'CFDI40157 - La clave del campo RegimenFiscalReceptor debe corresponder con el tipo de persona',
  pedido: { folio: 'S400100', pagado: true, payment_status: 'paid', total: 2320, status: 'delivered' },
  cobros: [{ method: 'transferencia', amount: 2320 }], ...over,
})
const cliente = (s: SolicitudParaCorregir | null, r: Awaited<ReturnType<ClienteCorregir['corregir']>> = { ok: true, docId: 'doc-2' }) => ({
  leer: vi.fn(async () => s), corregir: vi.fn(async () => r),
}) as unknown as ClienteCorregir & { leer: ReturnType<typeof vi.fn>; corregir: ReturnType<typeof vi.fn> }

describe('<CorregirFactura>', () => {
  it('rechazada: dice por qué en palabras simples, propone la forma real de los cobros y PUE, y guarda', async () => {
    const c = cliente(sol()); const listo = vi.fn()
    render(<CorregirFactura docId="doc-1" onListo={listo} onCerrar={() => {}} cliente={c} />)
    expect(await screen.findByTestId('corregir-motivo-fallo')).toHaveTextContent('El régimen fiscal no corresponde al RFC')
    expect(screen.getByTestId('corregir-motivo-fallo')).toHaveTextContent('régimen fiscal')
    expect((screen.getByTestId('corregir-forma') as HTMLSelectElement).value).toBe('03')
    expect(screen.getByTestId('corregir-forma-origen')).toHaveTextContent('transferencia')
    expect(screen.getByTestId('corregir-metodo')).toHaveTextContent('PUE')
    expect(screen.queryByRole('option', { name: /99/ })).toBeNull()        // pagado: «Por definir» no se ofrece
    fireEvent.change(screen.getByTestId('corregir-forma'), { target: { value: '04' } })
    fireEvent.click(screen.getByTestId('corregir-guardar'))
    await waitFor(() => expect(listo).toHaveBeenCalledWith('doc-2'))
    expect(c.corregir).toHaveBeenCalledWith(expect.objectContaining({ docId: 'doc-1', forma: '04', metodo: 'PUE', receiver: expect.objectContaining({ rfc: 'AIEB800101AB1' }) }))
  })

  it('caso Ethel: cobro registrado como «otro» → no propone 99; obliga a elegir antes de guardar', async () => {
    const c = cliente(sol({ status: 'pendiente', error_code: null, error_message: null, cobros: [{ method: 'otro', amount: 2320 }] }))
    render(<CorregirFactura docId="doc-1" onListo={() => {}} onCerrar={() => {}} cliente={c} />)
    expect(await screen.findByTestId('corregir-pendiente')).toBeInTheDocument()
    expect((screen.getByTestId('corregir-forma') as HTMLSelectElement).value).toBe('')
    fireEvent.click(screen.getByTestId('corregir-guardar'))
    expect(await screen.findByTestId('corregir-forma-error')).toHaveTextContent('Elige cómo pagó')
    expect(c.corregir).not.toHaveBeenCalled()
  })

  it('pedido SIN pagar: 99 · Por definir / PPD solo informativo y se guarda sin forma', async () => {
    const c = cliente(sol({ pedido: { folio: 'S1', pagado: false, payment_status: 'pending', total: 2320, status: 'pending' }, cobros: [] }))
    render(<CorregirFactura docId="doc-1" onListo={() => {}} onCerrar={() => {}} cliente={c} />)
    expect(await screen.findByTestId('corregir-sin-pagar')).toHaveTextContent('99 · Por definir')
    expect(screen.getByTestId('corregir-sin-pagar')).toHaveTextContent('PPD')
    expect(screen.queryByTestId('corregir-forma')).toBeNull()
    fireEvent.click(screen.getByTestId('corregir-guardar'))
    await waitFor(() => expect(c.corregir).toHaveBeenCalledWith(expect.objectContaining({ forma: null, metodo: null })))
  })

  it('datos fiscales incompletos no se mandan; el error del servidor se muestra tal cual', async () => {
    const c = cliente(sol({ receiver: { ...receiver, cp: '' } }), { ok: false, error: 'el pedido ya tiene otra factura viva' })
    render(<CorregirFactura docId="doc-1" onListo={() => {}} onCerrar={() => {}} cliente={c} />)
    fireEvent.click(await screen.findByTestId('corregir-guardar'))
    expect(await screen.findByTestId('corregir-fiscal-error')).toBeInTheDocument()
    expect(c.corregir).not.toHaveBeenCalled()
    fireEvent.change(screen.getByPlaceholderText('80020') as HTMLInputElement, { target: { value: '80020' } })
    fireEvent.click(screen.getByTestId('corregir-guardar'))
    expect(await screen.findByTestId('corregir-error')).toHaveTextContent('otra factura viva')
  })

  it('timbrada: no se corrige aquí; una parte pagada sí (4 dic 2026)', async () => {
    render(<CorregirFactura docId="doc-1" onListo={() => {}} onCerrar={() => {}} cliente={cliente(sol({ status: 'timbrado' }))} />)
    expect(await screen.findByTestId('corregir-no-aplica')).toHaveTextContent('timbrada')
    expect(screen.queryByTestId('corregir-guardar')).toBeNull()
    cleanup()
    render(<CorregirFactura docId="doc-1" onListo={() => {}} onCerrar={() => {}} cliente={cliente(sol({ en_partes: true, parte: { n: 2, total: 1000, envio: 0, forma_pago: '04' }, forma_pago: '04' }))} />)
    expect(((await screen.findByTestId('corregir-forma')) as HTMLSelectElement).value).toBe('04')
  })
})

const productsById = { p1: { id: 'p1', name: 'Golden Serum' } as never }
const props = { productsById, clientName: 'Ethel', onClose: () => {} }
const fis = (status: EstadoFiscalPedido['status'], over: Partial<EstadoFiscalPedido> = {}): EstadoFiscalPedido => ({
  doc_id: 'doc-1', status, puede_solicitar: false, puede_reintentar: false, requiere_conciliacion: false, timbrado_habilitado: false, ...over,
})

describe('<BillDetail> · «Corregir y volver a timbrar»', () => {
  it('rechazada: muestra el motivo en palabras simples y la acción; ya no ofrece «Solicitar factura» como si fuera nueva', async () => {
    const { BillDetail } = await import('./Facturacion')
    estado.actual = fis('fallido', { error_code: 'validacion', error_message: 'CFDI40147 - El campo DomicilioFiscalReceptor del receptor no coincide' })
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { receiver } as never })} {...props} />)
    expect(await screen.findByTestId('fact-corregir')).toHaveTextContent('código postal fiscal')
    expect(screen.getByTestId('fact-corregir-btn')).toHaveTextContent('Corregir y volver a timbrar')
    expect(screen.queryByText('Solicitar factura')).toBeNull()
  })

  it('pendiente: se ofrece corregir junto al timbrado', async () => {
    const { BillDetail } = await import('./Facturacion')
    estado.actual = fis('pendiente')
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { receiver } as never })} {...props} />)
    expect(await screen.findByTestId('fact-corregir-btn')).toBeInTheDocument()
    expect(screen.getByTestId('timbrar-stub')).toBeInTheDocument()
  })

  it.each(['en_proceso', 'incierto'] as const)('%s: NUNCA se ofrece corregir', async (st) => {
    const { BillDetail } = await import('./Facturacion')
    estado.actual = fis(st)
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { receiver } as never })} {...props} />)
    await screen.findByTestId('fact-datos-fiscales')
    await waitFor(() => expect(screen.queryByTestId('fact-corregir')).toBeNull())
  })

  it('timbrada: NUNCA se ofrece corregir', async () => {
    const { BillDetail } = await import('./Facturacion')
    estado.actual = fis('timbrado', { uuid: 'SAT-UUID-9' })
    render(<BillDetail order={mkOrder({ payment_status: 'paid', invoice_requested: true, items: [mkItem()], invoice_meta: { status: 'timbrada', uuid: 'SAT-UUID-9', receiver } as never })} {...props} />)
    await waitFor(() => expect(screen.getByTestId('fd2-factura')).toHaveTextContent('Factura timbrada'))
    expect(screen.queryByTestId('fact-corregir')).toBeNull()
  })
})
