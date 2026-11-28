// @vitest-environment jsdom
// Jefe de ventas · Metas y comisiones con los datos del servidor (comisiones_equipo): mismo cálculo, solo lectura
// (sin editar metas ni tasas); y el módulo se suma al menú con la capacidad 'jefe_ventas'.
import React from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react'
import { Comisiones } from './Comisiones'
import { capabilityModules, CAPABILITIES } from '../../app/roles'
import type { DatosComisiones } from '../../data/ops/comisionesEquipo'
import { esteMes } from '../../data/periodo'

beforeEach(cleanup)

const hoy = esteMes().desde! + 'T18:00:00Z'
const DATOS: DatosComisiones = {
  vendedores: [{ id: 'r1', email: 'roberto@x', name: 'Roberto Ibarra' }, { id: 'a1', email: 'alejandra@x', name: 'Alejandra Carazarez' }],
  pedidos: [
    { id: 'o1', status: 'delivered', payment_status: 'paid', created_at: hoy, total: 10000, shipping_meta: { seller_profile_id: 'r1' }, items: [{ product_id: 'p1', qty: 2, unit_price: 5000, linea: 'prof' }] },
    { id: 'o2', status: 'delivered', payment_status: 'paid', created_at: hoy, total: 2000, shipping_meta: { seller_profile_id: 'a1' }, items: [{ product_id: 'p2', qty: 1, unit_price: 2000, linea: 'cosm' }] },
  ] as never,
  asientos: [{ order_id: 'o1', direction: 'in', amount: 10000, value_date: esteMes().desde! }],
  metas: [{ seller: '__default__', target: 50000, commission_rate: 0.05 }, { seller: 'roberto@x', target: 20000, commission_rate: 0.02 }, { seller: 'alejandra@x', target: 0, commission_rate: 0.015 }, { seller: '__jefe__:roberto@x', target: 0, commission_rate: 0.005 }],
  puede_editar: false,
}

describe('Metas y comisiones · jefe de ventas', () => {
  it('muestra a todo el equipo con lo vendido, lo cobrado, la meta y la comisión, sin poder editar', async () => {
    render(<Comisiones leer={async () => ({ ok: true as const, data: DATOS })} />)
    await waitFor(() => expect(screen.getByTestId('comisiones-solo-lectura')).toBeInTheDocument())
    expect(screen.getAllByText('Roberto Ibarra').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Alejandra Carazarez/).length).toBeGreaterThan(0)
    expect(screen.getByText(/^\$20,000(\.00)?$/)).toBeInTheDocument()            // meta de Roberto, como texto
    expect(screen.queryByDisplayValue('20000')).toBeNull()                // no hay campo para editarla
    expect(screen.queryByTestId('comision-tasa')).toBeNull()                // el jefe no edita tasas
    // Roberto: 2 % de 10,000 = 200 + 0.5 % de lo de Alejandra (2,000) = 10 → 210
    expect(screen.getByTestId('comision-fila-roberto@x')).toHaveTextContent('$210.00')
    expect(screen.getByTestId('comision-fila-alejandra@x')).toHaveTextContent('$30.00')   // 1.5 % de 2,000
    fireEvent.click(within(screen.getByTestId('comision-fila-alejandra@x')).getByTestId('comision-abrir'))
    expect(screen.getAllByTestId('comision-venta')).toHaveLength(1)
  })
  it('si el servidor lo niega, lo dice', async () => {
    render(<Comisiones leer={async () => ({ ok: false as const, error: 'Metas y comisiones son de Dirección y del jefe de ventas.' })} />)
    await waitFor(() => expect(screen.getByTestId('comisiones-error')).toHaveTextContent('jefe de ventas'))
  })
  it('la capacidad "Jefe de ventas" suma el módulo al menú del vendedor', () => {
    expect(CAPABILITIES.find((c) => c.key === 'jefe_ventas')?.label).toBe('Jefe de ventas')
    expect(capabilityModules(['jefe_ventas']).map((m) => m.key)).toEqual(['av_comisiones', 'ventas_equipo'])
  })
})
