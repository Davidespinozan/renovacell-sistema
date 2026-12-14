import { ZONA_NEGOCIO } from '../data/periodo'
// Utilidades de formato compartidas.

const MXN = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  maximumFractionDigits: 0,
})

// Con centavos (compras y pagos a proveedores: lo que sale del banco tiene que cuadrar al centavo).
const MXN2 = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function money2(n: number | null | undefined): string { return n == null ? '—' : MXN2.format(n) }

// Saldos y cobros: sin centavos si es cerrado, con centavos si no ($7,400 · $0.02). Así «falta» nunca se ve $0 cuando faltan
// centavos (7 dic 2026, S336089: un producto de $0.01 dejó el total en $7,400.02 y la pantalla decía «falta $0»).
export function moneyExacto(n: number | null | undefined): string {
  if (n == null) return '—'
  return Math.abs(n - Math.round(n)) > 0.004 ? MXN2.format(n) : MXN.format(n)
}

// Precio en MXN; null/undefined = "a consultar" (productos profesionales).
export function money(n: number | null | undefined): string {
  if (n == null) return 'a consultar'
  return MXN.format(n)
}

export function fmtDate(iso: string): string {
  try {
    // Una fecha SIN hora ('YYYY-MM-DD', p. ej. caducidad de lote o fecha de arqueo) la
    // interpreta JS como medianoche UTC y en México (UTC−6/−7) se pinta el DÍA ANTERIOR.
    // La parseamos como fecha LOCAL para mostrar el día correcto. Las que llevan hora
    // (contienen 'T', p. ej. created_at) siguen su curso normal.
    // Sin fecha (p. ej. lote «POR CAPTURAR», cuya caducidad de marcador se muestra vacía): guion, nunca «Invalid Date».
    if (!iso || Number.isNaN(new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + 'T12:00:00' : iso).getTime())) return '—'
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
    // Un INSTANTE se muestra en el día del NEGOCIO, no en el del dispositivo: así la fecha
    // que se lee en un renglón es la misma con la que ese renglón se contó en los reportes.
    return new Date(iso).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', timeZone: ZONA_NEGOCIO })
  } catch {
    return iso
  }
}

/** Fecha con hora del negocio («11 dic 2026 · 3:41 p.m.»). Si solo es fecha (sin hora), igual que fmtDate.
 *  HISTORIAL CON HORA (14 dic 2026, Claudia: «a veces se necesita la hora en que se metió el pedido para una aclaración»). */
export function fmtDateHora(iso: string): string {
  const dia = fmtDate(iso)
  if (!iso || !/T|\d:\d/.test(iso.slice(10)) || dia === '—') return dia
  try {
    const hora = new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: ZONA_NEGOCIO })
    return `${dia} · ${hora}`
  } catch { return dia }
}

// "hace 2 h" estilo social; cae a fecha si es viejo.
export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60_000)
  if (m < 1) return 'ahora'
  if (m < 60) return `hace ${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  if (d < 7) return `hace ${d} d`
  return fmtDate(iso)
}

// Iniciales + color de avatar determinista a partir de un nombre.
const AVATAR_COLORS = ['#007311', '#2C6E8F', '#7A4E97', '#B5730E', '#3d6359', '#A8864E']
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}
export function avatarColor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}
