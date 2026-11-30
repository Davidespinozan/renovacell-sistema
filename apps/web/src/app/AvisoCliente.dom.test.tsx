// @vitest-environment jsdom
import React, { useState } from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { AvisoCliente, canalesDe, type MedioAviso } from './AvisoCliente'
beforeEach(cleanup)
const Arnes = ({ pagado = false }: { pagado?: boolean }) => { const [v, setV] = useState<MedioAviso>('no'); return <><AvisoCliente nombre="María López" total={1500} pagado={pagado} value={v} onChange={setV} /><pre data-testid="v">{JSON.stringify(canalesDe(v))}</pre></> }

describe('Aviso al cliente en la captura', () => {
  it('por omisión no se manda; al elegir se ve el mensaje exacto', () => {
    render(<Arnes />)
    expect(screen.getByTestId('v').textContent).toBe('[]')
    expect(screen.queryByTestId('aviso-vista')).toBeNull()
    fireEvent.click(screen.getByTestId('aviso-whatsapp'))
    expect(screen.getByTestId('v').textContent).toBe('["whatsapp"]')
    expect(screen.getByTestId('aviso-vista').textContent).toMatch(/Hola María, recibimos su pedido \(folio\) por \$1,500\.00/)
    fireEvent.click(screen.getByTestId('aviso-ambos'))
    expect(screen.getByTestId('v').textContent).toBe('["whatsapp","correo"]')
  })
  it('venta pagada al capturar: la vista previa es la de pago confirmado', () => {
    render(<Arnes pagado />)
    fireEvent.click(screen.getByTestId('aviso-correo'))
    expect(screen.getByTestId('aviso-vista').textContent).toMatch(/confirmamos el pago de su pedido/)
  })
})
