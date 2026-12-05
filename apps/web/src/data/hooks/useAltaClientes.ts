// ALTA DE CLIENTES (5 dic 2026): el día en que se dio de alta cada ficha de cliente, para distinguir «nuevo» de «ya era
// cliente» (los que vinieron de Odoo ya existían). Solo 3 columnas, en bloques de 1000 y guardado 10 minutos: no carga
// el directorio completo. La clave sirve igual para customer_id que para la cuenta del doctor (profile_id).
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { diaNegocio, type Dia } from '../periodo'

type Mapa = Map<string, Dia>
let cache: { at: number; mapa: Mapa } | null = null
let enCurso: Promise<Mapa> | null = null

async function leer(): Promise<Mapa> {
  const mapa: Mapa = new Map()
  if (!hasSupabase) return mapa
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('customers').select('id, profile_id, created_at').order('id').range(from, from + 999)
    if (error) { console.warn('[alta clientes]', error.message); break }
    const filas = (data ?? []) as Array<{ id: string; profile_id: string | null; created_at: string | null }>
    for (const f of filas) {
      const d = f.created_at ? diaNegocio(f.created_at) : null
      if (!d) continue
      mapa.set(f.id, d)
      if (f.profile_id) { const prev = mapa.get(f.profile_id); if (!prev || d < prev) mapa.set(f.profile_id, d) }
    }
    if (filas.length < 1000) break
  }
  return mapa
}

export function useAltaClientes(): Mapa | null {
  const fresco = cache && Date.now() - cache.at < 10 * 60_000 ? cache.mapa : null
  const [mapa, setMapa] = useState<Mapa | null>(fresco)
  useEffect(() => {
    if (fresco) return
    let vivo = true
    // Si la consulta falla o tarda más de 8 s, se sigue sin la fecha de alta (todos cuentan por su primera compra);
    // ese resultado vacío no se guarda, para reintentar en la siguiente visita.
    enCurso ??= Promise.race([
      leer().then((m) => { cache = { at: Date.now(), mapa: m }; return m }),
      new Promise<Mapa>((r) => setTimeout(() => r(new Map()), 8000)),
    ]).catch(() => new Map() as Mapa).finally(() => { enCurso = null })
    void enCurso.then((m) => { if (vivo) setMapa(m) })
    return () => { vivo = false }
  }, [fresco])
  return mapa ?? fresco
}
