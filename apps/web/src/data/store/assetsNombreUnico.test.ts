// NOMBRE ÚNICO EN LA BIBLIOTECA (24 dic 2026, Alberto: «No se guardó: guardar el recurso · Ya existe un registro con esos
// datos» al entregar varias fotos de una solicitud). La tabla `assets` tiene UNIQUE (key): cada archivo debe quedar guardado.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const guardados = new Map<string, string>()   // key → url, como la tabla real con su UNIQUE (key)
const fallos: string[] = []
vi.mock('../../lib/supabase', () => ({
  hasSupabase: true,
  currentUserId: () => 'u-1',
  supabase: {
    from: () => ({
      select: () => ({ order: async () => ({ data: [], error: null }) }),
      insert: async (row: { key: string; url: string }) => {
        if (guardados.has(row.key)) return { error: { code: '23505', message: 'duplicate key value violates unique constraint "assets_key_key"' } }
        guardados.set(row.key, row.url); return { error: null }
      },
    }),
  },
}))
vi.mock('./escritura', () => ({ mensajeDeError: (e: { message: string }) => e.message, reportarFallo: (q: string) => { fallos.push(q) } }))

import { create, nombreLibre } from './assetsStore'

beforeEach(() => { guardados.clear(); fallos.length = 0 })

describe('Biblioteca: el nombre no se repite', () => {
  it('nombreLibre numera a partir del 2', () => {
    expect(nombreLibre('Foto', [])).toBe('Foto')
    expect(nombreLibre('Foto', ['Foto'])).toBe('Foto · 2')
    expect(nombreLibre('Foto', ['Foto', 'Foto · 2'])).toBe('Foto · 3')
  })
  it('tres archivos de la misma solicitud se guardan los tres, sin error', async () => {
    const t = 'FOTO EN EL REFRIGERADOR DE NABOTA'
    ;['a', 'b', 'c'].forEach((u) => create({ key: t, url: u, tags: ['recurso', 'sol:1'] }))
    await vi.waitFor(() => expect(guardados.size).toBe(3))
    expect([...guardados.keys()]).toEqual([t, `${t} · 2`, `${t} · 3`])
    expect(fallos).toEqual([])
  })
  it('si el nombre ya existía en la base sin que la lista lo supiera, reintenta y lo guarda', async () => {
    guardados.set('Foto del Nabota', 'vieja')
    create({ key: 'Foto del Nabota', url: 'nueva', tags: ['recurso'] })
    await vi.waitFor(() => expect(guardados.size).toBe(2))
    expect([...guardados.entries()].find(([, u]) => u === 'nueva')?.[0]).toMatch(/^Foto del Nabota · \w+$/)
    expect(fallos).toEqual([])
  })
})
