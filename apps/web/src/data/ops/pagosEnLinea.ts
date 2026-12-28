// PAGOS EN LÍNEA · interruptor de Dirección (pagos_config, mig 20270202). Apagado = el portal no ofrece "Tarjeta" y las
// Edges de cobro con tarjeta se niegan; transferencia, efectivo y tarjeta en sucursal siguen igual.
import { useEffect, useSyncExternalStore } from 'react'
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'

export interface PagosConfig { tarjeta_en_linea: boolean; updated_at: string | null }
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpcPorDefecto: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function verPagosConfig(rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; data: PagosConfig } | { ok: false; error: string }> {
  if (!hasSupabase && rpc === rpcPorDefecto) return { ok: true, data: { tarjeta_en_linea: false, updated_at: null } }
  try {
    const { data, error } = await rpc('pagos_config_ver')
    if (error || !data) return { ok: false, error: 'No se pudo leer la configuración de pagos.' }
    return { ok: true, data: data as PagosConfig }
  } catch { return { ok: false, error: 'No hay conexión con el servidor.' } }
}
export async function guardarPagosConfig(tarjeta: boolean, rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; data: PagosConfig } | { ok: false; error: string }> {
  try {
    const { data, error } = await rpc('pagos_config_guardar', { p_tarjeta_en_linea: tarjeta })
    if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message ?? '') ? 'Solo Dirección cambia los pagos en línea.' : 'No se pudo guardar. Intenta de nuevo.' }
    return { ok: true, data: data as PagosConfig }
  } catch { return { ok: false, error: 'No hay conexión con el servidor.' } }
}

// CS-BB · BITÁCORA DE PRUEBAS de certificación de BanBajío (solo sandbox; filas ya enmascaradas por el servidor). Solo Dirección.
export type FilaBitacoraPruebas = Record<string, unknown>
export async function contarBitacoraPruebas(rpc: Rpc = rpcPorDefecto): Promise<number> {
  if (!hasSupabase && rpc === rpcPorDefecto) return 0
  try { const { data, error } = await rpc('cs_bitacora_pruebas_contar'); return error ? 0 : Number(data) || 0 } catch { return 0 }
}
export async function leerBitacoraPruebas(rpc: Rpc = rpcPorDefecto): Promise<{ ok: true; filas: FilaBitacoraPruebas[] } | { ok: false; error: string }> {
  try {
    const { data, error } = await rpc('cs_bitacora_pruebas_ver', { p_limite: 20000 })
    if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message ?? '') ? 'Solo Dirección descarga la bitácora.' : 'No se pudo leer la bitácora.' }
    return { ok: true, filas: Array.isArray(data) ? data as FilaBitacoraPruebas[] : [] }
  } catch { return { ok: false, error: 'No hay conexión con el servidor.' } }
}

// CS-TOK.0 · DIAGNÓSTICO de tarjetas guardadas: le pregunta a CyberSource si la afiliación tiene habilitado el servicio de
// tokenización (Token Management). Consulta de solo lectura sobre identificadores inexistentes: no mueve dinero ni crea nada.
export interface DiagnosticoTarjetas { veredicto: 'habilitado' | 'no_habilitado' | 'no_concluyente'; ambiente: 'test' | 'production'; resultados: Array<{ sonda: string; status: number | null; lectura: string }> }
export async function diagnosticoTarjetasGuardadas(invocar?: (fn: string, opciones: { body: unknown }) => PromiseLike<{ data: unknown; error: unknown }>): Promise<{ ok: true; data: DiagnosticoTarjetas } | { ok: false; error: string }> {
  const inv = invocar ?? ((fn: string, o: { body: unknown }) => supabase.functions.invoke(fn, o as never) as unknown as PromiseLike<{ data: unknown; error: unknown }>)
  if (!hasSupabase && !invocar) return { ok: false, error: 'No hay conexión con el servidor.' }
  try {
    const { data, error } = await inv('cs-tms', { body: { accion: 'diagnostico' } })
    if (error || !data) return { ok: false, error: 'No se pudo consultar al banco. Intenta de nuevo.' }
    const d = data as DiagnosticoTarjetas
    if (!d.veredicto) return { ok: false, error: 'Respuesta incompleta del servidor.' }
    return { ok: true, data: d }
  } catch { return { ok: false, error: 'No hay conexión con el servidor.' } }
}

// Estado compartido del portal: mientras no se sabe, se asume APAGADO (nunca se ofrece algo que podría no existir).
let actual: boolean = false
let cargado = false
const subs = new Set<() => void>()
const emitir = () => subs.forEach((f) => f())
// PRUEBAS DEL BANCO (30 nov 2026): una cuenta INTERNA ve la tarjeta aunque el interruptor esté apagado; el servidor solo
// la deja cobrar con llaves de PRUEBA (CS_API_ENV=test). Ningún doctor real la ve.
let probador = false
export const esProbadorTarjeta = () => probador
async function leerProbador(): Promise<boolean> {
  if (!hasSupabase) return false
  const uid = currentUserId(); if (!uid) return false
  try { const { data } = await supabase.from('profiles').select('interna').eq('id', uid).maybeSingle(); return (data as { interna?: boolean } | null)?.interna === true } catch { return false }
}
export async function recargarPagosEnLinea(): Promise<void> {
  const [r, p] = await Promise.all([verPagosConfig(), leerProbador()])
  probador = p
  actual = (r.ok ? r.data.tarjeta_en_linea : false) || p
  cargado = true
  emitir()
}
export function _fijarPagosEnLinea(v: boolean) { actual = v; cargado = true; emitir() }   // pruebas
/** ¿El portal ofrece pagar con tarjeta en línea? (falso mientras carga o si falla la lectura) */
export function useTarjetaEnLinea(): boolean {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => actual, () => false)
  useEffect(() => { if (!cargado) void recargarPagosEnLinea() }, [])
  return v
}
