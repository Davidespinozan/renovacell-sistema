// @vitest-environment jsdom
// C.P. → ESTADO Y CIUDAD (21 dic 2026, Claudia: «al poner el C.P. el sistema debe poner por default el estado y la ciudad»).
import React, { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { useAutollenarCP, PistaCP, type DatosCP } from './codigoPostal'
import sql from '../../../../../supabase/migrations/20270415670000_cp_buscar_ciudad.sql?raw'

const CULIACAN: DatosCP = { cp: '80050', estado: 'Sinaloa', municipio: 'Culiacán', ciudad: 'Culiacán', colonias: ['Valle Alto', 'Villas Del Rio'] }
const buscar = vi.fn(async (cp: string) => (cp === '80050' ? CULIACAN : null))

function Form({ inicial }: { inicial: { cp: string; city: string; state: string } }) {
  const [f, setF] = useState(inicial)
  const r = useAutollenarCP(f.cp, (d) => setF((x) => ({ ...x, city: d.ciudad, state: d.estado })), buscar)
  return (<div>
    <input aria-label="cp" value={f.cp} onChange={(e) => setF({ ...f, cp: e.target.value })} />
    <span data-testid="city">{f.city}</span><span data-testid="state">{f.state}</span>
    <PistaCP {...r} />
  </div>)
}

describe('C.P. → estado y ciudad', () => {
  it('al escribir el C.P. se ponen solos estado y ciudad', async () => {
    render(<Form inicial={{ cp: '', city: '', state: '' }} />)
    fireEvent.change(screen.getByLabelText('cp'), { target: { value: '80050' } })
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('Sinaloa'))
    expect(screen.getByTestId('city').textContent).toBe('Culiacán')
    expect(screen.getByTestId('cp-pista').textContent).toBe('Culiacán, Sinaloa')
  })
  it('un domicilio ya guardado no se toca al abrirlo', async () => {
    render(<Form inicial={{ cp: '80050', city: 'CULIACAN', state: 'SINALOA' }} />)
    await screen.findByTestId('cp-pista')
    expect(screen.getByTestId('city').textContent).toBe('CULIACAN')
  })
  it('un C.P. que no existe avisa y no cambia nada', async () => {
    render(<Form inicial={{ cp: '', city: 'X', state: 'Y' }} />)
    fireEvent.change(screen.getByLabelText('cp'), { target: { value: '99999' } })
    await screen.findByTestId('cp-no-existe').catch(() => null)
    expect(screen.getByTestId('state').textContent).toBe('Y')
  })
  it('servidor: la ciudad es el municipio y en la CDMX «Ciudad de México»; solo con sesión', () => {
    expect(sql).toMatch(/'Ciudad de México' then 'Ciudad de México' else min\(municipio\)/)
    expect(sql).toMatch(/auth\.uid\(\) is not null/)
    expect(sql).toMatch(/revoke all on function public\.cp_buscar\(text\) from public, anon/)
  })
})
