// FACTURAR EN PARTES (28 nov 2026). Las Edges de cancelar / consultar cancelación / descargar / enviar trabajan sobre el
// `invoice_meta` del pedido. Para una PARTE, aquí se arma ese mismo «invoice_meta» desde su documento fiscal, y su
// cancelación vive en invoice_meta.cancel_partes.p<n> (el disparador de la base libera la parte al confirmarse).
// deno-lint-ignore no-explicit-any
type Cliente = any
export interface VistaParte { meta: Record<string, unknown>; clave: string; n: number }

const UUID = /^[0-9a-f-]{36}$/i
export async function vistaParte(admin: Cliente, orderId: string, docId: unknown, invoiceMeta: unknown): Promise<VistaParte | null> {
  if (typeof docId !== 'string' || !UUID.test(docId)) return null
  const { data } = await admin.from('fiscal_documents').select('status, uuid, provider_ref, receiver, parte')
    .eq('id', docId).eq('order_id', orderId).not('parte', 'is', null).maybeSingle()
  if (!data) return null
  return armarVistaParte(data, invoiceMeta)
}

/** Puro (probado): el «invoice_meta» de una parte. */
export function armarVistaParte(d: { status: string; uuid: string | null; provider_ref: string | null; receiver: unknown; parte: { n?: number } | null }, invoiceMeta: unknown): VistaParte {
  const n = Number(d.parte?.n ?? 0); const clave = `p${n}`
  const partes = ((invoiceMeta ?? {}) as { cancel_partes?: Record<string, unknown> }).cancel_partes ?? {}
  const meta: Record<string, unknown> = {
    status: d.status === 'timbrado' || d.status === 'cancelado' ? 'timbrada' : d.status,
    uuid: d.uuid, facturama_id: d.provider_ref, simulated: false, receiver: d.receiver,
  }
  if (partes[clave]) meta.cancel = partes[clave]
  return { meta, clave, n }
}

/** El invoice_meta COMPLETO del pedido con la cancelación de esa parte puesta (o quitada con `undefined`). */
export function conCancelParte(original: unknown, clave: string, cancel: unknown): Record<string, unknown> {
  const o = { ...((original ?? {}) as Record<string, unknown>) }
  const cp = { ...((o.cancel_partes ?? {}) as Record<string, unknown>) }
  if (cancel === undefined) delete cp[clave]; else cp[clave] = cancel
  o.cancel_partes = cp
  return o
}
