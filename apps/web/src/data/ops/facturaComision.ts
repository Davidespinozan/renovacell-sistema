// FACTURAS DE COMISIÓN (30 nov 2026, dueño: «los que facturan son los empleados a Renovacell; le cobran como si fuera
// un servicio extra»). El vendedor (o Dirección por él) sube el CFDI de su comisión del mes; Dirección lo revisa contra
// la comisión calculada y lo paga o lo rechaza con motivo. Al pagar queda el gasto «Comisiones».
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'
import { traducirError } from '../../lib/errorMsg'

export interface DatosFacturaComision {
  uuid: string | null; rfc_emisor: string | null; nombre_emisor: string | null; rfc_receptor: string | null; nombre_receptor: string | null
  folio: string | null; fecha: string | null; tipo: string | null
  subtotal: number; iva: number; ret_isr: number; ret_iva: number; total: number
}
export interface FacturaComision {
  id: string; vendedor_id: string; mes: string; comision_calculada: number | null; uuid_cfdi: string | null
  rfc_emisor: string | null; nombre_emisor: string | null; rfc_receptor: string | null; nombre_receptor: string | null; folio: string | null; fecha_factura: string | null
  subtotal: number; iva: number; ret_isr: number; ret_iva: number; total: number
  xml_path: string | null; pdf_path: string | null; estado: 'recibida' | 'pagada' | 'rechazada'; motivo_rechazo: string | null
  pagada_el: string | null; pagado_con: string | null; created_at: string
}
type R<T> = { ok: true; data: T } | { ok: false; error: string }

const num = (v: string | null | undefined) => { const n = Number(v ?? ''); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0 }

/** CFDI 3.3/4.0 del vendedor → importes con retenciones (ISR 001, IVA 002). null si no parece un CFDI. */
export function leerXmlComision(xml: string): DatosFacturaComision | null {
  let doc: Document
  try { doc = new DOMParser().parseFromString(xml, 'application/xml') } catch { return null }
  if (doc.getElementsByTagName('parsererror').length) return null
  const todos = (local: string) => Array.from(doc.getElementsByTagNameNS('*', local))
  const comp = todos('Comprobante')[0]; if (!comp) return null
  const a = (el: Element | undefined, k: string) => el?.getAttribute(k) ?? null
  const emisor = todos('Emisor')[0]; const receptor = todos('Receptor')[0]; const timbre = todos('TimbreFiscalDigital')[0]
  // Impuestos del comprobante (no los de cada concepto): hijos directos de Comprobante.
  const imp = Array.from(comp.children).find((c) => c.localName === 'Impuestos')
  const ret = imp ? Array.from(imp.getElementsByTagNameNS('*', 'Retencion')) : []
  const tras = imp ? Array.from(imp.getElementsByTagNameNS('*', 'Traslado')) : []
  const retDe = (clave: string) => ret.filter((r) => a(r, 'Impuesto') === clave).reduce((t, r) => t + num(a(r, 'Importe')), 0)
  const iva = imp?.getAttribute('TotalImpuestosTrasladados') != null && tras.length === 0 ? num(a(imp, 'TotalImpuestosTrasladados')) : tras.filter((t) => a(t, 'Impuesto') === '002').reduce((s, t) => s + num(a(t, 'Importe')), 0)
  return {
    uuid: a(timbre, 'UUID'), rfc_emisor: a(emisor, 'Rfc'), nombre_emisor: a(emisor, 'Nombre'), rfc_receptor: a(receptor, 'Rfc'), nombre_receptor: a(receptor, 'Nombre'),
    folio: [a(comp, 'Serie'), a(comp, 'Folio')].filter(Boolean).join('-') || null, fecha: a(comp, 'Fecha'), tipo: a(comp, 'TipoDeComprobante'),
    subtotal: num(a(comp, 'SubTotal')), iva: Math.round(iva * 100) / 100, ret_isr: Math.round(retDe('001') * 100) / 100, ret_iva: Math.round(retDe('002') * 100) / 100,
    total: num(a(comp, 'Total')),
  }
}

/** Lo que el sistema avisa antes de aceptar la factura (no bloquea: Dirección decide). */
export function avisosFactura(d: DatosFacturaComision, comision: number | null): string[] {
  const av: string[] = []
  if (d.tipo && d.tipo !== 'I') av.push('No es una factura de ingreso (tipo ' + d.tipo + ').')
  if (!d.uuid) av.push('El XML no trae timbre (UUID): ¿es la factura final?')
  const cuadra = Math.abs(d.subtotal + d.iva - d.ret_isr - d.ret_iva - d.total) <= 0.05
  if (!cuadra) av.push('Subtotal + IVA − retenciones no da el total.')
  if (comision != null && comision > 0 && Math.abs(d.subtotal - comision) > 1) av.push(`El subtotal (${d.subtotal.toFixed(2)}) no coincide con la comisión calculada (${comision.toFixed(2)}).`)
  return av
}

export const mesDe = (isoDia: string) => isoDia.slice(0, 7) + '-01'
export const nombreMes = (mes: string) => new Date(mes.slice(0, 7) + '-15T12:00:00').toLocaleDateString('es-MX', { month: 'long', year: 'numeric' })

export async function subirArchivoComision(file: File): Promise<R<string>> {
  if (!hasSupabase) return { ok: true, data: 'demo/' + file.name }
  const uid = currentUserId(); if (!uid) return { ok: false, error: 'Inicia sesión de nuevo.' }
  const ext = /\.xml$/i.test(file.name) ? 'xml' : /\.pdf$/i.test(file.name) ? 'pdf' : null
  if (!ext) return { ok: false, error: 'Solo XML o PDF.' }
  const path = `${uid}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('comisiones').upload(path, file, { contentType: ext === 'xml' ? 'text/xml' : 'application/pdf', upsert: false })
  return error ? { ok: false, error: traducirError(error) } : { ok: true, data: path }
}

export async function listarFacturasComision(): Promise<FacturaComision[]> {
  if (!hasSupabase) return []
  const { data } = await (supabase.from as unknown as (t: string) => { select: (c: string) => { order: (c: string, o: { ascending: boolean }) => Promise<{ data: unknown[] | null }> } })('comision_facturas')
    .select('*').order('created_at', { ascending: false })
  return ((data ?? []) as FacturaComision[]).map((f) => ({ ...f, subtotal: Number(f.subtotal), iva: Number(f.iva), ret_isr: Number(f.ret_isr), ret_iva: Number(f.ret_iva), total: Number(f.total), comision_calculada: f.comision_calculada == null ? null : Number(f.comision_calculada) }))
}

const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<R<T>> => {
  if (!hasSupabase) return { ok: true, data: {} as T }
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: unknown) => Promise<{ data: T; error: { message: string } | null }>)(fn, args)
  if (error) return { ok: false, error: mensaje(error.message) }
  return { ok: true, data }
}
function mensaje(m: string): string {
  if (/YA_PAGADA/.test(m)) return 'La comisión de ese mes ya se pagó.'
  if (/FACTURA_REPETIDA/.test(m)) return 'Esa factura ya se había registrado.'
  if (/ARCHIVO_REQUERIDO/.test(m)) return 'Sube el XML o el PDF de la factura.'
  if (/CUENTA_REQUERIDA/.test(m)) return 'Elige de qué cuenta salió el pago.'
  if (/MOTIVO_REQUERIDO/.test(m)) return 'Escribe qué tiene que corregir.'
  if (/NO_AUTORIZADO/.test(m)) return 'No tienes permiso para esto.'
  if (/FACTURA_NO_PENDIENTE/.test(m)) return 'Esa factura ya no está por revisar.'
  return m.replace(/^[A-Z_]+: ?/, '')
}

export function subirFacturaComision(vendedorId: string, mes: string, datos: Partial<DatosFacturaComision> & { xml_path?: string | null; pdf_path?: string | null }, comision: number | null) {
  return rpc<{ id: string }>('comision_factura_subir', { p_vendedor: vendedorId, p_mes: mes, p_datos: datos, p_comision: comision })
}
export const rechazarFacturaComision = (id: string, motivo: string) => rpc('comision_factura_rechazar', { p_id: id, p_motivo: motivo })
export const pagarFacturaComision = (id: string, fecha: string, pagadoCon: 'efectivo' | 'tarjeta' | 'transferencia', cuentaId: string | null) =>
  rpc<{ expense_id: string }>('comision_factura_pagar', { p_id: id, p_fecha: fecha, p_pagado_con: pagadoCon, p_cuenta: cuentaId })

export async function abrirArchivoComision(path: string): Promise<R<string>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión.' }
  const { data, error } = await supabase.storage.from('comisiones').createSignedUrl(path, 300)
  return error || !data ? { ok: false, error: 'No se pudo abrir el archivo.' } : { ok: true, data: data.signedUrl }
}
