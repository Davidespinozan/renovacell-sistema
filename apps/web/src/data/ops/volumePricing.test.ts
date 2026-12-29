import { describe, it, expect } from 'vitest'
import { volumeTiers, bestVolumeRule, effectiveUnitPrice, tierDiscountPct, volumeSavings, volumePromoLabel, nivelVolumen, etiquetaNivel, cantidadesVolumen, type VolumeRule } from './volumePricing'

const rules: VolumeRule[] = [
  { product_id: 'X', min_quantity: 5, price: 4370, active: true },
  { product_id: 'X', min_quantity: 10, price: 4100, active: true },
  { product_id: 'X', min_quantity: 20, price: 3900, active: false }, // inactiva
  { product_id: 'Y', min_quantity: 5, price: 900, active: true },
]

describe('volumePricing — previsualización (espeja precio_de LEAST)', () => {
  it('bestVolumeRule elige el tier correcto por cantidad', () => {
    expect(bestVolumeRule(rules, 'X', 1)).toBeNull()
    expect(bestVolumeRule(rules, 'X', 4)).toBeNull()
    expect(bestVolumeRule(rules, 'X', 5)?.min_quantity).toBe(5)
    expect(bestVolumeRule(rules, 'X', 9)?.min_quantity).toBe(5)
    expect(bestVolumeRule(rules, 'X', 10)?.min_quantity).toBe(10)
    expect(bestVolumeRule(rules, 'X', 25)?.min_quantity).toBe(10) // 20 está inactiva
  })
  it('SKUs distintos NO acumulan (Y no usa reglas de X)', () => {
    expect(bestVolumeRule(rules, 'Y', 5)?.price).toBe(900)
    expect(bestVolumeRule(rules, 'Y', 4)).toBeNull()
  })
  it('effectiveUnitPrice = LEAST(base, volumen)', () => {
    expect(effectiveUnitPrice(4600, rules, 'X', 1)).toBe(4600)   // sin tier → base
    expect(effectiveUnitPrice(4600, rules, 'X', 5)).toBe(4370)   // tier 5
    expect(effectiveUnitPrice(4600, rules, 'X', 10)).toBe(4100)  // tier 10
    expect(effectiveUnitPrice(4000, rules, 'X', 10)).toBe(4000)  // base ya menor → LEAST base
  })
  it('ignora tiers inactivos', () => {
    expect(effectiveUnitPrice(4600, rules, 'X', 20)).toBe(4100)  // 20 inactiva → usa 10
  })
  it('tierDiscountPct calcula el % correcto', () => {
    expect(tierDiscountPct(4600, 4370)).toBe(5)
    expect(tierDiscountPct(4600, 4600)).toBeNull()
    expect(tierDiscountPct(null, 100)).toBeNull()
  })
  it('volumeSavings = ahorro total por cantidad', () => {
    expect(volumeSavings(1000, [{ product_id: 'Z', min_quantity: 10, price: 900, active: true }], 'Z', 10)).toBe(1000)
    expect(volumeSavings(1000, [], 'Z', 10)).toBe(0)
  })
  it('volumeTiers ordena ascendente y solo activos', () => {
    expect(volumeTiers(rules, 'X').map((t) => t.min_quantity)).toEqual([5, 10])
  })
  it('volumePromoLabel arma la etiqueta del primer tier', () => {
    expect(volumePromoLabel(4600, rules, 'X')).toBe('Medio mayoreo desde 5 pzas · Mayoreo desde 10 $4,100')
    expect(volumePromoLabel(1000, rules, 'Y')).toBe('10% menos desde 5 pzas')
    expect(volumePromoLabel(1000, [], 'X')).toBeNull()
  })
})

describe('mayoreo y medio mayoreo (hoja oct 2026)', () => {
  const r: VolumeRule[] = [
    { product_id: 'N', min_quantity: 10, price: 1170, active: true },   // medio mayoreo
    { product_id: 'N', min_quantity: 50, price: 800, active: true },    // mayoreo
  ]
  it('nombra los niveles y dice cuánto falta para el siguiente', () => {
    expect(nivelVolumen(1300, r, 'N', 3)).toEqual({ actual: null, siguiente: { nombre: 'Medio mayoreo', faltan: 7, precio: 1170 } })
    expect(nivelVolumen(1300, r, 'N', 12).actual).toEqual({ nombre: 'Medio mayoreo', precio: 1170 })
    expect(nivelVolumen(1300, r, 'N', 50)).toEqual({ actual: { nombre: 'Mayoreo', precio: 800 }, siguiente: null })
    expect(effectiveUnitPrice(1300, r, 'N', 50)).toBe(800)
  })
  it('etiquetas: lejos del siguiente nivel no estorba; cerca, empuja', () => {
    expect(etiquetaNivel(1300, r, 'N', 1)).toBeNull()
    expect(etiquetaNivel(1300, r, 'N', 8)).toBe('Faltan 2 para medio mayoreo ($1,170 c/u)')
    expect(etiquetaNivel(1300, r, 'N', 12)).toBe('Precio de medio mayoreo')
    expect(etiquetaNivel(1300, r, 'N', 30)).toBe('Precio de medio mayoreo')
    expect(etiquetaNivel(1300, r, 'N', 40)).toBe('Faltan 10 para mayoreo ($800 c/u)')
    expect(etiquetaNivel(1300, r, 'N', 60)).toBe('Precio de mayoreo')
  })
  it('el catálogo anuncia los dos niveles', () => {
    expect(volumePromoLabel(1300, r, 'N')).toBe('Medio mayoreo desde 10 pzas · Mayoreo desde 50 $800')
  })
})

describe('reglas del pedido (espejo de _qty_volumen)', () => {
  const r: VolumeRule[] = [
    { product_id: 'A', min_quantity: 10, price: 1170, active: true, nivel: 'medio' }, { product_id: 'A', min_quantity: 50, price: 800, active: true, nivel: 'mayoreo' },
    { product_id: 'B', min_quantity: 10, price: 720, active: true, nivel: 'medio' }, { product_id: 'B', min_quantity: 50, price: 400, active: true, nivel: 'mayoreo' },
    { product_id: 'C', min_quantity: 5, price: 4370, active: true, nivel: 'medio' }, { product_id: 'C', min_quantity: 10, price: 3900, active: true, nivel: 'mayoreo' },
    { product_id: 'F', min_quantity: 20, price: 1200, active: true, nivel: 'mayoreo' },
  ]
  const precio = (lines: Array<{ product_id: string; qty: number }>, pid: string, base: number) => {
    const vq = cantidadesVolumen(lines, r); return effectiveUnitPrice(base, r, pid, lines.find((l) => l.product_id === pid)!.qty, vq[pid])
  }
  it('5 + 5 de medio en 10: los dos a medio mayoreo; 5 + 4 no', () => {
    expect(precio([{ product_id: 'A', qty: 5 }, { product_id: 'B', qty: 5 }], 'B', 800)).toBe(720)
    expect(precio([{ product_id: 'A', qty: 5 }, { product_id: 'B', qty: 4 }], 'B', 800)).toBe(800)
    expect(precio([{ product_id: 'A', qty: 5 }, { product_id: 'C', qty: 5 }], 'A', 1300)).toBe(1170)   // REGLA 3b: el de 5 también suma (5 + 5 = 10)
    expect(precio([{ product_id: 'A', qty: 4 }, { product_id: 'C', qty: 5 }], 'A', 1300)).toBe(1300)   // 9 no alcanza
    // REGLA 3 (2 dic 2026): si los de 10 ya juntaron 10, el de 5 (Stoplip) baja a su medio aunque lleve 1; los de 5 no suman para llegar
    expect(precio([{ product_id: 'A', qty: 8 }, { product_id: 'B', qty: 10 }, { product_id: 'C', qty: 2 }], 'C', 4600)).toBe(4370)
    expect(precio([{ product_id: 'A', qty: 3 }, { product_id: 'B', qty: 5 }, { product_id: 'C', qty: 2 }], 'C', 4600)).toBe(4370)   // 3 + 5 + 2 = 10: todos a medio
    expect(precio([{ product_id: 'A', qty: 3 }, { product_id: 'B', qty: 5 }, { product_id: 'C', qty: 2 }], 'A', 1300)).toBe(1170)
    expect(precio([{ product_id: 'A', qty: 3 }, { product_id: 'B', qty: 5 }, { product_id: 'C', qty: 1 }], 'C', 4600)).toBe(4600)   // 9 no alcanza
    expect(precio([{ product_id: 'A', qty: 25 }, { product_id: 'B', qty: 24 }], 'A', 1300)).toBe(1170)  // 49 cajas: juntar solo da medio
    expect(precio([{ product_id: 'A', qty: 25 }, { product_id: 'B', qty: 25 }], 'A', 1300)).toBe(800)   // MAYOREO-50 · 50 cajas: todo a mayoreo
  })
  it('uno en mayoreo: todo el pedido a su mayoreo', () => {
    const L = [{ product_id: 'A', qty: 50 }, { product_id: 'B', qty: 1 }, { product_id: 'C', qty: 1 }]
    expect(precio(L, 'B', 800)).toBe(400); expect(precio(L, 'C', 4600)).toBe(3900)
    expect(precio([{ product_id: 'F', qty: 20 }, { product_id: 'A', qty: 1 }], 'A', 1300)).toBe(800)
  })
  it('la etiqueta dice por qué', () => {
    const L = [{ product_id: 'A', qty: 50 }, { product_id: 'B', qty: 1 }]
    expect(etiquetaNivel(800, r, 'B', 1, cantidadesVolumen(L, r).B)).toBe('Mayoreo por tu pedido')
    const J = [{ product_id: 'A', qty: 5 }, { product_id: 'B', qty: 5 }]
    expect(etiquetaNivel(800, r, 'B', 5, cantidadesVolumen(J, r).B)).toBe('Medio mayoreo juntando piezas')
  })
})

// MAYOREO-50 (24 nov 2026) · 50 cajas del pedido (juntando productos) → todo a mayoreo; agujas y metabólicos no cuentan.
import { cantidadesVolumen as cv50, cajasParaMayoreo, oportunidadesVolumen as op50 } from './volumePricing'
describe('MAYOREO-50 · 50 cajas del pedido', () => {
  const R = (product_id: string, medio: number, pm: number, may: number, pM: number) => [
    { product_id, min_quantity: medio, price: pm, active: true, nivel: 'medio' as const },
    { product_id, min_quantity: may, price: pM, active: true, nivel: 'mayoreo' as const }]
  const rules = [...R('nab', 10, 1170, 50, 800), ...R('xel', 10, 1800, 20, 1500), ...R('h24', 10, 45, 50, 30), ...R('ult', 10, 6750, 20, 4500),
    { product_id: 'mou', min_quantity: 5, price: 6745, active: true, nivel: 'medio' as const }]
  const info = { h24: { junta_mayoreo: false }, mou: { junta_mayoreo: false }, ult: { unit: 'Media caja/10 viales' } }
  it('40 NABOTA + 10 Xelaju = 50 cajas → los dos a mayoreo (el caso de Ventas)', () => {
    expect(cv50([{ product_id: 'nab', qty: 40 }, { product_id: 'xel', qty: 10 }], rules, info)).toEqual({ nab: 50, xel: 20 })
  })
  it('regla 3 · el medio del pedido arrastra a los de 5, pero no a los metabólicos (Mounjaro)', () => {
    expect(cv50([{ product_id: 'nab', qty: 10 }, { product_id: 'mou', qty: 1 }], rules, info)).toEqual({ nab: 10, mou: 1 })
  })
  it('49 cajas no alcanza', () => {
    expect(cv50([{ product_id: 'nab', qty: 30 }, { product_id: 'xel', qty: 19 }], rules, info)).toEqual({ nab: 30, xel: 19 })
  })
  it('agujas y metabólicos no suman ni bajan por el pedido; una aguja en su mayoreo no arrastra a los demás', () => {
    expect(cv50([{ product_id: 'mou', qty: 45 }, { product_id: 'nab', qty: 5 }], rules, info)).toEqual({ mou: 45, nab: 5 })
    expect(cv50([{ product_id: 'h24', qty: 50 }, { product_id: 'nab', qty: 10 }], rules, info)).toEqual({ h24: 50, nab: 10 })
    expect(cv50([{ product_id: 'nab', qty: 50 }, { product_id: 'mou', qty: 2 }], rules, info)).toEqual({ nab: 50, mou: 2 })
  })
  it('los cartuchos (H24) no juntan para el medio en 10 ni bajan a medio por el pedido (3 dic 2026)', () => {
    expect(cv50([{ product_id: 'h24', qty: 5 }, { product_id: 'nab', qty: 5 }], rules, info)).toEqual({ h24: 5, nab: 5 })
    expect(cv50([{ product_id: 'h24', qty: 2 }, { product_id: 'nab', qty: 10 }], rules, info)).toEqual({ h24: 2, nab: 10 })
    expect(cv50([{ product_id: 'h24', qty: 10 }, { product_id: 'nab', qty: 1 }], rules, info)).toEqual({ h24: 10, nab: 1 })
  })
  it('pedido real (3 dic 2026): 3 H24 + 3 H36 + 3 HR + 1 Xelaju no llega al medio en 10', () => {
    const r = [...rules, ...R('h36', 10, 45, 50, 30), ...R('hr', 10, 45, 50, 30)]
    const i = { ...info, h36: { junta_mayoreo: false }, hr: { junta_mayoreo: false } }
    expect(cv50([{ product_id: 'h24', qty: 3 }, { product_id: 'h36', qty: 3 }, { product_id: 'hr', qty: 3 }, { product_id: 'xel', qty: 1 }], r, i))
      .toEqual({ h24: 3, h36: 3, hr: 3, xel: 1 })
  })
  it('media caja cuenta 1/2: 18 medias (9 cajas) + 41 = 50', () => {
    expect(cajasParaMayoreo([{ product_id: 'ult', qty: 18 }, { product_id: 'nab', qty: 41 }, { product_id: 'h24', qty: 100 }], info)).toBe(50)
    expect(cv50([{ product_id: 'ult', qty: 18 }, { product_id: 'nab', qty: 41 }], rules, info)).toEqual({ ult: 20, nab: 50 })
  })
  it('la sugerencia de ahorro ve que con 1 pieza más se llega a 50 cajas', () => {
    const ops = op50([{ product_id: 'nab', qty: 39, base: 1300 }, { product_id: 'xel', qty: 10, base: 2000 }], rules, info)
    expect(ops.find((o) => o.product_id === 'nab')?.faltan).toBe(1)
  })
})

// Confirmado por Roberto (3 dic 2026): con 50 cajas en el pedido TODO va a mayoreo, también el Stoplip aunque lleve 1.
describe('MAYOREO-50 · 50 toxinas + 1 Stoplip', () => {
  const rules: VolumeRule[] = [
    { product_id: 'tox', min_quantity: 5, price: 3990, active: true, nivel: 'medio' }, { product_id: 'tox', min_quantity: 10, price: 3500, active: true, nivel: 'mayoreo' },
    { product_id: 'stp', min_quantity: 5, price: 1530, active: true, nivel: 'medio' }, { product_id: 'stp', min_quantity: 10, price: 1300, active: true, nivel: 'mayoreo' },
  ]
  it('el Stoplip baja a su mayoreo ($1,300) y la toxina al suyo', () => {
    const q = cv50([{ product_id: 'tox', qty: 50 }, { product_id: 'stp', qty: 1 }], rules, {})
    expect(effectiveUnitPrice(1700, rules, 'stp', q.stp)).toBe(1300)
    expect(effectiveUnitPrice(4200, rules, 'tox', q.tox)).toBe(3500)
  })
  it('49 + 1 Stoplip = 50 cajas también cuenta (el Stoplip suma)', () => {
    const q = cv50([{ product_id: 'tox', qty: 9 }, { product_id: 'stp', qty: 1 }, { product_id: 'x', qty: 40 }], rules, {})
    expect(effectiveUnitPrice(1700, rules, 'stp', q.stp)).toBe(1300)
  })
})

// TOXINAS A 20 (28 dic 2026, Roberto, C-1207): Botox 100 + Dysport (500/300) juntan 20 → mayoreo; con menos, medio.
import { cantidadesVolumen as cv20, type VolumeRule as VR20 } from './volumePricing'
describe('TOXINAS A 20 · Botox y Dysport juntan para mayoreo', () => {
  const r = (product_id: string, nivel: 'medio' | 'mayoreo', min_quantity: number, price: number) => ({ product_id, nivel, min_quantity, price, active: true, promo: false, junta: true }) as unknown as VR20
  const rules = [r('b', 'medio', 5, 3990), r('b', 'mayoreo', 20, 3500), r('d', 'medio', 5, 5605), r('d', 'mayoreo', 20, 5300), r('x', 'medio', 5, 3100), r('x', 'mayoreo', 10, 3000)]
  const info = { b: { sku: 'TOX-001', unit: 'pieza' }, d: { sku: 'TOX-003', unit: 'pieza' }, x: { sku: 'TOX-009', unit: 'pieza' } } as never
  it('15 Botox + 5 Dysport = 20: los dos a mayoreo', () => {
    expect(cv20([{ product_id: 'b', qty: 15 }, { product_id: 'd', qty: 5 }], rules, info)).toEqual({ b: 20, d: 20 })
  })
  it('10 Botox + 5 Dysport = 15: se quedan en su cantidad (medio)', () => {
    expect(cv20([{ product_id: 'b', qty: 10 }, { product_id: 'd', qty: 5 }], rules, info)).toMatchObject({ b: 10, d: 5 })
  })
  it('otra toxina (Xeomeen) no suma para las 20', () => {
    expect(cv20([{ product_id: 'b', qty: 9 }, { product_id: 'x', qty: 9 }], rules, info).b).toBe(9)
  })
})
