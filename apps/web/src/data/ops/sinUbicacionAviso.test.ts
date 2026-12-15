// ENTREGA SIN UBICACIÓN, VISIBLE (4 dic 2026): aviso a Almacén/Empaque/Dirección y rastro en el historial del pedido.
import { describe, it, expect } from 'vitest'
import sql from '../../../../../supabase/migrations/20270408710000_sin_ubicacion_aviso.sql?raw'

describe('entrega sin ubicación', () => {
  it('sigue exigiendo chofer dueño de la entrega y motivo', () => {
    expect(sql).toContain("if public.auth_role() <> 'driver' then raise exception 'NO_AUTORIZADO")
    expect(sql).toContain('s.driver_id = auth.uid()')
    expect(sql).toContain("if length(v_motivo) < 5 then raise exception 'MOTIVO_REQUERIDO")
  })
  it('avisa una vez por entrega a admin/warehouse/packing, abre Choferes en ruta y deja bitácora con el folio', () => {
    expect(sql).toMatch(/_cc_notificar\('entrega_sin_ubicacion', null, null, array\['admin', 'warehouse', 'packing'\],[\s\S]*'mapa_choferes', 'sin_ubicacion:' \|\| p_shipment::text\)/)
    expect(sql).toMatch(/log_audit\('Entregó sin ubicación', coalesce\(v_folio, p_shipment::text\), 'Motivo: ' \|\| v_motivo/)
    expect(sql).toMatch(/exception when others then\s+raise warning 'SIN-UBICACION/)
    expect(sql).not.toMatch(/alter table/i)
  })
})

describe('motivo en el seguimiento de la venta', () => {
  it('el servidor lo agrega al seguimiento y Ventas lo muestra junto a «recibió»', async () => {
    expect(sql).toMatch(/'sin_ubicacion', \(select e\.motivo from env join public\.entregas_sin_ubicacion e on e\.shipment_id = env\.id\)\)/)
    const { readFileSync } = await import('node:fs')
    const mis = readFileSync(new URL('../../screens/sales/MisVentas.tsx', import.meta.url), 'utf8')
    const det = readFileSync(new URL('../../screens/admin/VentasDetalle.tsx', import.meta.url), 'utf8')
    expect(mis).toContain('<VentanaVenta')   // 15 dic 2026: Mis ventas abre la ventana de la venta (la de abajo)
    expect(det).toContain('sin ubicación: «${s.sin_ubicacion}»')
  })
})
