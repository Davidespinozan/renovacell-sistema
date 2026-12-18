// GUARDAR EL MENÚ LATERAL (18 dic 2026, Alberto: «que se pueda guardar la side bar»). Solo en computadora: en celular
// y tableta el menú ya es un cajón que se abre y se cierra. La preferencia se recuerda en este navegador.
import { useSyncExternalStore } from 'react'

const CLAVE = 'rc_menu_oculto'
const oyentes = new Set<() => void>()
const leer = (): boolean => { try { return localStorage.getItem(CLAVE) === '1' } catch { return false } }
let oculto = leer()

export function ocultarMenu(si: boolean): void {
  oculto = si
  try { if (si) localStorage.setItem(CLAVE, '1'); else localStorage.removeItem(CLAVE) } catch { /* sin almacenamiento: dura la sesión */ }
  oyentes.forEach((f) => f())
}

export function useMenuOculto(): boolean {
  return useSyncExternalStore((f) => { oyentes.add(f); return () => { oyentes.delete(f) } }, () => oculto, () => oculto)
}
