// LO VENDIDO NO SE OFRECE DOS VECES (28 dic 2026, nota de David: «piezas ya capturadas en venta siguen apareciendo como
// disponibles a pesar de ya estar capturadas, solo porque no se les ha dado salida de almacén»).
//
// Adentro ya se descontaba desde el 16 dic (Nuevo pedido, Caja y las dos pantallas de Existencias usan `restarApartados`);
// lo que seguía ofreciendo de más era lo que ve el cliente. Este guard fija la regla donde vive de verdad —en la base—
// para que no se revierta sin querer: la vista que lee el portal del doctor y las funciones con las que la IA habla de
// existencia tienen que descontar lo vendido que todavía no sale de almacén.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const sql = () => fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270416060000_disponible_sin_lo_vendido.sql'), 'utf8')

describe('lo que ya se vendió no está disponible', () => {
  it('hay una sola cuenta compartida: físico menos custodia menos lo apartado, nunca negativa', () => {
    const s = sql()
    expect(s).toContain('create or replace function public._libre_producto')
    expect(s).toContain('_apartado_producto(p_product)')
    expect(s).toContain('greatest(')                       // nunca promete en negativo
    expect(s).toContain('security definer')                // un doctor no ve los pedidos ajenos y aun así se le descuentan
  })

  it('la vista del portal del doctor descuenta lo vendido sin salir', () => {
    const s = sql()
    const vista = s.slice(s.indexOf('create or replace view public.product_stock'))
    expect(vista).toContain("o.status in ('pending_payment', 'paid', 'picking')")
    expect(vista).toContain('greatest(f.libre - coalesce(a.piezas, 0), 0)')
  })

  it('al doctor no se le enseña cuánto hay guardado ni cuánto se vendió, solo lo que puede pedir', () => {
    const vista = sql().slice(sql().indexOf('create or replace view public.product_stock'))
    const select = vista.slice(vista.indexOf('select f.product_id'))
    expect(select).toContain('as available')
    expect(select).not.toContain('as apartado')
    expect(select).not.toContain('as en_almacen')
  })

  it('las tres funciones con las que la IA habla de existencia usan esa cuenta', () => {
    const s = sql()
    expect(s).toContain('cc_ia_disponibilidad')
    expect(s).toContain('cc_ia_producto_estado')
    expect(s).toContain('cc_carrito_proyeccion')
    expect(s.match(/_libre_producto\(/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('no bloquea la venta: lo que no alcanza sigue cayendo en sobre pedido', () => {
    expect(sql()).toContain('sobre pedido')
    expect(sql()).toContain("'sobre_pedido'")
  })
})
