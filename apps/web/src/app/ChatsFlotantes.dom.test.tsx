// @vitest-environment jsdom
// CHATS EN BURBUJA (18 dic 2026, Toño): que la ventana de chats no se cierre al moverse por el sistema.
import React, { useState } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ role: 'admin' as string, montajes: { equipo: 0, clientes: 0 } }))
vi.mock('../auth/RoleContext', () => ({ useRole: () => ({ role: h.role, user: { id: 'u1', name: 'Prueba' } }) }))
vi.mock('../data/store/chatLeido', () => ({ useNoLeidosEquipo: () => 3 }))
vi.mock('../lib/supabase', () => ({ currentUserId: () => 'u1', hasSupabase: false, supabase: {} }))
vi.mock('./config', () => ({ FEATURES: { comunicacionInterna: true } }))
vi.mock('../screens/hub/Chat', () => ({ Chat: () => { React.useEffect(() => { h.montajes.equipo++ }, []); const [t, setT] = useState(''); return <input aria-label="mensaje equipo" value={t} onChange={(e) => setT(e.target.value)} /> } }))
vi.mock('../screens/chat/Asesorias', () => ({ AsesoriasPantalla: () => { React.useEffect(() => { h.montajes.clientes++ }, []); return <div>Conversaciones con clientes</div> } }))
import { ChatsFlotantes } from './ChatsFlotantes'

beforeEach(() => { cleanup(); h.role = 'admin'; h.montajes = { equipo: 0, clientes: 0 } })
describe('Chats en burbuja', () => {
  it('Dirección: abre en Clientes, cambia a Equipo y al cerrar no pierde lo escrito', async () => {
    render(<ChatsFlotantes />)
    expect(screen.getByTestId('cf-sin-leer').textContent).toBe('3')
    fireEvent.click(screen.getByTestId('cf-abrir'))
    await waitFor(() => expect(screen.getByText('Conversaciones con clientes')).toBeTruthy())
    fireEvent.click(screen.getByTestId('cf-tab-equipo'))
    const campo = await screen.findByLabelText('mensaje equipo')
    fireEvent.change(campo, { target: { value: 'ya salió el pedido' } })
    fireEvent.click(screen.getByTestId('cf-cerrar'))
    expect(screen.getByTestId('cf-panel').hidden).toBe(true)
    fireEvent.click(screen.getByTestId('cf-abrir'))
    expect((screen.getByLabelText('mensaje equipo') as HTMLInputElement).value).toBe('ya salió el pedido')
    expect(h.montajes).toEqual({ equipo: 1, clientes: 1 })
  })
  it('Almacén solo ve el chat del equipo', async () => {
    h.role = 'warehouse'
    render(<ChatsFlotantes />)
    fireEvent.click(screen.getByTestId('cf-abrir'))
    expect(screen.queryByTestId('cf-tab-clientes')).toBeNull()
    expect(await screen.findByLabelText('mensaje equipo')).toBeTruthy()
  })
  it('el doctor no la ve', () => {
    h.role = 'doctor'
    render(<ChatsFlotantes />)
    expect(screen.queryByTestId('cf-abrir')).toBeNull()
  })
})
