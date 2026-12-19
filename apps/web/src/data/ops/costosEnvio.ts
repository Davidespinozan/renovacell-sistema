// COSTOS DE ENVÍO (28 nov 2026). Lo cobrado al cliente por envío vs. lo pagado a paqueterías y los gastos de ruta
// (gasolina, casetas…). Almacén y Dirección capturan; el chofer registra lo suyo. Con qué se pagó queda anotado para
// que la tesorería lo concilie después. Todo lo decide y guarda el servidor.
import { hasSupabase, supabase } from '../../lib/supabase'
import { leerTodo } from '../store/lectura'
import { sumarDias } from '../periodo'
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export type TipoGasto = 'gasolina' | 'caseta' | 'estacionamiento' | 'mantenimiento' | 'otro'
export const TIPOS_GASTO: Array<{ k: TipoGasto; t: string }> = [
  { k: 'gasolina', t: 'Gasolina' }, { k: 'caseta', t: 'Caseta' }, { k: 'estacionamiento', t: 'Estacionamiento' }, { k: 'mantenimiento', t: 'Mantenimiento' }, { k: 'otro', t: 'Otro' },
]
export const PAGOS: Array<{ k: string; t: string }> = [
  { k: 'tarjeta', t: 'Tarjeta de la empresa' }, { k: 'efectivo', t: 'Efectivo' }, { k: 'transferencia', t: 'Transferencia' },
]
export interface ResumenEnvios {
  cobrado_envio: number; pedidos_con_envio: number; guias: number; guias_sin_costo: number; pagado_paqueterias: number
  por_paqueteria: Array<{ paqueteria: string; guias: number; pagado: number | null }>; gastos_ruta: number; gasolina: number; entregas_locales: number
}
export interface GastoEnvio { id: string; fecha: string; tipo: TipoGasto; monto: number; litros: number | null; km: number | null; chofer: string | null; pagado_con: string | null; nota: string | null; registrado_por: string | null; created_at: string; cancelado: boolean; cancelado_motivo: string | null }
export interface GuiaCosto { id: string; tracking: string | null; paqueteria: string; costo: number | null; pagado_con: string | null; fecha: string; folio: string | null; cobrado: number | null }

/** Marca del aviso «ya hay uno igual»: la pantalla ofrece guardarlo de todos modos. */
export const REPETIDO = '[repetido] '
const limpio = (m?: string) => (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim() || 'No se pudo guardar. Intenta de nuevo.'
const n = (x: unknown) => (x == null ? null : Number(x))

export const costosEnvio = {
  async resumen(desde: string, hasta: string): Promise<ResumenEnvios | null> {
    if (!hasSupabase) return null
    try { const { data, error } = await rpc('envios_resumen', { p_desde: desde, p_hasta: hasta }); if (error || !data) return null
      const d = data as Record<string, unknown>
      return { ...(d as unknown as ResumenEnvios), cobrado_envio: Number(d.cobrado_envio ?? 0), pagado_paqueterias: Number(d.pagado_paqueterias ?? 0), gastos_ruta: Number(d.gastos_ruta ?? 0), gasolina: Number(d.gasolina ?? 0) }
    } catch { return null }
  },
  async gastos(desde: string, hasta: string): Promise<GastoEnvio[]> {
    if (!hasSupabase) return []
    try { const { data, error } = await rpc('gastos_envio_lista', { p_desde: desde, p_hasta: hasta }); return error || !Array.isArray(data) ? [] : (data as GastoEnvio[]).map((g) => ({ ...g, monto: Number(g.monto), litros: n(g.litros), km: n(g.km) })) } catch { return [] }
  },
  async guias(desde: string, hasta: string): Promise<GuiaCosto[]> {
    if (!hasSupabase) return []
    try {
      // 18 dic 2026: el día termina a medianoche de Culiacán (07:00 UTC), no a las 5 de la tarde: las guías de la noche del
      // último día del mes no salían en ningún mes. Y se leen TODAS por páginas (antes solo las 300 más recientes).
      const fin = sumarDias(hasta, 1)
      const { data, error } = await leerTodo('las guías', (a, b) => supabase.from('shipments').select('id, tracking_number, carrier, provider, provider_cost, provider_meta, created_at, status, orders(external_ref, shipping_cost)')
        .not('tracking_number', 'is', null).neq('status', 'cancelado').gte('created_at', `${desde}T07:00:00Z`).lt('created_at', `${fin}T07:00:00Z`).order('created_at', { ascending: false }).order('id').range(a, b))
      if (error || !Array.isArray(data)) return []
      return (data as Array<Record<string, any>>).map((s) => ({   // eslint-disable-line @typescript-eslint/no-explicit-any
        id: s.id, tracking: s.tracking_number, paqueteria: String(s.provider_meta?.paqueteria || s.provider || s.carrier || 'Otra'),
        costo: n(s.provider_cost), pagado_con: s.provider_meta?.costo_pagado_con ?? null, fecha: s.created_at,
        folio: s.orders?.external_ref ?? null, cobrado: n(s.orders?.shipping_cost),
      }))
    } catch { return [] }
  },
  async guardarCosto(envio: string, costo: number, pagadoCon: string | null): Promise<string | null> {
    try { const { error } = await rpc('envio_costo_guardar', { p_shipment: envio, p_costo: costo, p_pagado_con: pagadoCon, p_cuenta: null }); return error ? limpio(error.message) : null } catch { return 'Sin conexión con el servidor.' }
  },
  async registrarGasto(g: { tipo: TipoGasto; monto: number; fecha?: string | null; litros?: number | null; km?: number | null; chofer?: string | null; pagado_con?: string | null; cuenta?: string | null; nota?: string | null; aun_asi?: boolean }): Promise<string | null> {
    try { const { error } = await rpc('gasto_envio_registrar', { p_tipo: g.tipo, p_monto: g.monto, p_fecha: g.fecha ?? null, p_litros: g.litros ?? null, p_km: g.km ?? null, p_chofer: g.chofer ?? null, p_pagado_con: g.pagado_con ?? null, p_cuenta: g.cuenta ?? null, p_nota: g.nota ?? null, p_aun_asi: g.aun_asi ?? false })
      return error ? (/GASTO_REPETIDO/.test(error.message ?? '') ? REPETIDO + limpio(error.message) : limpio(error.message)) : null } catch { return 'Sin conexión con el servidor.' }
  },
  async cancelarGasto(id: string, motivo: string): Promise<string | null> {
    try { const { error } = await rpc('gasto_envio_cancelar', { p_id: id, p_motivo: motivo }); return error ? limpio(error.message) : null } catch { return 'Sin conexión con el servidor.' }
  },
}
export const nombreTipo = (k: string) => TIPOS_GASTO.find((x) => x.k === k)?.t ?? k
export const nombrePago = (k: string | null) => (k ? PAGOS.find((x) => x.k === k)?.t ?? ({ credito_paqueteria: 'Crédito con la paquetería', reembolso: 'Reembolso' } as Record<string, string>)[k] ?? k : '—')
