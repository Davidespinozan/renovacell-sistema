// Biblioteca de assets (store COMPARTIDO). Con backend hidrata de `assets` (RLS:
// staff lee; admin/comm o capacidad 'anuncios' gestionan) y create/remove escriben
// write-through. Sin backend, opera sobre el mock. (Real: + Supabase Storage.)
import type { Asset } from '../types'
import { MOCK_ASSETS } from '../mock/comunicacion'
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'
import { makeLive } from './live'
import type { Json } from '../database.types'
import { mensajeDeError, reportarFallo } from './escritura'

export interface AssetInput { key: string; url: string; tags: string[] }

const live = makeLive<Asset>(async () => {
  const { data, error } = await supabase.from('assets')
    .select('id, key, url, uploaded_by, tags, metadata, created_at')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as Asset[]
}, MOCK_ASSETS)

export const subscribe = live.subscribe
export const getSnapshot = live.getSnapshot

// NOMBRE ÚNICO (24 dic 2026, Alberto: «No se guardó: guardar el recurso · Ya existe un registro con esos datos»). En la
// Biblioteca el nombre (key) no se repite; al entregar varios archivos de una solicitud todos llevaban su título y del
// segundo en adelante se rechazaban. Si el nombre ya está, se guarda como «nombre · 2», «nombre · 3»…
export function nombreLibre(base: string, usados: Iterable<string | null>): string {
  const set = new Set(usados)
  if (!set.has(base)) return base
  for (let n = 2; ; n++) { const k = `${base} · ${n}`; if (!set.has(k)) return k }
}

let seq = 0
export function create(input: AssetInput): Asset {
  seq += 1
  const key = nombreLibre(input.key, live.current().map((a) => a.key))
  const row: Asset = {
    id: hasSupabase ? (globalThis.crypto?.randomUUID?.() ?? `as-${seq}`) : `as-${seq}`,
    key, url: input.url, uploaded_by: hasSupabase ? currentUserId() : null,
    tags: input.tags, metadata: { type: 'image' }, created_at: new Date().toISOString(),
  }
  live.setLocal([row, ...live.current()])
  if (hasSupabase) {
    const insertar = (k: string) => supabase.from('assets').insert({
      id: row.id, key: k, url: input.url, uploaded_by: currentUserId(),
      tags: input.tags, metadata: { type: 'image' } as unknown as Json,
    })
    void (async () => {
      let { error } = await insertar(key)
      // otro lo tomó en ese instante (o la lista local iba atrasada): reintenta con una marca corta que no se repite
      if (error?.code === '23505') ({ error } = await insertar(`${key} · ${Date.now().toString(36).slice(-5)}`))
      if (error) reportarFallo('guardar el recurso', mensajeDeError(error))
      live.reload()
    })()
  }
  return row
}

export function remove(id: string) {
  live.setLocal(live.current().filter((a) => a.id !== id))
  if (hasSupabase) supabase.from('assets').delete().eq('id', id).then(({ error }) => { if (error) reportarFallo('eliminar el recurso', mensajeDeError(error)); live.reload() })
}
