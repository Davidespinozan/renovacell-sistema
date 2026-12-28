// @vitest-environment jsdom
// DIVIDIR EL ENVÍO (28 dic 2026, David: «que se pueda dividir el envío de un producto y que ellos decidan si envían lo
// que tienen disponible y luego mandan lo que no y luego llega»). Partir ya se podía, pero solo al levantar el pedido:
// esto deja decidirlo —y cambiarlo— mientras el pedido siga vivo.
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const ops = vi.hoisted(() => ({ llamadas: [] as unknown[][], resultado: { ok: true, folio: 'S736409' } as unknown }))
vi.mock('../data/ops/comoMandar', async (orig) => ({
  ...(await orig<typeof import('../data/ops/comoMandar')>()),
  comoMandarPedido: async (...a: unknown[]) => { ops.llamadas.push(a); return ops.resultado },
}))
vi.mock('../data/ops/enCamino', async (orig) => ({
  ...(await orig<typeof import('../data/ops/enCamino')>()),
  useEnCamino: () => ({ p1: { product_id: 'p1', en_camino: 20, vendidas: 2, libres: 18, desde: null, llega: '2027-01-05', proveedor: 'Farmacon' } }),
}))
vi.mock('../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'NABOTA 100 UI' }] }) }))
import { ComoMandar, esperaMercancia, siFaltaDePedido } from './ComoMandar'
import { mensajeComoMandar } from '../data/ops/comoMandar'
import mig from '../../../../supabase/migrations/20270415840000_como_mandar_pedido.sql?raw'

const pedido = (meta: Record<string, unknown> = {}, status = 'paid') => ({
  id: 'O1', external_ref: 'S736409', status, items: [],
  shipping_meta: { sobre_pedido: [{ product_id: 'p1', faltan: 2 }], ...meta },
}) as never
beforeEach(() => { ops.llamadas = []; ops.resultado = { ok: true, folio: 'S736409' } })
afterEach(cleanup)

describe('cuándo se pregunta', () => {
  it('solo en un pedido vivo que espera mercancía', () => {
    expect(esperaMercancia(pedido())).toBe(true)
    for (const st of ['shipped', 'delivered', 'fulfilled', 'cancelled', 'draft']) expect(esperaMercancia(pedido({}, st))).toBe(false)
  })
  it('sin nada sobre pedido no estorba, y si ya se partió tampoco', () => {
    expect(esperaMercancia({ status: 'paid', shipping_meta: {} })).toBe(false)
    expect(esperaMercancia(pedido({ parcial: { complemento: 'X' } }))).toBe(false)
  })
  it('lee lo que ya se decidió', () => {
    expect(siFaltaDePedido(pedido({ si_falta: 'parcial' }))).toBe('parcial')
    expect(siFaltaDePedido(pedido())).toBeNull()
  })
})

describe('la decisión', () => {
  it('sin decidir lo dice y avisa que Almacén lo resolverá solo', () => {
    render(<ComoMandar order={pedido()} />)
    expect(screen.getByTestId('como-mandar-estado').textContent).toMatch(/Un producto de este pedido está esperando mercancía/)
    expect(screen.getByTestId('como-mandar-estado').textContent).toMatch(/Nadie ha decidido/)
  })
  it('elegir «mandar lo que hay» lo guarda y explica que lo demás sale sin costo', async () => {
    render(<ComoMandar order={pedido()} />)
    fireEvent.change(screen.getByTestId('como-mandar-motivo'), { target: { value: 'el cliente ya lo necesita' } })
    fireEvent.click(screen.getByTestId('como-mandar-parcial'))
    await waitFor(() => expect(ops.llamadas).toEqual([['O1', 'parcial', 'el cliente ya lo necesita']]))
    expect(screen.getByTestId('como-mandar-estado').textContent).toMatch(/lo demás sale después, sin costo/)
  })
  it('lo ya decidido se ve marcado y se puede cambiar de opinión', async () => {
    render(<ComoMandar order={pedido({ si_falta: 'completo' })} />)
    expect(screen.getByTestId('como-mandar-estado').textContent).toMatch(/Se espera a tener todo/)
    fireEvent.click(screen.getByTestId('como-mandar-parcial'))
    await waitFor(() => expect(ops.llamadas.length).toBe(1))
    expect(ops.llamadas[0][1]).toBe('parcial')
  })
  it('volver a elegir lo mismo no llama al servidor', async () => {
    render(<ComoMandar order={pedido({ si_falta: 'parcial' })} />)
    fireEvent.click(screen.getByTestId('como-mandar-parcial'))
    await waitFor(() => expect(ops.llamadas).toEqual([]))
  })
  it('dice qué falta y cuándo llega, con el proveedor', () => {
    render(<ComoMandar order={pedido()} />)
    expect(screen.getByTestId('como-mandar-llegada').textContent).toMatch(/NABOTA 100 UI · faltan 2 · llega aprox\. 5 ene \(Farmacon\)/)
  })
  it('sin compra en camino lo dice en vez de callarse', () => {
    render(<ComoMandar order={pedido({ sobre_pedido: [{ product_id: 'otro', faltan: 1 }] })} />)
    expect(screen.getByTestId('como-mandar-llegada').textContent).toMatch(/no hay compra a proveedor en camino/)
  })
  it('el rechazo del servidor se muestra tal cual', async () => {
    ops.resultado = { ok: false, mensaje: 'Este pedido ya se mandó por partes: lo que falta va en su complemento.' }
    render(<ComoMandar order={pedido()} />)
    fireEvent.click(screen.getByTestId('como-mandar-completo'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/ya se mandó por partes/))
  })
  it('los errores del servidor se dicen en palabras', () => {
    expect(mensajeComoMandar('YA_SE_PARTIO: …')).toMatch(/ya se mandó por partes/)
    expect(mensajeComoMandar('NO_AUTORIZADO: …')).toMatch(/vendedora del pedido/)
    expect(mensajeComoMandar('algo raro')).toMatch(/No se pudo guardar/)
  })
})

describe('lo que el servidor cuida', () => {
  it('quién decide, pedido vivo, no uno ya partido, y Almacén se entera', () => {
    expect(mig).toMatch(/v_rol in \('admin', 'warehouse', 'packing'\) or \(v_rol = 'pos' and public\._sec_c1_pos_ve_pedido\(p_order\)\)/)
    expect(mig).toMatch(/PEDIDO_CERRADO/); expect(mig).toMatch(/YA_SE_PARTIO/); expect(mig).toMatch(/DECISION_INVALIDA/)
    expect(mig).toMatch(/_cc_notificar\('pedido_como_mandar', null, null, array\['warehouse', 'packing'\]/)
    expect(mig).toMatch(/insert into public\.order_notas/)
  })
})
