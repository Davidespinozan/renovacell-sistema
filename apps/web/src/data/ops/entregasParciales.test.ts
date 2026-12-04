// ENTREGAS PARCIALES (4 dic 2026, Alberto: «hay producto que se manda antes y otro después»; cuando hay faltantes y en
// todos los métodos). Dueño: se factura todo desde la 1ª salida; el 2º envío no se cobra.
import { describe, it, expect } from 'vitest'
import { planSurtido, parcialPosible, piezasQueSalen, piezasQueFaltan } from './surtir'
import { cantidadQueSale, esComplemento, folioOriginal, isSurtible, parcialDe } from './seguimiento'
import type { Lot } from '../types'
import type { OrderWithItems } from '../store/ordersStore'
import migracion from '../../../../../supabase/migrations/20270408740000_entregas_parciales.sql?raw'

const lote = (id: string, product_id: string, quantity: number): Lot => ({ id, product_id, quantity, lot_code: id, expiry_date: '2030-01-01' } as Lot)
const pedido = (x: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'S100', status: 'paid', payment_status: 'paid', shipping_meta: {},
  items: [{ id: 'i1', product_id: 'A', qty: 50, unit_price: 100 }, { id: 'i2', product_id: 'B', qty: 2, unit_price: 50 }], ...x }) as unknown as OrderWithItems

describe('cuándo se puede preparar lo que hay', () => {
  it('sale algo y falta algo → se ofrece; todo o nada → no', () => {
    const p = planSurtido(pedido(), [lote('l1', 'A', 20), lote('l2', 'B', 5)])
    expect(parcialPosible(p)).toBe(true); expect(piezasQueSalen(p)).toBe(22); expect(piezasQueFaltan(p)).toBe(30)
    expect(parcialPosible(planSurtido(pedido(), [lote('l1', 'A', 60), lote('l2', 'B', 5)]))).toBe(false)   // alcanza: normal
    expect(parcialPosible(planSurtido(pedido(), []))).toBe(false)                                         // no hay nada
  })
})

describe('pedido incompleto y su complemento', () => {
  const original = pedido({ status: 'packed', shipping_meta: { parcial: { complemento: 'c1', folio: 'S100-2', faltan: [{ order_item_id: 'i1', product_id: 'A', faltan: 30 }] } } })
  const comp = pedido({ id: 'c1', external_ref: 'S100-2', total: 0, payment_status: 'paid', shipping_meta: { complemento_de: 'o1', complemento_folio: 'S100' } })
  it('en la caja va lo que sale; lo demás está en el complemento', () => {
    expect(cantidadQueSale(original, { id: 'i1', qty: 50 })).toBe(20)
    expect(cantidadQueSale(original, { id: 'i2', qty: 2 })).toBe(2)
    expect(parcialDe(original)?.folio).toBe('S100-2')
  })
  it('el complemento está liberado aunque el dinero diga $0 sin cobro', () => {
    expect(esComplemento(comp)).toBe(true); expect(folioOriginal(comp)).toBe('S100')
    expect(isSurtible(comp, { liberado: false })).toBe(true)
    expect(isSurtible(pedido(), { liberado: false })).toBe(false)
  })
})

describe('servidor', () => {
  const fn = migracion.slice(migracion.indexOf('function public.surtir_parcial'), migracion.indexOf('revoke all on function public.surtir_parcial'))
  it('solo funciones', () => { expect(migracion).not.toMatch(/alter table|create index|drop /i) })
  it('surte en parte: nada de más, algo sale y algo falta', () => {
    expect(fn).toMatch(/ASIGNACION_EXCEDE/); expect(fn).toMatch(/NADA_QUE_PREPARAR/); expect(fn).toMatch(/PEDIDO_COMPLETO/)
    expect(fn).toMatch(/values \(a\.lot_id, -a\.qty, 'surtido'/)
  })
  it('complemento: $0, pagado, mismo cliente y entrega sin flete, esperando mercancía; el original guarda qué falta', () => {
    expect(fn).toMatch(/values \(v_comp, v_ref, v_ord\.doctor_id, v_ord\.customer_id, 0, coalesce\(v_ord\.currency, 'MXN'\), 'paid', 'paid', 0, v_meta\)/)
    expect(fn).toMatch(/'flete', 0/); expect(fn).toMatch(/'sobre_pedido', v_sobre/)
    expect(fn).toMatch(/jsonb_build_object\('parcial', jsonb_build_object\('complemento', v_comp, 'folio', v_ref, 'faltan', v_faltan/)
    expect(fn).toMatch(/select v_comp, \(f ->> 'product_id'\)::uuid, \(f ->> 'faltan'\)::int, 0/)
  })
  it('no se factura, no es venta, no mueve CRM; su costo va al original; conciliación y aviso lo entienden', () => {
    expect(migracion).toMatch(/_es_complemento\(d\.order_id\) then v_falta := v_falta \|\| 'Es el envío de lo que faltaba/)
    expect(migracion).toMatch(/not \(coalesce\(o\.shipping_meta, '\{\}'::jsonb\) \? 'complemento_de'\)/)
    expect(migracion).toMatch(/join ventas v on v\.order_id = coalesce\(\(om\.shipping_meta ->> 'complemento_de'\)::uuid, m\.order_id\)/)
    expect(migracion).toMatch(/'complemento_de' then return new; end if;/)
    expect(migracion).toMatch(/Falta por enviar \(sin costo, en cuanto llegue\)/)
    expect(migracion).toMatch(/incluido en su pedido/)
    expect(migracion).toMatch(/-> 'parcial' -> 'faltan'\) f where \(f ->> 'order_item_id'\)::uuid = oi\.id\), 0\) <> coalesce\(s\.s, 0\)/)
  })
  it('regresar a preparar y cancelar el original cancelan lo que faltaba si aún no se prepara', () => {
    expect(migracion).toMatch(/perform public\._complemento_cancelar\(\(v_ord_meta -> 'parcial' ->> 'complemento'\)::uuid, 'Se regresó a preparar/)
    expect(migracion).toMatch(/perform public\._complemento_cancelar\(\(v_o\.shipping_meta -> 'parcial' ->> 'complemento'\)::uuid, 'Se canceló el pedido original/)
    expect(migracion).toMatch(/COMPLEMENTO_YA_PREPARADO/)
  })
})

import arregloCrm from '../../../../../supabase/migrations/20270408750000_crm_complemento_fix.sql?raw'
describe('URGENTE 4 dic: el trigger del CRM corre también en cobros y créditos (sin shipping_meta)', () => {
  it('no lee new.shipping_meta directo: IF anidado solo en orders y lectura por jsonb', () => {
    const cuerpo = arregloCrm.slice(arregloCrm.indexOf('create or replace function'))
    expect(cuerpo).not.toMatch(/new\.shipping_meta/)
    expect(cuerpo).toMatch(/if tg_table_name = 'orders' then\s+if coalesce\(to_jsonb\(new\) -> 'shipping_meta'/)
  })
})

import { recortarPlan } from './surtir'
describe('recortarPlan (entregar menos)', () => {
  it('recorta FEFO al número que se entrega y el resto es faltante', () => {
    const lot = (id: string) => ({ id }) as never
    const plans = [{ item: { id: 'i1', qty: 5 } as never, allocations: [{ lot: lot('a'), qty: 3 }, { lot: lot('b'), qty: 2 }], shortfall: 0 }]
    const r = recortarPlan(plans, { i1: 4 })
    expect(r[0].allocations.map((a) => a.qty)).toEqual([3, 1]); expect(r[0].shortfall).toBe(1)
    expect(recortarPlan(plans, { i1: 99 })[0].shortfall).toBe(0)
    expect(recortarPlan(plans, { i1: 0 })[0].allocations).toEqual([])
  })
})
