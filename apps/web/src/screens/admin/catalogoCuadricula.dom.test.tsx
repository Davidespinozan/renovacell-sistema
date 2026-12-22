// @vitest-environment jsdom
// CATÁLOGO EN CUADRÍCULA (21 dic 2026, Alberto): la foto se cambia en la tarjeta misma (clic o arrastrar), se guarda
// sola, se puede deshacer, y los filtros «Sin foto» / «Ocultos» encuentran lo que falta.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import type { ProductSafe } from '../../data/types'

const uploadImage = vi.fn(async () => 'https://media/catalog/nueva.png')
vi.mock('../../lib/uploads', () => ({ uploadImage: (...a: unknown[]) => uploadImage(...(a as [])), comprimirImagen: async (f: File) => f }))

const productos: ProductSafe[] = [
  { id: 'a', sku: 'GP-300', name: 'Golden Placenta', line: 'prof', category: 'Inyectable', price: 6900, image_url: 'https://media/catalog/vieja.png', active: true } as ProductSafe,
  { id: 'b', sku: 'STL-44', name: 'Stoplip', line: 'prof', category: 'Inyectable', price: 3900, image_url: null, active: true } as ProductSafe,
  { id: 'c', sku: 'HC-1', name: 'Crema Noche', line: 'cosm', category: 'Crema', price: 900, image_url: 'https://media/catalog/c.png', active: false } as ProductSafe,
]
const updateProduct = vi.fn(async (id: string, patch: Partial<ProductSafe>) => {
  const p = productos.find((x) => x.id === id); if (p) Object.assign(p, patch)
  return { ok: true }
})
// La foto va por su propio comando (Almacén no escribe `products`): 21 dic, «las fotos no se guardan».
const cambiarFotoProducto = vi.fn(async (id: string, url: string | null) => updateProduct(id, { image_url: url }))
let rolSesion: string | null = null
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => (rolSesion ? { role: rolSesion } : null) }))
vi.mock('../../data/hooks/useProducts', () => ({
  useCatalogAdmin: () => ({ data: productos, createProduct: vi.fn(), updateProduct, cambiarFotoProducto, toggleActive: vi.fn(async () => ({ ok: true })), deleteProduct: vi.fn() }),
}))

import { CatalogoAdmin } from './Contenido'
import fotoSql from '../../../../../supabase/migrations/20270415630000_producto_cambiar_foto.sql?raw'

const foto = () => new File([new Uint8Array([1, 2, 3])], 'foto.png', { type: 'image/png' })

beforeEach(() => { cleanup(); uploadImage.mockClear(); updateProduct.mockClear(); cambiarFotoProducto.mockClear(); localStorage.clear(); rolSesion = null })

describe('Catálogo en cuadrícula', () => {
  it('muestra cada producto con su foto y, sin foto, el marco «Sin foto»', () => {
    render(<CatalogoAdmin />)
    const a = screen.getByTestId('cat-tarjeta-a')
    expect(within(a).getByRole('img', { name: 'Golden Placenta' })).toHaveAttribute('src', 'https://media/catalog/vieja.png')
    const b = screen.getByTestId('cat-tarjeta-b')
    expect(b).toHaveTextContent('Sin foto')
    expect(within(b).getByLabelText('Subir foto de Stoplip')).toBeInTheDocument()
  })

  it('cambiar la foto desde la tarjeta la sube y la guarda sin abrir «Editar»; «Deshacer» regresa la anterior', async () => {
    render(<CatalogoAdmin />)
    fireEvent.change(screen.getByLabelText('Cambiar foto de Golden Placenta'), { target: { files: [foto()] } })
    await screen.findByTestId('cat-foto-lista-a')
    expect(uploadImage).toHaveBeenCalledWith(expect.any(File), 'catalog')
    expect(cambiarFotoProducto).toHaveBeenCalledWith('a', 'https://media/catalog/nueva.png')
    expect(screen.queryByText('Editar producto')).toBeNull()
    fireEvent.click(within(screen.getByTestId('cat-foto-lista-a')).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(cambiarFotoProducto).toHaveBeenLastCalledWith('a', 'https://media/catalog/vieja.png'))
  })

  it('arrastrar una imagen sobre la foto también la cambia; un archivo que no es imagen se rechaza', async () => {
    render(<CatalogoAdmin />)
    const marco = screen.getByTestId('cat-tarjeta-b').querySelector('.cat-foto')!
    fireEvent.drop(marco, { dataTransfer: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('no es una imagen')
    expect(uploadImage).not.toHaveBeenCalled()
    fireEvent.drop(marco, { dataTransfer: { files: [foto()] } })
    await waitFor(() => expect(cambiarFotoProducto).toHaveBeenCalledWith('b', 'https://media/catalog/nueva.png'))
  })

  it('«Sin foto» y «Ocultos» filtran; «Lista» deja la tabla de antes y se recuerda', () => {
    productos[1].image_url = null
    render(<CatalogoAdmin />)
    fireEvent.click(screen.getByTestId('cat-filtro-sinfoto'))
    expect(screen.queryByTestId('cat-tarjeta-a')).toBeNull()
    expect(screen.getByTestId('cat-tarjeta-b')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Ocultos/ }))
    expect(screen.getByTestId('cat-tarjeta-c')).toHaveTextContent('Mostrar')
    expect(screen.queryByTestId('cat-tarjeta-b')).toBeNull()
    fireEvent.click(screen.getByTestId('cat-vista-lista'))
    expect(screen.queryByTestId('cat-tarjeta-c')).toBeNull()
    expect(screen.getByRole('table')).toHaveTextContent('Crema Noche')
    expect(localStorage.getItem('catalogo.vista')).toBe('lista')
  })
})

describe('la foto la puede guardar Almacén', () => {
  it('va por el comando producto_cambiar_foto (Dirección y Almacén), no por un UPDATE a products que Almacén no puede escribir', () => {
    const sql = fotoSql
    expect(sql).toMatch(/v_rol not in \('admin', 'warehouse'\)/)
    expect(sql).toMatch(/update public\.products set image_url = v_url where id = p_product_id/)
  })
})

describe('Almacén solo ve lo que puede hacer', () => {
  it('Alberto (Almacén) cambia fotos, pero no ve Editar, Ocultar, Eliminar, línea, Líneas ni Nuevo producto', async () => {
    rolSesion = 'warehouse'
    render(<CatalogoAdmin />)
    const a = screen.getByTestId('cat-tarjeta-a')
    expect(within(a).getByLabelText('Cambiar foto de Golden Placenta')).toBeInTheDocument()
    expect(within(a).queryByRole('button', { name: /Editar/ })).toBeNull()
    expect(within(a).queryByTestId('cat-visible-a')).toBeNull()
    expect(within(a).queryByLabelText('Eliminar Golden Placenta')).toBeNull()
    expect(within(a).queryByTestId('producto-linea-select')).toBeNull()
    expect(screen.queryByTestId('catalogo-lineas')).toBeNull()
    expect(screen.queryByText('Nuevo producto')).toBeNull()
    expect(screen.queryByTestId('cat-vista-lista')).toBeNull()
    expect(screen.getByTestId('cat-solo-fotos')).toHaveTextContent('Aquí cambias las fotos')
    fireEvent.change(within(a).getByLabelText('Cambiar foto de Golden Placenta'), { target: { files: [foto()] } })
    await waitFor(() => expect(cambiarFotoProducto).toHaveBeenCalledWith('a', 'https://media/catalog/nueva.png'))
  })

  it('Dirección sigue viendo todo', () => {
    rolSesion = 'admin'
    render(<CatalogoAdmin />)
    const a = screen.getByTestId('cat-tarjeta-a')
    expect(within(a).getByRole('button', { name: /Editar/ })).toBeInTheDocument()
    expect(screen.getByText('Nuevo producto')).toBeInTheDocument()
  })
})
