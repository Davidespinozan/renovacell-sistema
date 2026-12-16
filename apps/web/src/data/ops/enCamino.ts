// EN CAMINO PARA VENTAS (15 dic 2026, David): cuántas piezas vienen de compras a proveedor ya capturadas (con o sin
// factura), cuántas ya se vendieron sobre pedido esperándolas y cuántas quedan libres para vender, para no sobrevender.
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'

export interface EnCamino { product_id: string; en_camino: number; vendidas: number; libres: number; desde: string | null }
type Mapa = Record<string, EnCamino>

let cache: { at: number; data: Mapa } | null = null
const oyentes = new Set<(m: Mapa) => void>()

export async function leerEnCamino(forzar = false): Promise<Mapa> {
  if (!hasSupabase) return {}
  if (!forzar && cache && Date.now() - cache.at < 60_000) return cache.data
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>)('en_camino_productos')
  if (error) return cache?.data ?? {}
  const m: Mapa = {}
  for (const x of (data ?? []) as EnCamino[]) m[x.product_id] = { ...x, en_camino: Number(x.en_camino), vendidas: Number(x.vendidas), libres: Number(x.libres) }
  cache = { at: Date.now(), data: m }
  oyentes.forEach((f) => f(m))
  return m
}

export function useEnCamino(): Mapa {
  const [m, setM] = useState<Mapa>(cache?.data ?? {})
  useEffect(() => {
    oyentes.add(setM)
    void leerEnCamino().then(setM)
    return () => { oyentes.delete(setM) }
  }, [])
  return m
}

/** Texto corto para el vendedor. null si no viene nada ni hay vendidas esperando. */
export function textoEnCamino(e: EnCamino | undefined, n: (q: number) => string = String): string | null {
  if (!e || (e.en_camino <= 0 && e.vendidas <= 0)) return null
  if (e.en_camino <= 0) return `No hay compra en camino · ya se vendieron ${n(e.vendidas)} esperando mercancía`
  return `Vienen en camino ${n(e.en_camino)}` + (e.vendidas > 0 ? ` · ya vendidas ${n(e.vendidas)}` : '') + ` · libres para vender ${n(e.libres)}`
}
