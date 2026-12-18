// @vitest-environment jsdom
// OTROS NOMBRES (18 dic 2026, Toño): «Linurase» para la toxina botulínica tipo A; el asistente la encuentra por ese nombre.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ lista: [] as Array<{ id: string; alias: string }>, llamadas: [] as Array<[string, unknown]> }))
vi.mock('../lib/supabase', () => ({ hasSupabase: true, supabase: { rpc: async (fn: string, args: Record<string, unknown>) => {
  h.llamadas.push([fn, args])
  if (fn === 'cc_alias_de_producto') return { data: h.lista, error: null }
  if (fn === 'cc_alias_guardar') {
    if (args.p_alias === 'Botox') return { data: null, error: { message: 'ALIAS_AMBIGUO: ese término ya apunta a otro producto' } }
    h.lista = [...h.lista, { id: 'a' + h.lista.length, alias: String(args.p_alias) }]; return { data: 'x', error: null }
  }
  if (fn === 'cc_alias_retirar') { h.lista = h.lista.filter((x) => x.id !== args.p_id); return { data: true, error: null } }
  return { data: null, error: null }
} } }))
import { OtrosNombresProducto } from './OtrosNombresProducto'

beforeEach(() => { cleanup(); h.lista = []; h.llamadas = [] })
describe('Otros nombres de un producto', () => {
  it('agrega Linurase, lo muestra y se puede quitar', async () => {
    render(<OtrosNombresProducto productId="p-tox" />)
    fireEvent.change(screen.getByTestId('otro-nombre-input'), { target: { value: 'Linurase' } })
    fireEvent.click(screen.getByTestId('otro-nombre-agregar'))
    await waitFor(() => expect(screen.getByTestId('otro-nombre').textContent).toBe('Linurase'))
    expect(h.llamadas).toContainEqual(['cc_alias_guardar', { p_product: 'p-tox', p_alias: 'Linurase', p_tipo: 'nombre_comercial' }])
    fireEvent.click(screen.getByTestId('otro-nombre-quitar'))
    await waitFor(() => expect(screen.queryByTestId('otro-nombre')).toBeNull())
  })
  it('si el nombre ya es de otro producto, lo dice', async () => {
    render(<OtrosNombresProducto productId="p-tox" />)
    fireEvent.change(screen.getByTestId('otro-nombre-input'), { target: { value: 'Botox' } })
    fireEvent.click(screen.getByTestId('otro-nombre-agregar'))
    await waitFor(() => expect(screen.getByTestId('otro-nombre-error').textContent).toBe('Ese nombre ya es de otro producto.'))
  })
})
