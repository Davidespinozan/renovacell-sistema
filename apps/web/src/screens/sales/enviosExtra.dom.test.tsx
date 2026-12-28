// @vitest-environment jsdom
// ENVÍO EXTRA · QUIÉN PONE LA GUÍA (28 dic 2026, David: «la viñeta de el cliente manda su propia guía no se ve tan bien
// ni se entiende»): era una palomita suelta; ahora son dos opciones que dicen lo que cuestan.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { EnviosExtra } from './EnviosExtra'

const dir = { line1: 'Calzada del Hueso 713', cp: '14330', city: 'Ciudad de México', state: 'Ciudad de México' }
const base = { address: dir, fijo: true, lineas: {} as Record<string, number>, paqueteria: 'dhl' as const }
const pintar = (guia_cliente?: boolean, onChange = vi.fn()) => {
  render(<EnviosExtra cart={{ p1: 3 }} nombreDe={() => 'Plumper'} vista={(_, q) => q}
    value={[{ ...base, ...(guia_cliente === undefined ? {} : { guia_cliente }) }]} onChange={onChange} />)
  return onChange
}
beforeEach(cleanup)

describe('¿quién pone la guía?', () => {
  it('se pregunta con las mismas píldoras y cada opción dice lo que cuesta', () => {
    pintar()
    expect(screen.getByTestId('envio-extra-1-guia')).toHaveTextContent('Nosotros · $600')
    expect(screen.getByTestId('envio-extra-1-guia')).toHaveTextContent('La manda el cliente · sin costo')
    expect(screen.getByTestId('envio-extra-1-guia-nosotros')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('envio-extra-1-guia-cliente')).toHaveAttribute('aria-checked', 'false')
  })
  it('la instrucción para Almacén solo sale cuando la guía es del cliente', () => {
    pintar()
    expect(screen.queryByTestId('envio-extra-1-guia-nota')).toBeNull()
    cleanup()
    pintar(true)
    expect(screen.getByTestId('envio-extra-1-guia-nota')).toHaveTextContent('Pásale la guía (PDF) a Almacén')
    expect(screen.getByTestId('envio-extra-1-guia-nota')).toHaveTextContent('no se le cobra')
  })
  it('elegir una u otra avisa al que levanta el pedido', () => {
    const on = pintar(true)
    fireEvent.click(screen.getByTestId('envio-extra-1-guia-nosotros'))
    expect(on).toHaveBeenCalledWith([{ ...base, guia_cliente: false }])
    cleanup()
    const on2 = pintar()
    fireEvent.click(screen.getByTestId('envio-extra-1-guia-cliente'))
    expect(on2).toHaveBeenCalledWith([{ ...base, guia_cliente: true }])
  })
  it('la pregunta de la paquetería cambia: con guía del cliente es la de SU guía', () => {
    pintar()
    expect(screen.getByTestId('envio-extra-1')).toHaveTextContent('¿Con qué paquetería va?')
    cleanup()
    pintar(true)
    expect(screen.getByTestId('envio-extra-1')).toHaveTextContent('¿De qué paquetería es su guía?')
  })
  it('el encabezado sigue diciendo si se cobra o no', () => {
    pintar()
    expect(screen.getByTestId('envio-extra-1-costo')).toHaveTextContent('foráneo · $600')
    cleanup()
    pintar(true)
    expect(screen.getByTestId('envio-extra-1-costo')).toHaveTextContent('sin costo (guía del cliente)')
  })
  it('ya no hay palomita suelta', () => {
    const { container } = render(<EnviosExtra cart={{ p1: 3 }} nombreDe={() => 'Plumper'} vista={(_, q) => q} value={[base]} onChange={vi.fn()} />)
    expect(container.querySelector('input[type="checkbox"]')).toBeNull()
  })
})
