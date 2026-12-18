// NOTAS DEL PEDIDO (7 dic 2026, Roberto: «una manera de ponerle una nota a los pedidos para avisarle a Almacén algo, por
// ejemplo que no le den salida porque van a aumentar el pedido»). Cualquiera del equipo que ve el pedido escribe una nota;
// si marca «esperar», Almacén ve el pedido como «No darle salida» hasta que alguien marque la nota como resuelta. Al
// escribirla, la base avisa con push a Almacén y al vendedor del pedido. Las notas no se editan ni se borran.
// En modo demostración (sin servidor) viven en memoria para poder probar la pantalla.
import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { currentUserId, hasSupabase, supabase } from '../../lib/supabase'

export interface NotaPedido {
  id: string
  order_id: string
  texto: string
  esperar: boolean
  autor_id: string
  created_at: string
  resuelta_at: string | null
  resuelta_por: string | null
  autor_nombre?: string | null
  resuelta_por_nombre?: string | null
}
type R<T> = { ok: true; data: T } | { ok: false; error: string }

const COLS = 'id, order_id, texto, esperar, autor_id, created_at, resuelta_at, resuelta_por, autor_nombre, resuelta_por_nombre'
const demo: NotaPedido[] = []
// DETENIDOS (18 dic 2026) · en la demostración local (no en pruebas ni con servidor) arrancan dos pedidos detenidos para
// poder ver el flujo: uno «por confirmar» cuya fecha tentativa ya pasó y uno «guardado» desde hace 10 días.
if (!hasSupabase && import.meta.env.MODE !== 'test') {
  const dia = (n: number) => new Date(Date.now() + n * 86_400_000)
  const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan' }).format(d)
  demo.push(
    { id: 'demo-det-1', order_id: 'o-3801', texto: `Envío por definir: el vendedor confirma fecha, domicilio y quién recibe antes de que salga. No mandar todavía. Fecha tentativa: ${ymd(dia(-1))}. Motivo: el doctor no ha dicho a qué consultorio`, esperar: true, autor_id: 'demo', autor_nombre: 'Lucía · Ventas', created_at: dia(-3).toISOString(), resuelta_at: null, resuelta_por: null },
    { id: 'demo-det-2', order_id: 'o-3712', texto: 'Guardado por ahora: el cliente pidió no mandarlo todavía. No mandar hasta que el vendedor lo libere. Motivo: lo quiere junto con su siguiente pedido', esperar: true, autor_id: 'demo', autor_nombre: 'Lucía · Ventas', created_at: dia(-10).toISOString(), resuelta_at: null, resuelta_por: null },
  )
}
// La tabla es nueva y todavía no está en los tipos generados de la base.
const tabla = () => (supabase as unknown as SupabaseClient).from('order_notas')
const oyentes = new Set<() => void>()
const avisar = () => oyentes.forEach((f) => f())

export async function leerNotas(orderId: string): Promise<R<NotaPedido[]>> {
  if (!hasSupabase) return { ok: true, data: demo.filter((n) => n.order_id === orderId) }
  const { data, error } = await tabla().select(COLS).eq('order_id', orderId).order('created_at')
  return error ? { ok: false, error: 'No se pudieron leer las notas.' } : { ok: true, data: (data ?? []) as NotaPedido[] }
}

/** Las notas sin resolver de todos los pedidos que el usuario puede ver (para marcar los renglones de Almacén). */
export async function leerNotasAbiertas(): Promise<NotaPedido[]> {
  if (!hasSupabase) return demo.filter((n) => !n.resuelta_at)
  const { data, error } = await tabla().select(COLS).is('resuelta_at', null).order('created_at').limit(1000)
  if (error) { console.warn('[notas pedido]', error.message); return [] }
  return (data ?? []) as NotaPedido[]
}

async function miId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser()
  return data.user?.id ?? null
}

export async function agregarNota(orderId: string, texto: string, esperar: boolean): Promise<R<NotaPedido>> {
  const t = texto.trim()
  if (!t) return { ok: false, error: 'Escribe la nota.' }
  if (t.length > 1000) return { ok: false, error: 'La nota es muy larga (máximo 1,000 letras).' }
  if (!hasSupabase) {
    const n: NotaPedido = { id: `demo-${Date.now()}-${demo.length}`, order_id: orderId, texto: t, esperar, autor_id: 'demo', created_at: new Date().toISOString(), resuelta_at: null, resuelta_por: null }
    demo.push(n); avisar(); return { ok: true, data: n }
  }
  const { data, error } = await tabla().insert({ order_id: orderId, texto: t, esperar }).select(COLS).single()
  if (error) return { ok: false, error: 'No se pudo guardar la nota. Revisa tu conexión e inténtalo otra vez.' }
  avisar()
  return { ok: true, data: data as NotaPedido }
}

export async function resolverNota(id: string): Promise<R<null>> {
  if (!hasSupabase) {
    const n = demo.find((x) => x.id === id); if (n) { n.resuelta_at = new Date().toISOString(); n.resuelta_por = 'demo' }
    avisar(); return { ok: true, data: null }
  }
  const yo = await miId()
  if (!yo) return { ok: false, error: 'Tu sesión expiró. Vuelve a entrar.' }
  const { error } = await tabla().update({ resuelta_at: new Date().toISOString(), resuelta_por: yo }).eq('id', id)
  if (error) return { ok: false, error: 'No se pudo marcar como resuelta.' }
  avisar()
  return { ok: true, data: null }
}

/** Se vuelve a leer cuando alguien agrega o resuelve una nota en esta pantalla. */
export function useCambiosNotas(): number {
  const [n, setN] = useState(0)
  useEffect(() => { const f = () => setN((x) => x + 1); oyentes.add(f); return () => { oyentes.delete(f) } }, [])
  return n
}

export interface ResumenNotas { notas: number; esperar: boolean; ultima: string
  /** Quién puso cada «No darle salida» abierta (18 dic 2026: si solo la puso quien mira Almacén, a él no se le esconde). */
  autoresEspera?: string[]
  /** Tiene abierta la nota de «Envío por definir» (16 dic 2026): las fechas del pedido dicen «Por definir». */
  porDefinir?: boolean
  /** DETENIDOS (18 dic 2026, Alberto) · por qué está detenido, desde cuándo y, si falta confirmar, la fecha tentativa. */
  detencion?: TipoDetencion
  desde?: string
  tentativa?: string | null }
/** Por pedido: cuántas notas abiertas tiene y si alguna pide no darle salida. Se refresca cada minuto y al cambiar. */
export function useNotasAbiertas(): Record<string, ResumenNotas> {
  const cambio = useCambiosNotas()
  const [mapa, setMapa] = useState<Record<string, ResumenNotas>>({})
  useEffect(() => {
    let vivo = true
    const leer = () => void leerNotasAbiertas().then((lista) => { if (vivo) setMapa(resumirNotas(lista)) })
    leer()
    const t = setInterval(leer, 60_000)
    return () => { vivo = false; clearInterval(t) }
  }, [cambio])
  return mapa
}

export function resumirNotas(lista: NotaPedido[]): Record<string, ResumenNotas> {
  const m: Record<string, ResumenNotas> = {}
  for (const n of lista) {
    if (n.resuelta_at) continue
    const r = (m[n.order_id] ??= { notas: 0, esperar: false, ultima: '' })
    r.notas += 1; r.esperar ||= n.esperar; r.ultima = n.texto
    if (n.esperar && esNotaPorDefinir(n.texto)) r.porDefinir = true
    if (n.esperar) {
      (r.autoresEspera ??= []).push(n.autor_id)
      // La detención más vieja manda la fecha «desde»; la tentativa más reciente es la que vale.
      if (!r.desde || n.created_at < r.desde) r.desde = n.created_at
      const t = tipoDetencion(n.texto)
      if (!r.detencion || t !== 'otro') r.detencion = t
      const f = fechaTentativaDe(n.texto)
      if (f) r.tentativa = f
    }
  }
  return m
}

/** ENVÍO POR DEFINIR (16 dic 2026, Toño) · la nota que detiene el pedido hasta que el vendedor confirme la entrega. */
export const TEXTO_POR_DEFINIR = 'Envío por definir: el vendedor confirma fecha, domicilio y quién recibe antes de que salga. No mandar todavía.'
export const esNotaPorDefinir = (texto: string): boolean => /^\s*env[ií]o por definir/i.test(texto)

// ═══ PEDIDOS DETENIDOS (18 dic 2026, Alberto: «¿por qué tendría que ver yo un pedido al que no le puedo dar salida?»).
// Un pedido con una nota «No darle salida» abierta NO aparece en Almacén (Inicio, Preparar, Por enviar, Atrasados).
// Hay dos formas de detenerlo y cada una tiene su recordatorio para el VENDEDOR (nunca para Almacén):
//   · por_confirmar → sí se manda, falta confirmar fecha/domicilio/quién recibe; lleva FECHA TENTATIVA obligatoria.
//   · guardado      → el cliente pidió no mandarlo todavía; sin fecha.
// Se libera solo de una forma: el vendedor (o Dirección) confirma la entrega con su fecha («Cambiar entrega»), y en ese
// mismo paso se cierran las notas que lo detenían. Almacén no tiene botón para liberarlo.
export type TipoDetencion = 'por_confirmar' | 'guardado' | 'otro'
export const TEXTO_GUARDADO = 'Guardado por ahora: el cliente pidió no mandarlo todavía. No mandar hasta que el vendedor lo libere.'
export const esNotaGuardado = (texto: string): boolean => /^\s*guardado por ahora/i.test(texto)
export const tipoDetencion = (texto: string): TipoDetencion => (esNotaPorDefinir(texto) ? 'por_confirmar' : esNotaGuardado(texto) ? 'guardado' : 'otro')
const RE_TENTATIVA = /fecha tentativa:\s*(\d{4}-\d{2}-\d{2})/i
export const fechaTentativaDe = (texto: string): string | null => RE_TENTATIVA.exec(texto)?.[1] ?? null
/** Texto de la nota «por confirmar» con su fecha tentativa (y el motivo, si lo escribió). */
export const textoPorConfirmar = (tentativa: string, motivo?: string): string =>
  `${TEXTO_POR_DEFINIR} Fecha tentativa: ${tentativa}.${motivo?.trim() ? ` Motivo: ${motivo.trim()}` : ''}`
export const textoGuardado = (motivo?: string): string => `${TEXTO_GUARDADO}${motivo?.trim() ? ` Motivo: ${motivo.trim()}` : ''}`

/** ¿Está detenido para Almacén? (nota «No darle salida» abierta y el pedido todavía no sale). */
export const estaDetenido = (r: ResumenNotas | undefined, status?: string | null): boolean =>
  !!r?.esperar && !['shipped', 'delivered', 'fulfilled', 'cancelled'].includes(status ?? '')

/** ¿Se le esconde a quien está en Almacén? (18 dic 2026, Alberto: «cuando yo sea el que le pico No dar salida, que sí me
 *  siga saliendo a mí; cuando el vendedor le dé, que no me salga»). Si todas las detenciones abiertas son suyas, lo sigue
 *  viendo (marcado en rojo «No darle salida») y puede quitarla; si alguien más lo detuvo, no lo ve. */
export const ocultoEnAlmacen = (r: ResumenNotas | undefined, status?: string | null, yo: string | null = currentUserId() ?? (hasSupabase ? null : 'demo')): boolean =>
  estaDetenido(r, status) && !(yo && r?.autoresEspera?.length && r.autoresEspera.every((a) => a === yo))
/** ¿La detención es solo de quien mira? (para marcarla «la pusiste tú» y dejarle quitarla). */
export const detenidoPorMi = (r: ResumenNotas | undefined, status?: string | null, yo: string | null = currentUserId() ?? (hasSupabase ? null : 'demo')): boolean =>
  estaDetenido(r, status) && !ocultoEnAlmacen(r, status, yo)

/** Solo Ventas y Dirección liberan un pedido detenido (lo hacen al confirmar la entrega con su fecha). */
export const puedeLiberar = (role: string | null | undefined): boolean => role === 'pos' || role === 'admin'

/** Cierra todas las notas «No darle salida» abiertas del pedido (al confirmar su entrega). */
export async function liberarPedido(orderId: string): Promise<R<number>> {
  const r = await leerNotas(orderId)
  if (!r.ok) return r
  const abiertas = r.data.filter((n) => n.esperar && !n.resuelta_at)
  for (const n of abiertas) {
    const x = await resolverNota(n.id)
    if (!x.ok) return { ok: false, error: 'La entrega SÍ se guardó, pero el pedido sigue detenido. Vuelve a intentarlo o avisa a Dirección.' }
  }
  return { ok: true, data: abiertas.length }
}

const diaCorto = (ymd: string) => new Intl.DateTimeFormat('es-MX', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(`${ymd}T12:00:00Z`)).replace('.', '')
/** Recordatorio del VENDEDOR para un pedido detenido (null = todavía no toca). `hoy` en AAAA-MM-DD. */
export function recordatorioDetenido(r: Pick<ResumenNotas, 'detencion' | 'desde' | 'tentativa'>, hoy: string):
  { nivel: 'aviso' | 'vencido'; texto: string } | null {
  const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
  if (r.detencion === 'por_confirmar' && r.tentativa) {
    const faltan = dias(hoy, r.tentativa)
    if (faltan < 0) return { nivel: 'vencido', texto: `Ya pasó su fecha tentativa (${diaCorto(r.tentativa)}). Confírmalo o cambia la fecha.` }
    if (faltan <= 1) return { nivel: 'aviso', texto: `${faltan === 0 ? 'Es hoy' : 'Es mañana'} y sigue sin confirmar. Si sí sale, confírmalo; si no, cambia la fecha.` }
    return null
  }
  const desde = r.desde ? r.desde.slice(0, 10) : hoy
  const semanas = Math.floor(dias(desde, hoy) / 7)
  if (semanas < 1) return null
  return { nivel: dias(desde, hoy) >= 30 ? 'vencido' : 'aviso', texto: `Lleva ${semanas === 1 ? '1 semana' : `${semanas} semanas`} detenido. ¿Sigue igual, ya se manda o se cancela?` }
}
