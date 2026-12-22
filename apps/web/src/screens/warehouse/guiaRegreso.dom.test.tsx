// @vitest-environment jsdom
// GUÍA DE REGRESO DEL CAMBIO (21 dic 2026, Toño · S755848: «a Alberto no le apareció para ingresar la guía de retorno»).
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { GuiaRegreso } from './Devoluciones'
import sql from '../../../../../supabase/migrations/20270415650000_cambio_guia_regreso_domicilio_en_ruta.sql?raw'

const cambio = { id: 'c1', order_id: 'o1', items: [{ producto: 'Wondertox 100 UI', qty: 4 }], regreso_paga: 'empresa' as const, created_at: '2026-12-22T00:20:12Z', motivo: 'llegó tarde' }

describe('Guía de regreso del cambio', () => {
  it('Almacén anota paquetería y número; queda a la vista con «Corregir»', async () => {
    const guiaRegreso = vi.fn(async () => ({ ok: true as const, data: { paqueteria: 'Estafeta', guia: '1234567890' } }))
    const onListo = vi.fn()
    render(<GuiaRegreso cambio={cambio} onListo={onListo} cliente={{ guiaRegreso } as never} />)
    expect((screen.getByTestId('guia-regreso-guardar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('guia-regreso-paq'), { target: { value: 'Estafeta' } })
    fireEvent.change(screen.getByTestId('guia-regreso-num'), { target: { value: '1234567890' } })
    fireEvent.click(screen.getByTestId('guia-regreso-guardar'))
    await waitFor(() => expect(guiaRegreso).toHaveBeenCalledWith('c1', 'Estafeta', '1234567890'))
    expect((await screen.findByTestId('guia-regreso-lista')).textContent).toMatch(/Estafeta · 1234567890/)
    expect(onListo).toHaveBeenCalled()
  })
  it('si ya tiene guía se muestra en vez del formulario', () => {
    render(<GuiaRegreso cambio={{ ...cambio, regreso_paqueteria: 'DHL', regreso_guia: '999888' }} cliente={{ guiaRegreso: vi.fn() } as never} />)
    expect(screen.getByTestId('guia-regreso-lista').textContent).toMatch(/DHL · 999888/)
  })
  it('servidor: Almacén, Ventas o Dirección; domicilio en ruta solo local por chofer y con CP local', () => {
    expect(sql).toMatch(/v_rol not in \('admin', 'warehouse', 'pos'\)/)
    expect(sql).toMatch(/DOMICILIO_NO_APLICA/)
    expect(sql).toMatch(/_entrega_es_local\(v_cp\)/)
    expect(sql).toMatch(/'reenvio_id', v_c1/)
  })
})
