// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { PrecioClienteEditor } from './PrecioClienteEditor'
import { LISTA_PUBLICO } from '../data/store/pricingStore'

vi.mock('./Toast', () => ({ toast: vi.fn() }))
vi.mock('./dialogos', () => ({ avisar: vi.fn() }))

describe('Precios del cliente (14 dic · Claudia)', () => {
  it('Dirección lo pasa a precio público', async () => {
    const asignar = vi.fn(async () => ({ ok: true as const }))
    render(<PrecioClienteEditor customerId="c1" dir cliente={{ listaDe: vi.fn(async () => null), asignar }} />)
    const pub = await screen.findByTestId('c360-precio-publico')
    await waitFor(() => expect((pub as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(pub)
    await waitFor(() => expect(asignar).toHaveBeenCalledWith('c1', LISTA_PUBLICO))
    await waitFor(() => expect(pub.className).toContain('active'))
  })
  it('Ventas solo lo ve', async () => {
    render(<PrecioClienteEditor customerId="c1" dir={false} cliente={{ listaDe: vi.fn(async () => LISTA_PUBLICO), asignar: vi.fn() }} />)
    await waitFor(() => expect(screen.getByTestId('c360-precio-publico').className).toContain('active'))
    expect((screen.getByTestId('c360-precio-normal') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Lo cambia Dirección.')).toBeTruthy()
  })
})
