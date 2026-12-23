// AVISO DE DISEÑO (23 dic 2026, Alberto: «no me notifica cuando hay una, que me notifique y que marque así como los
// mensajes»). Quien tiene Diseño ve cuántas solicitudes del equipo nadie ha tomado (menú, pestaña e ícono de la app) y,
// con el sistema abierto, la computadora avisa en cuanto llega una (como los mensajes). Con el sistema cerrado avisa el
// push de la base (migración 20270415780000_solicitud_diseno_push).
import { useEffect } from 'react'
import { useRole } from '../auth/RoleContext'
import { useSolicitudesPorTomar } from '../data/hooks/useResources'
import { reload as recargarSolicitudes } from '../data/store/resourcesStore'
import { onNuevaNotificacion, type Notif } from '../data/store/notificationsStore'
import { reclamar } from '../lib/avisosPestanas'

export const PANTALLAS_DISENO = new Set(['dis_solicitudes', 'g_diseno'])
export const esAvisoDiseno = (n: Pick<Notif, 'screen'>): boolean => n.screen === 'dis_solicitudes'

/** ¿Quien entró atiende Diseño? */
export function useTieneDiseno(): boolean {
  const { role, capabilities } = useRole()
  return !!role && role !== 'doctor' && (capabilities ?? []).includes('diseno')
}

/** Solicitudes del equipo por tomar (0 si no tiene Diseño). */
export function useDisenoPorTomar(): number {
  return useSolicitudesPorTomar(useTieneDiseno())
}

/** Texto del aviso en la computadora: «Nueva solicitud de recurso: X» → «X». */
export const cuerpoAviso = (texto: string): string => texto.replace(/^Nueva solicitud de (recurso|diseño):\s*/i, '').trim() || texto

function avisarEnComputadora(n: Notif): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  if (typeof document !== 'undefined' && document.hasFocus?.()) return   // está viendo el sistema: basta el número
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
  // Misma etiqueta que el push de la base: si llegan los dos, la computadora muestra uno solo.
  const opciones = { body: cuerpoAviso(n.text), icon: '/brand/app-192-v2.png', badge: '/brand/icon-192.png', tag: `rc-aviso-${n.id}`, data: { url: '/sistema' } }
  if (sw) void sw.getRegistration().then((r) => (r ? r.showNotification('🎨 Solicitud de diseño', opciones) : undefined)).catch(() => undefined)
}

/** Se monta una vez (AppShell). Al llegar una solicitud: se relee la lista (el número sube) y avisa la computadora. */
export function useAvisoDisenoEnVivo(activo: boolean): void {
  useEffect(() => {
    if (!activo) return
    let segunda: ReturnType<typeof setTimeout> | null = null
    const quitar = onNuevaNotificacion((n) => {
      if (!esAvisoDiseno(n)) return
      // El aviso puede llegar antes que la solicitud misma: se relee ahora y otra vez en unos segundos.
      void recargarSolicitudes()
      if (segunda) clearTimeout(segunda)
      segunda = setTimeout(() => { void recargarSolicitudes() }, 4000)
      if (reclamar('diseno:' + n.id)) avisarEnComputadora(n)   // una sola pestaña avisa
    })
    return () => { quitar(); if (segunda) clearTimeout(segunda) }
  }, [activo])
}
