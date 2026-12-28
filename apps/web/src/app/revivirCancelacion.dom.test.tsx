// @vitest-environment jsdom
// ANULAR UNA CANCELACIÓN (28 dic 2026, David: «necesito que los vendedores puedan resolver el anular una cancelación»).
// Dos huecos: retirar la solicitud propia antes de que Dirección decida, y revivir un pedido que ya quedó cancelado.
// Decisión del dueño: lo resuelve el vendedor y a Dirección le llega el aviso.
import React from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const quien = vi.hoisted(() => ({ uid: 'U1' }))
vi.mock('../lib/supabase', async (orig) => ({ ...(await orig<typeof import('../lib/supabase')>()), currentUserId: () => quien.uid }))
const ops = vi.hoisted(() => ({ retirar: [] as unknown[][], revivir: [] as unknown[][], resultado: { ok: true, data: { estado: 'paid', folio: 'S100001', tenia_pago: true, factura_cancelada: false } } as unknown }))
vi.mock('../data/ops/cancelacionSolicitud', async (orig) => ({
  ...(await orig<typeof import('../data/ops/cancelacionSolicitud')>()),
  retirarSolicitud: async (...a: unknown[]) => { ops.retirar.push(a); return { ok: true } },
  revivirPedido: async (...a: unknown[]) => { ops.revivir.push(a); return ops.resultado },
}))
import { AvisoCancelacion, RevivirPedido } from './Cancelacion'
import mig from '../../../../supabase/migrations/20270415820000_revivir_pedido.sql?raw'

const sol = { id: 'R1', order_id: 'O1', requester_role: 'pos', reason: 'Pedido duplicado', created_at: '2026-12-28T18:00:00Z', requested_by: 'U1' }
beforeEach(() => { ops.retirar = []; ops.revivir = []; quien.uid = 'U1'; ops.resultado = { ok: true, data: { estado: 'paid', folio: 'S100001', tenia_pago: true, factura_cancelada: false } } })
afterEach(cleanup)

describe('retirar la solicitud propia', () => {
  it('quien la pidió la puede quitar; quien no, no la ve', () => {
    render(<AvisoCancelacion solicitud={sol} esDireccion={false} />)
    expect(screen.getByTestId('retirar-cancelacion')).toBeTruthy()
    cleanup()
    quien.uid = 'OTRO'
    render(<AvisoCancelacion solicitud={sol} esDireccion={false} />)
    expect(screen.queryByTestId('retirar-cancelacion')).toBeNull()
  })
  it('el motivo es opcional y avisa que Dirección se entera', async () => {
    render(<AvisoCancelacion solicitud={sol} esDireccion={false} />)
    fireEvent.click(screen.getByTestId('retirar-cancelacion'))
    expect(screen.getByTestId('aviso-cancelacion').textContent).toMatch(/Dirección se entera/)
    fireEvent.click(screen.getByTestId('confirmar-retiro'))
    await waitFor(() => expect(ops.retirar).toEqual([['R1', '']]))
  })
})

describe('revivir un pedido cancelado', () => {
  const pintar = (status: string) => render(<RevivirPedido orderId="O1" folio="S100001" status={status} />)
  it('solo sale en un pedido cancelado', () => {
    pintar('paid')
    expect(screen.queryByTestId('btn-revivir-pedido')).toBeNull()
    cleanup()
    pintar('cancelled')
    expect(screen.getByTestId('btn-revivir-pedido')).toBeTruthy()
  })
  it('pide motivo de al menos 5 letras y dice lo que NO se puede revivir', () => {
    pintar('cancelled')
    fireEvent.click(screen.getByTestId('btn-revivir-pedido'))
    const b = screen.getByTestId('confirmar-revivir') as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(document.body.textContent).toMatch(/Si ya estaba empacado cuando se canceló, o si ya se le devolvió el dinero, no se puede/)
    fireEvent.change(screen.getByTestId('motivo-revivir'), { target: { value: 'fue error de captura' } })
    expect(b.disabled).toBe(false)
  })
  it('al revivirlo dice en qué estado quedó, con su mismo folio', async () => {
    pintar('cancelled')
    fireEvent.click(screen.getByTestId('btn-revivir-pedido'))
    fireEvent.change(screen.getByTestId('motivo-revivir'), { target: { value: 'el cliente si lo quiere' } })
    fireEvent.click(screen.getByTestId('confirmar-revivir'))
    await waitFor(() => expect(screen.getByTestId('revivir-listo').textContent).toMatch(/S100001.*volvió a.*pagado/))
    expect(ops.revivir).toEqual([['O1', 'el cliente si lo quiere']])
  })
  it('si su factura se había cancelado, avisa que hay que volver a timbrarla', async () => {
    ops.resultado = { ok: true, data: { estado: 'pending_payment', folio: 'S100001', tenia_pago: false, factura_cancelada: true } }
    pintar('cancelled')
    fireEvent.click(screen.getByTestId('btn-revivir-pedido'))
    fireEvent.change(screen.getByTestId('motivo-revivir'), { target: { value: 'se canceló por error' } })
    fireEvent.click(screen.getByTestId('confirmar-revivir'))
    await waitFor(() => expect(screen.getByTestId('revivir-listo').textContent).toMatch(/volver a timbrarla/))
    expect(screen.getByTestId('revivir-listo').textContent).toMatch(/pendiente de pago/)
  })
  it('el servidor rechaza con su motivo y la ventana lo muestra', async () => {
    ops.resultado = { ok: false, mensaje: 'Este pedido ya estaba empacado cuando se canceló: la mercancía volvió al almacén. Levántalo de nuevo.' }
    pintar('cancelled')
    fireEvent.click(screen.getByTestId('btn-revivir-pedido'))
    fireEvent.change(screen.getByTestId('motivo-revivir'), { target: { value: 'lo quieren de vuelta' } })
    fireEvent.click(screen.getByTestId('confirmar-revivir'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/ya estaba empacado/))
    expect(screen.queryByTestId('revivir-listo')).toBeNull()
  })
})

// Guardas sobre la migración: lo que protege el dinero y el inventario no se puede aflojar sin que una prueba truene.
describe('lo que el servidor NO deja revivir', () => {
  it('empacado, con reembolso y viejo quedan bloqueados en el servidor, no en la pantalla', () => {
    expect(mig).toMatch(/REVIVIR_EMPACADO/); expect(mig).toMatch(/REVIVIR_CON_REEMBOLSO/); expect(mig).toMatch(/REVIVIR_VIEJO/)
    expect(mig).toMatch(/v_c\.prior_status = 'packed' or v_c\.return_id is not null/)
  })
  it('el libro de cancelaciones solo suelta un asiento ya archivado', () => {
    expect(mig).toMatch(/order_cancellations_revividas/)
    expect(mig).toMatch(/tg_op = 'DELETE' and current_setting\('renovacell\.revivir_pedido', true\) = 'on'/)
    expect(mig).toMatch(/exists \(select 1 from public\.order_cancellations_revividas r where r\.order_id = old\.order_id and r\.op_id = old\.op_id\)/)
  })
  it('solo Ventas o Dirección, siempre con motivo, y Dirección se entera', () => {
    expect(mig).toMatch(/v_rol not in \('pos', 'admin'\)/)
    expect(mig).toMatch(/MOTIVO_REQUERIDO/)
    expect(mig).toMatch(/_cc_notificar\('pedido_revivido', null, null, array\['admin'\]/)
    expect(mig).toMatch(/_cc_notificar\('cancelacion_retirada', null, null, array\['admin'\]/)
  })
})
