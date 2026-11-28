// @vitest-environment jsdom
// HORARIOS CON DETALLE (28 nov 2026, dueño: «igual que Guías»): cliente arriba, folio, productos, total y vendedora; el
// paso con las palabras de todo el sistema; y si no está pagado, el aviso de que no llega a «Preparar».
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('../../auth/RoleContext', () => ({ useRole: () => ({ role: 'warehouse' }) }))
vi.mock('../../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: [
  { id: 'o1', items: [{}, {}], shipping_meta: { seller: 'ALEJANDRA CÁZAREZ' } },
  { id: 'o2', items: [{}], shipping_meta: {} },
] }) }))
vi.mock('../../data/hooks/useMoney', () => ({ useOrderMoney: () => ({ byOrder: { o1: { liberado: false }, o2: { liberado: true } } }) }))
import { AgendaEntregas } from './AgendaEntregas'
beforeEach(cleanup)

const hoy = '2026-11-28'
const ped = (x: Record<string, unknown>) => ({ order_id: 'o1', folio: 'S676175', estado_pedido: 'pending_payment', pagado: false, cliente: 'DEISY KARINA SANCHEZ MENDOZA', telefono: '6671914587',
  direccion: { line1: 'EUCALIPTO 1701', colonia: 'LA CAMPIÑA', cp: '80060', city: 'CULIACAN' }, flete: 0, total: 6500, envio_estado: null, chofer: null, reservado_at: '', ...x })
const agenda = { desde: hoy, hasta: hoy, hoy, zona: 'America/Mazatlan', cupo: 1, dias: [{ fecha: hoy, dia_semana: 6, hoy: true, entregas: 2, slots: [
  { inicio: '13:00', fin: '13:30', cupo: 1, pedidos: [ped({})] },
  { inicio: '15:30', fin: '16:00', cupo: 1, pedidos: [ped({ order_id: 'o2', folio: 'S817969', estado_pedido: 'paid', pagado: true, cliente: 'JUAN DE DIOS MORGAN SANCHEZ', total: 4800 })] },
] }] }

describe('<AgendaEntregas> con detalle', () => {
  it('sin pagar: dice que no llega a Preparar y a quién avisar; pagado: en almacén y sin chofer', async () => {
    render(<AgendaEntregas cargar={async () => ({ ok: true, data: agenda }) as never} sinTitulo />)
    const sinPago = await screen.findByTestId('agenda-sin-pago-o1')
    expect(sinPago).toHaveTextContent('no aparece en «Preparar»')
    expect(sinPago).toHaveTextContent('Avísale a Alejandra Cázarez')
    const fila = screen.getByTestId('agenda-pedido-o1')
    expect(fila).toHaveTextContent('Deisy Karina Sanchez Mendoza')
    expect(fila).toHaveTextContent(/S676175 · 2 productos · \$6,500 · vendió Alejandra Cázarez/)
    expect(fila).toHaveTextContent(/Eucalipto 1701, La Campiña, C\.P\. 80060, Culiacan/)
    expect(screen.getByTestId('agenda-paso-o1')).toHaveTextContent('Por confirmar')
    expect(screen.queryByTestId('agenda-sin-pago-o2')).toBeNull()
    expect(screen.getByTestId('agenda-pedido-o2')).toHaveTextContent('Sin chofer asignado')
  })
})
