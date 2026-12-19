// GASTOS POR SEPARADO (16 dic 2026, Claudia): cada factura de paquetería (DHL, Estafeta, Logística Adaptable, T1) con su
// pago, y la gasolina de cada persona por su lado. Lógica pura (leer, sumar) + comandos del servidor.
import { hasSupabase, supabase } from '../../lib/supabase'
import { leerXmlCfdi, type FacturaLeida } from './compraFactura'
import type { Gasto } from '../store/gastosStore'

export const PAQUETERIAS_GASTO = ['DHL', 'Estafeta', 'Logística Adaptable', 'T1'] as const

/** De quién es la factura según quien la emite; null si no es una de las cuatro. */
export function paqueteriaDe(emisor: string | null | undefined): string | null {
  const s = (emisor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
  if (/\bDHL\b/.test(s)) return 'DHL'
  if (/\bESTAFETA\b/.test(s)) return 'Estafeta'
  if (/\bADAPTABLE\b/.test(s)) return 'Logística Adaptable'
  if (/\bT1\b/.test(s)) return 'T1'
  return null
}

export interface FacturaGastoLeida { factura: FacturaLeida; iva: number | null }
/** XML de la factura de un gasto. Rechaza lo que no es una factura (complemento de pago, nota de crédito). */
export function leerXmlGasto(xml: string): { ok: true; leida: FacturaGastoLeida } | { ok: false; error: string } {
  const factura = leerXmlCfdi(xml)
  if (!factura) return { ok: false, error: 'Ese XML no parece una factura (CFDI).' }
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const comp = doc.getElementsByTagNameNS('*', 'Comprobante')[0]
  const tipo = comp?.getAttribute('TipoDeComprobante')
  if (tipo === 'P') return { ok: false, error: 'Ese XML es un complemento de pago, no la factura. Sube el XML de la factura.' }
  if (tipo === 'E') return { ok: false, error: 'Ese XML es una nota de crédito, no la factura.' }
  const moneda = comp?.getAttribute('Moneda')
  if (moneda && !['MXN', 'XXX'].includes(moneda)) return { ok: false, error: `Esa factura viene en ${moneda}. Captura a mano lo que se pagó en pesos.` }
  // El IVA del comprobante es el del nodo Impuestos general (no el de cada concepto): solo traslados de IVA (002).
  const general = Array.from(comp?.children ?? []).find((x) => x.localName === 'Impuestos')
  const traslados = general ? Array.from(general.getElementsByTagNameNS('*', 'Traslado')).filter((t) => t.getAttribute('Impuesto') === '002') : []
  const iva = traslados.length ? Math.round(traslados.reduce((s, t) => s + (Number(t.getAttribute('Importe')) || 0), 0) * 100) / 100 : null
  return { ok: true, leida: { factura, iva } }
}

export interface RenglonResumen { clave: string; nombre: string; monto: number; veces: number; porPagar: number }
const sumar = (gs: Gasto[], clave: (g: Gasto) => [string, string]): RenglonResumen[] => {
  const m = new Map<string, RenglonResumen>()
  for (const g of gs) {
    const [k, nombre] = clave(g)
    const r = m.get(k) ?? { clave: k, nombre, monto: 0, veces: 0, porPagar: 0 }
    r.monto = Math.round((r.monto + g.monto) * 100) / 100; r.veces += 1
    if (g.por_pagar) r.porPagar = Math.round((r.porPagar + g.monto) * 100) / 100
    m.set(k, r)
  }
  return [...m.values()].sort((a, b) => b.monto - a.monto)
}
/** Cuánto se facturó de cada paquetería (sin cancelados). */
export const porPaqueteria = (gs: Gasto[]) => sumar(gs.filter((g) => !g.cancelado && g.pagado_a), (g) => [g.pagado_a!.toLowerCase(), g.pagado_a!])
/** Cuánta gasolina lleva cada persona; lo que no tiene nombre queda aparte para poder ponérselo. */
export const gasolinaPorPersona = (gs: Gasto[]) => sumar(gs.filter((g) => !g.cancelado && g.tipo_envio === 'gasolina'), (g) => [g.persona_id ?? '', g.persona_id ? g.persona ?? 'Sin nombre' : 'Sin decir de quién'])
  .sort((a, b) => Number(!a.clave) - Number(!b.clave))

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>
const limpio = (m?: string) => (/NO_AUTORIZADO$/.test((m ?? '').trim()) ? 'Tu cuenta no puede hacer esto.' : /^[A-Z_]+:/.test(m ?? '') ? (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim() : 'No se pudo guardar. Intenta de nuevo.')
const orden = async (fn: string, args: Record<string, unknown>): Promise<string | null> => {
  if (!hasSupabase) return 'Requiere conexión con el servidor.'
  try { const { error } = await rpc(fn, args); return error ? limpio(error.message) : null } catch { return 'Sin conexión con el servidor. Intenta de nuevo.' }
}

export interface ArchivoGasto { path: string; nombre: string }
export interface FacturaGasto { pagado_a: string; concepto?: string; monto: number; iva: number | null; fecha: string; folio: string; uuid: string | null; por_pagar: boolean; pagado_con: string | null; cuenta_id: string | null; pagado_el: string | null; archivos: ArchivoGasto[] }
export const registrarFacturaGasto = (id: string, f: FacturaGasto) => orden('gasto_factura_registrar', { p_id: id, p: f })
export const pagarGasto = (id: string, p: { fecha: string; con: string; cuenta: string | null; archivos: ArchivoGasto[] }) =>
  orden('gasto_pagar', { p_id: id, p_fecha: p.fecha, p_pagado_con: p.con, p_cuenta: p.cuenta, p_archivos: p.archivos })
export const agregarArchivoGasto = (id: string, archivos: ArchivoGasto[]) => orden('gasto_archivo_agregar', { p_id: id, p_archivos: archivos })
export const ponerDeQuienEs = (gastoEnvioId: string, persona: string) => orden('gasto_envio_persona', { p_id: gastoEnvioId, p_persona: persona })

export interface PersonaGasto { id: string; nombre: string; rol: string }
export async function personasDeGasto(): Promise<PersonaGasto[]> {
  if (!hasSupabase) return []
  try { const { data, error } = await rpc('gasto_personas', {}); return error || !Array.isArray(data) ? [] : data as PersonaGasto[] } catch { return [] }
}
export async function abrirArchivoGasto(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('compras').createSignedUrl(path, 600)
  return data?.signedUrl ?? null
}
