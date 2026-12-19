// Edge Function: CANCELACIÓN de CFDI (motivos 01–04), lado servidor. El 01 manda el UUID de la factura que sustituye.
// Recibe { order_id, motive:'01'|'02'|'03'|'04', confirm:true } → autentica/autoriza (admin/billing) →
// toma facturama_id del pedido EN BD → DELETE a Facturama → mapea Status → persiste invoice_meta.cancel
// PRESERVANDO el resto. NO toca order/pago/inventario/comisión/invoice_requested.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { resolverQuien, tieneRol } from '../_shared/quien.ts'
import { observador } from '../_shared/observa.ts'

// W6-A3.3 · telemetría opcional (no-op sin SENTRY_DSN; nunca altera la respuesta).
const obs = observador('cfdi-cancel')
import { accionAuditoria, auditarSeguro, construyeCancelMeta, construyeClaimMeta, mapeaStatusCancelacion, motivoCancelValido, puedeCancelar, revisaSustitucion } from './rules.ts'
import { resolverFacturama } from '../_shared/facturama.ts'
import { conCors } from '../_shared/cors.ts'
import { conCancelParte, vistaParte } from '../_shared/cfdiParte.ts'   // CC-0B.2 · lista blanca de orígenes (antes '*')

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método no permitido' })

  const user = Deno.env.get('FACTURAMA_USER'), pass = Deno.env.get('FACTURAMA_PASSWORD')
  if (!user || !pass) return json(501, { error: 'not_configured', message: 'CFDI no habilitado.' })
  const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  // W3-A: el entorno fiscal es explícito y la URL se DERIVA de él. Sin default a producción.
  const fac = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
  if (!fac.ok) return json(501, { error: fac.error, message: fac.message })
  const facBase = fac.base

  const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const admin = createClient(url, service, { auth: { persistSession: false } })
  const q = await resolverQuien(caller, admin)
  if (!q.ok) return json(q.status, q.body)
  const who = { user: { id: q.quien.uid } }
  // VENDEDORES FACTURAN (2 dic 2026): Ventas también, pero solo en los pedidos que vendió (se revisa abajo con cfdi_puedo).
  if (!tieneRol(q.quien, ['admin', 'billing', 'pos'])) return json(403, { error: 'No tienes permiso para cancelar facturas.' })

  let payload: { order_id?: string; doc_id?: string; motive?: unknown; confirm?: unknown }
  try { payload = await req.json() } catch { return json(400, { error: 'JSON inválido.' }) }
  if (payload.confirm !== true) return json(422, { error: 'confirm_required', message: 'Se requiere confirmación explícita.' })
  if (!motivoCancelValido(payload.motive)) return json(422, { error: 'invalid_motive', message: 'Elige uno de los cuatro motivos del SAT (01, 02, 03 o 04).' })
  if (!payload.order_id) return json(400, { error: 'Falta order_id.' })
  if (!tieneRol(q.quien, ['admin', 'billing'])) {
    const { data: puede } = await caller.rpc('cfdi_puedo', { p_order: payload.order_id, p_doc: payload.doc_id ?? null })
    if (puede !== true) return json(403, { error: 'Solo puedes cancelar facturas de los pedidos que tú vendiste.' })
  }
  const motive = payload.motive

  const { data: order, error: oErr } = await admin.from('orders').select('external_ref, invoice_meta').eq('id', payload.order_id).single()
  if (oErr || !order) return json(404, { error: 'Pedido no encontrado.' })

  const original = (order as { invoice_meta?: unknown }).invoice_meta
  // FACTURAR EN PARTES: con doc_id se cancela SOLO esa parte; su estado vive en invoice_meta.cancel_partes.p<n>.
  const parte = payload.doc_id ? await vistaParte(admin, payload.order_id, payload.doc_id, original) : null
  if (payload.doc_id && !parte) return json(404, { error: 'parte_no_encontrada', message: 'Esa parte de la factura no existe en este pedido.' })
  const vista = parte ? parte.meta : original
  const ruta = parte ? `invoice_meta->cancel_partes->${parte.clave}` : 'invoice_meta->cancel'
  const completo = (m: Record<string, unknown>): Record<string, unknown> => (parte ? conCancelParte(original, parte.clave, m.cancel) : m)

  const gate = puedeCancelar(vista)
  if (!gate.ok) return json(409, { error: gate.error, message: gate.message })

  // SUSTITUCIÓN (motivo 01): la factura nueva tiene que estar timbrada ANTES de cancelar esta.
  const { data: rels, error: relErr } = await admin.from('fiscal_relacionados').select('uuid, status, tipo').eq('order_id', payload.order_id).eq('uuid_origen', gate.uuid).in('status', ['en_proceso', 'incierto', 'timbrado'])
  if (relErr) return json(500, { error: 'sustitucion', message: 'No se pudo revisar si hay una factura que la sustituye. Intenta de nuevo.' })
  const lista = (rels ?? []) as Array<{ uuid: string | null; status: string; tipo: string }>
  if (lista.some((r) => r.tipo === 'nota_credito' && r.status === 'timbrado')) return json(409, { error: 'tiene_nota', message: 'Esta factura tiene una nota de crédito vigente: cancela primero la nota.' })
  const sust = revisaSustitucion(motive, lista.find((r) => r.tipo === 'sustitucion' && r.status === 'timbrado')?.uuid ?? null, lista.some((r) => r.status !== 'timbrado'), !!parte)
  if (!sust.ok) return json(409, { error: sust.error, message: sust.message })

  const resource = (order.external_ref ?? payload.order_id) + (parte ? ` · parte ${parte.n}` : '')
  const requested_at = new Date().toISOString()
  const claimId = crypto.randomUUID()

  // ── CLAIM ATÓMICO (anti doble-DELETE por concurrencia) ────────────────────────────────────
  // UPDATE condicional: solo escribe si cancel está ausente (status null) o 'rechazada'. El WHERE
  // se evalúa bajo lock de fila → de dos requests simultáneos, uno reclama (1 fila) y el otro
  // obtiene 0 filas → 409 SIN llamar a Facturama. No es SELECT→check→UPDATE: la condición es parte
  // atómica del propio UPDATE. .select() nos dice inequívocamente si ganamos la fila.
  const claimMeta = completo(construyeClaimMeta(vista, motive, requested_at, claimId))
  const { data: claimed, error: claimErr } = await admin.from('orders')
    .update({ invoice_meta: claimMeta })
    .eq('id', payload.order_id)
    .or(`${ruta}->>status.is.null,${ruta}->>status.eq.rechazada`)
    .select('id')
  if (claimErr) { obs('cancelar', 'internal_error', { code: 'claim_failed', error: claimErr }); return json(500, { error: 'claim_failed', message: 'No se pudo iniciar la cancelación.' }) }
  if (!claimed || claimed.length === 0) return json(409, { error: 'already_requested', message: 'La cancelación ya está en curso o el CFDI ya está cancelado.' })

  // Ya tenemos el claim. DELETE a Facturama — EXACTAMENTE UNO. facturama_id SIEMPRE de BD.
  const qs = new URLSearchParams({ type: 'issued', motive, ...(sust.reemplazo ? { uuidReplacement: sust.reemplazo } : {}) })
  const auth = 'Basic ' + btoa(`${user}:${pass}`)
  let r: Response
  try {
    r = await fetch(`${facBase}/cfdi/${gate.facturamaId}?${qs.toString()}`, { method: 'DELETE', headers: { Authorization: auth, Accept: 'application/json' } })
  } catch (_e) {
    obs('cancelar', 'unknown', { code: 'fiscal_incierto', error: _e })
    // AMBIGÜEDAD (network/timeout): NO sabemos si Facturama/SAT procesó la cancelación. Conservar
    // 'solicitada' (NO liberar), NO reintentar DELETE. Requiere reconciliación posterior.
    await auditarSeguro(() => caller.rpc('log_audit', { p_action: 'CFDI cancelación fallida', p_resource: resource, p_detail: JSON.stringify({ motive, at: requested_at, status: 'incierto' }), p_actor_name: 'Administración' }))
    return json(502, { error: 'fiscal_incierto', message: 'No se pudo confirmar si Facturama/SAT procesó la cancelación (posible timeout). El estado quedó como "solicitada"; requiere reconciliación. No se reintentó.' })
  }
  const data = await r.json().catch(() => ({}))
  // deno-lint-ignore no-explicit-any
  const x = (Array.isArray(data) ? (data as any[])[0] : data) as any
  const status = r.ok ? mapeaStatusCancelacion(x?.Status) : null

  if (!status) {
    // Error HTTP INEQUÍVOCO (respondió, pero fallo/Status no mapeable). Liberar SOLO nuestro claim
    // (condicionado a claim_id) y devolver el error ORIGINAL de Facturama.
    await admin.from('orders').update({ invoice_meta: (original ?? null) as Record<string, unknown> })
      .eq('id', payload.order_id)
      .eq(`${ruta}->>status`, 'solicitada')
      .eq(`${ruta}->>claim_id`, claimId)
    await auditarSeguro(() => caller.rpc('log_audit', { p_action: 'CFDI cancelación fallida', p_resource: resource, p_detail: JSON.stringify({ motive, at: requested_at, status: 'error' }), p_actor_name: 'Administración' }))
    obs('cancelar', 'provider_error', { code: r.status, mensaje: 'Facturama respondió error al cancelar' })
    return json(502, { error: 'facturama', message: x?.Message ?? x?.message ?? 'No se pudo cancelar el CFDI.' })
  }

  // Auditar el resultado fiscal REAL (best-effort; un fallo de audit no altera el resultado).
  await auditarSeguro(() => caller.rpc('log_audit', { p_action: accionAuditoria(status), p_resource: resource, p_detail: JSON.stringify({ motive, at: requested_at, status }), p_actor_name: 'Administración' }))

  // Reemplazar el claim por el estado FINAL (sin claim_id), solo si sigue siendo NUESTRO claim.
  const meta = completo(construyeCancelMeta(vista, {
    status, motive, requested_at,
    confirmed_at: status === 'cancelada' ? requested_at : undefined,
    expiration_at: x?.ExpirationDate ?? undefined,
    is_cancelable: x?.IsCancelable ?? undefined,
    message: x?.Message ?? undefined,
    acuse_available: !!x?.AcuseXmlBase64,
  }))
  const { data: finalized, error: upErr } = await admin.from('orders')
    .update({ invoice_meta: meta })
    .eq('id', payload.order_id)
    .eq(`${ruta}->>status`, 'solicitada')
    .eq(`${ruta}->>claim_id`, claimId)
    .select('id')
  if (upErr || !finalized || finalized.length === 0) {
    // La cancelación fiscal YA ocurrió; falló persistir el estado final. NO reintentar DELETE, NO
    // revertir el claim (el estado remoto cambió). Requiere reconciliación.
    console.warn('[cfdi-cancel] persist_after_cancel', upErr?.message)
    obs('cancelar', 'internal_error', { code: 'persist_after_cancel', error: upErr ?? undefined, mensaje: upErr ? undefined : 'el claim ya no era nuestro al persistir' })
    return json(500, { error: 'persist_after_cancel', message: 'La cancelación se realizó en el SAT/Facturama pero no se pudo guardar el estado final. Requiere reconciliación. No reintentar cancelar.', fiscal_status: status })
  }

  return json(200, { ok: true, cancel: { status, motive, requested_at, acuse_available: !!x?.AcuseXmlBase64, expiration_at: x?.ExpirationDate ?? null } })
}))
