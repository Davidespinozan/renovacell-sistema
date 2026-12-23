// SOLICITUDES DE RECURSO (Vista Común / Diseño). El equipo pide artes/recursos
// desde la Vista Común; quien tenga la capability "Diseño" las atiende (en proceso
// → entregado, y sube el resultado a la biblioteca). Con backend (hasSupabase)
// hidrata de `resource_requests` (RLS: staff lee/crea; solo admin o cap 'diseno'
// avanza el estatus) y las mutaciones escriben write-through. Sin backend, mock.
import { notify } from './notificationsStore'
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'
import { makeLive } from './live'
import { mensajeDeError, reportarFallo } from './escritura'
import type { Json } from '../database.types'

export type ResourceStatus = 'solicitado' | 'en_proceso' | 'entregado'
// origin: 'equipo' = lo pidió alguien del equipo; 'propio' = lo planeó Diseño por
// iniciativa propia (un pendiente que nadie solicitó).
export type ResourceOrigin = 'equipo' | 'propio'
export interface ResourceRequest {
  id: string
  title: string
  description: string
  requestedBy: string
  origin: ResourceOrigin
  status: ResourceStatus
  at: string
  assetUrl?: string
  requestedById?: string | null // user_id del solicitante, para avisarle al entregar
  adjuntos?: AdjuntoRecurso[]   // 18 dic 2026 (Roberto): imágenes o PDF de referencia que manda quien pide
}
export interface AdjuntoRecurso { url: string; nombre: string; tipo: string }

const isUuid = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)
const uuid = (): string => (globalThis.crypto?.randomUUID?.() ?? `rr-${Math.random().toString(16).slice(2)}`)

const SEED: ResourceRequest[] = [
  { id: 'rr-sample-1', title: 'Banner para congreso CDMX', description: 'Arte para el stand, línea Home Care.', requestedBy: 'Lucía · Ventas', origin: 'equipo', status: 'solicitado', at: '2026-06-18T16:00:00.000Z' },
  { id: 'rr-sample-2', title: 'Ficha visual Golden Serum', description: 'Una lámina para mostrar a doctores.', requestedBy: 'Dirección', origin: 'equipo', status: 'en_proceso', at: '2026-06-16T12:00:00.000Z' },
  { id: 'rr-sample-3', title: 'Plantillas para redes — julio', description: 'Set de posts mensual (idea propia, sin solicitud).', requestedBy: 'Diseño', origin: 'propio', status: 'solicitado', at: '2026-06-22T09:00:00.000Z' },
]

const live = makeLive<ResourceRequest>(async () => {
  const { data, error } = await supabase.from('resource_requests')
    .select('id, title, description, requested_by, requested_by_id, origin, status, asset_url, created_at, adjuntos')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((r) => ({
    id: r.id, title: r.title, description: r.description ?? '', requestedBy: r.requested_by ?? '',
    origin: (r.origin as ResourceOrigin) ?? 'equipo', status: (r.status as ResourceStatus) ?? 'solicitado',
    at: r.created_at ?? '', assetUrl: r.asset_url ?? undefined, requestedById: (r as { requested_by_id?: string | null }).requested_by_id ?? null,
    adjuntos: Array.isArray((r as { adjuntos?: unknown }).adjuntos) ? (r as unknown as { adjuntos: AdjuntoRecurso[] }).adjuntos : [],
  }))
}, SEED, { refrescarAlVolver: 60_000 })   // AVISO DE DISEÑO (23 dic 2026): el número del menú se pone al día al volver

export const subscribe = live.subscribe
export const getSnapshot = live.getSnapshot
export const reload = live.reload

// AVISO DE DISEÑO (23 dic 2026, Alberto: «no me notifica cuando hay una, que me notifique y que marque así como los
// mensajes»): lo que el equipo pidió y nadie ha tomado. Es el número de Diseño en el menú, la pestaña y el ícono.
export const porTomar = (lista: ResourceRequest[]): number => lista.filter((r) => r.status === 'solicitado' && r.origin === 'equipo').length
/** Etiqueta con la que cada archivo entregado entra a la Biblioteca: así una solicitud puede tener varios. */
export const etiquetaEntrega = (id: string): string => `sol:${id}`

export function addRequest(input: { title: string; description: string; requestedBy: string; origin?: ResourceOrigin; status?: ResourceStatus; adjuntos?: AdjuntoRecurso[] }): ResourceRequest {
  const origin = input.origin ?? 'equipo'
  const r: ResourceRequest = {
    id: hasSupabase ? uuid() : `rr-${Date.now()}`, title: input.title, description: input.description,
    requestedBy: input.requestedBy, origin, status: input.status ?? 'solicitado', at: new Date().toISOString(),
    requestedById: currentUserId(), adjuntos: input.adjuntos ?? [],
  }
  live.setLocal([r, ...live.current()])
  // Solo avisamos cuando es una solicitud del equipo; un pendiente propio de
  // Diseño no necesita notificar a nadie más.
  if (origin === 'equipo') notify({ text: `Nueva solicitud de recurso: ${input.title}`, screen: 'dis_solicitudes' })
  if (hasSupabase) {
    supabase.from('resource_requests').insert({
      id: r.id, title: r.title, description: r.description, requested_by: r.requestedBy,
      requested_by_id: r.requestedById, origin: r.origin, status: r.status,
      ...(r.adjuntos && r.adjuntos.length ? { adjuntos: r.adjuntos as unknown as Json } : {}),
    }).then(({ error }) => { if (error) reportarFallo('registrar la solicitud de recurso', mensajeDeError(error)); live.reload() })
  }
  return r
}

export function setStatus(id: string, status: ResourceStatus) {
  live.setLocal(live.current().map((r) => (r.id === id ? { ...r, status } : r)))
  if (hasSupabase && isUuid(id)) supabase.from('resource_requests').update({ status }).eq('id', id).then(({ error }) => { if (error) reportarFallo('actualizar la solicitud de recurso', mensajeDeError(error)); live.reload() })
}

// Entregar el recurso: adjunta el archivo subido y marca entregado. AVISA al solicitante
// (antes se entregaba y nadie le decía; tenía que volver a entrar a revisar).
export function deliver(id: string, assetUrl: string) {
  const req = live.current().find((r) => r.id === id)
  live.setLocal(live.current().map((r) => (r.id === id ? { ...r, status: 'entregado', assetUrl } : r)))
  if (req?.requestedById) notify({ text: `Tu recurso ya está listo: ${req.title}`, userIds: [req.requestedById], screen: 'comun' })
  if (hasSupabase && isUuid(id)) supabase.from('resource_requests').update({ status: 'entregado', asset_url: assetUrl }).eq('id', id).then(({ error }) => { if (error) reportarFallo('entregar el recurso', mensajeDeError(error)); live.reload() })
}

// Eliminar una solicitud. Reservado a quien gestiona Diseño (RLS lo respalda:
// solo admin o cap 'diseno').
export function remove(id: string) {
  live.setLocal(live.current().filter((r) => r.id !== id))
  if (hasSupabase && isUuid(id)) supabase.from('resource_requests').delete().eq('id', id).then(({ error }) => { if (error) reportarFallo('eliminar la solicitud de recurso', mensajeDeError(error)); live.reload() })
}
