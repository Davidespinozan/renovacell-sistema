// CORRECCIÓN DE ATRIBUCIÓN (28 nov 2026, dueño: «no queremos que ninguna aparezca sin vendedor»). El vendedor de un
// pedido es inmutable; las correcciones de Dirección viven aparte (pedido_atribucion_correcciones) y se aplican AQUÍ,
// en el único punto donde se decide de quién es una venta (vendedorDe). El capturista (placed_by) no cambia.
import { hasSupabase, supabase } from '../../lib/supabase'

export interface CorreccionAtribucion { order_id: string; seller_profile_id: string; email: string | null; motivo: string }
let correcciones = new Map<string, CorreccionAtribucion>()

export const correccionDe = (orderId: string | null | undefined): CorreccionAtribucion | undefined => (orderId ? correcciones.get(orderId) : undefined)
/** Solo para pruebas y para el cargador. */
export function fijarCorrecciones(lista: CorreccionAtribucion[]) { correcciones = new Map(lista.map((c) => [c.order_id, c])) }

export async function cargarCorrecciones(): Promise<void> {
  if (!hasSupabase) return
  try {
    const { data, error } = await supabase.from('pedido_atribucion_correcciones' as never).select('order_id, seller_profile_id, motivo, vendedor:profiles!pedido_atribucion_correcciones_seller_profile_id_fkey(email)')
    if (error || !Array.isArray(data)) return
    fijarCorrecciones((data as Array<{ order_id: string; seller_profile_id: string; motivo: string; vendedor?: { email?: string | null } | null }>)
      .map((r) => ({ order_id: r.order_id, seller_profile_id: r.seller_profile_id, motivo: r.motivo, email: r.vendedor?.email ?? null })))
  } catch { /* sin correcciones: se muestra lo que trae el pedido */ }
}
