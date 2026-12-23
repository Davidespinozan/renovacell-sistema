// EN CAMINO PARA VENTAS (15 dic 2026, David): cuántas piezas vienen de compras a proveedor ya capturadas (con o sin
// factura), cuántas ya se vendieron sobre pedido esperándolas y cuántas quedan libres para vender, para no sobrevender.
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'

export interface EnCamino { product_id: string; en_camino: number; vendidas: number; libres: number; desde: string | null
  /** 22 dic 2026 (Roberto): fecha estimada de llegada (la más próxima) y de qué proveedor. */
  llega?: string | null; proveedor?: string | null }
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
  return `Vienen en camino ${n(e.en_camino)}${textoLlegada(e)}` + (e.vendidas > 0 ? ` · ya vendidas ${n(e.vendidas)}` : '') + ` · libres para vender ${n(e.libres)}`
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
/** « · llega aprox. 28 dic (Farmacon)» o « · sin fecha de llegada (Farmacon)». */
export function textoLlegada(e: Pick<EnCamino, 'llega' | 'proveedor'>): string {
  const prov = e.proveedor?.trim() ? ` (${e.proveedor.trim()})` : ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(e.llega ?? '')
  return m ? ` · llega aprox. ${Number(m[3])} ${MESES[Number(m[2]) - 1]}${prov}` : ` · sin fecha de llegada${prov}`
}

/** DISPONIBILIDAD ANTES DE OFRECER (22 dic 2026, David: «siempre deben estar enterados cuando algo no hay, si ya hay compra
 *  a proveedor, si ya viene en camino, fecha estimada de llegada»). Un renglón por producto para quien vende. */
export function disponibilidad(existencia: number | null, e: EnCamino | undefined, n: (q: number) => string = String): { texto: string; tono: 'ok' | 'aviso' | 'malo' } {
  if (existencia != null && existencia > 0) return { texto: `Hay ${n(existencia)} en almacén`, tono: 'ok' }
  if (e && e.en_camino > 0) {
    const libres = e.libres > 0 ? ` · libres para vender ${n(e.libres)}` : ' · ya están vendidas todas las que vienen'
    return { texto: `Sin existencia · vienen ${n(e.en_camino)}${textoLlegada(e)}${libres}`, tono: e.libres > 0 ? 'aviso' : 'malo' }
  }
  return { texto: 'Sin existencia y no hay compra a proveedor en camino', tono: 'malo' }
}
