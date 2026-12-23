// @vitest-environment jsdom
// SOLICITUDES DE DISEÑO (23 dic 2026, Alberto: «no puedo subir más de una imagen y no me notifica cuando hay una, que me
// notifique y que marque así como los mensajes»). Varias imágenes al entregar (y «Agregar más» después) y el número de
// solicitudes por tomar en el menú, también con «Más» cerrada.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'

const h = vi.hoisted(() => ({ n: 0 }))
vi.mock('../lib/uploads', async (orig) => ({
  ...(await orig<typeof import('../lib/uploads')>()),
  subirArchivo: vi.fn(async (f: File) => (f.name.startsWith('falla') ? { ok: false, error: 'No se pudo subir el archivo.' } : { ok: true, url: `https://x/design/${++h.n}-${f.name}` })),
}))
vi.mock('../auth/RoleContext', () => ({ useRole: () => ({ role: 'warehouse', screen: 'inicio', setScreen: vi.fn(), user: { name: 'Alberto', email: 'a@x' }, logout: vi.fn(),
  capabilities: ['diseno'], vistaPrevia: null, verComo: vi.fn(), multirol: false }) }))
import { Solicitudes } from './Solicitudes'
import { Sidebar } from '../app/Sidebar'
import { entregablesDe } from '../app/AdjuntosRecurso'
import { porTomar, type ResourceRequest } from '../data/store/resourcesStore'
import { cuerpoAviso } from '../app/avisoDiseno'

beforeEach(() => { cleanup(); try { localStorage.clear() } catch { /* sin almacenamiento */ } })
const archivo = (nombre: string) => new File(['x'], nombre, { type: nombre.endsWith('.pdf') ? 'application/pdf' : 'image/png' })
const fila = (titulo: string) => screen.getByText(titulo).closest('[data-testid="sol-fila"]') as HTMLElement

describe('Diseño · entregar varias imágenes', () => {
  it('«Subir y entregar» acepta varios archivos: todos quedan en la entrega y en la Biblioteca', async () => {
    render(<Solicitudes />)
    const f = fila('Ficha visual Golden Serum')   // sembrada «En proceso»
    const input = within(f).getByTestId('sol-entregar') as HTMLInputElement
    expect(input.multiple).toBe(true)
    fireEvent.change(input, { target: { files: [archivo('a.png'), archivo('b.png'), archivo('c.pdf')] } })
    await waitFor(() => expect(screen.getByText(/3 archivos entregados · disponible en la Biblioteca/)).toBeTruthy())
    fireEvent.click(screen.getByText(/^Entregados ·/))   // entregada, pasa de «Abiertos» a «Entregados»
    const entregados = within(fila('Ficha visual Golden Serum')).getByTestId('sol-entregados')
    expect(entregados.textContent).toMatch(/Entregado · 3 archivos/)
    expect(within(entregados).getAllByTestId('rr-adjunto')).toHaveLength(3)
  })

  it('ya entregada, «Agregar más» suma archivos; si uno falla se dice cuál quedó pendiente', async () => {
    render(<Solicitudes />)
    fireEvent.click(screen.getByText(/^Entregados ·/))
    const agregar = within(fila('Ficha visual Golden Serum')).getByTestId('sol-agregar') as HTMLInputElement
    fireEvent.change(agregar, { target: { files: [archivo('d.png'), archivo('falla.png')] } })
    await waitFor(() => expect(screen.getByText(/Archivo agregado · uno no se pudo subir/)).toBeTruthy())
    expect(within(within(fila('Ficha visual Golden Serum')).getByTestId('sol-entregados')).getAllByTestId('rr-adjunto')).toHaveLength(4)
  })
})

describe('Diseño · el número de solicitudes por tomar (como los mensajes)', () => {
  it('cuenta solo lo que el equipo pidió y nadie ha tomado', () => {
    const r = (status: ResourceRequest['status'], origin: ResourceRequest['origin']) => ({ id: status + origin, title: 't', description: '', requestedBy: 'x', origin, status, at: '' })
    expect(porTomar([r('solicitado', 'equipo'), r('solicitado', 'equipo'), r('solicitado', 'propio'), r('en_proceso', 'equipo'), r('entregado', 'equipo')])).toBe(2)
  })

  it('con «Más» cerrada el número va en el encabezado; abierta, junto a «Diseño»', () => {
    render(<Sidebar />)
    const mas = screen.getByTestId('seccion-Más')
    expect(within(mas).getByTestId('seccion-diseno-por-tomar').textContent).toBe('1')   // «Banner para congreso CDMX»
    fireEvent.click(mas)
    expect(screen.queryByTestId('seccion-diseno-por-tomar')).toBeNull()
    expect(screen.getByText('Diseño').closest('a')?.querySelector('[data-testid="menu-diseno-por-tomar"]')?.textContent).toBe('1')
  })
})

describe('Diseño · piezas', () => {
  it('entregas de antes (un solo archivo en asset_url) se siguen viendo; las nuevas se juntan por su etiqueta', () => {
    expect(entregablesDe({ id: 'r1', title: 'Viejo', assetUrl: 'https://x/a.png' }, [])).toEqual([{ url: 'https://x/a.png', nombre: 'Imagen 1', tipo: 'image/*' }])
    const lib = [{ url: 'https://x/b.pdf', tags: ['recurso', 'sol:r1'], created_at: '2026-12-23T10:00:01Z' }, { url: 'https://x/a.png', tags: ['recurso', 'sol:r1'], created_at: '2026-12-23T10:00:00Z' }, { url: 'https://x/z.png', tags: ['recurso', 'sol:otra'], created_at: '' }]
    expect(entregablesDe({ id: 'r1', title: 'Nuevo', assetUrl: 'https://x/a.png' }, lib).map((a) => a.url)).toEqual(['https://x/a.png', 'https://x/b.pdf'])
  })
  it('el aviso en la computadora dice solo qué se pidió', () => {
    expect(cuerpoAviso('Nueva solicitud de recurso: AVISO DE DÍAS INHÁBILES')).toBe('AVISO DE DÍAS INHÁBILES')
  })
})
