// AUTORIZACIÓN DE DIRECCIÓN (10 dic 2026, dueño): mermas y correcciones de inventario que pide Almacén / Auxiliar
// quedan como solicitud (inventario_autorizaciones) y se aplican cuando Dirección aprueba.
import { useCallback, useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { w1Message } from './w1Command'

export interface AutorizacionInv {
  id: string; tipo: 'merma' | 'ajuste' | 'correccion_recepcion' | 'devolucion_merma'; lot_id: string | null; delta: number | null
  return_line_ids: string[] | null; resumen: string; estado: 'pendiente' | 'aprobada' | 'rechazada'
  solicitado_por: string | null; created_at: string; decidido_at: string | null; nota_decision: string | null
}

export const PENDIENTE_AUTORIZACION = 'pendiente_autorizacion'
export const TEXTO_ENVIADA = 'Enviada a Dirección para autorizar. Se aplica cuando la aprueben.'

export const ETIQUETA_TIPO_AUT: Record<AutorizacionInv['tipo'], string> = {
  merma: 'Merma', ajuste: 'Corrección', correccion_recepcion: 'Corrección de recepción', devolucion_merma: 'Merma de devolución',
}

/** Líneas de devolución que ya tienen una merma esperando autorización. */
export function lineasEnEspera(lista: AutorizacionInv[]): Set<string> {
  return new Set(lista.filter((a) => a.estado === 'pendiente').flatMap((a) => a.return_line_ids ?? []))
}

let subs = new Set<() => void>()
export function recargarAutorizaciones() { subs.forEach((f) => f()) }

/** Pendientes + las últimas decididas (30 días). */
export function useAutorizacionesInv() {
  const [data, setData] = useState<AutorizacionInv[]>([])
  const [loading, setLoading] = useState(hasSupabase)
  const cargar = useCallback(async () => {
    if (!hasSupabase) { setLoading(false); return }
    const desde = new Date(Date.now() - 30 * 864e5).toISOString()
    const { data: rows } = await supabase.from('inventario_autorizaciones' as never)
      .select('id,tipo,lot_id,delta,return_line_ids,resumen,estado,solicitado_por,created_at,decidido_at,nota_decision')
      .or(`estado.eq.pendiente,created_at.gte.${desde}`).order('created_at', { ascending: false }).limit(200) as unknown as { data: AutorizacionInv[] | null }
    setData(rows ?? []); setLoading(false)
  }, [])
  useEffect(() => { void cargar(); subs.add(cargar); return () => { subs.delete(cargar) } }, [cargar])
  return { data, loading, recargar: cargar }
}

export async function decidirAutorizacion(id: string, aprobar: boolean, nota?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Disponible con el sistema conectado.' }
  const { error } = await supabase.rpc('inv_autorizacion_decidir' as never, { p_id: id, p_aprobar: aprobar, p_nota: nota ?? null } as never) as unknown as { error: { message: string } | null }
  if (error) return { ok: false, error: w1Message(error.message) }
  recargarAutorizaciones()
  return { ok: true }
}
