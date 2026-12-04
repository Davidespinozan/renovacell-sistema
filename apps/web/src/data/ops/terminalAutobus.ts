// AUTOBÚS SOLO CON CIUDAD (4 dic 2026, Roberto: «por Norte de Sinaloa no necesitamos código postal ni calle ni número;
// la ciudad sí»). En las paqueterías de AUTOBÚS (ETN, Unidos de Sinaloa, Norte de Sinaloa) el paquete se recoge en la
// terminal de la ciudad destino: basta ciudad (+ estado, Sinaloa por omisión), quién recoge y su teléfono.
// Se guarda en orders.shipping_meta.address con la MISMA forma que arma el servidor (_entrega_destino_terminal):
//   { tipo: 'terminal', ocurre: true, paqueteria, line1: 'Recoge en terminal …', city, state, recibe, phone }
// Aquí: la misma normalización que la base (para que lo que se ve sea lo que se guarda), validación para la pantalla,
// texto para Almacén/Ventas y las ciudades sugeridas. La última palabra es del servidor.
import { hasSupabase, supabase } from '../../lib/supabase'

export type PaqAutobus = 'etn' | 'tus' | 'tns'
export const NOMBRE_AUTOBUS: Record<PaqAutobus, string> = { etn: 'ETN', tus: 'Unidos de Sinaloa', tns: 'Norte de Sinaloa' }
/** Lo que captura el vendedor. */
export interface DestinoTerminal { ciudad: string; estado: string; recibe: string; telefono: string }
/** La forma guardada en shipping_meta.address (compatible con ShippingAddress: line1/city/state/phone). */
export interface DireccionTerminal { tipo: 'terminal'; ocurre: true; paqueteria: PaqAutobus; line1: string; city: string; state: string; recibe: string; phone: string }

/** ¿La paquetería (o el id de opción foraneo_etn/tus/tns) es de autobús? */
export function paqAutobus(x: string | null | undefined): PaqAutobus | null {
  const p = (x ?? '').replace(/^foraneo_/, '')
  return p === 'etn' || p === 'tus' || p === 'tns' ? p : null
}
export const esOpcionAutobus = (o: { paqueteria?: string | null; id?: string | null } | string | null | undefined): boolean =>
  typeof o === 'string' ? paqAutobus(o) != null : !!o && (paqAutobus(o.paqueteria) != null || paqAutobus(o.id) != null)

const CONECTORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y'])
/** «  los   MOCHIS, » → «Los Mochis»; «villa DE ahome» → «Villa de Ahome» (igual que _entrega_ciudad_normal). */
export function normalizarCiudad(s: string | null | undefined): string {
  const v = (s ?? '').trim().replace(/\s+/g, ' ').replace(/[\s,.;:]+$/, '').trim()
  if (!v) return ''
  return v.slice(0, 80).split(' ').map((w, i) => (i > 0 && CONECTORES.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ')
}
/** Clave para comparar sin mayúsculas ni acentos («Guamúchil» = «guamuchil»), igual que _entrega_ciudad_clave. */
export function claveCiudad(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
}
/** 10 dígitos (acepta espacios, guiones y +52 / +521); null si no son 10. */
export function telefono10(s: string | null | undefined): string | null {
  let d = (s ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3)
  else if (d.length === 12 && d.startsWith('52')) d = d.slice(2)
  return /^\d{10}$/.test(d) ? d : null
}
/** Culiacán es la zona local (entrega con chofer o recoger en sucursal): no se manda por autobús. */
export const esCiudadLocal = (ciudad: string | null | undefined): boolean => /^culiacan( |$)/.test(claveCiudad(normalizarCiudad(ciudad)))

/** Qué falta, en palabras (vacío = listo). Mismas reglas que el servidor. */
export function faltantesTerminal(t: Partial<DestinoTerminal> | null | undefined): string[] {
  const f: string[] = []
  const ciudad = normalizarCiudad(t?.ciudad)
  if (ciudad.length < 2) f.push('la ciudad de la terminal')
  else if (esCiudadLocal(ciudad)) f.push('otra ciudad: Culiacán es entrega local (chofer o recoger en sucursal)')
  if ((t?.recibe ?? '').trim().length < 2) f.push('quién recoge')
  if (!telefono10(t?.telefono)) f.push('teléfono de quien recoge (10 dígitos)')
  return f
}
export const terminalCompleta = (t: Partial<DestinoTerminal> | null | undefined): boolean => faltantesTerminal(t).length === 0

/** Destino capturado → la forma de shipping_meta.address (normalizada como la guarda el servidor). */
export function direccionTerminal(t: DestinoTerminal, paq: PaqAutobus): DireccionTerminal {
  return {
    tipo: 'terminal', ocurre: true, paqueteria: paq, line1: `Recoge en terminal ${NOMBRE_AUTOBUS[paq]}`,
    city: normalizarCiudad(t.ciudad), state: normalizarCiudad(t.estado) || 'Sinaloa', recibe: t.recibe.trim().replace(/\s+/g, ' ').slice(0, 120), phone: telefono10(t.telefono) ?? t.telefono.trim(),
  }
}
/** ¿Esa dirección guardada es una terminal de autobús? */
export function esTerminal(a: unknown): a is DireccionTerminal {
  const x = a && typeof a === 'object' ? (a as Record<string, unknown>) : null
  return !!x && (x.tipo === 'terminal' || x.ocurre === true)
}
/** Dirección guardada (pedido o preferencia) → lo que muestra el formulario. */
export function destinoDeDireccion(a: unknown): DestinoTerminal | null {
  if (!esTerminal(a)) return null
  const x = a as unknown as Record<string, unknown>
  const s = (k: string) => (typeof x[k] === 'string' ? (x[k] as string) : '')
  return { ciudad: s('city') || s('ciudad'), estado: s('state') || s('estado') || 'Sinaloa', recibe: s('recibe') || s('contacto'), telefono: s('phone') || s('telefono') }
}
/** «668 123 4567». */
export function telefonoBonito(t: string | null | undefined): string {
  const d = telefono10(t)
  return d ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : (t ?? '').trim()
}
/** «Recoge en terminal Norte de Sinaloa · Los Mochis, Sinaloa · Ana López · 668 123 4567». */
export function textoTerminal(a: Partial<DireccionTerminal> & { contacto?: string }, paqueteria?: string | null): string {
  const p = paqAutobus(a.paqueteria ?? paqueteria)
  const lugar = [a.city, a.state].map((x) => (x ?? '').trim()).filter(Boolean).join(', ')
  return [p ? `Recoge en terminal ${NOMBRE_AUTOBUS[p]}` : 'Recoge en terminal de autobús', lugar, (a.recibe ?? a.contacto ?? '').trim(), telefonoBonito(a.phone)].filter(Boolean).join(' · ')
}
/** «Terminal Norte de Sinaloa · Los Mochis, Sinaloa» (renglones cortos de Almacén). */
export function lugarTerminal(a: Partial<DireccionTerminal>): string {
  const p = paqAutobus(a.paqueteria)
  const lugar = [a.city, a.state].map((x) => (x ?? '').trim()).filter(Boolean).join(', ')
  return [p ? `Terminal ${NOMBRE_AUTOBUS[p]}` : 'Terminal', lugar].filter(Boolean).join(' · ')
}

// ── Ciudades sugeridas: las que ya se usaron (pedidos con terminal y preferidas), sin lista fija que mantener ──
export interface CiudadSugerida { ciudad: string; estado: string; usos: number }
/** Junta sin repetir (sin distinguir mayúsculas ni acentos), las más usadas primero; muestra la forma normalizada. */
export function ordenarCiudades(filas: Array<{ ciudad?: string | null; estado?: string | null; usos?: number | null }>): CiudadSugerida[] {
  const m = new Map<string, { variantes: Map<string, number>; estado: string; usos: number }>()
  for (const f of filas) {
    const ciudad = normalizarCiudad(f.ciudad)
    const k = claveCiudad(ciudad)
    if (!k) continue
    const estado = normalizarCiudad(f.estado) || 'Sinaloa'
    const clave = `${k}|${claveCiudad(estado)}`
    const n = Math.max(1, Number(f.usos ?? 1) || 1)
    const g = m.get(clave) ?? { variantes: new Map<string, number>(), estado, usos: 0 }
    g.usos += n; g.variantes.set(ciudad, (g.variantes.get(ciudad) ?? 0) + n)
    m.set(clave, g)
  }
  // La forma que más se usó; empate: la que trae acentos («Guamúchil» antes que «Guamuchil»).
  const acentos = (s: string) => s.normalize('NFD').length - s.length
  return [...m.values()]
    .map((g) => ({ ciudad: [...g.variantes.entries()].sort((a, b) => b[1] - a[1] || acentos(b[0]) - acentos(a[0]) || a[0].localeCompare(b[0], 'es'))[0][0], estado: g.estado, usos: g.usos }))
    .sort((a, b) => b.usos - a.usos || a.ciudad.localeCompare(b.ciudad, 'es'))
}
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>
/** Ciudades de terminal ya usadas (las de esa paquetería primero). Sin servidor o con error: lista vacía (se escribe libre). */
export async function ciudadesTerminal(paq?: PaqAutobus | null, rpc: Rpc = rpcPorDefecto): Promise<CiudadSugerida[]> {
  if (!hasSupabase && rpc === rpcPorDefecto) return []
  try {
    const { data, error } = await rpc('entrega_ciudades_terminal', { p_paqueteria: paq ?? null })
    if (error || !Array.isArray(data)) return []
    // El servidor ya las ordena (con la paquetería primero); aquí solo se limpia y se junta lo repetido sin perder ese orden.
    const vistas = new Set<string>(); const out: CiudadSugerida[] = []
    for (const f of data as Array<{ ciudad?: string; estado?: string; usos?: number }>) {
      const c = normalizarCiudad(f.ciudad); const k = `${claveCiudad(c)}|${claveCiudad(normalizarCiudad(f.estado) || 'Sinaloa')}`
      if (!claveCiudad(c) || vistas.has(k)) continue
      vistas.add(k); out.push({ ciudad: c, estado: normalizarCiudad(f.estado) || 'Sinaloa', usos: Number(f.usos ?? 0) })
    }
    return out
  } catch { return [] }
}

/** Errores del servidor sobre la terminal → frase clara (null si no es de la terminal). */
export function mensajeTerminal(msg: string | null | undefined): string | null {
  const m = msg ?? ''
  if (/ENTREGA_TERMINAL_CIUDAD/.test(m)) return 'Escribe la ciudad de la terminal donde se recoge.'
  if (/ENTREGA_TERMINAL_LOCAL/.test(m)) return 'Culiacán es entrega local: elige chofer o recoger en sucursal.'
  if (/ENTREGA_TERMINAL_NOMBRE/.test(m)) return 'Escribe quién recoge el paquete en la terminal.'
  if (/ENTREGA_TERMINAL_TELEFONO/.test(m)) return 'El teléfono de quien recoge debe tener 10 dígitos.'
  return null
}
