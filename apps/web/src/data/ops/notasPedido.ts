// NOTAS DEL PEDIDO (7 dic 2026, Roberto: «una manera de ponerle una nota a los pedidos para avisarle a Almacén algo, por
// ejemplo que no le den salida porque van a aumentar el pedido»). Cualquiera del equipo que ve el pedido escribe una nota;
// si marca «esperar», Almacén ve el pedido como «No darle salida» hasta que alguien marque la nota como resuelta. Al
// escribirla, la base avisa con push a Almacén y al vendedor del pedido. Las notas no se editan ni se borran.
// En modo demostración (sin servidor) viven en memoria para poder probar la pantalla.
import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasSupabase, supabase } from '../../lib/supabase'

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
  /** Tiene abierta la nota de «Envío por definir» (16 dic 2026): las fechas del pedido dicen «Por definir». */
  porDefinir?: boolean }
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
  }
  return m
}

/** ENVÍO POR DEFINIR (16 dic 2026, Toño) · la nota que detiene el pedido hasta que el vendedor confirme la entrega. */
export const TEXTO_POR_DEFINIR = 'Envío por definir: el vendedor confirma fecha, domicilio y quién recibe antes de que salga. No mandar todavía.'
export const esNotaPorDefinir = (texto: string): boolean => /^\s*env[ií]o por definir/i.test(texto)
