import { describe, expect, it } from 'vitest'
import { cobroParaServidor, faltaEnCobro, pideTipoTarjeta } from './cobro'

describe('crédito o débito al cobrar con terminal o Clip (2 dic 2026, Claudia)', () => {
  it('terminal y Clip lo piden; link, efectivo y transferencia no', () => {
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'terminal' })).toBe(true)
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'clip' })).toBe(true)
    expect(pideTipoTarjeta({ forma: 'tarjeta', canal: 'link' })).toBe(false)
    expect(pideTipoTarjeta({ forma: 'efectivo' })).toBe(false)
  })
  it('sin elegirlo no deja guardar; elegido, viaja al servidor', () => {
    expect(faltaEnCobro({ forma: 'tarjeta', canal: 'terminal' }, 1000, 'pedido')).toMatch(/crédito o de débito/)
    expect(faltaEnCobro({ forma: 'tarjeta', canal: 'terminal', tipoTarjeta: 'credito' }, 1000, 'pedido')).toBeNull()
    expect(cobroParaServidor({ forma: 'tarjeta', canal: 'clip', tipoTarjeta: 'debito' })).toMatchObject({ forma: 'tarjeta', canal: 'clip', tipo_tarjeta: 'debito' })
    expect(cobroParaServidor({ forma: 'tarjeta', canal: 'link', tipoTarjeta: 'debito' })).not.toHaveProperty('tipo_tarjeta')
  })
})
