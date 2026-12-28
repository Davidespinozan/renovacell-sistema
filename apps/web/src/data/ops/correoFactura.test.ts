// AUTOFACTURA POR CORREO (28 dic 2026, David): el aviso de pago y el de entrega llevan el enlace
// con el que el cliente se emite su propia factura — el mismo del QR de la nota de venta.
import { describe, it, expect } from 'vitest'
import { renderizar } from '../../../../../supabase/functions/_shared/plantillas'

const URL = 'https://sistema.renovacell.mx/factura#11111111-2222-3333-4444-555555555555.AAAAAAAAAAAAAAAAAAAAAA'

describe('enlace para facturarse en el correo', () => {
  it('pago recibido: botón y enlace en el texto', () => {
    const r = renderizar('pago_recibido', { folio: 'S1', monto: 100, factura_url: URL }, 'Ana')
    expect(r.texto).toContain(`Generar mi factura: ${URL}`)
    expect(r.html).toContain('Generar mi factura')
    expect(r.html).toContain(URL)
    expect(r.texto).toMatch(/puedes generarla tú mismo/)
  })
  it('pedido entregado también lo lleva', () => {
    expect(renderizar('pedido_entregado', { folio: 'S1', factura_url: URL }, 'Ana').texto).toContain(URL)
  })
  it('sin enlace el correo queda exactamente igual que antes', () => {
    const r = renderizar('pago_recibido', { folio: 'S1', monto: 100 }, 'Ana')
    expect(r.texto).not.toMatch(/factura/i)
    expect(r.html).not.toMatch(/Generar mi factura/)
  })
  it('un enlace que no es el de factura se ignora (nadie mete otra liga en el correo)', () => {
    const r = renderizar('pago_recibido', { folio: 'S1', monto: 100, factura_url: 'https://otro.sitio/algo' }, 'Ana')
    expect(r.html).not.toContain('otro.sitio')
    expect(r.html).not.toMatch(/Generar mi factura/)
  })
  it('el aviso de envío conserva su botón de rastreo junto al de factura', () => {
    const r = renderizar('pedido_enviado', { folio: 'S1', paqueteria: 'DHL', rastreo: '1234567890' }, 'Ana')
    expect(r.html).toContain('Rastrear mi envío')
    expect(r.texto).toMatch(/Rastrea tu envío: https:\/\//)
  })
})
