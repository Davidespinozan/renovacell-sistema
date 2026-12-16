// UX · piezas en el carrito del doctor, para el contador de la pestaña "Carrito" de la barra de abajo. Lo publica el
// carrito canónico (useCarritoCanonico) cada vez que cambia; quien lo lee no hace llamadas propias.
import { useSyncExternalStore } from 'react'
let piezas = 0
let total: number | null = null
const subs = new Set<() => void>()
const avisar = () => subs.forEach((s) => s())
const suscribir = (s: () => void) => { subs.add(s); return () => { subs.delete(s) } }
export const publicarPiezas = (n: number) => { if (n !== piezas) { piezas = n; avisar() } }
export const usePiezasCarrito = () => useSyncExternalStore(suscribir, () => piezas, () => piezas)
// TIENDA (16 dic 2026) · el total estimado, para el botón del carrito en la cabecera de la tienda (null = aún no se sabe).
export const publicarTotalCarrito = (n: number | null) => { if (n !== total) { total = n; avisar() } }
export const useTotalCarrito = () => useSyncExternalStore(suscribir, () => total, () => total)
