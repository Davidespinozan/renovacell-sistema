import { describe, expect, it } from 'vitest'
import { cobroParaServidor, faltaEnCobro, pideTipoTarjeta, resultadoCobro, textoTipoTarjeta } from './cobro'

describe('crédito o débito al cobrar con terminal o Clip (2 dic 2026, Claudia)', () => {
  it('terminal, Clip y link lo piden; efectivo, transferencia y tarjeta sin canal no', () => {
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'terminal' })).toBe(true)
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'clip' })).toBe(true)
    expect(pideTipoTarjeta({ forma: 'efectivo' })).toBe(false)
    expect(pideTipoTarjeta({ forma: 'transferencia' })).toBe(false)
    expect(pideTipoTarjeta({ forma: 'tarjeta' })).toBe(false)
  })
  it('sin elegirlo no deja guardar; elegido, viaja al servidor', () => {
    expect(faltaEnCobro({ forma: 'tarjeta', canal: 'terminal' }, 1000, 'pedido')).toMatch(/crédito o de débito/)
    expect(faltaEnCobro({ forma: 'tarjeta', canal: 'terminal', tipoTarjeta: 'credito' }, 1000, 'pedido')).toBeNull()
    expect(cobroParaServidor({ forma: 'tarjeta', canal: 'clip', tipoTarjeta: 'debito' })).toMatchObject({ forma: 'tarjeta', canal: 'clip', tipo_tarjeta: 'debito' })
  })
})

describe('link de pago con crédito o débito (4 dic 2026, Claudia: «que indique tarjeta de crédito o débito»)', () => {
  it('«Link de pago» al levantar el pedido lo pide y no deja seguir sin él', () => {
    expect(pideTipoTarjeta({ forma: 'link' })).toBe(true)
    expect(faltaEnCobro({ forma: 'link' }, 1000, 'pedido', 'foraneo')).toMatch(/link con tarjeta de crédito o de débito/)
    expect(faltaEnCobro({ forma: 'link', linkDe: 'clip' }, 1000, 'pedido', 'foraneo')).toMatch(/crédito o de débito/)
    expect(faltaEnCobro({ forma: 'link', tipoTarjeta: 'debito' }, 1000, 'pedido', 'foraneo')).toBeNull()
  })
  it('viaja al servidor junto con de quién es el link', () => {
    expect(cobroParaServidor({ forma: 'link', linkDe: 'clip', tipoTarjeta: 'credito' })).toEqual({ forma: 'link', link_de: 'clip', tipo_tarjeta: 'credito' })
    expect(cobroParaServidor({ forma: 'link', tipoTarjeta: 'debito' })).toEqual({ forma: 'link', tipo_tarjeta: 'debito' })
  })
  it('«Ya pagó un link» (BanBajío o Clip) también lo pide y lo manda', () => {
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'link' })).toBe(true)
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'link_clip' })).toBe(true)
    expect(faltaEnCobro({ forma: 'tarjeta', canal: 'link_clip' }, 1000, 'pedido')).toMatch(/fue de crédito o de débito/)
    expect(cobroParaServidor({ forma: 'tarjeta', canal: 'link', tipoTarjeta: 'debito' })).toMatchObject({ canal: 'link', tipo_tarjeta: 'debito' })
  })
  it('el aviso de «Pedido creado» dice con qué tarjeta', () => {
    expect(resultadoCobro({ forma: 'link', tipoTarjeta: 'credito' }).texto).toMatch(/link de pago \(tarjeta de crédito\): sácalo/)
    expect(textoTipoTarjeta('debito')).toBe('tarjeta de débito')
    expect(textoTipoTarjeta(null)).toBeNull()
  })
})
