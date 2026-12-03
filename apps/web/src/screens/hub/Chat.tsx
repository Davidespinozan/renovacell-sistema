// CHAT interno (hub) — con el mismo lenguaje visual del chat de mensajería (piel rc-chat--wa): lista de chats con
// foto, adelanto, hora y no leídos; hilo con encabezado verde, separadores de día, burbujas con cola, hora dentro de
// la burbuja y nombre del autor en los grupos. En escritorio lista y hilo van lado a lado; en teléfono, uno a la vez.
// Solo staff (grupos por área + directos). EQUIPO-ADJUNTOS (3 nov 2026): imágenes, videos y documentos con el clip.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { confirmar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Users, Send, MessageCircle, Plus, Search, X, ArrowLeft, Trash2, CheckCheck, Paperclip, FileText, Download, Loader2, Reply, Check, LogOut, Settings } from 'lucide-react'
import { esGrupoElegido } from '../../data/store/chatStore'
import { useDeslizarResponder } from '../chat/deslizarResponder'
import { textoCita } from '../../data/ops/chat'
import { UserAvatar } from '../../app/UserAvatar'
import { useChat } from '../../data/hooks/useChat'
import { useUsers, type DirectoryUser } from '../../data/hooks/useUsers'
import { useRole } from '../../auth/RoleContext'
import { useIntento, consumirIntento } from '../../data/store/navIntentStore'
import { conEnlaces } from '../chat/ChatCanonico'
import { cuandoLista, diaDe, horaDe } from '../../lib/cuando'
import type { Adjunto, Conversation, Message } from '../../data/types'
import { useSoltarArchivos } from '../../app/useSoltarArchivos'
import { ACEPTA, etiquetaAdjunto, pesoLegible, urlAdjunto } from '../../data/ops/adjuntosEquipo'
import { textoEscribiendo, useLecturasEquipo, vistoPor, type ClienteLecturas, type Lector } from '../../data/ops/lecturasEquipo'

// Color estable por persona para su nombre dentro de un grupo (como en un mensajero).
const COLORES_AUTOR = ['#0b7a3e', '#1f6fb2', '#a0522d', '#7b3fa0', '#b8860b', '#c2185b', '#00838f']
const colorAutor = (id: string): string => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORES_AUTOR[h % COLORES_AUTOR.length] }

// Hasta dónde leyó cada quien cada chat. Vive en este navegador (por usuario): sirve para resaltar lo nuevo, no es
// un acuse de lectura para los demás.
const claveLeido = (uid: string) => `rc_chat_leido_${uid}`
const leerLeido = (uid: string): Record<string, string> => { try { return JSON.parse(localStorage.getItem(claveLeido(uid)) ?? '{}') as Record<string, string> } catch { return {} } }
const guardarLeido = (uid: string, m: Record<string, string>) => { try { localStorage.setItem(claveLeido(uid), JSON.stringify(m)) } catch { /* sin almacenamiento: no pasa nada */ } }

export function Chat({ lecturas }: { lecturas?: ClienteLecturas } = {}) {
  const { conversations, messagesByConv, send, sendAttachment, ensureDirect, deleteMessage, deleteConversation, crearGrupo, editarGrupo, salirGrupo, me } = useChat()
  const { data: directory } = useUsers({ staffOnly: true })
  const { user, role } = useRole()
  const porId = useMemo(() => {
    const m: Record<string, DirectoryUser> = {}
    directory.forEach((u) => { m[u.id] = u })
    return m
  }, [directory])
  const avatarDe = (id: string): string | undefined => (id === me.id ? user?.avatarUrl : porId[id]?.avatarUrl)
  const otroDe = (c: Conversation): string | undefined => (c.kind === 'dm' ? c.member_ids.find((id) => id !== me.id) : undefined)
  // Título visible: en un directo SIEMPRE el nombre de la otra persona (nunca el propio).
  const tituloDe = (c: Conversation): string => {
    if (c.kind !== 'dm') return c.title ?? 'Grupo'
    const otro = otroDe(c)
    const nombre = (otro && porId[otro]?.name) || c.title
    return nombre && nombre !== me.name ? nombre : 'Mensaje directo'
  }

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [buscar, setBuscar] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  // GRUPOS · crear (desde «Nuevo») o ver/editar el abierto (desde su encabezado).
  const [grupoModal, setGrupoModal] = useState<'crear' | 'editar' | null>(null)
  // RESPONDER A UN MENSAJE · deslizar (celular) o «Responder» (computadora): queda citado arriba del cuadro.
  const [respondiendo, setRespondiendo] = useState<Message | null>(null)
  const responderA = (m: Message) => { setRespondiendo(m); window.setTimeout(() => inputRef.current?.focus(), 0) }
  const conv = conversations.find((c) => c.id === selectedId) ?? null
  // PUSH DEL EQUIPO · al llegar desde un aviso, abre ese chat en cuanto aparece en SUS conversaciones.
  const intento = useIntento('chat')
  useEffect(() => {
    if (!intento || !conversations.some((c) => c.id === intento.conversationId)) return
    setSelectedId(intento.conversationId); consumirIntento(intento.id)
  }, [intento, conversations])
  const msgs = useMemo(() => (conv ? messagesByConv[conv.id] ?? [] : []), [messagesByConv, conv])
  // PALOMITAS · hasta dónde leyó cada quien y si está escribiendo (del servidor, en vivo).
  const { lectores, escribo } = useLecturasEquipo(conv?.id ?? null, msgs[msgs.length - 1]?.created_at ?? null, lecturas)

  const [leido, setLeido] = useState<Record<string, string>>(() => leerLeido(me.id))
  useEffect(() => { setLeido(leerLeido(me.id)) }, [me.id])
  const noLeidos = (c: Conversation): number => {
    const desde = leido[c.id] ?? ''
    return (messagesByConv[c.id] ?? []).filter((m) => m.sender_id !== me.id && m.created_at > desde).length
  }
  // Al tener un chat abierto, lo que llega ya se considera leído.
  useEffect(() => {
    if (!conv) return
    const ultimo = msgs[msgs.length - 1]?.created_at
    if (!ultimo || (leido[conv.id] ?? '') >= ultimo) return
    const n = { ...leido, [conv.id]: ultimo }
    setLeido(n); guardarLeido(me.id, n)
  }, [conv, msgs, leido, me.id])

  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }) }, [msgs.length, selectedId])

  const inputRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const t = inputRef.current; if (!t) return; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 120)}px` }, [text])

  const submit = () => {
    if (!conv || !text.trim()) return
    send(conv.id, text, respondiendo?.id ?? null)
    setText(''); setRespondiendo(null)
    escribo(false)
  }

  // Adjuntar: uno o varios archivos; el texto escrito va como pie del primero.
  const fileRef = useRef<HTMLInputElement>(null)
  const [errorAdjunto, setErrorAdjunto] = useState<string | null>(null)
  const adjuntar = async (files: FileList | File[] | null) => {
    if (!conv || !files || files.length === 0) return
    setErrorAdjunto(null)
    const pie = text; setText('')
    const errores: string[] = []
    for (const [i, f] of Array.from(files).entries()) {
      const e = await sendAttachment(conv.id, f, i === 0 ? pie : '')
      if (e) errores.push(e)
    }
    if (errores.length) setErrorAdjunto(errores.join(' '))
    if (fileRef.current) fileRef.current.value = ''
  }
  const { encima, soltar, alPegar } = useSoltarArchivos((fs) => void adjuntar(fs), !!conv)

  const lista = conversations.filter((c) => !buscar.trim() || tituloDe(c).toLowerCase().includes(buscar.trim().toLowerCase()))

  // Hilo: separador por día y "inicio" de racha (cola de la burbuja + nombre del autor en grupos).
  const hilo: React.ReactNode[] = []
  const nombreDe = (m: Message) => (m.sender_id === me.id ? 'Tú' : (porId[m.sender_id]?.name ?? m.sender_name ?? 'Equipo'))
  const porMsg = new Map(msgs.map((x) => [x.id, x]))
  const deslizar = useDeslizarResponder((id) => { const x = porMsg.get(id); if (x) responderA(x) }, !!conv)
  const irAMensaje = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-tc-msg="${id}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('rc-msg--destello'); window.setTimeout(() => el.classList.remove('rc-msg--destello'), 1400)
  }
  if (conv) {
    let diaPrevio = ''; let autorPrevio: string | null = null
    for (const m of msgs) {
      const dia = diaDe(m.created_at)
      if (dia && dia !== diaPrevio) { hilo.push(<div key={`d-${m.id}`} className="rc-day"><span>{dia}</span></div>); diaPrevio = dia; autorPrevio = null }
      const mine = m.sender_id === me.id
      const inicio = m.sender_id !== autorPrevio
      autorPrevio = m.sender_id
      const original = m.responde_a ? porMsg.get(m.responde_a) : undefined
      hilo.push(<Burbuja key={m.id} m={m} mine={mine} inicio={inicio} grupo={conv.kind === 'group'} lectores={lectores}
        cita={m.responde_a ? { autor: original ? nombreDe(original) : 'Mensaje', texto: original ? (original.body || etiquetaAdjunto(original.adjunto)) : 'Mensaje anterior', id: m.responde_a } : null}
        onIrA={irAMensaje} onResponder={() => responderA(m)} gestos={deslizar(m.id)}
        nombre={mine ? me.name : (porId[m.sender_id]?.name ?? m.sender_name ?? 'Equipo')}
        onDelete={async () => { if ((await confirmar('¿Eliminar este mensaje?'))) deleteMessage(conv.id, m.id) }} />)
    }
  }

  const otro = conv ? otroDe(conv) : undefined
  const escribiendoAhora = conv ? textoEscribiendo(lectores, conv.kind === 'group') : null
  // Grupo con personas elegidas: quiénes están, como en WhatsApp («Alberto, Blanca, Tú»).
  const nombresGrupo = (c: Conversation): string => {
    const otros = c.member_ids.filter((id) => id !== me.id).map((id) => (porId[id]?.name ?? 'Alguien').split(' ')[0])
    return [...otros, ...(c.member_ids.includes(me.id) ? ['Tú'] : [])].join(', ')
  }
  const subtitulo = !conv ? '' : escribiendoAhora ? escribiendoAhora : esGrupoElegido(conv) ? nombresGrupo(conv) : conv.kind === 'group'
    ? (conv.member_ids.length ? `${conv.member_ids.length} integrantes` : 'Grupo del equipo')
    : (otro && porId[otro]?.role) || 'Mensaje directo'

  return (
    <div className={'tc' + (conv ? ' tc--abierto' : '')} data-testid="chat-equipo">
      <aside className="tc-lista" aria-label="Conversaciones">
        <div className="tc-lista-head">
          <span className="tc-lista-titulo">Conversaciones</span>
          <button className="tc-nuevo" type="button" onClick={() => setNewOpen(true)} aria-label="Nuevo mensaje"><Plus size={16} /> Nuevo</button>
        </div>
        <div className="tc-buscar">
          <Search size={15} aria-hidden />
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar un chat" aria-label="Buscar un chat" />
        </div>
        <div className="tc-filas">
          {lista.map((c) => {
            const arr = messagesByConv[c.id] ?? []
            const last = arr[arr.length - 1]
            const n = noLeidos(c)
            const titulo = tituloDe(c)
            const autorLast = last && c.kind === 'group' && last.sender_id !== me.id ? `${(porId[last.sender_id]?.name ?? last.sender_name ?? '').split(' ')[0]}: ` : ''
            return (
              <button key={c.id} type="button" className={'tc-row' + (c.id === selectedId ? ' on' : '') + (n ? ' nueva' : '')} onClick={() => setSelectedId(c.id)} aria-current={c.id === selectedId ? 'true' : undefined}>
                <ConvAvatar conv={c} name={titulo} url={otroDe(c) ? avatarDe(otroDe(c) as string) : undefined} />
                <span className="tc-row-meta">
                  <span className="tc-row-top">
                    <span className="tc-row-nombre">{titulo}</span>
                    <span className="tc-row-cuando">{cuandoLista(last?.created_at ?? c.last_message_at ?? c.created_at)}</span>
                  </span>
                  <span className="tc-row-bottom">
                    <span className="tc-row-adelanto">
                      {last ? <>{last.sender_id === me.id && <CheckCheck size={15} className="tc-row-tick" aria-label="Tú" />}{autorLast}{last.body || etiquetaAdjunto(last.adjunto)}</> : <i>Sin mensajes</i>}
                    </span>
                    {n > 0 && <span className="tc-badge" aria-label={`${n} sin leer`}>{n > 99 ? '99+' : n}</span>}
                  </span>
                </span>
              </button>
            )
          })}
          {conversations.length === 0 && (
            <div className="tc-vacio"><MessageCircle size={28} /><div>Aún no hay conversaciones. Toca «Nuevo» para escribirle a alguien del equipo.</div></div>
          )}
          {conversations.length > 0 && lista.length === 0 && <div className="tc-vacio"><div>Sin resultados.</div></div>}
        </div>
      </aside>

      <section className="tc-panel">
        {conv ? (
          <div className="rc-chat rc-chat--wa tc-hilo" {...soltar} data-testid="tc-hilo">
            {encima && <div className="rc-soltar" aria-hidden><Paperclip size={26} /><span>Suelta aquí para enviar</span></div>}
            <header className="rc-head">
              <button className="rc-ico tc-volver" type="button" aria-label="Volver a conversaciones" onClick={() => setSelectedId(null)}><ArrowLeft size={18} /></button>
              <ConvAvatar conv={conv} name={tituloDe(conv)} url={otro ? avatarDe(otro) : undefined} size={40} />
              {esGrupoElegido(conv) ? (
                <button type="button" className="rc-title tc-grupo-abrir" onClick={() => setGrupoModal('editar')} title="Ver integrantes y opciones del grupo" data-testid="tc-grupo-info">
                  <span className="rc-name">{tituloDe(conv)}</span>
                  <span className={'rc-state' + (escribiendoAhora ? ' rc-state--escribiendo' : '')} data-testid="tc-estado">{subtitulo}</span>
                </button>
              ) : (
              <div className="rc-title">
                <div className="rc-name">{tituloDe(conv)}</div>
                <div className={'rc-state' + (escribiendoAhora ? ' rc-state--escribiendo' : '')} data-testid="tc-estado">{subtitulo}</div>
              </div>
              )}
              {esGrupoElegido(conv) && (
                <div className="rc-actions">
                  <button type="button" className="rc-ico" title="Integrantes y opciones del grupo" aria-label="Integrantes y opciones del grupo" onClick={() => setGrupoModal('editar')}><Settings size={17} /></button>
                </div>
              )}
              {conv.kind === 'dm' && (
                <div className="rc-actions">
                  <button type="button" className="rc-ico" title="Eliminar conversación" aria-label="Eliminar conversación"
                    onClick={async () => { if ((await confirmar('¿Eliminar esta conversación y sus mensajes?'))) { deleteConversation(conv.id); setSelectedId(null) } }}>
                    <Trash2 size={17} />
                  </button>
                </div>
              )}
            </header>
            <div className="rc-thread" aria-live="polite">
              {msgs.length === 0 && <div className="rc-sys">Escribe el primer mensaje para {tituloDe(conv)}.</div>}
              {hilo}
              <div ref={endRef} />
            </div>
            {errorAdjunto && <div className="tc-adj-error" role="alert" data-testid="adjunto-error">{errorAdjunto}<button type="button" className="rc-ico" aria-label="Cerrar" onClick={() => setErrorAdjunto(null)}><X size={14} /></button></div>}
            {respondiendo && (
              <div className="rc-respondiendo" data-testid="tc-respondiendo">
                <span><b>{nombreDe(respondiendo)}</b><small>{respondiendo.body ? textoCita(respondiendo.body) : etiquetaAdjunto(respondiendo.adjunto)}</small></span>
                <button type="button" className="rc-ico" onClick={() => setRespondiendo(null)} aria-label="Cancelar respuesta"><X size={16} /></button>
              </div>
            )}
            <div className="rc-composer">
              <input ref={fileRef} type="file" accept={ACEPTA} multiple hidden onChange={(e) => void adjuntar(e.target.files)} data-testid="adjunto-input" />
              <button className="rc-ico rc-adjuntar tc-clip" type="button" onClick={() => fileRef.current?.click()} aria-label="Adjuntar imagen, video o documento" title="Adjuntar imagen, video o documento"><Paperclip size={19} /></button>
              <textarea
                ref={inputRef} className="rc-input" rows={1}
                value={text}
                onChange={(e) => { setText(e.target.value); escribo(e.target.value.trim().length > 0) }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
                onPaste={alPegar}
                placeholder={`Mensaje a ${tituloDe(conv)}…`}
                aria-label="Escribe un mensaje"
              />
              <button className="rc-send" type="button" onClick={submit} disabled={!text.trim()} aria-label="Enviar"><Send size={18} /></button>
            </div>
          </div>
        ) : (
          <div className="tc-reposo">
            <div className="tc-reposo-ico"><MessageCircle size={30} /></div>
            <div className="tc-reposo-t">Chat del equipo</div>
            <div className="tc-reposo-s">Elige una conversación o escríbele a alguien del equipo.</div>
          </div>
        )}
      </section>

      {newOpen && (
        <NewChatModal
          onClose={() => setNewOpen(false)}
          onPick={(u) => { const id = ensureDirect(u); if (id) setSelectedId(id); setNewOpen(false) }}
          onGrupo={() => { setNewOpen(false); setGrupoModal('crear') }}
        />
      )}
      {grupoModal && (
        <GrupoModal
          conv={grupoModal === 'editar' ? conv : null}
          meId={me.id}
          puedeEliminar={role === 'admin'}
          onClose={() => setGrupoModal(null)}
          onCrear={async (nombre, ids) => { const r = await crearGrupo(nombre, ids); if (r.ok) { setSelectedId(r.id); setGrupoModal(null) } return r.ok ? null : r.error }}
          onGuardar={async (cambios) => { if (!conv) return null; const r = await editarGrupo(conv.id, cambios); if (r.ok) setGrupoModal(null); return r.ok ? null : r.error }}
          onSalir={async () => {
            if (!conv || !(await confirmar(`¿Salir del grupo «${tituloDe(conv)}»? Ya no verás sus mensajes.`))) return null
            const r = await salirGrupo(conv.id); if (r.ok) { setSelectedId(null); setGrupoModal(null) } return r.ok ? null : r.error
          }}
          onEliminar={async () => {
            if (!conv || !(await confirmar(`¿Eliminar el grupo «${tituloDe(conv)}» y todos sus mensajes para todos?`))) return
            deleteConversation(conv.id); setSelectedId(null); setGrupoModal(null)
          }}
        />
      )}
    </div>
  )
}

function Burbuja({ m, mine, inicio, grupo, nombre, onDelete, lectores = [], cita = null, onIrA, onResponder, gestos }: { m: Message; mine: boolean; inicio: boolean; grupo: boolean; nombre: string; onDelete: () => void; lectores?: Lector[]
  cita?: { autor: string; texto: string; id: string } | null; onIrA?: (id: string) => void; onResponder?: () => void; gestos?: Record<string, unknown> }) {
  const v = mine ? vistoPor(lectores, m.created_at) : null
  return (
    <div className={`rc-msg ${mine ? 'rc-msg--own' : 'rc-msg--seller'}${inicio ? ' rc-msg--inicio' : ''} tc-msg`} data-testid={mine ? 'tc-propio' : 'tc-ajeno'} data-tc-msg={m.id} {...gestos}>
      {/* tabIndex: en táctil, tocar la burbuja propia muestra el botón de borrar (no hay hover). */}
      <div className="rc-bubble-wrap" tabIndex={mine ? 0 : undefined}>
        {inicio && grupo && !mine && <div className="rc-meta" style={{ color: colorAutor(m.sender_id) }}>{nombre}</div>}
        {cita && (
          <button type="button" className="rc-cita" onClick={() => onIrA?.(cita.id)} data-testid="tc-cita"><b>{cita.autor}</b><span>{textoCita(cita.texto)}</span></button>
        )}
        {m.adjunto && <AdjuntoVista a={m.adjunto} subiendo={!!m.subiendo} />}
        {m.body && <div className="rc-bubble">{conEnlaces(m.body)}</div>}
        <time className="rc-hora" dateTime={m.created_at}>{horaDe(m.created_at)}{mine && v && (v.visto
          ? <CheckCheck className="rc-tick rc-tick--visto" size={15} aria-label="Visto" data-testid="tc-visto" />
          : <CheckCheck className="rc-tick" size={15} aria-label={grupo && v.n > 0 ? `Visto por ${v.n} de ${v.de}` : 'Entregado'} data-testid="tc-entregado" />)}</time>
        {onResponder && !m.subiendo && <button type="button" className="rc-responder" onClick={onResponder} aria-label="Responder a este mensaje" title="Responder" data-testid="tc-responder"><Reply size={14} /></button>}
        {mine && (
          <button type="button" className="tc-del" title="Eliminar mensaje" aria-label="Eliminar mensaje" onClick={onDelete}><Trash2 size={13} /></button>
        )}
      </div>
    </div>
  )
}

// Imagen (toca para verla completa), video con reproductor o tarjeta del documento para abrir/descargar. El enlace es
// firmado y temporal: el archivo nunca queda público.
function AdjuntoVista({ a, subiendo }: { a: Adjunto; subiendo: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  const [fallo, setFallo] = useState(false)
  useEffect(() => {
    if (subiendo) return
    let vivo = true
    void urlAdjunto(a.path).then((u) => { if (vivo) { setUrl(u); setFallo(!u) } })
    return () => { vivo = false }
  }, [a.path, subiendo])
  if (subiendo) return <div className="tc-adj tc-adj--doc" data-testid="adjunto-subiendo"><Loader2 size={18} className="spin" aria-hidden /><span className="tc-adj-nombre">Subiendo {a.nombre}…</span></div>
  if (fallo) return <div className="tc-adj tc-adj--doc"><FileText size={18} aria-hidden /><span className="tc-adj-nombre">{a.nombre} · no disponible</span></div>
  if (a.clase === 'imagen') return (
    <a className="tc-adj tc-adj--img" href={url ?? undefined} target="_blank" rel="noreferrer" data-testid="adjunto-imagen">
      {url ? <img src={url} alt={a.nombre} loading="lazy" /> : <span className="tc-adj-cargando" />}
    </a>
  )
  if (a.clase === 'video') return (
    <div className="tc-adj tc-adj--video" data-testid="adjunto-video">
      {url ? <video src={url} controls preload="metadata" playsInline /> : <span className="tc-adj-cargando" />}
    </div>
  )
  return (
    <a className="tc-adj tc-adj--doc" href={url ?? undefined} target="_blank" rel="noreferrer" download={a.nombre} data-testid="adjunto-documento">
      <FileText size={22} aria-hidden />
      <span className="tc-adj-meta"><span className="tc-adj-nombre">{a.nombre}</span><small>{[a.nombre.split('.').pop()?.toUpperCase(), pesoLegible(a.tamano)].filter(Boolean).join(' · ')}</small></span>
      <Download size={17} aria-hidden />
    </a>
  )
}

function NewChatModal({ onClose, onPick, onGrupo }: { onClose: () => void; onPick: (u: DirectoryUser) => void; onGrupo: () => void }) {
  const { data: users } = useUsers({ staffOnly: true }) // chat interno: solo staff (sin doctores)
  const [q, setQ] = useState('')
  const filtered = users.filter((u) => u.name.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Nuevo mensaje</h3><div className="ms">Elige a alguien del equipo para escribirle, o crea un grupo.</div></div>
          <button className="mclose" type="button" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody">
          <div className="searchbox" style={{ width: '100%', marginBottom: 8 }}>
            <Search size={15} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar persona…" />
          </div>
          <div className="tc-directorio">
            <button type="button" className="tc-pick tc-pick-grupo" onClick={onGrupo} data-testid="tc-nuevo-grupo">
              <span className="avatar tc-av-grupo" style={{ width: 40, height: 40 }} aria-hidden><Users size={17} /></span>
              <span className="tc-pick-meta"><span className="tc-pick-nombre">Nuevo grupo</span><span className="tc-pick-rol">Con nombre y las personas que elijas, como en WhatsApp</span></span>
            </button>
            {filtered.map((u) => (
              <button key={u.id} type="button" className="tc-pick" onClick={() => onPick(u)}>
                <UserAvatar name={u.name} url={u.avatarUrl} size={40} className="avatar" />
                <span className="tc-pick-meta"><span className="tc-pick-nombre">{u.name}</span><span className="tc-pick-rol">{u.role}</span></span>
              </button>
            ))}
            {filtered.length === 0 && <div style={{ color: 'var(--ink-3)', fontSize: 13.5, padding: '14px 0', textAlign: 'center' }}>Sin resultados.</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

// GRUPOS (3 dic 2026) · crear un grupo o, si ya existe, ver quién está, renombrarlo, agregar o sacar personas, salirse
// y (Dirección) eliminarlo. Cualquier integrante puede cambiarlo, como un grupo de WhatsApp sin administradores.
function GrupoModal({ conv, meId, puedeEliminar, onClose, onCrear, onGuardar, onSalir, onEliminar }: {
  conv: Conversation | null; meId: string; puedeEliminar: boolean; onClose: () => void
  onCrear: (nombre: string, ids: string[]) => Promise<string | null>
  onGuardar: (c: { titulo?: string; agregar?: string[]; quitar?: string[] }) => Promise<string | null>
  onSalir: () => Promise<string | null>; onEliminar: () => Promise<void>
}) {
  const { data: users } = useUsers({ staffOnly: true })
  const actuales = useMemo(() => (conv?.member_ids ?? []).filter((id) => id !== meId), [conv, meId])
  const [nombre, setNombre] = useState(conv?.title ?? '')
  const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(actuales))
  const [q, setQ] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const otros = users.filter((u) => u.id !== meId)
  const visibles = otros.filter((u) => u.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(elegidos.has(b.id)) - Number(elegidos.has(a.id)) || a.name.localeCompare(b.name))
  const alternar = (id: string) => setElegidos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const correr = async (f: () => Promise<string | null>) => { setOcupado(true); setError(null); const e = await f(); setOcupado(false); if (e) setError(e) }
  const guardar = () => correr(async () => {
    if (!conv) return onCrear(nombre, [...elegidos])
    const agregar = [...elegidos].filter((id) => !actuales.includes(id))
    const quitar = actuales.filter((id) => !elegidos.has(id))
    const titulo = nombre.trim() !== (conv.title ?? '') ? nombre : undefined
    if (!agregar.length && !quitar.length && titulo === undefined) { onClose(); return null }
    return onGuardar({ titulo, agregar, quitar })
  })
  return (
    <div className="overlay" onClick={ocupado ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="tc-grupo-modal">
        <div className="mhead">
          <div><h3>{conv ? 'Grupo' : 'Nuevo grupo'}</h3><div className="ms">{conv ? 'Solo las personas del grupo ven sus mensajes. Cualquiera de ellas puede cambiar el nombre y quién está.' : 'Ponle nombre y elige a las personas. Solo ellas verán los mensajes.'}</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={ocupado} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody">
          <label className="tc-grupo-label">Nombre del grupo
            <input className="input" value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Envíos foráneos" autoFocus={!conv} data-testid="tc-grupo-nombre" />
          </label>
          <div className="tc-grupo-label" style={{ marginTop: 12 }}>Personas <span className="tc-pick-rol">· {elegidos.size + 1} contigo</span></div>
          <div className="searchbox" style={{ width: '100%', margin: '6px 0 8px' }}>
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar persona…" aria-label="Buscar persona" />
          </div>
          <div className="tc-directorio">
            {visibles.map((u) => {
              const on = elegidos.has(u.id)
              return (
                <button key={u.id} type="button" className={'tc-pick' + (on ? ' tc-pick--on' : '')} aria-pressed={on} onClick={() => alternar(u.id)} data-testid={`tc-grupo-persona-${u.id}`}>
                  <UserAvatar name={u.name} url={u.avatarUrl} size={40} className="avatar" />
                  <span className="tc-pick-meta"><span className="tc-pick-nombre">{u.name}</span><span className="tc-pick-rol">{u.role}</span></span>
                  <span className="tc-pick-check" aria-hidden>{on && <Check size={15} />}</span>
                </button>
              )
            })}
            {visibles.length === 0 && <div style={{ color: 'var(--ink-3)', fontSize: 13.5, padding: '14px 0', textAlign: 'center' }}>Sin resultados.</div>}
          </div>
          {error && <div className="tc-adj-error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        </div>
        <div className="mfoot" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', padding: '12px 18px' }}>
          {conv && <button className="btn ghost" type="button" disabled={ocupado} onClick={() => correr(onSalir)} data-testid="tc-grupo-salir"><LogOut size={15} /> Salir del grupo</button>}
          {conv && puedeEliminar && <button className="btn ghost" type="button" disabled={ocupado} style={{ color: '#b42318' }} onClick={() => void onEliminar()}><Trash2 size={15} /> Eliminar grupo</button>}
          <button className="btn" type="button" disabled={ocupado || !nombre.trim() || elegidos.size === 0} onClick={() => void guardar()} data-testid="tc-grupo-guardar">
            {ocupado ? 'Guardando…' : conv ? 'Guardar cambios' : 'Crear grupo'}
          </button>
        </div>
      </div>
    </div>
  )
}

function ConvAvatar({ conv, name, url, size = 46 }: { conv: Conversation; name: string; url?: string; size?: number }) {
  if (conv.kind === 'group') {
    return <div className="avatar tc-av-grupo" style={{ width: size, height: size }} aria-hidden><Users size={Math.round(size * 0.42)} /></div>
  }
  return <UserAvatar name={name} url={url} size={size} />
}
