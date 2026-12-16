// @vitest-environment jsdom
// TIENDA DEL DOCTOR (16 dic 2026) · la cabecera de la tienda: buscar con sugerencias, categorías, carrito con piezas y
// total, y el menú de la cuenta. Todo navega a pantallas que ya existen.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

const srv = vi.hoisted(() => ({ setScreen: vi.fn(), logout: vi.fn(), verified: true, piezas: 3, total: 3710 as number | null, pestana: vi.fn(), chat: vi.fn(), confirma: true }))
vi.mock('../auth/RoleContext', () => ({ useRole: () => ({ user: { name: 'Dra. Laura Méndez', email: 'laura@demo.mx' }, screen: 'inicio', setScreen: srv.setScreen, verified: srv.verified, logout: srv.logout, vistaPrevia: false }) }))
vi.mock('./TopBar', () => ({ NotifBell: () => null }))
vi.mock('./Pestanas', () => ({ pedirPestana: srv.pestana }))
vi.mock('./dialogos', () => ({ confirmar: async () => srv.confirma }))
vi.mock('../data/store/chatUiStore', () => ({ pedirAbrirChat: srv.chat }))
vi.mock('../data/store/carritoConteo', () => ({ usePiezasCarrito: () => srv.piezas, useTotalCarrito: () => srv.total }))
vi.mock('../data/hooks/usePricing', () => ({ usePricing: () => ({ priceFor: (_id: string, p: number | null) => p }) }))
vi.mock('../data/hooks/useCategoriasTienda', () => ({ useCategoriasTienda: () => [{ nombre: 'Toxinas', n: 13, foto: null }, { nombre: 'Rellenos', n: 9, foto: null }] }))
vi.mock('../data/hooks/useProducts', () => ({
  isPortalProduct: () => true,
  useProducts: () => ({ data: [
    { id: 'P1', name: 'Botox 100 UI', category: 'Toxinas', price: 4200, image_url: null, parent_product_id: null },
    { id: 'P2', name: 'Dysport 500 UI', category: 'Toxinas', price: 5900, image_url: null, parent_product_id: null },
    { id: 'P3', name: 'Harmonyca', category: 'Rellenos', price: 7500, image_url: null, parent_product_id: null },
  ] }),
}))
import { CabeceraTienda } from './CabeceraTienda'
import { tomarCatalogo } from '../data/store/catalogoIntento'

beforeEach(() => { cleanup(); tomarCatalogo(); Object.values(srv).forEach((v) => typeof v === 'function' && (v as ReturnType<typeof vi.fn>).mockReset?.()); srv.verified = true; srv.piezas = 3; srv.total = 3710; srv.confirma = true })

describe('<CabeceraTienda>', () => {
  it('buscar sugiere por nombre o categoría (sin acentos) con precio; elegir abre su ficha en el Catálogo', () => {
    render(<CabeceraTienda />)
    fireEvent.change(screen.getByTestId('tcab-buscar'), { target: { value: 'toxi' } })
    const sug = screen.getByTestId('tcab-sugerencias')
    expect(sug).toHaveTextContent('Botox 100 UI'); expect(sug).toHaveTextContent('$4,200'); expect(sug).toHaveTextContent('Dysport 500 UI')
    expect(sug).not.toHaveTextContent('Harmonyca')
    fireEvent.click(screen.getByText('Botox 100 UI'))
    expect(tomarCatalogo()).toEqual({ busca: 'Botox 100 UI', cat: null, ficha: 'P1' })
    expect(srv.setScreen).toHaveBeenCalledWith('catalogo')
  })
  it('sin verificar no enseña precios en las sugerencias ni el carrito', () => {
    srv.verified = false
    render(<CabeceraTienda />)
    fireEvent.change(screen.getByTestId('tcab-buscar'), { target: { value: 'botox' } })
    expect(screen.getByTestId('tcab-sugerencias')).not.toHaveTextContent('$')
    expect(screen.queryByTestId('tcab-carrito')).toBeNull()
  })
  it('Enter busca en el Catálogo; las categorías lo filtran y limpian la búsqueda', () => {
    render(<CabeceraTienda />)
    fireEvent.change(screen.getByTestId('tcab-buscar'), { target: { value: ' dysport ' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(tomarCatalogo()).toEqual({ busca: 'dysport', cat: null })
    fireEvent.click(screen.getAllByTestId('tcab-categoria')[1])
    expect(tomarCatalogo()).toEqual({ busca: '', cat: 'Rellenos', linea: 'all', promos: false })
  })
  it('el carrito dice piezas y total, y abre el carrito del Catálogo', () => {
    render(<CabeceraTienda />)
    expect(screen.getByTestId('tcab-carrito-n')).toHaveTextContent('3')
    expect(screen.getByTestId('tcab-carrito')).toHaveTextContent('$3,710')
    fireEvent.click(screen.getByTestId('tcab-carrito'))
    expect(tomarCatalogo()).toEqual({ carrito: true }); expect(srv.setScreen).toHaveBeenCalledWith('catalogo')
    cleanup(); srv.piezas = 0; render(<CabeceraTienda />)
    expect(screen.getByTestId('tcab-carrito')).toHaveTextContent('Vacío')
    expect(screen.queryByTestId('tcab-carrito-n')).toBeNull()
  })
  it('asesor abre el chat; Mis pedidos y el menú de la cuenta llevan a pantallas que existen', async () => {
    render(<CabeceraTienda />)
    fireEvent.click(screen.getByTestId('tcab-asesor')); expect(srv.chat).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('tcab-pedidos'))
    expect(srv.pestana).toHaveBeenCalledWith('g_pedidosdr', 'pedidosdr'); expect(srv.setScreen).toHaveBeenCalledWith('g_pedidosdr')
    expect(screen.queryByTestId('tcab-menu')).toBeNull()
    fireEvent.click(screen.getByTestId('tcab-cuenta'))
    const menu = screen.getByTestId('tcab-menu')
    expect(menu).toHaveTextContent('Dra. Laura Méndez'); expect(menu).toHaveTextContent('Verificada')
    fireEvent.click(screen.getByText('Direcciones y datos de factura'))
    expect(srv.pestana).toHaveBeenCalledWith('g_cuenta', 'mi_datos'); expect(srv.setScreen).toHaveBeenCalledWith('g_cuenta')
    fireEvent.click(screen.getByTestId('tcab-cuenta')); fireEvent.click(screen.getByText('Pagos y facturas'))
    expect(srv.pestana).toHaveBeenCalledWith('g_pedidosdr', 'pagosdr')
  })
  it('cerrar sesión pide confirmación', async () => {
    srv.confirma = false
    render(<CabeceraTienda />)
    fireEvent.click(screen.getByTestId('tcab-cuenta')); fireEvent.click(screen.getByTestId('tcab-salir'))
    await Promise.resolve(); await Promise.resolve()
    expect(srv.logout).not.toHaveBeenCalled()
    srv.confirma = true
    fireEvent.click(screen.getByTestId('tcab-cuenta')); fireEvent.click(screen.getByTestId('tcab-salir'))
    await Promise.resolve(); await Promise.resolve()
    expect(srv.logout).toHaveBeenCalledTimes(1)
  })
})
