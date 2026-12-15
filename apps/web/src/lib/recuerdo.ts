// RECUERDO DE LA PESTAÑA (15 dic 2026, David: «ahora tarda mucho en cargar»). Al recargar, las pantallas esperaban a
// que llegaran TODOS los pedidos y su cobro antes de pintar. Ahora la última lectura buena se guarda en la pestaña
// (sessionStorage: muere al cerrarla, no se comparte entre pestañas ni usuarios) y se pinta de inmediato mientras la
// lectura nueva llega en silencio y la reemplaza. Siempre ligada al usuario: otro usuario nunca ve lo de otro.
const PREFIJO = 'rc-recuerdo:'

export function recordar(clave: string, uid: string | null, valor: unknown): void {
  if (!uid || typeof sessionStorage === 'undefined') return
  try { sessionStorage.setItem(PREFIJO + clave, JSON.stringify({ uid, v: valor })) } catch { /* lleno o sin storage: solo memoria */ }
}

export function recuperar<T>(clave: string, uid: string | null): T | null {
  if (!uid || typeof sessionStorage === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(PREFIJO + clave)
    if (!raw) return null
    const r = JSON.parse(raw) as { uid?: string; v?: T }
    return r.uid === uid && r.v != null ? r.v : null
  } catch { return null }
}

/** Al salir (o al cambiar de usuario) no queda nada de la sesión anterior en la pestaña. */
export function olvidarTodo(): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i)
      if (k?.startsWith(PREFIJO)) sessionStorage.removeItem(k)
    }
  } catch { /* nada */ }
}
