// @vitest-environment jsdom
// CLIENTES CON WHATSAPP (15 dic 2026): lista con filtros y «Escribir» que abre el mensaje aprobado.
import React from 'react'
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ClientesWhatsApp, enFiltroWA, type ClienteWA } from './ClientesWhatsApp'

const c = (id: string, x: Partial<ClienteWA>): ClienteWA => ({ id, nombre: `cliente ${id}`, telefono: '6671234567', vendedor: 'Roberto Ibarra', tiene_cuenta: false, pedidos: 0, ultima_compra: null, ultimo_escrito: null, ultimo_entrante: null, baja_promos: false, ...x })
const lista = [
  c('a', { pedidos: 3, ultima_compra: '2026-10-01T18:00:00Z', tiene_cuenta: true }),
  c('b', { ultimo_escrito: '2026-12-10T18:00:00Z' }),
  c('c', { pedidos: 1, ultima_compra: '2026-12-14T18:00:00Z', baja_promos: true }),
]
describe('enFiltroWA', () => {
  it('cada filtro', () => {
    const hoy = '2026-12-15'
    expect(lista.filter((x) => enFiltroWA(x, 'sin_escribir', hoy)).map((x) => x.id)).toEqual(['a', 'c'])
    expect(lista.filter((x) => enFiltroWA(x, 'dormidos', hoy)).map((x) => x.id)).toEqual(['a'])
    expect(lista.filter((x) => enFiltroWA(x, 'nunca', hoy)).map((x) => x.id)).toEqual(['b'])
    expect(lista.filter((x) => enFiltroWA(x, 'sin_cuenta', hoy)).map((x) => x.id)).toEqual(['b', 'c'])
  })
})
describe('ClientesWhatsApp', () => {
  it('lista, filtra, busca y abre «Escribir»', async () => {
    render(<ClientesWhatsApp esDireccion onConversacion={() => {}} leer={async () => ({ ok: true, data: lista })} />)
    await waitFor(() => expect(screen.getAllByTestId('cwa-fila')).toHaveLength(3))
    expect(screen.getByText('No quiere promociones')).toBeTruthy()
    fireEvent.click(screen.getByTestId('cwa-filtro-nunca'))
    expect(screen.getAllByTestId('cwa-fila')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('cwa-filtro-todos'))
    fireEvent.change(screen.getByLabelText('Buscar cliente'), { target: { value: 'cliente c' } })
    expect(screen.getAllByTestId('cwa-fila')).toHaveLength(1)
    fireEvent.click(screen.getByTestId('cwa-escribir'))
    await waitFor(() => expect(screen.getByTestId('escribir-wa')).toBeTruthy())
  })
})
