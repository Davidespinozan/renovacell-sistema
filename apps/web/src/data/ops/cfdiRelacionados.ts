// FACTURAS RELACIONADAS DEL PEDIDO (18 dic 2026, lista de Claudia): ver también la factura cancelada, hacer la que
// sustituye (motivo 01) y la nota de crédito. Todo pasa por el servidor; aquí solo se pide y se enseña.
import { hasSupabase, supabase } from '../../lib/supabase'
import type { FiscalProfile } from './fiscal'

export interface ComprobantePedido {
  id: string; tipo: 'factura' | 'sustitucion' | 'nota_credito'; status: string; serie: string | null; folio: string | null; uuid: string | null
  total: number | null; parte: number | null; razon_social: string | null; fecha: string; descargable: boolean; concepto: string | null
  motivo: string | null; relacionada: string | null; cancel_status: string | null; error: string | null; correo?: string | null
}
export interface RespuestaRelacionada { status?: string; rel_id?: string; serie?: string; folio?: string | null; total?: number; message?: string; error?: string; faltantes?: string[]; requiere_forma_tarjeta?: boolean; correo_enviado?: boolean; resumen?: { subtotal: number; iva: number; total: number; forma_pago: string } | null }

export const MOTIVOS_CANCELACION = [
  { v: '01', t: 'Comprobante emitido con errores con relación', ayuda: 'Algo salió mal y se hace una factura nueva que reemplaza a esta. Primero se timbra la nueva y luego se cancela esta.' },
  { v: '02', t: 'Comprobante emitido con errores sin relación', ayuda: 'Algo salió mal y no se va a reemplazar, o se factura después sin ligarla.' },
  { v: '03', t: 'No se llevó a cabo la operación', ayuda: 'La venta no se hizo.' },
  { v: '04', t: 'Operación nominativa relacionada en una factura global', ayuda: 'La venta estaba en una factura global y el cliente pidió la suya.' },
] as const

export const folioDe = (c: Pick<ComprobantePedido, 'serie' | 'folio'>): string => [c.serie, c.folio].filter(Boolean).join('-') || 'Sin folio'
const etiquetaMotivo = (m: string | null): string => { const x = MOTIVOS_CANCELACION.find((y) => y.v === m); return x ? ` · motivo ${x.v}` : '' }

/** Qué es y en qué va cada comprobante, en palabras. */
export function estadoComprobante(c: ComprobantePedido): { que: string; estado: string; pill: string } {
  const que = c.tipo === 'nota_credito' ? 'Nota de crédito' : c.tipo === 'sustitucion' ? 'Factura nueva' : c.parte ? `Factura · parte ${c.parte}` : 'Factura'
  if (c.status === 'cancelado') return { que, estado: `Cancelada${etiquetaMotivo(c.motivo)}`, pill: 'p-dang' }
  if (c.status === 'incierto' || c.status === 'en_proceso') return { que, estado: 'Sin confirmar', pill: 'p-warn' }
  if (c.tipo === 'nota_credito' && c.cancel_status === 'pendiente') return { que, estado: 'Cancelación pendiente', pill: 'p-warn' }
  if (c.tipo === 'sustitucion') return { que, estado: 'Timbrada · falta cancelar la anterior', pill: 'p-warn' }
  return { que, estado: 'Vigente', pill: 'p-ok' }
}
/** La que reemplaza a la factura vigente y todavía no entra (falta cancelar la anterior). */
export const sustitucionPendiente = (l: ComprobantePedido[]): ComprobantePedido | null => l.find((c) => c.tipo === 'sustitucion') ?? null
/** Una sola factura vigente no necesita historial: ya está arriba. */
export const hayHistorial = (l: ComprobantePedido[]): boolean => l.length > 1 || l.some((c) => c.tipo !== 'factura')

export async function leerHistorialFiscal(orderId: string): Promise<ComprobantePedido[]> {
  if (!hasSupabase) return []
  try {
    const { data, error } = await supabase.rpc('fiscal_historial_pedido' as never, { p_order: orderId } as never)
    return error || !Array.isArray(data) ? [] : (data as unknown as ComprobantePedido[]).map((c) => ({ ...c, total: c.total == null ? null : Number(c.total) }))
  } catch { return [] }
}
async function llamar(body: Record<string, unknown>): Promise<RespuestaRelacionada> {
  const { data, error } = await supabase.functions.invoke('cfdi', { body })
  if (!error) return data as RespuestaRelacionada
  const cuerpo = await (error as { context?: Response }).context?.json?.().catch(() => null) as RespuestaRelacionada | null
  return cuerpo ?? { error: 'red', message: 'No se pudo contactar al servidor de facturación. No lo repitas: cierra, vuelve a abrir el pedido y revisa si ya aparece.' }
}
export const cfdiRelacionados = {
  sustituir: (docId: string, receiver: FiscalProfile, forma: string) => llamar({ accion: 'sustituir_timbrar', doc_id: docId, receiver, forma_pago: forma }),
  notaPreparar: (docId: string, monto: number, concepto: string, forma: string) => llamar({ accion: 'nota_preparar', doc_id: docId, monto, concepto, forma_pago: forma }),
  nota: (docId: string, monto: number, concepto: string, forma: string) => llamar({ accion: 'nota_timbrar', doc_id: docId, monto, concepto, forma_pago: forma }),
  conciliar: (relId: string) => llamar({ accion: 'rel_conciliar', rel_id: relId }),
  cancelarNota: (relId: string, motivo: '02' | '03') => llamar({ accion: 'nota_cancelar', rel_id: relId, motivo }),
}
export type ClienteRelacionados = typeof cfdiRelacionados
