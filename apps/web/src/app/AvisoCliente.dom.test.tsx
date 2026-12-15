// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { AvisoCliente, AVISO_SIEMPRE, canalesDe } from './AvisoCliente'
beforeEach(cleanup)

describe('Aviso al cliente en la captura', () => {
  it('ya no se pregunta: siempre sale por WhatsApp y correo y se ve el mensaje exacto', () => {
    expect(canalesDe(AVISO_SIEMPRE)).toEqual(['whatsapp', 'correo'])
    render(<AvisoCliente nombre="María López" total={1500} pagado={false} />)
    expect(screen.queryByTestId('aviso-no')).toBeNull()
    expect(screen.getByTestId('aviso-vista').textContent).toMatch(/Hola María, recibimos su pedido \(folio\) por \$1,500\.00/)
  })
  it('venta pagada al capturar: la vista previa es la de pago confirmado', () => {
    render(<AvisoCliente nombre="María" total={1500} pagado />)
    expect(screen.getByTestId('aviso-vista').textContent).toMatch(/confirmamos el pago de su pedido/)
  })
})
