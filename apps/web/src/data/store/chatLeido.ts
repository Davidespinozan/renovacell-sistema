// CHAT DEL EQUIPO · NO LEÍDOS (18 dic 2026, Alberto: «me mandan un mensaje y no hay ningún cambio en el ícono que me
// diga que tengo uno»). Hasta dónde leyó cada quien cada chat; vive en este navegador (por usuario) y lo comparten el
// chat (resalta lo nuevo), el menú («Chat del equipo» con su número) y el ícono de la app (Dock / pestaña).
// No es un acuse de lectura para los demás (esas son las palomitas, del servidor).
import { useSyncExternalStore } from 'react'
import type { Conversation, Message } from '../types'
import { subscribe as chatSubscribe, getConversations, getMessages } from './chatStore'

const clave = (uid: string) => `rc_chat_leido_${uid}`
// «*» = desde cuándo cuenta este navegador: en un dispositivo nuevo no salen como nuevos los mensajes de meses atrás.
const DESDE = '*'

let uidCache = ''
let mapaCache: Record<string, string> = {}
let version = 0
const oyentes = new Set<() => void>()
const emitir = () => { version += 1; oyentes.forEach((f) => f()) }

export function leerLeido(uid: string): Record<string, string> {
  if (uid === uidCache) return mapaCache
  let m: Record<string, string> = {}
  try { m = JSON.parse(localStorage.getItem(clave(uid)) ?? '{}') as Record<string, string> } catch { m = {} }
  if (!m[DESDE] && Object.keys(m).length === 0) {
    m = { [DESDE]: new Date().toISOString() }
    try { localStorage.setItem(clave(uid), JSON.stringify(m)) } catch { /* sin almacenamiento: no pasa nada */ }
  }
  uidCache = uid; mapaCache = m
  return m
}

/** Marca leído el chat hasta `hasta` (fecha del último mensaje visto). No retrocede. */
export function marcarLeido(uid: string, convId: string, hasta: string): void {
  const m = leerLeido(uid)
  if ((m[convId] ?? '') >= hasta) return
  mapaCache = { ...m, [convId]: hasta }
  try { localStorage.setItem(clave(uid), JSON.stringify(mapaCache)) } catch { /* sin almacenamiento: no pasa nada */ }
  emitir()
}

export function noLeidosDe(c: Conversation, msgs: Message[] | undefined, leido: Record<string, string>, meId: string): number {
  const desde = leido[c.id] ?? leido[DESDE] ?? ''
  let n = 0
  for (const m of msgs ?? []) if (m.sender_id !== meId && m.created_at > desde) n += 1
  return n
}

export function totalNoLeidos(convs: Conversation[], porConv: Record<string, Message[]>, leido: Record<string, string>, meId: string): number {
  return convs.reduce((s, c) => s + noLeidosDe(c, porConv[c.id], leido, meId), 0)
}

const suscribir = (f: () => void) => {
  oyentes.add(f)
  const quitarChat = chatSubscribe(f)
  // Otra pestaña del sistema leyó un chat: se refleja aquí también.
  const alGuardar = (e: StorageEvent) => { if (e.key && e.key === clave(uidCache)) { uidCache = ''; emitir() } }
  window.addEventListener('storage', alGuardar)
  return () => { oyentes.delete(f); quitarChat(); window.removeEventListener('storage', alGuardar) }
}

/** Mapa de lectura del usuario, reactivo (el chat lo usa para resaltar lo nuevo). */
export function useLeido(meId: string): Record<string, string> {
  return useSyncExternalStore(suscribir, () => leerLeido(meId), () => leerLeido(meId))
}

let memo = { convs: null as Conversation[] | null, msgs: null as Record<string, Message[]> | null, version: -1, meId: '', n: 0 }
/** Total de mensajes del equipo sin leer (para el menú y el ícono de la app). */
export function useNoLeidosEquipo(meId: string | null | undefined): number {
  const calcular = () => {
    if (!meId) return 0
    const convs = getConversations(); const msgs = getMessages()
    if (memo.convs === convs && memo.msgs === msgs && memo.version === version && memo.meId === meId) return memo.n
    const n = totalNoLeidos(convs, msgs, leerLeido(meId), meId)
    memo = { convs, msgs, version, meId, n }
    return n
  }
  return useSyncExternalStore(suscribir, calcular, calcular)
}
