// @vitest-environment jsdom
// CÉDULA (3 dic 2026) · un doctor por verificar SIN cédula ya no tiene el botón apagado («Falta cédula»): «Capturar
// cédula» abre su detalle, donde se registra.
import { describe, it, expect, afterEach } from 'vitest'
import { screen, fireEvent, cleanup } from '@testing-library/react'
import { renderWithRole } from '../../test/utils'
import { Doctores } from './Doctores'

afterEach(cleanup)

describe('<Doctores> · doctor sin cédula', () => {
  it('«Capturar cédula» está activo y abre el detalle para registrarla', async () => {
    renderWithRole(<Doctores />)
    const btn = (await screen.findAllByTestId('doctor-capturar-cedula'))[0] as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    expect(btn.textContent).toMatch(/Capturar cédula/)
    fireEvent.click(btn)
    expect(await screen.findByRole('button', { name: /Registrar cédula/ })).toBeTruthy()
  })
})
