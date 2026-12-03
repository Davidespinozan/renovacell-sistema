// @vitest-environment jsdom
// GRUPOS DEL EQUIPO «como WhatsApp» (3 dic 2026, Alberto): crear con nombre y personas, ver quién está, agregar/sacar,
// renombrar y salirse. (Modo mock; en el servidor lo valida chat_grupo_*.)
import React from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { renderWithRole } from '../../test/utils'
import { Chat } from './Chat'

beforeEach(() => { cleanup(); window.confirm = () => true })

const abrirNuevoGrupo = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Nuevo mensaje' }))
  fireEvent.click(screen.getByTestId('tc-nuevo-grupo'))
}
const personas = () => screen.getAllByTestId(/^tc-grupo-persona-/)

describe('Grupos del equipo', () => {
  it('crea un grupo con nombre y dos personas; queda abierto con sus integrantes', async () => {
    renderWithRole(<Chat />)
    abrirNuevoGrupo()
    const guardar = screen.getByTestId('tc-grupo-guardar')
    expect(guardar).toBeDisabled()   // sin nombre ni personas no se puede
    fireEvent.change(screen.getByTestId('tc-grupo-nombre'), { target: { value: 'Envíos foráneos' } })
    const [a, b] = personas()
    fireEvent.click(a); fireEvent.click(b)
    expect(a).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(guardar)
    await waitFor(() => expect(screen.queryByTestId('tc-grupo-modal')).toBeNull())
    expect(screen.getByTestId('tc-grupo-info')).toHaveTextContent('Envíos foráneos')
    expect(screen.getByTestId('tc-estado')).toHaveTextContent('Tú')
    expect(document.querySelector('.tc-row.on')).toHaveTextContent('Envíos foráneos')
  })

  it('renombra, saca a alguien y luego se sale del grupo', async () => {
    renderWithRole(<Chat />)
    abrirNuevoGrupo()
    fireEvent.change(screen.getByTestId('tc-grupo-nombre'), { target: { value: 'Almacén y ventas' } })
    const [a, b] = personas()
    const nombreB = within(b).getByText((_, el) => !!el?.classList.contains('tc-pick-nombre')).textContent ?? ''
    fireEvent.click(a); fireEvent.click(b)
    fireEvent.click(screen.getByTestId('tc-grupo-guardar'))
    await waitFor(() => expect(screen.queryByTestId('tc-grupo-modal')).toBeNull())

    fireEvent.click(screen.getByTestId('tc-grupo-info'))
    fireEvent.change(screen.getByTestId('tc-grupo-nombre'), { target: { value: 'Pedidos del día' } })
    const enModal = personas().find((p) => p.textContent?.includes(nombreB)) as HTMLElement
    fireEvent.click(enModal)   // la saca
    fireEvent.click(screen.getByTestId('tc-grupo-guardar'))
    await waitFor(() => expect(screen.queryByTestId('tc-grupo-modal')).toBeNull())
    expect(screen.getByTestId('tc-grupo-info')).toHaveTextContent('Pedidos del día')
    expect(screen.getByTestId('tc-estado')).not.toHaveTextContent(nombreB.split(' ')[0])

    fireEvent.click(screen.getByTestId('tc-grupo-info'))
    fireEvent.click(screen.getByTestId('tc-grupo-salir'))
    await waitFor(() => expect(screen.queryAllByText('Pedidos del día')).toHaveLength(0))
  })
})
