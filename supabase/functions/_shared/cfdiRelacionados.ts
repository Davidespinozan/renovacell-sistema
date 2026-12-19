// COMPROBANTES RELACIONADOS (18 dic 2026, Claudia) — puro, sin red ni Deno, probado con vitest.
//  · NOTA DE CRÉDITO: CFDI de egreso (tipo E) con relación 01 a la factura. Un concepto por tasa de IVA, en la misma
//    proporción que la factura original, para que el IVA que se regresa sea el que se cobró.
//  · FACTURA QUE SUSTITUYE: la misma factura del pedido con los datos corregidos y relación 04 a la anterior; después la
//    anterior se cancela con motivo 01.
import { comprobante, concepto, type Armado, type ItemFacturama, type Preparado } from './cfdiConceptos.ts'

export interface IdentidadRelacionado { serie: string; folio: string; provider_date_sent: string; order_number: string; uuid_origen: string }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
type ArmadoOk = Extract<Armado, { ok: true }>

export function conRelacion(cuerpo: Record<string, unknown>, tipo: '01' | '04', uuid: string): Record<string, unknown> {
  return { ...cuerpo, Relations: { Type: tipo, Cfdis: [{ Uuid: uuid }] } }
}

/** Reparte `monto` (final, con IVA) entre las tasas de la factura original. */
export function armarNota(original: ArmadoOk, monto: number, motivo: string): { ok: true; items: ItemFacturama[]; subtotal: number; iva: number; total: number } | { ok: false; error: string } {
  const m = r2(monto)
  if (!(m > 0)) return { ok: false, error: 'Escribe el importe de la nota de crédito.' }
  if (m > r2(original.total)) return { ok: false, error: `La nota no puede ser mayor que la factura (${original.total.toFixed(2)}).` }
  const texto = motivo.trim().replace(/\s+/g, ' ')
  if (!texto) return { ok: false, error: 'Escribe por qué se hace la nota de crédito.' }
  const grupos = new Map<string, { objeto: string; tasa: number | null; total: number }>()
  for (const it of original.items) {
    const tasa = it.Taxes?.[0]?.Rate ?? null; const k = `${it.TaxObject}|${tasa ?? '-'}`
    const g = grupos.get(k) ?? { objeto: it.TaxObject, tasa, total: 0 }
    g.total += it.Total; grupos.set(k, g)
  }
  const lista = [...grupos.values()].sort((a, b) => b.total - a.total); const suma = lista.reduce((s, g) => s + g.total, 0)
  const partes = lista.map((g) => r2(m * g.total / suma))
  partes[0] = r2(partes[0] + (m - partes.reduce((s, x) => s + x, 0)))   // el redondeo lo absorbe la tasa con más importe
  const items: ItemFacturama[] = []; let subtotal = 0; let iva = 0
  for (let i = 0; i < lista.length; i++) {
    if (!(partes[i] > 0)) continue
    const g = lista[i]
    const c = concepto('Nota de crédito', null, 1, partes[i], { clave_prod_serv: '84111506', clave_unidad: 'ACT', objeto_imp: g.objeto,
      tratamiento_iva: g.objeto === '01' ? 'no_objeto' : (g.tasa ?? 0) > 0 ? 'gravado' : 'tasa_cero', iva_tasa: g.tasa, descripcion_fiscal: texto, validado: true })
    if (!c.ok) return { ok: false, error: c.error }
    items.push(c.item); subtotal += c.base; iva += c.iva
  }
  return { ok: true, items, subtotal: r2(subtotal), iva: r2(iva), total: m }
}

/** Uso del CFDI de una nota: G02 (devoluciones, descuentos o bonificaciones) donde el régimen lo permite; si no, S01. */
export function usoDeNota(regimen: string | null | undefined): 'G02' | 'S01' {
  return ['601', '603', '606', '612', '620', '621', '622', '623', '624', '625', '626'].includes((regimen ?? '').trim()) ? 'G02' : 'S01'
}

export function comprobanteNota(id: IdentidadRelacionado, p: Preparado, nota: { items: ItemFacturama[] }, formaPago: string): Record<string, unknown> {
  const base = comprobante(id, p, { ok: true, items: nota.items, subtotal: 0, iva: 0, total: 0, formaPago })
  const receptor = base.Receiver as Record<string, unknown>
  return conRelacion({ ...base, NameId: '2', CfdiType: 'E', Receiver: { ...receptor, CfdiUse: usoDeNota(String(receptor.FiscalRegime ?? '')) } }, '01', id.uuid_origen)
}

export function comprobanteSustitucion(id: IdentidadRelacionado, p: Preparado, a: ArmadoOk): Record<string, unknown> {
  return conRelacion(comprobante(id, p, a), '04', id.uuid_origen)
}
