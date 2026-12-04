// @vitest-environment jsdom
// HORARIOS LIBRES (4 dic 2026, Roberto + Dirección): consulta de solo lectura, sin datos de clientes.
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { HorariosLibres } from './HorariosLibres'
afterEach(cleanup)
const datos = { zona: 'America/Mazatlan', hoy: '2026-12-04', ahora: '', salida: '2026-12-04', antes_de_corte: true, corte: '15:30', cupo: 1, intervalo_min: 30, margen_min: 0, franjas: [],
  dias: [{ fecha: '2026-12-05', dia_semana: 6, disponibles: 1, slots: [{ inicio: '10:00', fin: '10:30', ocupados: 0, cupo: 1, disponible: true }, { inicio: '10:30', fin: '11:00', ocupados: 1, cupo: 1, disponible: false, motivo: 'OCUPADO' as const }] }] }
describe('Horarios libres', () => {
  it('muestra libres y ocupados y no deja elegir', async () => {
    render(<HorariosLibres cargar={async () => ({ ok: true, data: datos })} />)
    const libre = await screen.findByTestId('horario-2026-12-05-10:00')
    expect(libre.textContent).toMatch(/libre/)
    expect(screen.getByTestId('horario-2026-12-05-10:30').textContent).toMatch(/ocupado/)
    fireEvent.click(libre)
    expect(libre.textContent).not.toMatch(/elegido/)
    expect(screen.getByTestId('horario-pie').textContent).toMatch(/se puede apartar al hacer la venta/)
  })
  it('está en Herramientas de Ventas y en Envíos de Dirección', () => {
    const roles = readFileSync(resolve(__dirname, '../../app/roles.ts'), 'utf8')
    expect(roles).toMatch(/g_herr_ven: \[[^\n]*horarios_libres/)
    expect(roles).toMatch(/g_envios: \[[^\n]*horarios_libres/)
  })
})
