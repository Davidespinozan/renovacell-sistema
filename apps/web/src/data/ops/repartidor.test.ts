import { describe, it, expect } from 'vitest'
import { choferSugerido } from './entregarChofer'
import { nombreRepartidor } from '../mock/shipments'

describe('REPARTIDOR · cualquiera del equipo puede llevar entregas (8 dic 2026)', () => {
  const manuel = { id: 'm', name: 'Manuel Octavio', email: null, rol: 'driver' }
  const ale = { id: 'a', name: 'Alejandra Cázarez', email: null, rol: 'pos' }
  const claudia = { id: 'c', name: 'Claudia Lopez', email: null, rol: 'admin' }

  it('con el equipo en la lista, el único chofer de base viene elegido', () => {
    expect(choferSugerido([manuel, ale, claudia], null)).toBe('m')
  })
  it('el último que eligió Almacén manda, aunque sea del equipo', () => {
    expect(choferSugerido([manuel, ale, claudia], 'a')).toBe('a')
  })
  it('sin chofer de base y sin último, no adivina', () => {
    expect(choferSugerido([ale, claudia], null)).toBe('')
  })
  it('el nombre dice de qué área es cuando no es chofer', () => {
    expect(nombreRepartidor(manuel)).toBe('Manuel Octavio')
    expect(nombreRepartidor(ale)).toBe('Alejandra Cázarez (Ventas)')
    expect(nombreRepartidor(claudia)).toBe('Claudia Lopez (Dirección)')
  })
})
