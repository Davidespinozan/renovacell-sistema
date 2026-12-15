import { describe, it, expect } from 'vitest'
import { membrete, nombreArchivoCotizacion } from './cotizacionArchivo'

describe('membrete de la cotización', () => {
  it('lleva razón social, RFC, domicilio y teléfono; lo vacío no sale', () => {
    const m = membrete({ razon_social: 'RENOVACELL', rfc: 'REN160406PSA', direccion: 'Blvd. Pedro Infante 2911', cp: '80020', telefono: '667 531 0910' })
    expect(m[0]).toBe('RENOVACELL · RFC REN160406PSA')
    expect(m[1]).toContain('C.P. 80020')
    expect(m[2]).toContain('Tel. 667 531 0910')
    expect(membrete({})).toEqual(['renovacell.mx'])
  })
  it('el archivo se llama con folio y cliente', () => {
    expect(nombreArchivoCotizacion({ folio: 'C-1088' }, 'JORGE CARLOS LOPEZ')).toBe('Cotizacion C-1088 Jorge Carlos Lopez.pdf')
  })
})
