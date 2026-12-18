// @vitest-environment jsdom
// LÍNEAS DE PRODUCTO EDITABLES (18 dic 2026, Toño): renombrar, agregar, quitar vacías y pasar una categoría a otra línea.
import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  lineas: [] as Array<{ clave: string; nombre: string; orden: number }>,
  llamadas: [] as Array<[string, Record<string, unknown>]>,
}))
vi.mock('../data/ops/lineas', async (orig) => {
  const real = await orig<typeof import('../data/ops/lineas')>()
  const React = await import('react')
  const subs = new Set<(l: typeof h.lineas) => void>()
  const tras = (fn: string, args: Record<string, unknown>, cambio?: () => void, data?: unknown) => { h.llamadas.push([fn, args]); cambio?.(); subs.forEach((f) => f([...h.lineas])); return Promise.resolve({ ok: true, data }) }
  return {
    ...real,
    useLineas: () => { const [l, setL] = React.useState(h.lineas); React.useEffect(() => { subs.add(setL); return () => { subs.delete(setL) } }, []); return l },
    guardarLinea: (clave: string | null, nombre: string) => tras('guardar', { clave, nombre }, () => {
      if (clave) h.lineas = h.lineas.map((x) => (x.clave === clave ? { ...x, nombre } : x)); else h.lineas = [...h.lineas, { clave: 'nueva', nombre, orden: 9 }]
    }),
    borrarLinea: (clave: string) => tras('borrar', { clave }, () => { h.lineas = h.lineas.filter((x) => x.clave !== clave) }),
    ordenarLineas: (claves: string[]) => tras('ordenar', { claves }),
    moverALinea: (linea: string, o: { categoria?: string }) => tras('mover', { linea, ...o }, undefined, 2),
  }
})
vi.mock('../data/store/productsStore', () => ({ recargarProductos: async () => {} }))
vi.mock('./dialogos', () => ({ confirmar: async () => true }))
vi.mock('./Toast', () => ({ toast: () => {} }))
import { LineasProductoModal } from './LineasProducto'
import type { ProductSafe } from '../data/types'

const prod = (id: string, line: string, category: string) => ({ id, name: id, line, category } as unknown as ProductSafe)
const productos = [prod('a', 'prof', 'Toxinas'), prod('b', 'prof', 'Toxinas'), prod('c', 'cosm', 'Sueros')]

beforeEach(() => {
  cleanup(); h.llamadas = []
  h.lineas = [{ clave: 'prof', nombre: 'Professional', orden: 1 }, { clave: 'cosm', nombre: 'Home Care', orden: 2 }, { clave: 'vacia', nombre: 'Vacía', orden: 3 }]
})
describe('Líneas de producto', () => {
  it('renombra Home Care y agrega una línea nueva', async () => {
    render(<LineasProductoModal productos={productos} onClose={() => {}} />)
    fireEvent.change(screen.getAllByTestId('linea-nombre')[1], { target: { value: 'Home Care Renovacell' } })
    fireEvent.click(screen.getByTestId('linea-guardar'))
    await waitFor(() => expect(h.llamadas).toContainEqual(['guardar', { clave: 'cosm', nombre: 'Home Care Renovacell' }]))
    fireEvent.change(screen.getByTestId('linea-nueva'), { target: { value: 'Toxinas' } })
    fireEvent.click(screen.getByTestId('linea-agregar'))
    await waitFor(() => expect(screen.getAllByTestId('linea-fila')).toHaveLength(4))
  })
  it('solo deja quitar una línea sin productos', async () => {
    render(<LineasProductoModal productos={productos} onClose={() => {}} />)
    const quitar = screen.getAllByTestId('linea-quitar') as HTMLButtonElement[]
    expect(quitar[0].disabled).toBe(true)
    expect(quitar[2].disabled).toBe(false)
    fireEvent.click(quitar[2])
    await waitFor(() => expect(screen.getAllByTestId('linea-fila')).toHaveLength(2))
  })
  it('pasa la categoría Toxinas completa a otra línea', async () => {
    render(<LineasProductoModal productos={productos} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('mover-categoria'), { target: { value: 'Toxinas' } })
    fireEvent.change(screen.getByTestId('mover-destino'), { target: { value: 'vacia' } })
    fireEvent.click(screen.getByTestId('mover-btn'))
    await waitFor(() => expect(h.llamadas).toContainEqual(['mover', { linea: 'vacia', categoria: 'Toxinas' }]))
  })
})
