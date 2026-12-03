import { describe, expect, it } from 'vitest'
import { rastreoUrl } from './HoyAlmacen'

describe('rastreoUrl (Inicio de Almacén · En camino)', () => {
  it('DHL (también la que sale por T1) y Estafeta llevan a la página de rastreo con la guía', () => {
    expect(rastreoUrl({ carrier: 'DHL (T1)', tracking_number: '1234567890' })).toContain('dhl.com/mx-es/home/rastreo.html?tracking-id=1234567890')
    expect(rastreoUrl({ carrier: 'Estafeta', tracking_number: '1442260375' })).toContain('wayBill=1442260375')
  })
  it('sin guía o con otra paquetería no hay enlace', () => {
    expect(rastreoUrl({ carrier: 'Estafeta', tracking_number: null })).toBeNull()
    expect(rastreoUrl({ carrier: 'ETN', tracking_number: 'X1' })).toBeNull()
  })
})
