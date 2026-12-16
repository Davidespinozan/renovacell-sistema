// ENVÍOS POR DEFINIR en el Inicio de Ventas (16 dic 2026, Toño). El servidor decide qué ve cada quien:
// Dirección y «Jefe de ventas» todos; cada vendedor, solo los suyos.
import { useCallback, useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { useCambiosNotas } from './notasPedido'

export interface EnvioPorDefinir {
  order_id: string; folio: string | null; desde: string | null; status: string; entrega: string | null
  cliente: string | null; vendedor: string | null; esperando_mercancia: boolean
}

export async function leerEnviosPorDefinir(): Promise<EnvioPorDefinir[]> {
  if (!hasSupabase) return []
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>)('envios_por_definir')
  return error || !Array.isArray(data) ? [] : (data as EnvioPorDefinir[])
}

export function useEnviosPorDefinir() {
  const cambio = useCambiosNotas()   // al dar salida desde la nota, la lista se actualiza
  const [lista, setLista] = useState<EnvioPorDefinir[]>([])
  const recargar = useCallback(async () => setLista(await leerEnviosPorDefinir()), [])
  useEffect(() => { void recargar() }, [recargar, cambio])
  return { lista, recargar }
}
