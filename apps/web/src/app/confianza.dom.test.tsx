// @vitest-environment jsdom
// CLIENTE DE CONFIANZA (28 nov 2026, dueño: «que ellos decidan si pasarla a Almacén aunque no haya pagado»).
// «Paga más tarde» + la casilla = el mismo camino del crédito (el servidor libera el pedido y avisa a Dirección), 7 días.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { FormaDePago } from './FormaDePago'
import { cobroParaServidor, resultadoCobro, MOTIVO_CONFIANZA } from '../data/ops/cobro'
import { hoyNegocio, sumarDias } from '../data/periodo'
beforeEach(cleanup)

describe('cliente de confianza', () => {
  it('sin la casilla: «Paga más tarde» espera el pago (como siempre)', () => {
    expect(cobroParaServidor({ forma: 'por_cobrar' })).toEqual({ forma: 'por_cobrar' })
    expect(resultadoCobro({ forma: 'por_cobrar' }).texto).toMatch(/POR CONFIRMAR/)
  })
  it('con la casilla: va como crédito a 7 días con el motivo, y el aviso dice que pasa a Almacén', () => {
    expect(cobroParaServidor({ forma: 'por_cobrar', confianza: true })).toEqual({ forma: 'credito', vence: sumarDias(hoyNegocio(), 7), motivo: MOTIVO_CONFIANZA })
    expect(resultadoCobro({ forma: 'por_cobrar', confianza: true }).texto).toMatch(/pasa a Almacén aunque todavía no paga/)
  })
  it('la casilla aparece solo con «Paga más tarde» y se marca', () => {
    const onChange = vi.fn()
    const { rerender } = render(<FormaDePago value={{ forma: 'efectivo' }} onChange={onChange} total={1000} modo="pedido" testId="fp" />)
    expect(screen.queryByTestId('fp-confianza')).toBeNull()
    rerender(<FormaDePago value={{ forma: 'por_cobrar' }} onChange={onChange} total={1000} modo="pedido" testId="fp" />)
    expect(screen.getByTestId('fp-confianza')).toHaveTextContent('Mandar a Almacén aunque no haya pagado')
    fireEvent.click(screen.getByTestId('fp-confianza-check'))
    expect(onChange).toHaveBeenCalledWith({ forma: 'por_cobrar', confianza: true })
  })
})
