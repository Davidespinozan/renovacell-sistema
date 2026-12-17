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
    fireEvent.change(screen.getByTestId('cr-recibe'), { target: { value: 'Miriam Segura' } })
    fireEvent.change(screen.getByTestId('cr-otra-nombre'), { target: { value: 'Blanca Rodríguez' } })
    fireEvent.change(screen.getByTestId('cr-otra-tel'), { target: { value: '6671112233' } })
    expect(guardar.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('cr-motivo'), { target: { value: 'lo pidió el cliente' } })
    expect(guardar.disabled).toBe(false)
    fireEvent.click(guardar)
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', 'Miriam Segura y/o Blanca Rodríguez', '+52 656 358 1226 / 6671112233', 'lo pidió el cliente'))
    expect((await screen.findByTestId('cambiar-recibe-hecho')).textContent).toMatch(/Miriam Segura/)
  })
  it('paquetería de un solo paquete: también cambia el domicilio (Roberto, 16 dic)', async () => {
    const cambiarDomicilio = vi.fn().mockResolvedValue({ ok: true })
    const o = orden({ shipping_meta: { address: { line1: 'Antonio Machado 108', cp: '66450', city: 'San Nicolás', phone: '+52 81 8709 0978' }, entrega: { tipo: 'foraneo', opcion: 'foraneo_dhl', paqueteria: 'dhl' } } })
    render(<BotonCambiarRecibe order={o} cambiarDomicilio={cambiarDomicilio} />)
    expect(screen.getByTestId('cambiar-recibe-abrir').textContent).toMatch(/o domicilio/)
    fireEvent.click(screen.getByTestId('cambiar-recibe-abrir'))
    fireEvent.click(screen.getByTestId('cp-domicilio'))
    fireEvent.change(screen.getByTestId('cp-line1'), { target: { value: 'Av. Juárez 200' } })
    fireEvent.change(screen.getByTestId('cp-motivo'), { target: { value: 'Lo pidió el cliente' } })
    fireEvent.click(screen.getByTestId('cp-guardar'))
    await waitFor(() => expect(cambiarDomicilio).toHaveBeenCalledWith('o1', 0, 'Miriam Yuridia Segura Rodríguez', '+52 81 8709 0978', expect.objectContaining({ line1: 'Av. Juárez 200', cp: '66450' }), 'Lo pidió el cliente'))
  })
  it('entrega local: solo quién recibe', () => {
    render(<BotonCambiarRecibe order={orden({ shipping_meta: { address: { line1: 'X 1', cp: '80000' }, entrega: { tipo: 'local' } } })} />)
    expect(screen.getByTestId('cambiar-recibe-abrir').textContent).not.toMatch(/domicilio/)
  })
})
