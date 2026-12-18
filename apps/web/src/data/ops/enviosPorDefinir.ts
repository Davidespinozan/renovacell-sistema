// ENVÍOS POR DEFINIR en el Inicio de Ventas (16 dic 2026, Toño). El servidor decide qué ve cada quien:
// Dirección y «Jefe de ventas» todos; cada vendedor, solo los suyos.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { currentUserId, hasSupabase, supabase } from '../../lib/supabase'
import { leerNotasAbiertas, resumirNotas, estaDetenido, useCambiosNotas, useNotasAbiertas } from './notasPedido'
import { useAllOrders } from '../hooks/useOrders'
import { useRoleOpcional } from '../../auth/RoleContext'
import { getSnapshotAll } from '../store/ordersStore'
import { entregaDelPedido } from './entrega'

export interface EnvioPorDefinir {
  order_id: string; folio: string | null; desde: string | null; status: string; entrega: string | null
  cliente: string | null; vendedor: string | null; esperando_mercancia: boolean
}

/** DEMO (sin servidor) · los pedidos detenidos salen de los pedidos y las notas en memoria. */
async function enviosDemo(): Promise<EnvioPorDefinir[]> {
  const notas = resumirNotas(await leerNotasAbiertas())
  return getSnapshotAll().filter((o) => estaDetenido(notas[o.id], o.status)).map((o) => {
    const m = (o.shipping_meta ?? {}) as { customer?: { name?: string }; seller?: string }
    return { order_id: o.id, folio: o.external_ref, desde: notas[o.id]?.desde ?? null, status: o.status ?? '', entrega: entregaDelPedido(o.shipping_meta)?.texto ?? null,
      cliente: m.customer?.name ?? 'Dra. Mariana Ruiz', vendedor: m.seller ?? null, esperando_mercancia: false }
  })
}

export async function leerEnviosPorDefinir(): Promise<EnvioPorDefinir[]> {
  if (!hasSupabase) return enviosDemo()
  const { data, error } = await (supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>)('envios_por_definir')
  return error || !Array.isArray(data) ? [] : (data as EnvioPorDefinir[])
}

export function useEnviosPorDefinir(equipo = false) {
  const cambio = useCambiosNotas()   // al dar salida desde la nota, la lista se actualiza
  const [delServidor, setDelServidor] = useState<EnvioPorDefinir[]>([])
  const recargar = useCallback(async () => setDelServidor(await leerEnviosPorDefinir()), [])
  useEffect(() => { void recargar() }, [recargar, cambio])
  // DETENIDOS (18 dic 2026, Alberto): la lista del servidor solo trae las notas «Envío por definir». Un pedido «guardado»
  // o detenido con una nota escrita a mano también deja de verse en Almacén, así que aquí se suman con las notas abiertas
  // y los pedidos que ya tiene la pantalla: así ningún pedido detenido queda sin que nadie lo vea. Cada vendedor ve los
  // suyos; Dirección y «Jefe de ventas», los de todos.
  const notas = useNotasAbiertas()
  const { data: orders } = useAllOrders()
  const rol = useRoleOpcional()?.role
  const lista = useMemo(() => {
    if (!hasSupabase) return delServidor
    const ya = new Set(delServidor.map((e) => e.order_id))
    const yo = currentUserId()
    const todos = equipo || rol === 'admin'
    const extra: EnvioPorDefinir[] = orders
      .filter((o) => !ya.has(o.id) && estaDetenido(notas[o.id], o.status))
      .filter((o) => todos || ((o.shipping_meta ?? {}) as { seller_profile_id?: string }).seller_profile_id === yo)
      .map((o) => {
        const m = (o.shipping_meta ?? {}) as { customer?: { name?: string }; seller?: string; address?: { contact?: string } }
        return { order_id: o.id, folio: o.external_ref, desde: notas[o.id]?.desde ?? null, status: o.status ?? '', entrega: entregaDelPedido(o.shipping_meta)?.texto ?? null,
          cliente: m.customer?.name ?? m.address?.contact ?? null, vendedor: m.seller ?? null, esperando_mercancia: false }
      })
    return [...delServidor, ...extra]
  }, [delServidor, orders, notas, equipo, rol])
  return { lista, recargar }
}
