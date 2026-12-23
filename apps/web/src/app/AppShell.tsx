// Shell: arma el layout (sidebar + main) y monta la pantalla activa.
import { Toaster } from './Toast'
import React, { useEffect, useState } from 'react'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { CabeceraTienda } from './CabeceraTienda'   // TIENDA · cabecera del doctor en computadora
import { BottomNav } from './BottomNav'
import { useRole } from '../auth/RoleContext'
import { renderScreen } from '../screens/registry'
import { FallosEscritura } from './FallosEscritura'
import { ChatFlotante } from './ChatFlotante'
import { AsistenteEquipoPuerta } from './AsistenteEquipo'
import { ChatsFlotantes } from './ChatsFlotantes'   // 18 dic 2026 (Toño): chats del equipo y con clientes en burbuja
import { observarBarras } from './barrasDesplazables'
import { DialogosHost } from './dialogos'   // CALIDAD VISUAL · diálogos con estilo en lugar de los nativos   // CALIDAD VISUAL · pestañas: activa a la vista y desvanecido   // ASISTENTE DEL EQUIPO · «Pregúntale al sistema»
import { AlertaComercial } from './AlertaComercial'
import { AvisoVerificacion } from '../screens/doctor/AvisoVerificacion'
import { VersionNueva } from './VersionNueva'
import { instalarRefresco, refrescarAlCambiarPantalla } from '../data/store/refrescar'
import { regresoDeStripe, CLAVE_REGRESO_CARE } from '../data/ops/stryvCare'
import { useAbrirDesdeAviso } from '../data/ops/abrirAviso'
import { PuertaAvisos } from './PuertaAvisos'
import { fijarRolDeUso, registrarUso } from '../data/ops/usoPantallas'   // MEDIDOR DE USO (auditoría de UX)
import { useNoLeidosEquipo } from '../data/store/chatLeido'
import { CURRENT_USER } from '../data/store/chatStore'
import { currentUserId } from '../lib/supabase'
import { getRole } from './roles'
import { useMenuOculto } from './menuOculto'
import { useAvisoDisenoEnVivo, useDisenoPorTomar, useTieneDiseno } from './avisoDiseno'

/** Número en el ícono de la app instalada (Dock en Mac, pantalla de inicio). Donde el navegador no lo permite, nada. */
export function ponerInsignia(n: number): void {
  const nav = (typeof navigator !== 'undefined' ? navigator : null) as (Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }) | null
  try {
    if (n > 0) nav?.setAppBadge?.(n)?.catch(() => undefined)
    else nav?.clearAppBadge?.()?.catch(() => undefined)
  } catch { /* sin permiso o sin soporte: el número sigue en la pestaña y en el menú */ }
}

export const tituloPestana = (role: string | null | undefined): string =>
  role && role !== 'doctor' ? 'Renovacell · Sistema operativo' : 'Renovacell · Tecnologías Antiedad'

const NOMBRE_VISTA: Record<string, string> = { pos: 'Ventas', warehouse: 'Almacén', packing: 'Auxiliar de almacén', driver: 'Chofer', doctor: 'Portal del Doctor' }

export function AppShell() {
  const { role, screen, verified, user, setScreen, vistaPrevia, verComo, capabilities } = useRole()
  const [drawer, setDrawer] = useState(false)

  // La pestaña: "Sistema operativo" es solo del equipo (ERP); el doctor ve la marca del negocio (decisión del dueño).
  // CHAT DEL EQUIPO · NO LEÍDOS (18 dic 2026, Alberto: «no hay ningún cambio en el ícono que me diga que tengo un
  // mensaje»): el número va en la pestaña del navegador «(3) Renovacell…» y en el ícono de la app instalada (Dock).
  const chatN = useNoLeidosEquipo(role && getRole(role).isStaff ? (currentUserId() ?? CURRENT_USER.id) : null)
  // AVISO DE DISEÑO (23 dic 2026): las solicitudes por tomar se suman al número, como los mensajes, y avisan al llegar.
  const disenoN = useDisenoPorTomar()
  useAvisoDisenoEnVivo(useTieneDiseno())
  const pendientesN = chatN + disenoN
  useEffect(() => {
    document.title = (pendientesN > 0 ? `(${pendientesN > 99 ? '99+' : pendientesN}) ` : '') + tituloPestana(role)
    ponerInsignia(pendientesN)
  }, [role, pendientesN])
  // GUARDAR EL MENÚ · oculto en computadora (preferencia de este navegador); el doctor tiene su propia cabecera.
  const menuOculto = useMenuOculto() && role !== 'doctor'
  useEffect(() => {
    document.body.classList.toggle('menu-oculto', menuOculto)
    return () => document.body.classList.remove('menu-oculto')
  }, [menuOculto])

  // MEDIDOR DE USO · qué pantalla abre cada quien (con el rol con el que trabaja: el dueño puede «Ver como…»).
  fijarRolDeUso(user ? (vistaPrevia ?? role) : null)   // en el render: las pestañas (hijas) registran antes que este efecto
  useEffect(() => { if (user && screen) registrarUso(screen) }, [screen, role, vistaPrevia, user])

  // Drawer móvil: el CSS del demo usa body.drawer-open.
  useEffect(() => {
    document.body.classList.toggle('drawer-open', drawer)
    return () => document.body.classList.remove('drawer-open')
  }, [drawer])

  // Cerrar el drawer al cambiar de rol o pantalla.
  useEffect(() => setDrawer(false), [role, screen])
  // Datos al día: al llegar un aviso, al volver a la pestaña y al abrir otra pantalla (antes: solo al iniciar sesión).
  useEffect(() => { instalarRefresco() }, [])
  useEffect(() => { refrescarAlCambiarPantalla() }, [screen])   // RENDIMIENTO 14 dic: no en cada cambio de pantalla
  // PUSH DEL EQUIPO · tocar un aviso abre ese chat del equipo o Avisos del equipo.
  // CALIDAD VISUAL · barras de pestañas/chips: la activa siempre a la vista y un desvanecido cuando hay más.
  useEffect(() => { const c = document.querySelector<HTMLElement>('main.canvas'); return c ? observarBarras(c) : undefined }, [])
  useAbrirDesdeAviso(!!user && !!role && role !== 'doctor', setScreen)
  // Al volver de Stripe (?care=ok|cancel|volver) se abre STRYV Care una vez, ya con la sesión de Dirección resuelta.
  useEffect(() => {
    const r = regresoDeStripe(); if (!r || !user || role !== 'admin') return
    try { sessionStorage.setItem(CLAVE_REGRESO_CARE, r) } catch { /* sin almacenamiento: solo se omite el aviso */ }
    window.history.replaceState(null, '', window.location.pathname)
    setScreen('stryv_care')
  }, [role, user, setScreen])

  return (
    <div className={role === 'doctor' ? 'app app--tienda' : 'app'}>
      <Sidebar onNavigate={() => setDrawer(false)} />
      <div className="main" data-area={role}>
        {vistaPrevia && (
          // VER COMO (23 nov 2026, Toño): siempre visible que es una vista previa y con quién se actúa de verdad.
          <div className="barra-vista-previa" role="status" data-testid="barra-vista-previa">
            {vistaPrevia === 'doctor'
              // DUEÑO · el portal del doctor es solo VISTA DE PRUEBA (el carrito y el checkout solo aceptan cuentas de doctor).
              ? <p><span className="bvp-t">Vista de prueba</span><span className="bvp-sep">·</span><b>Portal del Doctor</b><span className="bvp-sep">·</span>
                  <span className="bvp-nota">Así lo ve un doctor; aquí no se compra ni se guarda nada</span></p>
              : <p><span className="bvp-t">Trabajando como</span><span className="bvp-sep">·</span><b>{NOMBRE_VISTA[vistaPrevia] ?? vistaPrevia}</b><span className="bvp-sep">·</span>
                  <span className="bvp-nota">{vistaPrevia === 'pos' ? 'Eres vendedor: lo que vendas y des de alta queda a tu nombre · ves todas las carteras' : 'Acceso de dueño: ves y haces lo de todos'}</span></p>}
            <button type="button" onClick={() => verComo(null)} data-testid="vista-previa-volver">← Volver a Dirección</button>
          </div>
        )}
        {/* TIENDA · el doctor (cliente) ve una tienda: en computadora, cabecera con buscador, cuenta y carrito (el CSS
            esconde ahí el menú lateral y esta barra); en celular siguen la barra del logo y la de abajo. */}
        {role === 'doctor' && user && <CabeceraTienda />}
        <TopBar onMenu={() => setDrawer(true)} />
        <main className="canvas">
          {/* Fuera de #content: no se desmonta al cambiar de pantalla. */}
          <FallosEscritura />
          <Toaster />   {/* SISTEMA DE DISEÑO · avisos tipo toast, un solo canal */}
          {/* PUSH SIEMPRE · "Activa las notificaciones" hasta que este dispositivo las tenga (equipo y doctor). */}
          {user && role && <PuertaAvisos key={user.email} doctor={role === 'doctor'} />}
          {/* Versión publicada nueva: aviso discreto para actualizar (nunca recarga sola). */}
          {!import.meta.env.DEV && <VersionNueva />}
          <div id="content" key={`${role}:${screen}`}>
            {role === 'doctor' && !verified && <AvisoVerificacion />}
            {renderScreen(role, screen, capabilities)}
          </div>
        </main>
      </div>
      {/* UX-1 · un solo lanzador de conversación para el doctor; fuera de #content para que sobreviva al cambio de pantalla. */}
      <ChatFlotante />
      {/* CHV2-B · alerta comercial en vivo del staff (vendedor con conversaciones / Dirección); fuera de #content. */}
      <AlertaComercial />
      {/* ASISTENTE DEL EQUIPO · solo personal; fuera de #content para que la plática sobreviva al cambio de pantalla. */}
      <AsistenteEquipoPuerta />
      {/* CHATS EN BURBUJA (18 dic 2026, Toño) · fuera de #content: no se cierran al cambiar de pantalla. */}
      <ChatsFlotantes />
      <DialogosHost />
      <div id="drawerOverlay" onClick={() => setDrawer(false)} />
      <BottomNav onMenu={() => setDrawer(true)} />
    </div>
  )
}
