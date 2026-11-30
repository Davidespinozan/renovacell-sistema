import { describe, it, expect } from 'vitest'
import { resolverMarcadoresFactura, llaveDePedido, enlaceFactura } from '../../../../../supabase/functions/_shared/autofactura'

describe('Envío + factura · marcador del enlace en el aviso de WhatsApp', () => {
  it('cambia autofactura:<pedido> por el MISMO enlace firmado que el QR del recibo; lo demás igual', async () => {
    const id = '0cbd90c3-acb6-4170-a071-8a1c330294dc'
    const r = await resolverMarcadoresFactura(['Samantha', 'S833814', 'con DHL, guía 1', `autofactura:${id}`], 'secreto-de-prueba-largo-123')
    expect(r.slice(0, 3)).toEqual(['Samantha', 'S833814', 'con DHL, guía 1'])
    expect(r[3]).toBe(enlaceFactura(id, await llaveDePedido(id, 'secreto-de-prueba-largo-123')))
    expect(r[3]).toMatch(/^https:\/\/sistema\.renovacell\.mx/)
  })
  it('si firmar falla (secreto inválido), sale la página base y no truena el lote', async () => {
    expect(await resolverMarcadoresFactura(['a', 'autofactura:0cbd90c3-acb6-4170-a071-8a1c330294dc'], 'corto')).toEqual(['a', 'https://sistema.renovacell.mx'])
  })
  it('marcador malformado: nunca manda un id raro, solo la página base', async () => {
    expect(await resolverMarcadoresFactura(['autofactura:../x'], 's')).toEqual(['https://sistema.renovacell.mx'])
  })
})
