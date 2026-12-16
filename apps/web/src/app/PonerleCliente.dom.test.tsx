// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const rol = vi.hoisted(() => ({ role: 'pos' as string }))
vi.mock('../auth/RoleContext', () => ({ useRole: () => ({ role: rol.role }) }))
vi.mock('../screens/pos/SelectorCliente', () => ({ SelectorClienteVentas: () => null }))
vi.mock('../data/ops/buscarClientes', () => ({ BuscadorClientes: class { cancelar() {} } }))
vi.mock('../data/store/ordersStore', () => ({ reloadOrders: () => undefined }))
import { BotonPonerleCliente, sinCliente } from './PonerleCliente'

const base = { id: 'o1', external_ref: 'POS-1', status: 'delivered', customer_id: null, doctor_id: null, shipping_meta: { channel: 'pos' } }

describe('Ponerle cliente a una venta de mostrador (15 dic 2026)', () => {
  it('solo la venta sin cliente y no cancelada', () => {
    expect(sinCliente(base)).toBe(true)
    expect(sinCliente({ ...base, customer_id: 'c' })).toBe(false)
    expect(sinCliente({ ...base, doctor_id: 'd' })).toBe(false)
    expect(sinCliente({ ...base, shipping_meta: { customer: { id: 'c' } } })).toBe(false)
    expect(sinCliente({ ...base, status: 'cancelled' })).toBe(false)
  })
  it('Ventas y Dirección ven el botón; Almacén no', () => {
    rol.role = 'pos'; const a = render(<BotonPonerleCliente order={base} />)
    expect(screen.getByTestId('poner-cliente').textContent).toContain('Ponerle cliente'); a.unmount()
    rol.role = 'admin'; const b = render(<BotonPonerleCliente order={base} />)
    expect(screen.getByTestId('poner-cliente')).toBeTruthy(); b.unmount()
    rol.role = 'warehouse'; render(<BotonPonerleCliente order={base} />)
    expect(screen.queryByTestId('poner-cliente')).toBeNull()
  })
  it('la ventana de la venta lo trae y el servidor tiene el comando', () => {
    expect(readFileSync(resolve(__dirname, '../screens/admin/VentasDetalle.tsx'), 'utf8')).toContain('<BotonPonerleCliente order={order} />')
    const mig = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20270415200000_ponerle_cliente.sql'), 'utf8')
    expect(mig).toContain('function public.pedido_ponerle_cliente')
    expect(mig).toContain('YA_TIENE_CLIENTE')
  })
})

describe('«Ese cobro no entró» en Revisión económica (15 dic 2026)', () => {
  it('botón para Dirección y el vendedor; el servidor lo limita a cancelados y a sus pedidos', () => {
    const ui = readFileSync(resolve(__dirname, '../screens/admin/RevisionEconomica.tsx'), 'utf8')
    expect(ui).toContain('data-testid="rev-no-entro"')
    expect(ui).toContain("(role === 'admin' || role === 'pos') && <button type=\"button\" className=\"btn ghost sm\" disabled={busy} onClick={() => void noEntro()}")
    const mig = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20270415220000_cobro_no_entro.sql'), 'utf8')
    expect(mig).toContain('_venta_puede_cobrar(p_order)')
    expect(mig).toContain("o.status <> 'cancelled'")
    expect(mig).toContain('COBRO_EN_LINEA')
  })
})

describe('Devoluciones de dinero por Ventas con visto bueno de Dirección (15 dic 2026)', () => {
  it('el vendedor devuelve, entrega y anula en su pedido; Dirección acepta en Revisión económica', () => {
    const vd = readFileSync(resolve(__dirname, '../screens/admin/VentasDetalle.tsx'), 'utf8')
    expect(vd).toContain("const puedeDevolver = !soloLectura && order.status !== 'draft'")
    expect(vd).toContain("{!pagado && (role === 'admin' || esVendedor) && <PagarReembolso")
    const rev = readFileSync(resolve(__dirname, '../screens/admin/RevisionEconomica.tsx'), 'utf8')
    expect(rev).toContain('{!vendedor && <MovimientosDeVentas />}')
    const mig = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20270415230000_revision_ventas_movs.sql'), 'utf8')
    expect(mig).toContain("if coalesce(public.auth_role(), '') <> 'pos' then return; end if;")
    expect(mig.match(/perform public\._rev_ventas_anotar\(/g)?.length).toBe(5)
  })
})
