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

// QUIÉN RECIBE (8 dic 2026, Alejandra): el contacto del domicilio llega al pedido y lo ve el chofer.
import { locationToShippingAddress } from './doctorLocation'
import { deliveryOf } from '../mock/profiles'
describe('quién recibe', () => {
  it('el contacto del domicilio pasa al pedido', () => {
    const a = locationToShippingAddress({ line1: 'Calle 1', postal_code: '50000', city: 'Toluca', state: 'Estado de México', contact_name: 'Dania Macedo', contact_phone: '7224294807' } as never)
    expect(a.contact).toBe('Dania Macedo')
    expect(a.phone).toBe('7224294807')
  })
  it('el chofer ve a quién entregarle si no es el cliente', () => {
    const o = { doctor_id: null, shipping_meta: { customer: { name: 'Miguel Macedo' }, address: { line1: 'Calle 1', contact: 'Dania Macedo', phone: '7224294807' } } }
    expect(deliveryOf(o).name).toContain('recibe Dania Macedo')
  })
})
