// LÍNEAS DE PRODUCTO EDITABLES (18 dic 2026, Toño: «poder editar las líneas de productos y agregar para hacer mis
// reacomodos»). La lista vive en `product_lines` (clave, nombre, orden); products.line guarda la clave. Antes eran fijas:
// prof = Professional y cosm = Home Care (siguen siendo esas claves). Sin servidor o mientras carga, se usan esas dos.
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'

export interface Linea { clave: string; nombre: string; orden: number }
export const LINEAS_BASE: Linea[] = [{ clave: 'prof', nombre: 'Professional', orden: 1 }, { clave: 'cosm', nombre: 'Home Care', orden: 2 }]

let cache: Linea[] | null = null
let enVuelo: Promise<Linea[]> | null = null
const oyentes = new Set<(l: Linea[]) => void>()
// 18 dic 2026: se toma al llamar (no al cargar el archivo); así las pruebas que no traen servidor no truenan al importarlo.
const rpc = ((fn: string, args?: Record<string, unknown>) => supabase.rpc(fn as never, args as never)) as unknown as (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
const limpio = (m: string) => m.replace(/^[A-Z_]+:\s*/, '')

export async function leerLineas(forzar = false): Promise<Linea[]> {
  if (!hasSupabase) return LINEAS_BASE
  if (cache && !forzar) return cache
  if (enVuelo && !forzar) return enVuelo
  enVuelo = (async () => {
    const { data, error } = await (supabase.from as unknown as (t: string) => { select: (c: string) => { order: (c: string) => Promise<{ data: Linea[] | null; error: unknown }> } })('product_lines').select('clave, nombre, orden').order('orden')
    const l = !error && data && data.length ? data : (cache ?? LINEAS_BASE)
    cache = l; enVuelo = null
    oyentes.forEach((f) => f(l))
    return l
  })()
  return enVuelo
}

export function useLineas(): Linea[] {
  const [l, setL] = useState<Linea[]>(cache ?? LINEAS_BASE)
  useEffect(() => {
    oyentes.add(setL)
    void leerLineas().then(setL)
    return () => { oyentes.delete(setL) }
  }, [])
  return l
}

/** Nombre visible de una línea; si no existe (dato viejo), Home Care / Professional como antes o la clave tal cual. */
export function nombreLinea(lineas: Linea[], clave: string | null | undefined): string {
  const l = lineas.find((x) => x.clave === clave)
  if (l) return l.nombre
  if (clave === 'prof') return 'Professional'
  if (clave === 'cosm' || !clave) return 'Home Care'
  return clave
}

async function llamar<T>(fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; error?: string; data?: T }> {
  const { data, error } = await rpc(fn, args)
  if (error) return { ok: false, error: limpio(error.message) }
  await leerLineas(true)
  return { ok: true, data: data as T }
}
export const guardarLinea = (clave: string | null, nombre: string) => llamar<string>('linea_guardar', { p_clave: clave, p_nombre: nombre })
export const ordenarLineas = (claves: string[]) => llamar<null>('linea_ordenar', { p_claves: claves })
export const borrarLinea = (clave: string) => llamar<null>('linea_borrar', { p_clave: clave })
export const moverALinea = (linea: string, opts: { ids?: string[]; categoria?: string }) =>
  llamar<number>('productos_mover_linea', { p_linea: linea, p_ids: opts.ids ?? null, p_categoria: opts.categoria ?? null })
