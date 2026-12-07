// @vitest-environment jsdom
// PAGO DE LA FACTURA COMPLETA (28 nov 2026, Claudia: «al pago se paga precio neto; si no, no van a cuadrar los bancos»).
// Una compra con factura se paga en UN pago por el total con IVA (o lo que salió del banco), con centavos.
import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const CAB = { id: 'cmp1', proveedor: 'JUAN CARLOS GALLARDO RODRIGUEZ', factura_folio: '4B2A247B', subtotal: 28448.4, total: 33000.14 }
const h = vi.hoisted(() => ({ rpc: vi.fn(), recargar: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ hasSupabase: true, supabase: {
  rpc: (fn: string, a: unknown) => h.rpc(fn, a),
  from: () => ({ select: () => ({ in: async () => ({ data: [{ id: 'cmp1', proveedor: 'JUAN CARLOS GALLARDO RODRIGUEZ', factura_folio: '4B2A247B', subtotal: '28448.40', total: '33000.14' }], error: null }) }) }),
} }))
vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'admin', user: { name: 'Claudia' } }), useRoleOpcional: () => ({ role: 'admin', screen: 'compras', capabilities: [] }) }))
vi.mock('../../data/hooks/useProducts', () => ({ useProducts: () => ({ data: [{ id: 'p1', name: 'NABOTA 200u', price: 1500, unit: null }] }) }))
vi.mock('../../data/hooks/useLots', () => ({ useLots: () => ({ data: [] }) }))
vi.mock('../../data/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [{ id: 'c1', bank_name: 'Scotiabank', clabe: '044180001234569474', account_number: null, active: true, is_default: true }], tarjetas: [] }) }))
vi.mock('../../data/hooks/useCompras', () => ({ useCompras: () => ({ data: [
  { id: 'r1', product_id: 'p1', product_name: 'NABOTA 200u', qty: 30, unit_cost: 948.28, kind: 'compra', supplier: 'JUAN CARLOS GALLARDO RODRIGUEZ', status: 'pendiente', paid: false, created_at: '2026-11-28T10:00:00Z', received_qty: 0, compra_id: 'cmp1' },
], createReplenishment: vi.fn(), reloadCompras: h.recargar }) }))
vi.mock('../../app/GuiaInventario', () => ({ GuiaInventario: () => null }))
vi.mock('../../data/store/nivelesStockStore', () => ({ useNivelesStock: () => ({}), guardarNivel: vi.fn() }))
import { Reabastecimiento } from './Reabastecimiento'
import { money2 } from '../../lib/format'

beforeEach(() => {
  cleanup(); h.recargar.mockReset(); h.rpc.mockReset()
  h.rpc.mockImplementation(async (fn: string, a: { p_monto?: number }) => fn === 'compra_registrar_pago_factura' ? { data: { monto: a.p_monto, renglones: 1 }, error: null } : { data: [], error: null })
})

describe('pago de la factura completa', () => {
  it('con centavos: costo, subtotal, IVA y total; paga el total con IVA por defecto', async () => {
    expect(money2(33000.14)).toBe('$33,000.14')
    render(<Reabastecimiento />)
    expect(screen.getByTestId('fila-compra')).toHaveTextContent('$948.28')
    const btn = await screen.findByText('Pagar factura')
    fireEvent.click(btn)
    const f = await screen.findByTestId('pago-factura')
    expect(f).toHaveTextContent('Subtotal $28,448.40')
    expect(f).toHaveTextContent('IVA $4,551.74')
    expect(f).toHaveTextContent('Total de la factura $33,000.14')
    expect((screen.getByTestId('pago-monto-factura') as HTMLInputElement).value).toBe('33000.14')
    fireEvent.click(screen.getByTestId('pago-forma-transferencia'))
    fireEvent.change(screen.getByTestId('pago-referencia'), { target: { value: 'SPEI 991' } })
    fireEvent.click(screen.getByTestId('pago-guardar'))
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith('compra_registrar_pago_factura', expect.objectContaining({ p_compra: 'cmp1', p_monto: 33000.14, p_forma: 'transferencia', p_cuenta: 'c1', p_referencia: 'SPEI 991' })))
  })
})

describe('la orden del servidor', () => {
  const sql = readFileSync(resolve(__dirname, '../../../../../supabase/migrations/20270408150000_pago_factura_proveedor.sql'), 'utf8')
  it('paga por defecto el TOTAL con IVA y reparte a centavos con el último renglón absorbiendo el redondeo', () => {
    expect(sql).toContain('v_monto := round(coalesce(p_monto, c.total, v_base), 2)')
    expect(sql).toContain('case when v_i = v_n then v_monto - v_acum else round(v_monto * r.imp / v_base, 2) end')
    expect(sql).toContain("update public.replenishments set paid = true where id = r.id")
    expect(sql).toContain("public.auth_role() not in ('admin', 'billing')")
    expect(sql).not.toMatch(/create table|alter table|create index/i)
  })
})
