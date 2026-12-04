// @vitest-environment jsdom
// REGRESAR A PREPARAR (4 dic 2026, Alberto: «si le doy empacar a un pedido, no lo puedo regresar; dame un botón para
// regresar por si me equivoco»).
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
vi.mock('../../data/store/lotsStore', () => ({ reloadInventory: vi.fn() }))
vi.mock('../../data/store/shipmentsStore', () => ({ reloadShipments: vi.fn() }))
import { BotonRegresarAPreparar } from './RegresarAPreparar'
import { regresableAPreparar, regresarAPreparar } from '../../data/ops/regresarAPreparar'
import { reloadOrders } from '../../data/store/ordersStore'
import { reloadInventory } from '../../data/store/lotsStore'
import colaSrc from './Cola.tsx?raw'
import migracion from '../../../../../supabase/migrations/20270408720000_regresar_a_preparar.sql?raw'
import arreglo from '../../../../../supabase/migrations/20270408730000_regresar_a_preparar_op.sql?raw'

beforeEach(cleanup)
const env = (x: Record<string, unknown>) => ({ order_id: 'o1', status: 'por_despachar', tracking_number: null, dispatched_at: null, ...x }) as never

describe('cuándo se ofrece', () => {
  it('solo preparado, sin guía y sin haber salido; una asignación a chofer pendiente no lo impide', () => {
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [])).toBe(true)
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [env({ driver_id: 'd1' })])).toBe(true)
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [env({ status: 'cancelado', tracking_number: 'X1' })])).toBe(true)
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [env({ tracking_number: '1234567890' })])).toBe(false)
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [env({ dispatched_at: '2026-12-04T18:00:00Z' })])).toBe(false)
    expect(regresableAPreparar({ id: 'o1', status: 'packed' }, [env({ status: 'in_transit' })])).toBe(false)
    for (const st of ['paid', 'pending_payment', 'shipped', 'delivered', 'cancelled']) expect(regresableAPreparar({ id: 'o1', status: st }, [])).toBe(false)
  })
  it('está en «Por enviar» junto a la remisión, y no con una cancelación pendiente', () => {
    expect(colaSrc).toMatch(/\{!sol && regresableAPreparar\(o, shipments\) && <BotonRegresarAPreparar orderId=\{o\.id\}/)
  })
})

describe('regresar', () => {
  it('pide motivo, llama al servidor y recarga pedidos e inventario', async () => {
    const regresar = vi.fn(async () => ({ ok: true as const, data: { folio: 'S100', status: 'paid', piezas: 3 } }))
    render(<BotonRegresarAPreparar orderId="o1" folio="S100" regresar={regresar} />)
    fireEvent.click(screen.getByTestId('btn-regresar-preparar'))
    expect(screen.getByTestId('regresar-preparar-guardar')).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByTestId('regresar-preparar-motivo'), { target: { value: 'tomé el lote equivocado' } })
    fireEvent.click(screen.getByTestId('regresar-preparar-guardar'))
    await waitFor(() => expect(regresar).toHaveBeenCalledWith('o1', 'tomé el lote equivocado'))
    await waitFor(() => expect(screen.queryByTestId('regresar-preparar')).toBeNull())
    expect(reloadOrders).toHaveBeenCalled(); expect(reloadInventory).toHaveBeenCalled()
  })
  it('si el servidor lo rechaza, lo dice y no cierra', async () => {
    const regresar = vi.fn(async () => ({ ok: false as const, error: 'El pedido ya tiene guía de paquetería; primero hay que anularla.' }))
    render(<BotonRegresarAPreparar orderId="o1" folio="S100" regresar={regresar} />)
    fireEvent.click(screen.getByTestId('btn-regresar-preparar'))
    fireEvent.change(screen.getByTestId('regresar-preparar-motivo'), { target: { value: 'me equivoqué' } })
    fireEvent.click(screen.getByTestId('regresar-preparar-guardar'))
    expect((await screen.findByTestId('regresar-preparar-error')).textContent).toMatch(/anularla/)
  })
  it('traduce los códigos del servidor', async () => {
    const r = await regresarAPreparar('o1', 'me equivoqué', async () => ({ data: null, error: { message: 'GUIA_ACTIVA: x' } }))
    expect(r).toEqual({ ok: false, error: 'El pedido ya tiene guía de paquetería; primero hay que anularla.' })
    const ok = await regresarAPreparar('o1', ' lote mal ', async (fn, args) => { expect(fn).toBe('regresar_a_preparar'); expect(args).toEqual({ p_order: 'o1', p_motivo: 'lote mal' }); return { data: { folio: 'S1', status: 'pending_payment', piezas: 2 }, error: null } })
    expect(ok).toEqual({ ok: true, data: { folio: 'S1', status: 'pending_payment', piezas: 2 } })
    expect(await regresarAPreparar('o1', 'x', async () => ({ data: null, error: null }))).toEqual({ ok: false, error: 'Escribe por qué lo regresas.' })
  })
})

describe('servidor', () => {
  const fn = arreglo.slice(arreglo.indexOf('function public.regresar_a_preparar'), arreglo.indexOf('revoke all on function public.regresar_a_preparar'))
  it('arreglo: cada movimiento lleva su operación registrada (op_id NOT NULL); solo funciones', () => {
    expect(arreglo).not.toMatch(/alter table|create index|drop /i)
    expect(fn).toMatch(/v_op uuid := gen_random_uuid\(\)/)
    expect(fn).toMatch(/created_by, op_id, order_id, order_item_id\)\s+values \(r\.lot_id, r\.neto, 'ajuste', v_ref, v_uid, v_op, p_order, r\.order_item_id\)/)
    expect(fn).toMatch(/perform public\._w1_op_finish\(v_op, 'ajuste'/)
    expect(arreglo).toMatch(/grant execute on function public\.regresar_a_preparar\(uuid, text\) to authenticated/)
  })
  it('solo funciones; Almacén/Dirección; solo empacado; bloquea con guía o si ya salió', () => {
    expect(migracion).not.toMatch(/alter table|create index|drop /i)
    expect(fn).toMatch(/array\['admin','warehouse','packing'\]/)
    expect(fn).toMatch(/if v_ord\.status <> 'packed' then/)
    expect(fn).toMatch(/GUIA_ACTIVA/); expect(fn).toMatch(/YA_SALIO/)
  })
  it('devuelve al lote lo neto con un ajuste ligado al renglón y regresa el pedido a pagado / por cobrar', () => {
    expect(fn).toMatch(/update public\.lots set quantity = quantity \+ r\.neto/)
    expect(fn).toMatch(/values \(r\.lot_id, r\.neto, 'ajuste', v_ref, v_uid, v_op, p_order, r\.order_item_id\)/)
    expect(fn).toMatch(/case when v_ord\.payment_status = 'paid' then 'paid' else 'pending_payment' end/)
    expect(fn).toMatch(/update public\.order_items set lot_id = null where order_id = p_order/)
    expect(fn).toMatch(/Pedido %s surtido · por empacar/)
  })
  it('cancelar, devolución, conciliación y utilidad cuentan la salida NETA de regresos', () => {
    const neto = "(m.reason in ('surtido','venta') or (m.reason = 'ajuste' and m.order_item_id is not null))"
    for (const f of ['FUNCTION public.cancelar_pedido', 'FUNCTION public.recibir_devolucion', 'FUNCTION public.conciliar_inventario']) {
      const i = migracion.indexOf(f); expect(i, f).toBeGreaterThan(0)
      expect(migracion.slice(i, i + 9000).includes(neto), f).toBe(true)
    }
    expect(migracion).toMatch(/or \(m\.reason = 'ajuste' and m\.order_item_id is not null\)\s+-- REGRESO A PREPARAR: deshace la salida/)
  })
})
