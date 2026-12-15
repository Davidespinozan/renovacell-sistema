// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderWithRole } from '../../test/utils'
import { ConfiguracionInicio, GRUPOS_CONFIG, filtrarConfig, estadosConfig } from './ConfiguracionInicio'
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
  it('abre la pantalla ahí mismo y «Toda la configuración» regresa', () => {
    renderWithRole(<ConfiguracionInicio pantalla={(k) => <div data-testid="pantalla">{k}</div>} />)
    fireEvent.click(screen.getByText('Asesora IA'))
    expect(screen.getByTestId('pantalla').textContent).toBe('av_ia')
    fireEvent.click(screen.getByTestId('cfg-volver'))
    expect(screen.getByText('Tu empresa')).toBeTruthy()
  })
  it('cada renglón tiene pantalla en el registro', () => {
    for (const g of GRUPOS_CONFIG) for (const i of g.items) expect(SCREENS[i.key], i.key).toBeTruthy()
  })
  it('Configuración no tiene pestañas y cada clave de su grupo tiene renglón en la portada', () => {
    const claves = new Set(GRUPOS_CONFIG.flatMap((g) => g.items.map((i) => i.key)))
    for (const x of SUBPANTALLAS.g_sistema) if (x.key !== 'cfg_inicio') expect(claves.has(x.key), x.key).toBe(true)
  })
  it('Empresa y pagos se parte: cada renglón abre solo su sección', () => {
    renderWithRole(<ConfiguracionInicio pantalla={(k, sec) => <div data-testid="pantalla">{k}:{sec}</div>} />)
    fireEvent.click(screen.getByText('Cuentas y tarjetas'))
    expect(screen.getByTestId('pantalla').textContent).toBe('av_config:cuentas')
    fireEvent.click(screen.getByTestId('cfg-volver'))
    fireEvent.click(screen.getByText('Origen de envíos'))
    expect(screen.getByTestId('pantalla').textContent).toBe('av_config:origen')
    const secs = GRUPOS_CONFIG.flatMap((g) => g.items).filter((i) => i.key === 'av_config').map((i) => i.seccion).sort()
    expect(secs).toEqual(['aviso', 'cuentas', 'empaques', 'empresa', 'entrega', 'importar', 'origen', 'pagos_linea'])
  })
  it('dice cómo está cada cosa y qué falta', () => {
    const e = estadosConfig({ razon_social: 'RENOVACELL', rfc: 'REN010101AAA', regimen_fiscal: '601', cp: '83000', shipping_city: 'Hermosillo' },
      [{ bank_name: 'BanBajío', active: true, is_default: true }, { bank_name: 'BBVA', active: false }], [])
    expect(e['av_config:empresa']).toEqual({ texto: 'RENOVACELL · RFC REN010101AAA' })
    expect(e['av_config:origen'].falta).toBe(true)
    expect(e['av_config:origen'].texto).toMatch(/calle, C\.P\./)
    expect(e['av_config:cuentas'].texto).toBe('1 cuenta activa · principal BanBajío')
    expect(estadosConfig({ razon_social: '', rfc: '' }, [], [])).toEqual({})   // sin cargar: no alarma
  })
  it('Difusiones y correos tiene entrada propia', () => {
    expect(SUBPANTALLAS.g_difusiones.map((x) => x.key)).toEqual(['difusiones', 'av_mensajes'])
  })
})
