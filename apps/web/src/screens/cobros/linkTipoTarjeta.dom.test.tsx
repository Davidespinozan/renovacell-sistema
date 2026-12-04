// @vitest-environment jsdom
// LIGA CON CRÉDITO O DÉBITO (4 dic 2026, Claudia: «cuando se hace el pedido y se indica pagar con liga (link de pago), que
// indique tarjeta de crédito o débito»). Pantalla del pedido, confirmación del pago de la liga y servidor.
import React, { useState } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import mig from '../../../../../supabase/migrations/20270408810000_link_tipo_tarjeta.sql?raw'
import { FormaDePago } from '../../app/FormaDePago'
import { faltaEnCobro, type CobroElegido } from '../../data/ops/cobro'
import type { ClienteLinksPago, LinkPago } from '../../data/ops/linksPago'

vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: 'admin', user: { email: 'direccion@x.mx' } }) }))
import { LinksPago } from './LinksPago'

beforeEach(cleanup)

function Pedido() {
  const [v, setV] = useState<CobroElegido | null>(null)
  return <><FormaDePago total={4600} modo="pedido" tipoEntrega="foraneo" value={v} onChange={setV} /><output data-testid="valor">{JSON.stringify(v)}</output><output data-testid="falta">{faltaEnCobro(v, 4600, 'pedido', 'foraneo')}</output></>
}
const valor = () => JSON.parse(screen.getByTestId('valor').textContent || 'null')

describe('al levantar el pedido con «Link de pago»', () => {
  it('pregunta crédito o débito y no deja seguir sin elegirlo', () => {
    render(<Pedido />)
    fireEvent.click(screen.getByTestId('forma-pago-link'))
    expect(screen.getByTestId('forma-pago-link-de')).toHaveTextContent('¿Va a pagar con tarjeta de crédito o de débito?')
    expect(screen.getByTestId('forma-pago-falta')).toHaveTextContent(/crédito o de débito/)
    fireEvent.click(screen.getByTestId('forma-pago-link-de-clip'))
    fireEvent.click(screen.getByTestId('forma-pago-tipo-debito'))
    expect(valor()).toEqual({ forma: 'link', linkDe: 'clip', tipoTarjeta: 'debito' })
    expect(screen.getByTestId('forma-pago-tipo-debito')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('forma-pago-falta')).toBeNull()
  })
  it('«Ya pagó un link» también lo pide', () => {
    render(<Pedido />)
    fireEvent.click(screen.getByTestId('forma-pago-tarjeta-link'))
    expect(screen.getByTestId('forma-pago-falta')).toHaveTextContent(/fue de crédito o de débito/)
    fireEvent.click(screen.getByTestId('forma-pago-tipo-credito'))
    expect(valor()).toMatchObject({ forma: 'tarjeta', canal: 'link', tipoTarjeta: 'credito' })
  })
})

const base: LinkPago = { id: 'l1', order_id: 'o1', folio: 'S123', estado: 'enviado', monto: 4600, via: 'personal', url: null, dominio: 'pagos.bb.com.mx', banbajio: true, created_at: '2026-12-04T18:00:00Z', enviado_at: '2026-12-04T18:05:00Z', pagado_at: null, referencia: null, cliente: 'dra. ana pérez', vendedor: 'Alejandra', es_mio: true, url_guardada: 'https://pagos.bb.com.mx/l/abc' }
function falso(lista: LinkPago[]): ClienteLinksPago {
  return {
    lista: async () => ({ ok: true, data: lista }),
    solicitar: vi.fn(), nuevo: vi.fn(), dePedido: async () => ({ ok: true, data: null }), enviar: vi.fn(), cancelar: vi.fn(),
    pagado: vi.fn(async () => ({ ok: true as const, data: { ...base, estado: 'pagado' as const } })),
  } as unknown as ClienteLinksPago
}

describe('«Cobrar pedidos»: la liga muestra y confirma el tipo de tarjeta', () => {
  it('viene el de la vendedora; quien lo ve en el banco puede corregirlo y eso se registra', async () => {
    const c = falso([{ ...base, tipo_tarjeta: 'credito' }])
    render(<LinksPago cliente={c} />)
    expect(await screen.findByTestId('link-tipo-tarjeta')).toHaveTextContent('tarjeta de crédito')
    expect(screen.getByTestId('link-tipo-credito')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('link-tipo-debito'))
    fireEvent.click(screen.getByTestId('link-pagado'))
    await waitFor(() => expect(c.pagado).toHaveBeenCalledWith('l1', null, null, 'debito'))
  })
  it('sin tipo (liga pedida desde el portal o antes del cambio): hay que elegirlo para marcarla pagada', async () => {
    const c = falso([base])
    render(<LinksPago cliente={c} />)
    await screen.findByTestId('link-pago')
    expect(screen.queryByTestId('link-tipo-tarjeta')).toBeNull()
    expect(screen.getByTestId('link-pagado')).toBeDisabled()
    fireEvent.click(screen.getByTestId('link-tipo-credito'))
    fireEvent.click(screen.getByTestId('link-pagado'))
    await waitFor(() => expect(c.pagado).toHaveBeenCalledWith('l1', null, null, 'credito'))
  })
  it('las pagadas dicen con qué tarjeta', async () => {
    render(<LinksPago cliente={falso([{ ...base, estado: 'pagado', tipo_tarjeta: 'debito', referencia: 'AUT 123' }])} />)
    expect(await screen.findByTestId('link-cerrado')).toHaveTextContent('Pagado · tarjeta de débito · AUT 123')
  })
})

describe('servidor (20270408810000)', () => {
  it('solo funciones: no toca tablas', () => {
    expect(mig).not.toMatch(/alter table|create table|create index/i)
  })
  it('el pedido con liga guarda el tipo junto a link_de', () => {
    expect(mig).toMatch(/v_link_tarjeta := case when p_cobro ->> 'tipo_tarjeta' in \('credito', 'debito'\)/)
    expect(mig).toMatch(/jsonb_build_object\('link_tarjeta', v_link_tarjeta\)/)
    // el de terminal/Clip sigue igual
    expect(mig).toMatch(/if v_forma = 'tarjeta' and coalesce\(p_cobro ->> 'tipo_tarjeta', ''\) in \('credito', 'debito'\) then v_evid := concat_ws\(';', v_evid, 'tarjeta=' \|\|/)
  })
  it('al marcarla pagada: manda el confirmado; si no, el del pedido; queda en la evidencia como la terminal', () => {
    expect(mig).toMatch(/drop function if exists public\.link_pago_pagado\(uuid, text, date\);/)
    expect(mig).toMatch(/link_pago_pagado\(p_link uuid, p_referencia text DEFAULT NULL::text, p_fecha date DEFAULT NULL::date, p_tarjeta text DEFAULT NULL::text\)/)
    expect(mig).toMatch(/v_tarjeta := coalesce\(p_tarjeta, \(select case when x\.shipping_meta ->> 'link_tarjeta'/)
    expect(mig).toMatch(/coalesce\('tarjeta=' \|\| v_tarjeta \|\| ';', ''\) \|\| coalesce\(l\.url, ''\)/)
    expect(mig).toMatch(/grant execute on function public\.link_pago_pagado\(uuid, text, date, text\) to authenticated;/)
  })
  it('la lista conserva «solo lo suyo» y regresa tipo_tarjeta', () => {
    expect(mig).toMatch(/public\.auth_role\(\) <> 'pos' or public\._lp_vendedor\(l\.order_id\) = auth\.uid\(\)\s+or \(o\.shipping_meta ->> 'seller_profile_id'\) = auth\.uid\(\)::text/)
    expect(mig).toMatch(/'tipo_tarjeta', case when l\.estado = 'pagado' then substring\(pe\.evidence_ref from 'tarjeta=\(credito\|debito\)'\)/)
  })
})
