// ENVÍOS ATORADOS (16 dic 2026, Toño) · para darles seguimiento desde el Inicio de Ventas.
// El servidor decide qué ve cada quien: Dirección y «Jefe de ventas» todos; cada vendedor, solo los de sus clientes.
import { useCallback, useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'

export type TipoAtorado = 'retraso' | 'incidencia' | 'vencido' | 'sin_salir'
export interface EnvioAtorado {
  order_id: string; folio: string | null; tipo: TipoAtorado; motivo: string; desde: string | null
  paqueteria: string | null; guia: string | null; cliente: string | null; telefono: string | null; vendedor: string | null
  /** 16 dic 2026 (Toño): el rastreo guardado de la guía, en la forma que lee leerRastreo. */
  seguimiento?: unknown
}

export async function leerEnviosAtorados(): Promise<{ lista: EnvioAtorado[]; error: string | null }> {
  if (!hasSupabase) return { lista: [], error: null }
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>)('envios_atorados')
  if (error) return { lista: [], error: error.message }
  return { lista: (Array.isArray(data) ? data : []) as EnvioAtorado[], error: null }
}

export function useEnviosAtorados() {
  const [lista, setLista] = useState<EnvioAtorado[]>([])
  const [error, setError] = useState<string | null>(null)
  const recargar = useCallback(async () => { const r = await leerEnviosAtorados(); setLista(r.lista); setError(r.error) }, [])
  useEffect(() => { void recargar() }, [recargar])
  return { lista, error, recargar }
}

export const ETIQUETA_ATORADO: Record<TipoAtorado, string> = {
  retraso: 'Con retraso', incidencia: 'Problema en paquetería', vencido: 'Pasó su fecha', sin_salir: 'Sin salir',
}
