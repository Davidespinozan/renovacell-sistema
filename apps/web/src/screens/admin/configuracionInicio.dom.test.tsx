// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderWithRole } from '../../test/utils'
import { ConfiguracionInicio, GRUPOS_CONFIG, filtrarConfig } from './ConfiguracionInicio'
import { SUBPANTALLAS } from '../../app/roles'
import { SCREENS } from '../registry'

describe('Toda la configuración', () => {
  it('cada renglón abre una pantalla que existe', () => {
    for (const g of GRUPOS_CONFIG) for (const i of g.items) expect(!!SCREENS[i.key] || Object.values(SUBPANTALLAS).some((xs) => xs.some((x) => x.key === i.key)), i.key).toBe(true)
  })
  it('el buscador filtra sin acentos', () => {
    const r = filtrarConfig(GRUPOS_CONFIG, 'comision')
    expect(r.flatMap((g) => g.items.map((i) => i.titulo))).toEqual(['Metas y comisiones'])
  })
  it('es la primera pestaña de Configuración y muestra los grupos', () => {
    expect(SUBPANTALLAS.g_sistema[0].key).toBe('cfg_inicio')
    renderWithRole(<ConfiguracionInicio />)
    expect(screen.getByText('Tu empresa')).toBeTruthy()
    fireEvent.change(screen.getByTestId('cfg-buscar'), { target: { value: 'zzz' } })
    expect(screen.getByText(/Nada coincide/)).toBeTruthy()
  })
  it('Difusiones y correos tiene entrada propia', () => {
    expect(SUBPANTALLAS.g_difusiones.map((x) => x.key)).toEqual(['difusiones', 'av_mensajes'])
  })
})
