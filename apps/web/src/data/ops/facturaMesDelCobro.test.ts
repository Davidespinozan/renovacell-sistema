// FACTURA EN EL MES DEL COBRO (4 dic 2026, Claudia: Elfego compró el 27 nov, pagó el 2 dic y sí factura).
import { describe, it, expect } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408790000_factura_mes_del_cobro.sql?raw'

describe('el plazo de la factura corre desde que se pagó', () => {
  it('fecha fiscal = día en que quedó pagada (último cobro vigente); sin pagar, el plazo no corre', () => {
    expect(mig).toMatch(/when o\.payment_status = 'paid'\s+then greatest\(\(o\.created_at at time zone 'America\/Mazatlan'\)::date,\s+coalesce\(\(select max\(\(e\.created_at at time zone 'America\/Mazatlan'\)::date\) from public\.payment_entries e\s+where e\.order_id = o\.id and e\.refund_id is null\)/)
    expect(mig).toMatch(/else greatest\(\(o\.created_at at time zone 'America\/Mazatlan'\)::date, public\.hoy_local\(\)\) end/)
  })
  it('lo usan la solicitud, la de partes y la global del mes', () => {
    expect(mig.match(/public\._fecha_fiscal_venta\(o\.id\)/g)?.length).toBe(4)
    expect(mig).toMatch(/FUNCTION public\.solicitar_cfdi\(/); expect(mig).toMatch(/FUNCTION public\.solicitar_cfdi_partes\(/); expect(mig).toMatch(/FUNCTION public\._fg_elegibles\(/)
    expect(mig).not.toMatch(/alter table|drop /i)
  })
})
