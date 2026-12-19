// FACTURAS POR FOLIO (7 dic 2026, Claudia, Facturación):
//  · «anexar el folio (REN-#) en el sistema y en el reporte, por orden de elaboración»;
//  · «el sistema indica 20 emitidas pero el último folio es 24: ¿qué pasó con los demás?» → se ve CADA folio, también
//    los que no se timbraron, con el motivo que dio Facturama;
//  · «se timbraron 2 facturas (en partes) y cuenta 1» → se cuentan FACTURAS, no pedidos.
// Fuente: fiscal_documents (RLS: solo Dirección y Facturación). Un folio que Facturama rechazó no existe ante el SAT ni
// gasta timbre: el folio es un número interno que el sistema aparta antes de timbrar.
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface DocFiscal {
  id: string
  order_id: string
  status: string            // pendiente | en_proceso | timbrado | fallido | cancelado | incierto…
  serie: string | null
  folio: string | null
  uuid: string | null
  total: number | null
  rfc: string | null
  razon_social: string | null
  error_message: string | null
  parte: number | null
  created_at: string
  timbrada_at: string | null
}

export const folioFactura = (d: Pick<DocFiscal, 'serie' | 'folio'>): string | null =>
  d.folio ? `${d.serie ? d.serie + '-' : ''}${d.folio}` : null

const num = (d: DocFiscal) => (d.folio && /^\d+$/.test(d.folio) ? Number(d.folio) : Number.MAX_SAFE_INTEGER)
/** Solo los que recibieron folio, del más viejo al más nuevo (orden de elaboración). */
export function porFolio(docs: DocFiscal[]): DocFiscal[] {
  return docs.filter((d) => !!d.folio).sort((a, b) => num(a) - num(b) || a.created_at.localeCompare(b.created_at))
}
export const esTimbrada = (d: DocFiscal) => d.status === 'timbrado'
export const esCancelada = (d: DocFiscal) => d.status === 'cancelado'
/** No se timbró y ya no se va a timbrar con ese folio (Facturama lo rechazó). */
export const noSeTimbro = (d: DocFiscal) => d.status === 'fallido' && !!d.folio

export interface ResumenFolios { timbradas: number; canceladas: number; sinTimbrar: number; ultimo: string | null }
export function resumenFolios(docs: DocFiscal[]): ResumenFolios {
  const f = porFolio(docs)
  return {
    timbradas: f.filter(esTimbrada).length,
    canceladas: f.filter(esCancelada).length,
    sinTimbrar: f.filter(noSeTimbro).length,
    ultimo: f.length ? folioFactura(f[f.length - 1]) : null,
  }
}

/** Estado en palabras para la tabla por folio. */
export function estadoFolio(d: DocFiscal): { label: string; pill: string; detalle: string | null } {
  if (esTimbrada(d)) return { label: 'Timbrada', pill: 'p-ok', detalle: null }
  if (esCancelada(d)) return { label: 'Cancelada ante el SAT', pill: 'p-dang', detalle: null }
  if (noSeTimbro(d)) return { label: 'No se timbró', pill: 'p-warn', detalle: motivoEnPalabras(d.error_message) }
  // NOTAS DE CRÉDITO Y SUSTITUCIONES (18 dic 2026): llevan folio de la misma serie; sin ellas la lista tendría huecos.
  if (d.status === 'nota_credito') return { label: 'Nota de crédito', pill: 'p-ok', detalle: null }
  if (d.status === 'nota_cancelada') return { label: 'Nota de crédito cancelada', pill: 'p-dang', detalle: null }
  if (d.status === 'sustitucion') return { label: 'Timbrada · falta cancelar la anterior', pill: 'p-warn', detalle: null }
  return { label: 'En proceso', pill: 'p-neu', detalle: null }
}

/** El motivo de Facturama, con la explicación de los casos que ya pasaron. */
export function motivoEnPalabras(m: string | null): string {
  const t = (m ?? '').trim()
  if (/Serie.*debe existir en la sucursal/i.test(t)) return 'Facturama rechazó: la serie REN aún no estaba dada de alta en Facturama (1 dic). Se corrigió y se volvió a timbrar con otro folio.'
  if (/PUE.*Forma de pago no puede ser 99/i.test(t)) return 'Facturama rechazó: el pago venía como «Por definir» (99) en una venta ya pagada. Se volvió a timbrar con otro folio.'
  return t ? `Facturama rechazó: ${t}` : 'Facturama no lo timbró.'
}

/** Lo que se busca en una venta: folio del pedido, cliente, RFC y folio de factura. */
export function coincide(texto: string, campos: Array<string | null | undefined>): boolean {
  const q = normal(texto)
  if (!q) return true
  return campos.some((c) => !!c && normal(c).includes(q))
}
const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Notas de crédito y facturas que sustituyen a otra y aún no entran: mismos folios REN, en su propia tabla. */
async function leerRelacionados(): Promise<Array<Record<string, unknown>>> {
  try {
    const { data } = await (supabase as unknown as SupabaseClient).from('fiscal_relacionados')
      .select('id, order_id, tipo, status, serie, folio, uuid, total, receiver, error_message, created_at, stamped_at').is('aplicada_at', null).limit(5000)
    return ((data ?? []) as Array<Record<string, unknown>>).filter((r) => r.folio != null).map((r) => ({ ...r, provider_stamped_at: r.stamped_at,
      status: r.status === 'timbrado' ? r.tipo : r.status === 'cancelado' ? 'nota_cancelada' : r.status }))
  } catch { return [] }
}

export async function leerDocumentosFiscales(): Promise<DocFiscal[]> {
  if (!hasSupabase) return []
  const { data, error } = await (supabase as unknown as SupabaseClient).from('fiscal_documents')
    .select('id, order_id, status, serie, folio, uuid, total, receiver, error_message, parte, created_at, provider_stamped_at')
    .eq('kind', 'ingreso').order('created_at', { ascending: true }).limit(5000)
  if (error || !data) return []
  return [...(data as Array<Record<string, unknown>>), ...(await leerRelacionados())].map((r) => {
    const rec = (r.receiver ?? {}) as Record<string, unknown>
    const parte = (r.parte ?? null) as { n?: number } | null
    return {
      id: String(r.id), order_id: String(r.order_id), status: String(r.status), serie: (r.serie as string) ?? null, folio: r.folio != null ? String(r.folio) : null,
      uuid: (r.uuid as string) ?? null, total: r.total != null ? Number(r.total) : null,
      rfc: (rec.rfc as string) ?? null, razon_social: (rec.razon_social as string) ?? null,
      error_message: (r.error_message as string) ?? null, parte: parte?.n ?? null,
      created_at: String(r.created_at), timbrada_at: (r.provider_stamped_at as string) ?? null,
    }
  })
}

/** Facturas (una por folio). `clave` cambia cuando cambian los pedidos, para releer tras timbrar o cancelar. */
export function useDocumentosFiscales(activo: boolean, clave: string): DocFiscal[] {
  const [docs, setDocs] = useState<DocFiscal[]>([])
  useEffect(() => {
    if (!activo) return
    let vivo = true
    void leerDocumentosFiscales().then((d) => { if (vivo) setDocs(d) })
    return () => { vivo = false }
  }, [activo, clave])
  return docs
}
