// Las pantallas de trabajo leen de stores que solo se recargaban al iniciar sesión, al renovar el token (~1 h) o tras
// una acción propia. Resultado (auditoría 28 oct): llega "Pago confirmado · listo para surtir" y el pedido no aparece en
// Preparar pedidos hasta F5; el doctor reporta su pago y su tarjeta sigue diciendo "pendiente". Aquí se recarga la
// verdad del servidor cuando (a) llega un aviso en vivo y (b) la persona regresa a la pestaña / app.
import { hasSupabase } from '../../lib/supabase'
import { alLlegarAviso } from './notificationsStore'
import { reloadOrders } from './ordersStore'
import { reloadMoney } from './moneyStore'
import { reloadShipments } from './shipmentsStore'
import { reloadInventory } from './lotsStore'

const ESPERA_MS = 1200          // varios avisos seguidos → una sola recarga
const MIN_ENTRE_VISIBLE_MS = 30_000
// RENDIMIENTO (14 dic 2026, la base se llenó con el equipo trabajando): cada aviso en vivo y CADA cambio de pantalla
// recargaba completos pedidos, dinero, envíos, inventario y custodia — Claudia, con una sola pestaña, releyó los pedidos
// 37 veces en 10 min. Ahora: (1) una recarga completa a lo más cada MIN_ENTRE_RECARGAS_MS (si se pide antes, se agenda
// UNA para cuando se cumpla); (2) cambiar de pantalla solo recarga si la última tiene más de MIN_AL_CAMBIAR_MS; (3) los
// avisos que no tocan pedidos (chat del equipo, caducidades, asesorías, avisos generales) no recargan nada.
export const MIN_ENTRE_RECARGAS_MS = 30_000
export const MIN_AL_CAMBIAR_MS = 60_000
const PANTALLAS_SIN_DATOS = new Set(['chat', 'caduc', 'asesorias', 'av_verif', 'chat_equipo', 'avisos'])

let timer: ReturnType<typeof setTimeout> | null = null
let ultimaVisible = 0
let ultimaRecarga = 0

function recargarYa(): void {
  timer = null
  ultimaRecarga = Date.now()
  reloadOrders()
  void reloadMoney()
  reloadShipments()
  reloadInventory()
  void import('./custodyStore').then((m) => m.reloadDisponible()).catch(() => {})
}

export function refrescarDatos(): void {
  if (!hasSupabase) return
  if (timer) return   // ya hay una agendada: esa cubre esta petición
  const falta = Math.max(ESPERA_MS, ultimaRecarga + MIN_ENTRE_RECARGAS_MS - Date.now())
  timer = setTimeout(recargarYa, falta)
}

/** Al cambiar de pantalla: solo si lo cargado ya tiene más de un minuto. */
export function refrescarAlCambiarPantalla(): void {
  if (Date.now() - ultimaRecarga < MIN_AL_CAMBIAR_MS) return
  refrescarDatos()
}

/** ¿Este aviso en vivo cambia datos de pedidos/dinero/envíos/inventario? */
export function avisoTocaDatos(n: { screen?: string; kind?: string; conversationId?: string }): boolean {
  if (n.conversationId) return false
  if (n.screen && PANTALLAS_SIN_DATOS.has(n.screen)) return false
  if (n.kind && /^(cliente_escribe|difusion_respuesta|chat|mensaje)/.test(n.kind)) return false
  return true
}

/** Solo pruebas. */
export function _reiniciarRefresco(): void { if (timer) clearTimeout(timer); timer = null; ultimaRecarga = 0; ultimaVisible = 0 }

let instalado = false
/** Se llama una vez desde el shell de la app. */
export function instalarRefresco(): void {
  if (instalado || typeof window === 'undefined') return
  instalado = true
  alLlegarAviso((n) => { if (avisoTocaDatos(n)) refrescarDatos() })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    const ahora = Date.now()
    if (ahora - ultimaVisible < MIN_ENTRE_VISIBLE_MS) return
    ultimaVisible = ahora
    refrescarDatos()
  })
}
