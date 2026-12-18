// Barra superior del hub: hamburguesa (móvil), título/subtítulo de la pantalla,
// buscador GLOBAL (indexado, acotado por rol) y campana.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { pedirFiltro } from '../data/store/filtroInicial'
import { Icon } from './icons'
import { BrandLogo } from './BrandLogo'
import { AyudaBarra } from './AyudaPantalla'
import { getRole, getScreenDef, getNav, pantallasAlcanzables, COMMON_SCREEN, CHAT_SCREEN, STRYV_CARE_SCREEN } from './roles'
import { useRole } from '../auth/RoleContext'
import { useGlobalSearch } from '../data/hooks/useGlobalSearch'
import { useNotifications, type Notif } from '../data/hooks/useNotifications'
import { cargarMasNotificaciones, hayMasNotificaciones } from '../data/store/notificationsStore'
import { timeAgo } from '../lib/format'
import { currentUserId } from '../lib/supabase'
import { LUGAR_ASISTENTE, LUGAR_CHATS } from './EnBarra'
import { KINDS_COMERCIALES } from '../data/ops/atencionComercial'
import { irAConversacion, irASolicitud } from '../data/store/navIntentStore'

// CALIDAD VISUAL · en celular el logo va centrado (decisión del dueño, 10 oct): los títulos largos se cortaban
// («Compras a prov…»). Ahí se muestra un nombre corto; en escritorio, el completo.
const CORTOS: Record<string, string> = {
  'Compras a proveedores': 'Compras', 'Control de inventario': 'Inventario', 'Horarios de entrega': 'Entregas', 'Ventas desde custodia': 'Custodia vendida',
  'Chofer / Seguimiento': 'Mi ruta', 'Habla con Renovacell': 'Chat', 'Avisos del equipo': 'Avisos', 'Chat del equipo': 'Chat', 'Solicitudes de recurso': 'Solicitudes',
  'Recibir mercancía': 'Recibir', 'Preparar pedidos': 'Preparar', 'Metas y comisiones': 'Metas', 'Embudo de ventas': 'Embudo', 'Mi verificación': 'Verificación',
  'Portal del Doctor': 'Inicio', 'Punto de venta': 'Vender',
}
export const tituloCorto = (t: string): string => CORTOS[t] ?? t

export function TopBar({ onMenu }: { onMenu: () => void }) {
  const { role, screen, setScreen, capabilities } = useRole()
  const r = getRole(role)
  // Pasa las capabilities para resolver también el título de las pantallas de
  // capacidad (Diseño/Eventos); si no, caían al primero de la nav ("Inicio").
  const s = screen === STRYV_CARE_SCREEN.key ? STRYV_CARE_SCREEN : getScreenDef(r, screen, undefined, capabilities)
  // El doctor no ve su "rol" repetido en cada pantalla (es la cara de la marca hacia el cliente).
  const esDoctor = role === 'doctor'
  const sub =
    esDoctor ? (screen === 'inicio' ? 'Renovacell · Tecnologías Antiedad' : '')
      : screen === STRYV_CARE_SCREEN.key ? 'Mantenimiento y soporte'
      : screen === COMMON_SCREEN.key ? 'Comunicación del equipo'
        : screen === CHAT_SCREEN.key ? 'Mensajes del equipo'
          : ''   // UX MODERNO · ya no se repite el rol ("Administración") bajo cada título

  const search = useGlobalSearch()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const results = useMemo(() => (open ? search(q) : []), [open, q, search])

  // BUSCADOR EN EL CELULAR (27 nov 2026): la caja estaba oculta en el teléfono; ahora una lupa la abre bajo la barra.
  const [buscando, setBuscando] = useState(false)
  const go = (toScreen: string) => { setScreen(toScreen); setQ(''); setOpen(false); setBuscando(false); inputRef.current?.blur() }
  // Un pedido encontrado abre ESE pedido (antes dejaba en la lista de Ventas, sin decir cuál era).
  const abrir = (r: { type: string; id: string; screen: string }) => { if (r.type === 'Pedido' && (r.screen === 'av_ventas' || r.screen === 'seguimiento')) pedirFiltro(r.screen, 'pedido:' + r.id); go(r.screen) }

  // Atajo global ⌘K / Ctrl+K: enfoca el buscador desde cualquier pantalla.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Mantén el índice activo dentro del rango cuando cambian los resultados.
  useEffect(() => { setActive((a) => Math.min(a, Math.max(0, results.length - 1))) }, [results.length])

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { const r = results[active]; if (r) abrir(r) }
    else if (e.key === 'Escape') { setOpen(false); setBuscando(false); inputRef.current?.blur() }
  }

  return (
    <header className="top">
      <button className="hamb" aria-label="Abrir menú" type="button" onClick={onMenu}>
        <Icon name="menu" />
      </button>
      <div className="top-title">
        <div className="top-titulo-fila">
          <h1 className="screen-title serif"><span className="titulo-largo">{s.label}</span><span className="titulo-corto" aria-hidden="true">{tituloCorto(s.label)}</span></h1>
          <AyudaBarra />
        </div>
        <div className="screen-sub">{sub}</div>
      </div>
      {/* Marca siempre a la vista en teléfono: centrada en la cabecera de todos los roles (en escritorio
          el logo ya está fijo en el menú lateral, así que aquí se oculta por CSS). Decorativa: el nombre
          de la pantalla es el <h1>. */}
      <span className="top-logo" aria-hidden="true"><BrandLogo alt="" /></span>
      <div className="top-r">
        {/* ROL EN LA BARRA (28 nov 2026, dueño: «en el menú de a lado roba espacio»): en computadora el rol va aquí. */}
        {role !== 'doctor' && <span className="top-rol" data-testid="top-rol"><Icon name={r.icon} /> {r.label}</span>}
        <button type="button" className="icobtn top-buscar-movil" aria-label="Buscar" aria-expanded={buscando} onClick={() => { setBuscando(true); setOpen(true); window.setTimeout(() => inputRef.current?.focus(), 0) }} data-testid="top-buscar-movil"><Icon name="search" /></button>
        <div className={'top-busca' + (buscando ? ' top-busca--abierta' : '')} style={{ position: 'relative' }}>
          <div className="searchbox">
            <Icon name="search" />
            <input
              ref={inputRef}
              placeholder={esDoctor ? 'Buscar productos o pedidos…' : 'Buscar cliente, pedido…'} title="Busca pedidos, clientes y productos"
              aria-label="Buscar"
              value={q}
              onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0) }}
              onFocus={() => setOpen(true)}
              onKeyDown={onInputKey}
              onBlur={() => window.setTimeout(() => { setOpen(false); setBuscando(false) }, 150)}
            />
            {!esDoctor && <kbd className="kbd-hint" aria-hidden="true">⌘K</kbd>}
          </div>
          {open && q.trim().length >= 2 && (
            <div className="searchpop">
              {results.length === 0 ? (
                <div className="searchpop-empty">Sin resultados para “{q.trim()}”.</div>
              ) : (
                results.map((res, i) => (
                  <button
                    key={res.type + res.id}
                    type="button"
                    className={'searchpop-row' + (i === active ? ' active' : '')}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={() => abrir(res)}
                  >
                    <span className="searchpop-type">{res.type}</span>
                    <span className="searchpop-label">{res.label}</span>
                    {res.sub && <span className="searchpop-sub">{res.sub}</span>}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        {/* 18 dic 2026 (Alberto: «estos dos están abajo y estorban a veces»): Chats y el asistente ponen aquí su botón
            (EnBarra), junto a la campana; sus ventanas siguen flotando. */}
        <span id={LUGAR_ASISTENTE} className="top-lanzadores" />
        <span id={LUGAR_CHATS} className="top-lanzadores" />
        <NotifBell />
      </div>
    </header>
  )
}

export function NotifBell() {
  const { role, setScreen, capabilities } = useRole()
  const { data, markAllRead, markRead } = useNotifications()
  const [open, setOpen] = useState(false)
  // 3 dic · antes solo cabían 12 y los de hace un rato «no aparecían»; ahora 30 y «Ver anteriores» trae más.
  const [cuantas, setCuantas] = useState(30)
  useEffect(() => { if (!open) setCuantas(30) }, [open])

  const navKeys = useMemo(() => pantallasAlcanzables(getNav(getRole(role), undefined, capabilities)), [role, capabilities])   // incluye las pestañas de los grupos
  const visible = useMemo(
    () => data.filter((n) => {
      // Si la notificación va dirigida a personas (avisos de chat), MANDA sobre el
      // rol: solo sus destinatarios la ven, ni siquiera Dirección. Un mensaje
      // directo es privado entre sus participantes.
      const audienceOk = n.userIds
        ? n.userIds.includes(currentUserId() ?? '')
        : (!n.roles || role === 'admin' || n.roles.includes(role) || (role === 'packing' && n.roles.includes('warehouse')))   // AUXILIAR · avisos de Almacén que puede abrir (filtro de abajo)
      if (!audienceOk) return false
      // Dirección ve todo (supervisión); el resto solo lo que puede abrir.
      return role === 'admin' || !n.screen || navKeys.has(n.screen)
    }),
    [data, role, navKeys],
  )
  const unread = visible.filter((n) => !n.read).length

  // CHV2-B · La campana es HISTORIAL de eventos (no la cola de trabajo). Un aviso comercial abre la
  // conversación/solicitud exacta solo si el destino está en la navegación del rol; la pantalla destino
  // vuelve a validar contra el servidor (un id ajeno o resuelto no revela nada).
  const onPick = (n: Notif) => {
    markRead(n.id)
    if (n.kind && (KINDS_COMERCIALES.has(n.kind) || n.kind === 'contacto_asignado') && n.conversationId && n.screen && navKeys.has(n.screen)) {   // REPARTO-CONTACTO · contacto nuevo asignado
      if (n.screen === 'asesorias') irAConversacion(setScreen, n.conversationId, { origen: 'campana' })
      else if (n.screen === 'av_atencion') irASolicitud(setScreen, n.conversationId, { origen: 'campana' })
      else setScreen(n.screen)
    } else if (n.screen && navKeys.has(n.screen)) setScreen(n.screen)
    setOpen(false)
  }
  const etiqueta = unread > 0 ? `Notificaciones, ${unread} sin leer` : 'Notificaciones'

  // Cierre fiable en táctil: Safari iOS no enfoca un <button> al tocarlo, así que el onBlur nunca
  // dispara y el panel se quedaba abierto (incluso encima de un modal). Se cierra al tocar fuera o con Escape.
  const caja = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const fuera = (e: Event) => { if (caja.current && !caja.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', fuera)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', fuera); document.removeEventListener('keydown', esc) }
  }, [open])

  return (
    <div ref={caja} style={{ position: 'relative' }}>
      <button
        className="icobtn"
        type="button"
        aria-label={etiqueta}
        aria-expanded={open}
        title="Notificaciones"
        onClick={() => setOpen((o) => !o)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        data-testid="campana"
      >
        <Icon name="bell" />
        {unread > 0 && <span className="bdg bdg-n" data-testid="campana-n" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="searchpop">
          <div className="notif-head">
            <span>Notificaciones</span>
            {unread > 0 && (
              <button type="button" className="notif-readall" onMouseDown={() => markAllRead(visible.map((n) => n.id))}>
                Marcar todo leído
              </button>
            )}
          </div>
          {visible.length === 0 ? (
            <div className="searchpop-empty">Sin notificaciones.</div>
          ) : (
            visible.slice(0, cuantas).map((n) => (
              <button
                key={n.id}
                type="button"
                className={'notif-row' + (n.read ? '' : ' unread')}
                onMouseDown={() => onPick(n)}
              >
                <span className="notif-dot" data-on={!n.read} />
                <span className="notif-text">{n.text}</span>
                <span className="notif-when">{timeAgo(n.at)}</span>
              </button>
            ))
          )}
          {(visible.length > cuantas || hayMasNotificaciones()) && (
            <button type="button" className="notif-mas" data-testid="campana-mas"
              onMouseDown={(e) => { e.preventDefault(); setCuantas((c) => c + 30); if (visible.length <= cuantas + 30) void cargarMasNotificaciones() }}>
              Ver anteriores
            </button>
          )}
        </div>
      )}
    </div>
  )
}
