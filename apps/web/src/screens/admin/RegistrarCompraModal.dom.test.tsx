// @vitest-environment jsdom
// COMPRA CON FACTURA · a mano (sin archivo) se registra una compra con varios productos; sin producto elegido no deja.
// 28 nov 2026 (Claudia): el producto se busca escribiendo; lo capturado se recupera si se cierra la ventana; un renglón
// de la factura se reparte en varios productos.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ llamadas: [] as Array<Record<string, unknown>> }))
vi.mock('../../data/ops/compraFactura', async (orig) => ({ ...(await orig<object>()),
  leerEquivalencias: async () => [],
  crearCompra: async (_op: string, c: unknown, r: unknown[]) => { h.llamadas.push({ c, r }); return { ok: true, renglones: r.length } } }))
// 21 dic 2026 (Claudia): el IVA de la compra sin factura sale de la ficha fiscal de cada producto (p2 = tasa cero).
const tasas = vi.hoisted(() => ({ v: {} as Record<string, number> }))
vi.mock('../../data/ops/fiscalCatalogo', async (orig) => ({ ...(await orig<object>()), cargarTasasIva: async () => tasas.v }))
import { RegistrarCompraModal, buscarProductos } from './RegistrarCompraModal'
beforeEach(() => { cleanup(); h.llamadas = []; localStorage.clear(); tasas.v = {} })

const productos = [{ id: 'p1', name: 'NABOTA 100 UI', sku: 'TOX-007', active: true }, { id: 'p2', name: 'Botox 100 UI', sku: 'TOX-001', active: true },
  { id: 'p3', name: 'Golden Placenta Hidrolizado', sku: 'GP-1', active: true }] as never

const elegir = (i: number, texto: string, nombre: RegExp) => {
  const caja = screen.getAllByTestId('compra-producto')[i]
  fireEvent.focus(caja); fireEvent.change(caja, { target: { value: texto } })
  const op = screen.getAllByTestId('compra-producto-opcion').find((b) => nombre.test(b.textContent ?? ''))!
  fireEvent.mouseDown(op)
}

describe('buscar producto', () => {
  it('encuentra por cualquier parte del nombre o clave, sin acentos y con varias palabras', () => {
    expect(buscarProductos(productos, 'placenta').map((p) => p.id)).toEqual(['p3'])
    expect(buscarProductos(productos, 'hidro gold').map((p) => p.id)).toEqual(['p3'])
    expect(buscarProductos(productos, 'tox').map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(buscarProductos(productos, '')).toEqual([])
  })
})

describe('registrar compra a mano', () => {
  // 28 dic 2026, David viendo el botón apagado: «¿aquí no se puede registrar compra sin factura?». Sí se puede: la
  // factura nunca fue obligatoria. Lo que faltaba era el proveedor, y el botón apagado no lo decía.
  it('dice qué falta, y deja claro que la factura no hace falta', () => {
    render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={() => {}} />)
    const falta = () => screen.getByTestId('compra-falta').textContent ?? ''
    expect(falta()).toContain('La factura no hace falta')
    expect(falta()).toContain('el nombre del proveedor')
    fireEvent.change(screen.getByTestId('compra-proveedor'), { target: { value: 'Cartonera del Pacífico' } })
    expect(falta()).toContain('elegir el producto')
    expect(falta()).not.toContain('proveedor')
    elegir(0, 'nabota', /NABOTA/)
    expect(falta()).toContain('la cantidad')
    fireEvent.change(screen.getAllByTestId('compra-cantidad')[0], { target: { value: '10' } })
    expect(falta()).toContain('el costo unitario')
    fireEvent.change(screen.getAllByTestId('compra-costo')[0], { target: { value: '900' } })
    expect(screen.queryByTestId('compra-falta')).toBeNull()                       // ya no falta nada: el botón prende
    expect((screen.getByTestId('compra-revisar') as HTMLButtonElement).disabled).toBe(false)
  })

  it('dos productos, proveedor y costos → una compra con dos renglones', async () => {
    const hecho = vi.fn()
    render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={hecho} />)
    const registrar = screen.getByTestId('compra-revisar') as HTMLButtonElement
    expect(registrar.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('compra-proveedor'), { target: { value: 'Distribuidora X' } })
    fireEvent.click(screen.getByTestId('compra-agregar'))
    const cant = screen.getAllByTestId('compra-cantidad'); const costo = screen.getAllByTestId('compra-costo')
    elegir(0, 'nabota', /NABOTA/); fireEvent.change(cant[0], { target: { value: '20' } }); fireEvent.change(costo[0], { target: { value: '900' } })
    expect(registrar.disabled).toBe(true)   // falta el segundo renglón
    elegir(1, 'botox', /Botox/); fireEvent.change(cant[1], { target: { value: '5' } }); fireEvent.change(costo[1], { target: { value: '3200' } })
    expect(registrar.disabled).toBe(false)
    expect((screen.getByTestId('compra-total-pagar') as HTMLInputElement).value).toBe('39440.00')
    fireEvent.change(screen.getByTestId('compra-iva'), { target: { value: 'sin' } })
    expect((screen.getByTestId('compra-total-pagar') as HTMLInputElement).value).toBe('34000.00')
    fireEvent.change(screen.getByTestId('compra-iva'), { target: { value: 'iva16' } })
    expect(screen.getAllByTestId('compra-elegido')[1]).toHaveTextContent('✓ Botox 100 UI · TOX-001')   // el nombre completo a la vista
    fireEvent.click(registrar)   // REVISAR ANTES DE REGISTRAR: aún no se guarda
    expect(h.llamadas).toHaveLength(0)
    const rev = screen.getByTestId('compra-revision')
    expect(rev).toHaveTextContent('NABOTA 100 UI · TOX-007'); expect(rev).toHaveTextContent('$18,000'); expect(rev).toHaveTextContent('$16,000')
    fireEvent.click(screen.getByTestId('compra-registrar'))
    await waitFor(() => expect(hecho).toHaveBeenCalled())
    // SIN FACTURA TAMBIÉN CON IVA: 34,000 + 16 % = 39,440 es lo que se le paga
    expect(h.llamadas[0]).toMatchObject({ c: { proveedor: 'Distribuidora X', origen: 'manual', subtotal: 34000, total: 39440 }, r: [{ product_id: 'p1', qty: 20, unit_cost: 900 }, { product_id: 'p2', qty: 5, unit_cost: 3200 }] })
    expect(localStorage.length).toBe(0)   // al registrar, el borrador se borra
  })
  it('si la ventana se cierra, al volver a abrir recupera lo capturado; «Empezar de cero» lo limpia', () => {
    const { unmount } = render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={() => {}} />)
    fireEvent.change(screen.getByTestId('compra-proveedor'), { target: { value: 'Laboratorio Y' } })
    elegir(0, 'placenta', /Placenta/); fireEvent.change(screen.getByTestId('compra-cantidad'), { target: { value: '30' } })
    unmount()
    render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={() => {}} />)
    expect(screen.getByTestId('compra-recuperada')).toHaveTextContent(/Recuperamos la compra/)
    expect((screen.getByTestId('compra-proveedor') as HTMLInputElement).value).toBe('Laboratorio Y')
    expect((screen.getByTestId('compra-producto') as HTMLInputElement).value).toMatch(/Golden Placenta Hidrolizado/)
    fireEvent.click(screen.getByTestId('compra-de-cero'))
    expect((screen.getByTestId('compra-proveedor') as HTMLInputElement).value).toBe('')
  })
  it('«Repartir» agrega otro producto con el mismo costo, y cuenta lo repartido contra la factura', () => {
    localStorage.setItem('rc_borrador:compra-proveedor', JSON.stringify({ at: Date.now(), v: { cab: { proveedor: 'Lab', proveedor_rfc: 'LAB010101AAA', factura_folio: null, factura_uuid: null, factura_fecha: null, origen: 'xml', archivo_path: 'x.xml' },
      filas: [{ key: 'k1', product_id: '', qty: '90', unit_cost: '450', descripcion: 'HIDROLIZADOS VARIOS', clave: 'H1', facturaQty: 90 }] } }))
    render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={() => {}} />)
    fireEvent.click(screen.getByTestId('compra-repartir'))
    expect(screen.getAllByTestId('compra-renglon')).toHaveLength(2)
    expect((screen.getAllByTestId('compra-costo')[1] as HTMLInputElement).value).toBe('450')
    fireEvent.change(screen.getAllByTestId('compra-cantidad')[0], { target: { value: '60' } })
    expect(screen.getAllByTestId('compra-renglon')[0]).toHaveTextContent('repartidos 60 de 90')
    fireEvent.change(screen.getAllByTestId('compra-cantidad')[1], { target: { value: '30' } })
    expect(screen.getAllByTestId('compra-renglon')[1]).toHaveTextContent('repartidos 90 de 90')
  })
})

describe('IVA según cada producto (21 dic 2026, Claudia: «pone IVA si el producto no tiene IVA»)', () => {
  it('un producto de tasa cero no suma IVA; uno gravado sí', async () => {
    tasas.v = { p1: 0.16, p2: 0 }
    render(<RegistrarCompraModal productos={productos} onClose={() => {}} onHecho={() => {}} />)
    fireEvent.change(screen.getByTestId('compra-proveedor'), { target: { value: 'Farmacon' } })
    fireEvent.click(screen.getByTestId('compra-agregar'))
    const cant = screen.getAllByTestId('compra-cantidad'); const costo = screen.getAllByTestId('compra-costo')
    elegir(0, 'nabota', /NABOTA/); fireEvent.change(cant[0], { target: { value: '20' } }); fireEvent.change(costo[0], { target: { value: '900' } })
    elegir(1, 'botox', /Botox/); fireEvent.change(cant[1], { target: { value: '5' } }); fireEvent.change(costo[1], { target: { value: '3200' } })
    // 18,000 + 16% = 20,880 ; 16,000 sin IVA → total 36,880
    await waitFor(() => expect((screen.getByTestId('compra-total-pagar') as HTMLInputElement).value).toBe('36880.00'))
    expect(screen.getByTestId('compra-iva-monto')).toHaveTextContent('$2,880')
  })
})
