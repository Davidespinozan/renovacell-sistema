// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
vi.mock('../data/mock/profiles', () => ({ clienteDePedido: () => ({ name: 'Miriam Yuridia Segura Rodríguez' }) }))
import { BotonCambiarRecibe, recibeCambiable } from './CambiarRecibe'

const orden = (extra: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'S688521', status: 'paid', items: [], shipping_meta: { address: { line1: 'Blvd. Gómez Morín 9106', cp: '32459', phone: '+52 656 358 1226' } }, ...extra }) as never

describe('Cambiar quién recibe', () => {
  it('solo en pedidos vivos con dirección', () => {
    expect(recibeCambiable(orden())).toBe(true)
    expect(recibeCambiable(orden({ status: 'shipped' }))).toBe(false)
    expect(recibeCambiable(orden({ shipping_meta: {} }))).toBe(false)
  })
  it('pide nombre y motivo y manda el cambio', async () => {
    const cambiar = vi.fn().mockResolvedValue({ ok: true, folio: 'S688521' })
    render(<BotonCambiarRecibe order={orden()} cambiar={cambiar} />)
    fireEvent.click(screen.getByTestId('cambiar-recibe-abrir'))
    const guardar = screen.getByTestId('cr-guardar') as HTMLButtonElement
    expect((screen.getByTestId('cr-recibe') as HTMLInputElement).value).toBe('Miriam Yuridia Segura Rodríguez')
    fireEvent.click(screen.getByTestId('cr-otra'))
    expect((screen.getByTestId('cr-recibe') as HTMLInputElement).value).toBe('Miriam Yuridia Segura Rodríguez y/o ')
    fireEvent.change(screen.getByTestId('cr-recibe'), { target: { value: 'Miriam Segura y/o Blanca Rodríguez' } })
    expect(guardar.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cr-motivo'), { target: { value: 'lo pidió el cliente' } })
    expect(guardar.disabled).toBe(false)
    fireEvent.click(guardar)
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', 'Miriam Segura y/o Blanca Rodríguez', '+52 656 358 1226', 'lo pidió el cliente'))
    expect((await screen.findByTestId('cambiar-recibe-hecho')).textContent).toMatch(/Miriam Segura/)
  })
})
