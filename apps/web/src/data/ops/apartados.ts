// APARTADO (16 dic 2026, Toño: «Roberto vendió un producto que ya no había porque otra venta suya aún no salía de
// Almacén y seguía saliendo disponible»). Un pedido no descuenta inventario hasta que Almacén lo prepara; mientras tanto
// sus piezas están APARTADAS. Lo disponible para vender = existencia − apartado (servidor: apartados_productos).
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import type { StockInfo } from './stock'
import { LOW_STOCK } from './stock'

export interface Apartado { product_id: string; apartado: number; existencia: number; disponible: number }
type Mapa = Record<string, Apartado>

let cache: { at: number; data: Mapa } | null = null
const oyentes = new Set<(m: Mapa) => void>()

export async function leerApartados(forzar = false): Promise<Mapa> {
  if (!hasSupabase) return {}
  if (!forzar && cache && Date.now() - cache.at < 30_000) return cache.data
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>)('apartados_productos')
  if (error) return cache?.data ?? {}
  const m: Mapa = {}
  for (const x of (data ?? []) as Apartado[]) m[x.product_id] = { ...x, apartado: Number(x.apartado), existencia: Number(x.existencia), disponible: Number(x.disponible) }
  cache = { at: Date.now(), data: m }
  oyentes.forEach((f) => f(m))
  return m
}

export function useApartados(): Mapa {
  const [m, setM] = useState<Mapa>(cache?.data ?? {})
  useEffect(() => {
    oyentes.add(setM)
    void leerApartados().then(setM)
    return () => { oyentes.delete(setM) }
  }, [])
  return m
}

/** La existencia de cada producto menos lo apartado en pedidos que aún no salen de Almacén. */
export function restarApartados(map: Record<string, StockInfo>, ap: Mapa): Record<string, StockInfo> {
  if (!Object.keys(ap).length) return map
  const out: Record<string, StockInfo> = {}
  for (const [pid, info] of Object.entries(map)) {
    const a = ap[pid]?.apartado ?? 0
    if (!info.tracked || a <= 0) { out[pid] = info; continue }
    const q = Math.max(0, info.qty - a)
    out[pid] = { ...info, qty: q, status: q <= 0 ? 'out' : q <= LOW_STOCK ? 'low' : 'ok' }
  }
  return out
}
