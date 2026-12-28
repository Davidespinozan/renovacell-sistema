// UN PEDIDO PAGADO QUE SE PASÓ DE SU FECHA DE SALIDA TIENE QUE GRITAR (28 dic 2026).
//
// Salió midiendo producción, no de una queja: de 26 pedidos de paquetería en el empaque, cinco traían la fecha de
// salida vencida; tres los había detenido Ventas (eso tiene explicación) y dos estaban pagados, sin nota y sin que
// nadie los parara, con 6 y 7 días de atraso. El sistema no le decía nada a nadie. Este guard fija la regla donde vive,
// en la base, para que no se pierda.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const sql = () => fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270416080000_aviso_pedidos_atrasados.sql'), 'utf8')

describe('aviso de pedidos pasados de su fecha de salida', () => {
  it('solo mira pedidos pagados que siguen sin empacarse y ya pasaron su fecha', () => {
    const s = sql()
    expect(s).toContain("o.status in ('pending_payment', 'paid', 'picking')")
    expect(s).toContain("o.payment_status = 'paid'")
    expect(s).toContain("::date < v_hoy")
  })

  it('al que nadie detuvo: Almacén, Dirección y el vendedor del pedido', () => {
    const s = sql()
    expect(s).toContain("array['warehouse', 'admin']")
    expect(s).toContain('pedido_atrasado_vendedor')
    expect(s).toContain('seller_profile_id')
  })

  it('al detenido por Ventas no se le grita a Almacén: ahí no hay nada que hacer, y se espera 3 días', () => {
    const s = sql()
    const rama = s.slice(s.indexOf('elsif v_dias >= 3'), s.indexOf('exception when others'))
    expect(rama).toContain('nota_olvidada')
    expect(rama).not.toContain('warehouse')
  })

  it('un aviso por pedido y por día, y un pedido raro no detiene a los demás', () => {
    const s = sql()
    expect(s).toContain("'pedido_atrasado:' || r.id::text || ':' || v_hoy::text")
    expect(s).toContain("'nota_olvidada:' || r.id::text || ':' || v_hoy::text")
    expect(s).toContain('raise warning')
  })

  it('no cambia estados: solo avisa, colgado de las alertas que ya corrían', () => {
    const s = sql()
    expect(s).not.toMatch(/update\s+public\.orders/)
    expect(s).toContain('correr_alertas_diarias')
  })
})
