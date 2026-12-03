// Chat interno de staff. Con backend (hasSupabase) hidrata de `conversations` y
// `messages` (RLS: solo staff; DM propio o grupo de tu área; los DOCTORES no ven
// nada) y recibe mensajes EN VIVO por Supabase Realtime (postgres_changes). Las
// mutaciones escriben write-through (optimista + insert; el eco de Realtime se
// deduplica por id). Sin backend, opera sobre el mock. El hook useChat no cambia.
import type { Adjunto, Conversation, Message } from '../types'
import type { Json } from '../database.types'
import { CURRENT_USER as MOCK_ME, MOCK_CONVERSATIONS, MOCK_MESSAGES } from '../mock/chat'
import { isStaffUser } from '../mock/users'
import { getSnapshot as directorySnapshot, subscribe as directorySubscribe } from './directoryStore'
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'
import { alCambiarSesion } from '../../lib/sesion'
import { notify } from './notificationsStore'
import { CHAT_SCREEN } from '../../app/roles'
import { mensajeDeError, reportarFallo } from './escritura'
import { BUCKET_EQUIPO, claseDe, etiquetaAdjunto, problemaArchivo, rutaAdjunto, tipoDe } from '../ops/adjuntosEquipo'

const uuid = (): string => (globalThis.crypto?.randomUUID?.() ?? `c-${Math.random().toString(16).slice(2)}`)
const isUuid = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)

// Usuario en sesión del chat. Se SINCRONIZA con la sesión real (id = auth.uid(),
// nombre = perfil del usuario logueado) vía setCurrentUser(), que llama useChat en
// cada render. Antes tomaba un nombre genérico ("Tú") y a veces el id no coincidía,
// por eso los mensajes salían sin distinguir al remitente.
export const CURRENT_USER = {
  id: hasSupabase ? (currentUserId() ?? 'me') : MOCK_ME.id,
  name: MOCK_ME.name,
}

// Atado a la sesión: el hook lo actualiza con el usuario realmente logueado.
export function setCurrentUser(u: { id?: string | null; name?: string | null }) {
  if (u.id) CURRENT_USER.id = u.id
  if (u.name) CURRENT_USER.name = u.name
}

let conversations: Conversation[] = hasSupabase ? [] : [...MOCK_CONVERSATIONS]
let messages: Record<string, Message[]> = hasSupabase ? {} : { ...MOCK_MESSAGES }
let seq = 9000

const listeners = new Set<() => void>()

// Nombre del otro miembro de un DM (para el título, correcto para AMBOS lados). Sale del directorio del staff
// (`staff_directory`, legible por todo el staff), no de `profiles`: el perfil ajeno solo lo lee Dirección, y con él
// Almacén veía el título guardado por quien abrió el chat — su PROPIO nombre — como si hablara consigo mismo.
export function dmTitle(conv: Conversation, meId: string = CURRENT_USER.id, meName: string = CURRENT_USER.name): string | null {
  if (conv.kind !== 'dm') return conv.title
  const otherId = conv.member_ids.find((m) => m !== meId)
  const other = directorySnapshot().find((u) => u.id === otherId)
  if (other) return other.name
  // Sin directorio todavía: el título guardado solo sirve si no es el mío.
  return conv.title && conv.title !== meName ? conv.title : 'Mensaje directo'
}

function sortedConvs(): Conversation[] {
  return [...conversations]
    .map((c) => (c.kind === 'dm' && hasSupabase ? { ...c, title: dmTitle(c) } : c))
    .sort((a, b) => {
      const ta = a.last_message_at ?? a.created_at
      const tb = b.last_message_at ?? b.created_at
      return ta < tb ? 1 : -1
    })
}

let snapConvs = sortedConvs()
let snapMsgs = messages

function emit() {
  snapConvs = sortedConvs()
  snapMsgs = { ...messages }
  listeners.forEach((l) => l())
}

export function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
export const getConversations = (): Conversation[] => snapConvs
export const getMessages = (): Record<string, Message[]> => snapMsgs

// Ventana del chat: los mensajes más recientes que se cargan al abrir. El historial
// anterior sigue en la base; no se trae al navegador.
const MENSAJES_RECIENTES = 2000

// ---- Hidratación + Realtime (solo con backend) ----
async function hydrate() {
  if (!hasSupabase) return
  CURRENT_USER.id = currentUserId() ?? CURRENT_USER.id
  const me = directorySnapshot().find((u) => u.id === CURRENT_USER.id)
  if (me) CURRENT_USER.name = me.name
  const [{ data: convs, error: ce }, { data: msgs, error: me2 }] = await Promise.all([
    supabase.from('conversations').select('id, kind, title, area, member_ids, created_at, last_message_at'),
    // Se piden los MÁS RECIENTES (descendente + tope) y se reordenan abajo. Antes iba
    // ascendente y sin tope: al pasar de 1,000 mensajes PostgREST habría devuelto los más
    // VIEJOS, y los mensajes nuevos habrían desaparecido del chat al recargar.
    supabase.from('messages').select('id, conversation_id, sender_id, sender_name, body, adjunto, responde_a, created_at')
      .order('created_at', { ascending: false }).order('id').limit(MENSAJES_RECIENTES),
  ])
  if (ce || me2) { console.warn('[chat] hydrate', ce?.message ?? me2?.message); return }
  conversations = (convs ?? []) as unknown as Conversation[]
  const map: Record<string, Message[]> = {}
  // Llegaron del más nuevo al más viejo: se invierten para que cada conversación quede en orden de lectura.
  ;[...(msgs ?? [])].reverse().forEach((m) => { (map[m.conversation_id] ??= []).push(m as unknown as Message) })
  messages = map
  emit()
}

function pushRealtime(m: Message) {
  const arr = messages[m.conversation_id] ?? []
  if (arr.some((x) => x.id === m.id)) return // ya está (eco de mi propio envío)
  messages = { ...messages, [m.conversation_id]: [...arr, m] }
  conversations = conversations.map((c) => (c.id === m.conversation_id ? { ...c, last_message_at: m.created_at } : c))
  emit()
}

// Quita un mensaje por id (borrado en vivo desde otro cliente o el propio).
function removeMessageLocal(id: string) {
  let changed = false
  const next: Record<string, Message[]> = {}
  for (const [conv, arr] of Object.entries(messages)) {
    const filtered = arr.filter((x) => x.id !== id)
    if (filtered.length !== arr.length) changed = true
    next[conv] = filtered
  }
  if (changed) { messages = next; emit() }
}

// Realtime: el postgres_changes sobre tablas con RLS necesita el TOKEN del usuario
// (si el socket va con la anon key, el RLS filtra todo y no llegan eventos). Por eso
// hacemos realtime.setAuth(token) antes de suscribir y en cada refresh de token.
let chatChannel: ReturnType<typeof supabase.channel> | null = null
async function ensureRealtime() {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return
  supabase.realtime.setAuth(token)
  if (chatChannel) return
  chatChannel = supabase.channel('rc-chat')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => pushRealtime(payload.new as unknown as Message))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (payload) => { const id = (payload.old as { id?: string })?.id; if (id) removeMessageLocal(id) })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversations' }, () => hydrate())
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'conversations' }, () => hydrate())
    // GRUPOS · al renombrar o cambiar integrantes (quien entra lo ve aparecer sin recargar).
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations' }, () => hydrate())
    .subscribe()
}

if (hasSupabase) {
  // El directorio llega después que las conversaciones: al cargar, se recalculan los títulos de los directos.
  directorySubscribe(() => emit())
  hydrate()
  ensureRealtime()
  alCambiarSesion((_e, uid) => {
    if (uid) { hydrate(); ensureRealtime() }
    else { conversations = []; messages = {}; emit() }
  })
}

export function sendMessage(conversationId: string, body: string, respondeA: string | null = null) {
  const trimmed = body.trim()
  if (!trimmed) return
  seq += 1
  const now = new Date().toISOString()
  const senderId = hasSupabase ? (currentUserId() ?? CURRENT_USER.id) : CURRENT_USER.id
  const id = hasSupabase ? uuid() : `m-${seq}`
  const msg: Message = {
    id, conversation_id: conversationId, sender_id: senderId,
    sender_name: CURRENT_USER.name, body: trimmed, created_at: now, ...(respondeA ? { responde_a: respondeA } : {}),
  }
  messages = { ...messages, [conversationId]: [...(messages[conversationId] ?? []), msg] }
  conversations = conversations.map((c) => (c.id === conversationId ? { ...c, last_message_at: now } : c))
  emit()
  if (hasSupabase) {
    supabase.from('messages').insert({ id, conversation_id: conversationId, sender_id: senderId, sender_name: CURRENT_USER.name, body: trimmed, ...(respondeA && isUuid(respondeA) ? { responde_a: respondeA } : {}) })
      .then(({ error }) => {
        // Si el envío falla (RLS/red), quita el mensaje optimista (no fingir envío).
        if (error) { reportarFallo('enviar tu mensaje', mensajeDeError(error)); messages = { ...messages, [conversationId]: (messages[conversationId] ?? []).filter((x) => x.id !== id) }; emit() }
        else notifyMembers(conversationId, senderId, trimmed)
      })
  }
}

// EQUIPO-ADJUNTOS · manda un archivo (con texto opcional). Primero se SUBE al bucket privado (la base solo deja subir
// a quien puede leer la conversación, en su carpeta) y después se guarda el mensaje que lo adjunta. Mientras sube, el
// mensaje se ve con "Subiendo…"; si algo falla, se quita y se dice por qué. Devuelve el problema o null.
export async function sendAttachment(conversationId: string, file: File, texto = ''): Promise<string | null> {
  const problema = problemaArchivo(file)
  if (problema) return problema
  const tipo = tipoDe(file.name, file.type)
  const clase = claseDe(tipo) as Adjunto['clase']
  const senderId = hasSupabase ? (currentUserId() ?? CURRENT_USER.id) : CURRENT_USER.id
  seq += 1
  const id = hasSupabase ? uuid() : `m-${seq}`
  const body = texto.trim()
  const path = hasSupabase ? rutaAdjunto(conversationId, senderId, id, file.name) : URL.createObjectURL(file)
  const adjunto: Adjunto = { path, nombre: file.name.slice(0, 200), tipo, tamano: file.size, clase }
  const now = new Date().toISOString()
  const msg: Message = { id, conversation_id: conversationId, sender_id: senderId, sender_name: CURRENT_USER.name, body, adjunto, created_at: now, subiendo: hasSupabase }
  messages = { ...messages, [conversationId]: [...(messages[conversationId] ?? []), msg] }
  conversations = conversations.map((c) => (c.id === conversationId ? { ...c, last_message_at: now } : c))
  emit()
  if (!hasSupabase) return null
  const quitar = () => { messages = { ...messages, [conversationId]: (messages[conversationId] ?? []).filter((x) => x.id !== id) }; emit() }
  const up = await supabase.storage.from(BUCKET_EQUIPO).upload(path, file, { contentType: tipo, upsert: false })
  if (up.error) { quitar(); return `No se pudo subir «${file.name}»: ${mensajeDeError(up.error)}` }
  const { error } = await supabase.from('messages').insert({ id, conversation_id: conversationId, sender_id: senderId, sender_name: CURRENT_USER.name, body, adjunto: adjunto as unknown as Json })
  if (error) {
    quitar(); void supabase.storage.from(BUCKET_EQUIPO).remove([path])
    return `No se pudo mandar «${file.name}»: ${mensajeDeError(error)}`
  }
  messages = { ...messages, [conversationId]: (messages[conversationId] ?? []).map((x) => (x.id === id ? { ...x, subiendo: false } : x)) }
  emit()
  notifyMembers(conversationId, senderId, body || etiquetaAdjunto(adjunto))
  return null
}

// Avisa a los DEMÁS miembros de la conversación que hay mensaje nuevo.
// - Dirigido a personas (no a roles): un directo queda entre sus participantes.
// - Nunca se avisa a quien escribió.
// - Lleva un adelanto corto para que el aviso sea útil sin abrir el chat. La
//   audiencia del aviso es la misma que la del mensaje, así que no expone de más.
function notifyMembers(conversationId: string, senderId: string, body: string) {
  const conv = conversations.find((c) => c.id === conversationId)
  if (!conv) return
  const destinatarios = (conv.member_ids ?? []).filter((uid) => uid && uid !== senderId)
  if (destinatarios.length === 0) return
  const donde = conv.kind === 'dm' ? 'mensaje directo' : (conv.title ?? 'un grupo')
  const adelanto = body.length > 70 ? `${body.slice(0, 70)}…` : body
  notify({
    text: `${CURRENT_USER.name} · ${donde}: ${adelanto}`,
    screen: CHAT_SCREEN.key,
    userIds: destinatarios,
  })
}

// Abre el DM con un usuario; si no existe, lo crea. Devuelve el id o null.
// DEFENSA: solo DMs con STAFF (lo garantizan el directorio staff + la RLS).
export function ensureDirect(user: { id: string; name: string }): string | null {
  if (hasSupabase) {
    const me = currentUserId()
    if (!me) return null
    const existing = conversations.find((c) => c.kind === 'dm' && c.member_ids.includes(user.id) && c.member_ids.includes(me))
    if (existing) return existing.id
    const id = uuid()
    const now = new Date().toISOString()
    const conv: Conversation = { id, kind: 'dm', title: user.name, area: null, member_ids: [me, user.id], created_at: now, last_message_at: now }
    conversations = [conv, ...conversations]
    if (!messages[id]) messages = { ...messages, [id]: [] }
    emit()
    supabase.from('conversations').insert({ id, kind: 'dm', title: user.name, member_ids: [me, user.id] })
      .then(({ error }) => { if (error) reportarFallo('abrir la conversación', mensajeDeError(error)); hydrate() })
    return id
  }
  // ---- mock ----
  if (!isStaffUser(user.id)) return null
  const existing = conversations.find((c) => c.kind === 'dm' && c.member_ids.includes(user.id))
  if (existing) return existing.id
  seq += 1
  const id = `dm-${seq}`
  const now = new Date().toISOString()
  const conv: Conversation = { id, kind: 'dm', title: user.name, area: null, member_ids: [CURRENT_USER.id, user.id], created_at: now, last_message_at: now }
  conversations = [conv, ...conversations]
  if (!messages[id]) messages = { ...messages, [id]: [] }
  emit()
  return id
}

// Borra un mensaje (el RLS permite el propio; admin cualquiera). Revierte si falla.
export function deleteMessage(conversationId: string, messageId: string) {
  const prev = messages[conversationId] ?? []
  const archivo = prev.find((m) => m.id === messageId)?.adjunto?.path
  messages = { ...messages, [conversationId]: prev.filter((m) => m.id !== messageId) }
  emit()
  if (hasSupabase && isUuid(messageId)) supabase.from('messages').delete().eq('id', messageId)
    .then(({ error }) => {
      if (error) { reportarFallo('borrar el mensaje', mensajeDeError(error)); messages = { ...messages, [conversationId]: prev }; emit(); return }
      // Con el mensaje se va su archivo (la base solo deja borrarlo a quien lo subió o a Dirección).
      if (archivo) void supabase.storage.from(BUCKET_EQUIPO).remove([archivo])
    })
}

// Borra una conversación completa (DM: cualquier miembro; grupo: solo admin).
// Los mensajes caen por ON DELETE CASCADE. Revierte si el backend lo rechaza.
export function deleteConversation(conversationId: string) {
  const prevConvs = conversations
  const prevMsgs = messages
  conversations = conversations.filter((c) => c.id !== conversationId)
  const { [conversationId]: _drop, ...rest } = messages
  messages = rest
  emit()
  if (hasSupabase && isUuid(conversationId)) supabase.from('conversations').delete().eq('id', conversationId)
    .then(({ error }) => { if (error) { reportarFallo('borrar la conversación', mensajeDeError(error)); conversations = prevConvs; messages = prevMsgs; emit() } })
}

// ── GRUPOS DEL EQUIPO «como WhatsApp» (3 dic 2026, Alberto) ─────────────────────────────────────────────────────────
// Grupo con nombre y personas elegidas (area = 'miembros'): solo sus integrantes lo ven. Las altas y cambios los hace el
// servidor (chat_grupo_crear / chat_grupo_editar / chat_grupo_salir), que valida que seas integrante y del equipo.
export const esGrupoElegido = (c: Conversation | null | undefined): boolean => !!c && c.kind === 'group' && c.area === 'miembros'
export type ResultadoGrupo = { ok: true; id: string } | { ok: false; error: string }
const sinCodigo = (m: string): string => m.replace(/^[A-Z_]+:\s*/, '')
const tituloLimpio = (t: string): string => t.replace(/\s+/g, ' ').trim().slice(0, 60)

export async function crearGrupo(titulo: string, miembros: string[]): Promise<ResultadoGrupo> {
  const t = tituloLimpio(titulo)
  if (!t) return { ok: false, error: 'Ponle nombre al grupo.' }
  const otros = [...new Set(miembros)].filter((id) => id !== CURRENT_USER.id)
  if (otros.length === 0) return { ok: false, error: 'Elige al menos a una persona del equipo.' }
  if (hasSupabase) {
    const { data, error } = await supabase.rpc('chat_grupo_crear' as never, { p_titulo: t, p_miembros: otros } as never)
    if (error) return { ok: false, error: sinCodigo(mensajeDeError(error, 'comando')) }
    await hydrate()
    return { ok: true, id: data as unknown as string }
  }
  seq += 1
  const id = `g-${seq}`; const now = new Date().toISOString()
  conversations = [{ id, kind: 'group', title: t, area: 'miembros', member_ids: [CURRENT_USER.id, ...otros], created_at: now, last_message_at: now }, ...conversations]
  messages = { ...messages, [id]: [] }
  emit()
  return { ok: true, id }
}

export async function editarGrupo(id: string, cambios: { titulo?: string; agregar?: string[]; quitar?: string[] }): Promise<ResultadoGrupo> {
  const conv = conversations.find((c) => c.id === id)
  if (!conv || !esGrupoElegido(conv)) return { ok: false, error: 'Ese grupo ya no existe.' }
  const titulo = cambios.titulo === undefined ? undefined : tituloLimpio(cambios.titulo)
  if (titulo === '') return { ok: false, error: 'Ponle nombre al grupo.' }
  const quitar = cambios.quitar ?? []; const agregar = cambios.agregar ?? []
  const quedan = [...new Set([...conv.member_ids, ...agregar])].filter((m) => !quitar.includes(m))
  if (quedan.length < 2) return { ok: false, error: 'El grupo necesita al menos a otra persona.' }
  if (hasSupabase) {
    const { error } = await supabase.rpc('chat_grupo_editar' as never, { p_conv: id, p_titulo: titulo ?? null, p_agregar: agregar, p_quitar: quitar } as never)
    if (error) return { ok: false, error: sinCodigo(mensajeDeError(error, 'comando')) }
    await hydrate()
    return { ok: true, id }
  }
  conversations = conversations.map((c) => (c.id === id ? { ...c, member_ids: quedan, title: titulo ?? c.title } : c))
  emit()
  return { ok: true, id }
}

export async function salirGrupo(id: string): Promise<ResultadoGrupo> {
  const conv = conversations.find((c) => c.id === id)
  if (!conv || !esGrupoElegido(conv)) return { ok: false, error: 'Ese grupo ya no existe.' }
  if (hasSupabase) {
    const { error } = await supabase.rpc('chat_grupo_salir' as never, { p_conv: id } as never)
    if (error) return { ok: false, error: sinCodigo(mensajeDeError(error, 'comando')) }
  }
  conversations = conversations.filter((c) => c.id !== id)
  const { [id]: _fuera, ...resto } = messages
  messages = resto
  emit()
  return { ok: true, id }
}
