// Sidebar del hub: marca + indicador de rol + navegación agrupada por secciones
// (evita el "muro" de links) + usuario y cierre de sesión. El marco permanece; el
// contenido cambia.
import React, { useEffect, useState } from 'react'
import { confirmar } from './dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { ChevronRight, LogOut, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react'
import { Icon } from './icons'
import { getRole, getNav, HUB_KEYS, STRYV_CARE_SCREEN, SECCION_MAS, puedeStryvCare, availableRoles, type RoleKey, type ScreenDef } from './roles'
import { useRole } from '../auth/RoleContext'
import { initials } from '../lib/format'
import { ProfileModal } from '../screens/MiPerfil'
import { Ajustes } from '../screens/Ajustes'
import { BrandLogo } from './BrandLogo'
import { useAllOrders } from '../data/hooks/useOrders'
import { useOrderMoney } from '../data/hooks/useMoney'
import { pedidosPorConfirmar } from '../data/ops/porConfirmar'   // POR CONFIRMAR · contador en el menú
import { useNoLeidosEquipo } from '../data/store/chatLeido'   // CHAT DEL EQUIPO · mensajes sin leer en el menú
import { currentUserId } from '../lib/supabase'
import { CURRENT_USER } from '../data/store/chatStore'
import { ocultarMenu, useMenuOculto } from './menuOculto'
import { PANTALLAS_DISENO, useDisenoPorTomar } from './avisoDiseno'   // AVISO DE DISEÑO · solicitudes por tomar

// SECCIONES PLEGABLES (como en CuboPolar): se pica el encabezado y se abre o se cierra; la preferencia se recuerda en
// este navegador. La sección de la pantalla activa se abre sola. Sin preferencia guardada, Dirección arranca con lo de
// uso diario abierto (Mi trabajo, Clientes, Conversaciones) y el resto plegado; los demás roles ven todo abierto.
// MENÚ CORTO (26 nov 2026): clave nueva = el menú vuelve a arrancar corto para todos UNA vez (solo lo del día a día
// abierto); lo que cada quien abra o cierre a partir de ahora se recuerda como siempre.
const CLAVE_SECCIONES = 'rc_sidebar_secciones_v2'
const HUB = 'Hub Renovacell'
const ABIERTAS_POR_DEFECTO = new Set([HUB, 'Mi trabajo', 'Clientes'])
const leerSecciones = (): Record<string, boolean> | null => { try { const v = localStorage.getItem(CLAVE_SECCIONES); return v ? JSON.parse(v) as Record<string, boolean> : null } catch { return null } }
const guardarSecciones = (m: Record<string, boolean>) => { try { localStorage.setItem(CLAVE_SECCIONES, JSON.stringify(m)) } catch { /* almacenamiento no disponible: no pasa nada */ } }

// VER COMO · los roles que Dirección puede previsualizar (nombres cortos, como en CuboPolar).
const NOMBRE_CORTO: Partial<Record<RoleKey, string>> = { admin: 'Dirección', pos: 'Ventas', warehouse: 'Almacén', packing: 'Auxiliar', driver: 'Chofer', doctor: 'Doctor' }
const ORDEN_VISTA: RoleKey[] = ['admin', 'pos', 'warehouse', 'packing', 'driver', 'doctor']
const ROLES_VISTA = availableRoles().filter((r) => r.ready)
  .sort((a, b) => (ORDEN_VISTA.indexOf(a.key as RoleKey) + 99) % 99 - (ORDEN_VISTA.indexOf(b.key as RoleKey) + 99) % 99)
  .map((r) => ({ key: r.key as RoleKey, label: NOMBRE_CORTO[r.key as RoleKey] ?? r.label }))

const VER_COMO_VISIBLE = false

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { role, screen, setScreen, user, logout, capabilities, vistaPrevia, verComo, multirol } = useRole()
  const [profileOpen, setProfileOpen] = useState(false)
  const [ajustesOpen, setAjustesOpen] = useState(false)
  const r = getRole(role)
  const nav = getNav(r, undefined, capabilities)
  const hub = nav.filter((s) => HUB_KEYS.has(s.key))
  const modules = nav.filter((s) => !HUB_KEYS.has(s.key))

  // Agrupa módulos por sección (en el orden en que aparece cada sección). Sin sección → grupo del rol.
  // Una capacidad puede sumar módulos a una sección del rol ya listada (p. ej. Conversaciones en "Mi cartera"
  // después de Eventos): se unen al mismo grupo en vez de repetir el encabezado.
  const groups: { header: string; items: ScreenDef[] }[] = []
  modules.forEach((m) => {
    const header = m.section ?? r.group
    const grupo = groups.find((g) => g.header === header)
    if (grupo) grupo.items.push(m)
    else groups.push({ header, items: [m] })
  })

  // Secciones abiertas: preferencia guardada → defecto por rol. La de la pantalla activa siempre se muestra.
  const [abiertas, setAbiertas] = useState<Record<string, boolean>>(() => leerSecciones() ?? (role === 'admin' ? Object.fromEntries([HUB, ...groups.map((g) => g.header)].map((h) => [h, ABIERTAS_POR_DEFECTO.has(h)])) : {}))
  const seccionActiva = hub.some((m) => m.key === screen) ? HUB : (modules.find((m) => m.key === screen)?.section ?? null)
  // MENÚ CORTO · «Más» (lo ocasional) arranca CERRADA para todos; el resto, abierta salvo que la persona la haya cerrado.
  // MENÚ COMPACTO (18 dic 2026, Alberto: «que deje los íconos, que no desaparezca por completo»): en computadora el menú
  // se encoge a una franja de íconos; ahí no hay encabezados que abrir, así que se ven todas las opciones.
  const compacto = useMenuOculto() && role !== 'doctor'
  const estaAbierta = (h: string) => compacto || (h === SECCION_MAS ? abiertas[h] === true : abiertas[h] !== false)
  useEffect(() => { if (seccionActiva && !estaAbierta(seccionActiva)) setAbiertas((a) => ({ ...a, [seccionActiva]: true })) }, [seccionActiva])   // eslint-disable-line react-hooks/exhaustive-deps
  const alternar = (h: string) => setAbiertas((a) => { const n = { ...a, [h]: !estaAbierta(h) }; guardarSecciones(n); return n })

  const go = (key: string) => { setScreen(key); onNavigate?.() }
  // El doctor (cliente) ve un menú plano de pocas entradas: sin encabezados internos ("Hub", "Portal del Doctor"),
  // sin la píldora de rol y sin la firma del operador. Es la cara de la marca.
  const plano = role === 'doctor'

  // POR CONFIRMAR (dueño, 26 nov 2026: «que el sistema nos avise que hay pedidos por confirmar»): contador en el menú.
  const { data: pedidosMenu } = useAllOrders()
  const { byOrder: dineroMenu } = useOrderMoney()
  const porConfirmarN = role === 'admin' || role === 'pos' ? pedidosPorConfirmar(pedidosMenu, dineroMenu).length : 0
  const CON_CONTADOR = new Set(['links_pago', 'g_cobros'])
  // CHAT DEL EQUIPO (18 dic 2026, Alberto: «no hay ningún cambio que me diga que tengo un mensaje»): sus no leídos.
  const chatN = useNoLeidosEquipo(r.isStaff ? (currentUserId() ?? CURRENT_USER.id) : null)
  // AVISO DE DISEÑO (23 dic 2026, Alberto: «que marque así como los mensajes»): solicitudes del equipo por tomar.
  const disenoN = useDisenoPorTomar()
  const tituloDiseno = `${disenoN} ${disenoN === 1 ? 'solicitud de diseño por tomar' : 'solicitudes de diseño por tomar'}`
  const Link = (s: ScreenDef) => (
    // R-36/R-24: enlaces sin href → damos foco por teclado (role=button, tabIndex) y activación
    // con Enter/Espacio; antes no recibían foco ni respondían al teclado.
    <a
      key={s.key} role="button" tabIndex={0} aria-current={s.key === screen ? 'page' : undefined}
      className={s.key === screen ? 'on' : undefined}
      title={compacto ? (s.key === 'chat' && chatN > 0 ? `${s.label} · ${chatN} sin leer` : PANTALLAS_DISENO.has(s.key) && disenoN > 0 ? `${s.label} · ${tituloDiseno}` : s.label) : undefined}
      onClick={() => go(s.key)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(s.key) } }}
    >
      <Icon name={s.icon} />
      <span>{s.label}</span>
      {CON_CONTADOR.has(s.key) && porConfirmarN > 0 && <span className="nav-n" title={`${porConfirmarN} por confirmar`} data-testid="menu-por-confirmar">{porConfirmarN}</span>}
      {s.key === 'chat' && chatN > 0 && <span className="nav-n" title={`${chatN} ${chatN === 1 ? 'mensaje sin leer' : 'mensajes sin leer'}`} data-testid="menu-chat-no-leidos">{chatN > 99 ? '99+' : chatN}</span>}
      {PANTALLAS_DISENO.has(s.key) && disenoN > 0 && <span className="nav-n" title={tituloDiseno} data-testid="menu-diseno-por-tomar">{disenoN > 99 ? '99+' : disenoN}</span>}
    </a>
  )

  return (
    <aside className="side">
      <div className="brand">
        <span className="lw">
          <BrandLogo />
        </span>
        <div>
          <div className="bn">Renovacell</div>
          <div className="bs">{role === 'doctor' ? 'Tecnologías Antiedad' : 'Sistema operativo'}</div>
        </div>
        {/* MENÚ COMPACTO (18 dic 2026, Alberto): en computadora se encoge a solo íconos y deja más pantalla al trabajo;
            el mismo botón lo vuelve a abrir. Se recuerda en este navegador. */}
        <button type="button" className="side-ocultar" onClick={() => ocultarMenu(!compacto)} aria-label={compacto ? 'Mostrar menú completo' : 'Dejar solo los íconos'}
          title={compacto ? 'Mostrar menú completo' : 'Dejar solo los íconos'} aria-expanded={!compacto} data-testid="menu-ocultar">
          {compacto ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
        </button>
      </div>

      {/* Rol activo: deja claro en qué puerta está parado el usuario. */}
      {!plano && <div className="side-role"><Icon name={r.icon} /> {r.label}</div>}

      <nav className="nav">
        {plano && <div className="nav-hub nav-plano">{[...hub, ...modules].map(Link)}</div>}
        {!plano && <>
        {/* Inicio + Avisos/Chat del equipo. También en móvil: la barra inferior lleva el trabajo del rol, no el hub. */}
        {hub.length > 0 && (
          <div className="nav-hub">
            <button type="button" className={`grp grp-btn${estaAbierta(HUB) ? ' abierta' : ''}`} aria-expanded={estaAbierta(HUB)} onClick={() => alternar(HUB)} data-testid={`seccion-${HUB}`}>
              <span>{HUB}</span><ChevronRight size={13} aria-hidden="true" />
            </button>
            {estaAbierta(HUB) && hub.map(Link)}
          </div>
        )}
        {/* MISMO PATRÓN SIEMPRE (dueño, 23 nov 2026: los enlaces sueltos «rompen el patrón»): toda sección lleva su
            encabezado plegable, aunque tenga una sola opción. */}
        {groups.map((g) => (
          <React.Fragment key={g.header}>
            <button type="button" className={`grp grp-btn${estaAbierta(g.header) ? ' abierta' : ''}`} aria-expanded={estaAbierta(g.header)} onClick={() => alternar(g.header)} data-testid={`seccion-${g.header}`}
              aria-label={!estaAbierta(g.header) && disenoN > 0 && g.items.some((i) => PANTALLAS_DISENO.has(i.key)) ? `${g.header} · ${tituloDiseno}` : undefined}>
              <span>{g.header}</span>
              {/* Sección cerrada (p. ej. «Más» de Almacén): el número sube al encabezado para que no se pierda. */}
              {!estaAbierta(g.header) && disenoN > 0 && g.items.some((i) => PANTALLAS_DISENO.has(i.key)) && <span className="nav-n grp-n" title={tituloDiseno} data-testid="seccion-diseno-por-tomar">{disenoN > 99 ? '99+' : disenoN}</span>}
              <ChevronRight size={13} aria-hidden="true" />
            </button>
            {estaAbierta(g.header) && g.items.map(Link)}
          </React.Fragment>
        ))}
        </>}
      </nav>

      {/* VER COMO (23 nov 2026, Toño · como en CuboPolar): Dirección ve el sistema como cada rol.
          RETIRADO (28 nov 2026, dueño: «siento que arruina su experiencia»): los botones ya no se muestran; si quedó en una
          vista, la barra de arriba conserva «Volver a Dirección». La capacidad 'dueno' se queda (cartera y comisiones de Toño). */}
      {VER_COMO_VISIBLE && multirol && (
        <div className="side-vercomo" data-testid="ver-como">
          <div className="side-vercomo-t">Ver como…</div>
          <div className="side-vercomo-g">
            {ROLES_VISTA.map((x) => (
              <button key={x.key} type="button" className={(vistaPrevia ?? 'admin') === x.key ? 'on' : undefined} aria-pressed={(vistaPrevia ?? 'admin') === x.key}
                title={x.key === 'admin' ? 'Tu vista' : x.key === 'doctor' ? 'Vista de prueba del portal del doctor' : `Trabajar como ${x.label}`}
                onClick={() => { verComo(x.key === 'admin' ? null : x.key); onNavigate?.() }} data-testid={`ver-como-${x.key}`}>{x.label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="side-foot">
        {/* 18 oct 2026 (dueño: "roba demasiado espacio"): una sola fila: avatar + nombre (abre el perfil) y dos íconos. */}
        {user && (
          <div className="side-user side-user--compacto">
            <button type="button" className="su-open" title="Editar mi perfil" onClick={() => setProfileOpen(true)}>
              {user.avatarUrl
                ? <img className="su-av" src={user.avatarUrl} alt="" />
                : <span className="su-av">{initials(user.name)}</span>}
              <span className="su-meta">
                <span className="su-name">{user.name.split('·')[0].trim()}</span>
                <span className="su-role" title={user.email}>{user.email || 'Editar perfil'}</span>   {/* MULTIUSUARIO (2 nov 2026): con qué cuenta entró, no solo su nombre */}
              </span>
            </button>
            <button className="su-ic" type="button" aria-label="Ajustes" title="Ajustes" onClick={() => setAjustesOpen(true)}>
              <Settings size={16} />
            </button>
            <button className="su-ic" type="button" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={async () => { if (vistaPrevia) { logout(); return } if ((await confirmar('¿Cerrar sesión? Se perderá lo que no hayas guardado (por ejemplo, el carrito).'))) logout() }}>
              <LogOut size={16} />
            </button>
          </div>
        )}
        {/* Como en Fukuroll: "Operado por STRYV" en el pie. Dirección lo usa como entrada a su plan STRYV Care;
            el resto del equipo llega a la página de STRYV. El doctor (menú plano) no lo ve. */}
        {!plano && (puedeStryvCare(role, capabilities) ? (
          <button type="button" className={'side-stryv' + (screen === STRYV_CARE_SCREEN.key ? ' on' : '')} onClick={() => go(STRYV_CARE_SCREEN.key)} data-testid="side-stryv">
            <span className="ss-top"><span className="live" /> Operado por <b>STRYV</b></span>
            <span className="side-care">Ver mi plan STRYV Care<span className="ss-arrow" aria-hidden>›</span></span>
          </button>
        ) : (
          <a className="side-stryv side-stryv--link" href="https://stryvstudio.com" target="_blank" rel="noopener noreferrer" aria-label="Operado por STRYV · stryvstudio.com">
            <span className="ss-top"><span className="live" /> Operado por <b>STRYV</b></span>
          </a>
        ))}
      </div>

      {profileOpen && <ProfileModal onClose={() => setProfileOpen(false)} />}
      {ajustesOpen && <Ajustes onClose={() => setAjustesOpen(false)} />}
    </aside>
  )
}
