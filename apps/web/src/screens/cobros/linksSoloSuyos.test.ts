// LIGAS DE PAGO · cada vendedora ve solo lo suyo (4 dic 2026: a Alejandra le salía la liga de Elfego, cliente de Antonio).
import { describe, it, expect } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408770000_links_pago_solo_suyos.sql?raw'
import pantalla from './LinksPago.tsx?raw'

describe('ligas de pago solo de sus clientes', () => {
  it('servidor: la vendedora (pos) ve las de su cartera o sus ventas; Dirección y Facturación todas', () => {
    expect(mig).not.toMatch(/alter table|create index|drop /i)
    expect(mig).toMatch(/public\.auth_role\(\) <> 'pos' or public\._lp_vendedor\(l\.order_id\) = auth\.uid\(\)\s+or \(o\.shipping_meta ->> 'seller_profile_id'\) = auth\.uid\(\)::text/)
  })
  it('pantalla: «por cobrar» de la vendedora solo con sus ventas o ligas de su cartera', () => {
    expect(pantalla).toMatch(/rol\?\.role !== 'pos'/)
    expect(pantalla).toMatch(/&& \(o\.total \?\? 0\) > 0 && esMio\(o\)\)/)
  })
})
