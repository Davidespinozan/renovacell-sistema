// Edge Function: CFDI — TIMBRADO REAL (2 nov 2026), sobre el camino seguro de W3 (se despliega con --no-verify-jwt; valida
// el JWT ella misma y solo atiende a Dirección/Facturación).
//
// Por qué la versión anterior se contuvo (W3-A): un timeout tras un timbrado real hacía que el cliente borrara la
// evidencia y volviera a ofrecer "Emitir" → dos CFDI ante el SAT. Este camino no puede repetir eso:
//   · La intención es durable (fiscal_documents) y el reclamo atómico fija serie, folio y Date ANTES de salir al PAC.
//   · Todo lo que no demuestra "no hubo efecto" es `incierto` y NO se reintenta: se concilia por serie+folio, o se
//     reenvía con la MISMA identidad (Facturama deduplica por Folio+Date) dentro de la ventana segura.
//   · Antes del reclamo se arma el comprobante completo (cfdiConceptos.ts): si a un producto le faltan claves
//     validadas, si no cuadra el total o si la forma de pago es ambigua, se responde qué falta y NO se consume folio.
//   · El entorno es explícito (FACTURAMA_ENV = sandbox | produccion, sin default) y queda guardado en cada documento.
//
// Acciones (POST { accion, doc_id | order_id, forma_pago? }):
//   preparar  · vista previa: conceptos, IVA, total, forma de pago y lo que falta. Sin escribir nada.
//   timbrar   · reclama, timbra, registra el resultado y manda el CFDI al correo del receptor.
//   conciliar · para una solicitud incierta (o un reclamo abandonado): busca por serie+folio; si existe, la adopta; si no
//               y la ventana lo permite, reenvía con la misma identidad.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { conCors } from '../_shared/cors.ts'
import { resolverQuien, tieneRol } from '../_shared/quien.ts'
import { resolverFacturama } from '../_shared/facturama.ts'
import { armarNota, comprobanteNota, comprobanteSustitucion, type IdentidadRelacionado } from '../_shared/cfdiRelacionados.ts'
import { buscarPorSerieFolio, sanitiza, timbrarEnPAC, type DepsPAC } from '../_shared/pac.ts'
import { armarConceptos, comprobante, armarGlobal, comprobanteGlobal, seleccionarGlobal, type Preparado, type PreparadoGlobal } from '../_shared/cfdiConceptos.ts'

const cors = { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const op = () => crypto.randomUUID()
// La solicitud ya no está "pendiente" durante una conciliación: ese faltante no aplica al reenvío.
const sinEstado = (p: Preparado): Preparado => ({ ...p, faltantes: (p.faltantes ?? []).filter((f) => !f.startsWith('La solicitud está en estado')) })

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método no permitido' })
  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const q = await resolverQuien(caller, admin)
  if (!q.ok) return json(q.status, q.body)
  // VENDEDORES FACTURAN (2 dic 2026): Ventas timbra los pedidos que vendió (cfdi_puedo abajo); la global no.
  if (!tieneRol(q.quien, ['admin', 'billing', 'pos'])) return json(403, { error: 'no_autorizado', message: 'No tienes permiso para facturar.' })

  const b = await req.json().catch(() => ({})) as { accion?: string; doc_id?: string; order_id?: string; forma_pago?: string | null; anio?: number; mes?: number; global_id?: string; pedidos?: unknown; rel_id?: string; receiver?: unknown; monto?: unknown; concepto?: unknown; motivo?: unknown }
  const accion = b.accion ?? 'preparar'
  if (!['preparar', 'timbrar', 'conciliar', 'global_preparar', 'global_timbrar', 'global_conciliar', 'nota_preparar', 'nota_timbrar', 'sustituir_preparar', 'sustituir_timbrar', 'rel_conciliar', 'nota_cancelar'].includes(accion)) return json(400, { error: 'accion_invalida' })
  if (accion.startsWith('global_')) {
    if (!tieneRol(q.quien, ['admin', 'billing'])) return json(403, { error: 'no_autorizado', message: 'La factura global la hacen Dirección o Facturación.' })
    return await facturaGlobal(accion, b, caller)
  }
  // COMPROBANTES RELACIONADOS (18 dic 2026, Claudia): nota de crédito y factura que sustituye a otra (motivo 01).
  if (accion === 'rel_conciliar' || accion === 'nota_cancelar') return await relacionadoExistente(accion, b, caller, admin, tieneRol(q.quien, ['admin', 'billing']))
  const esRel = accion.startsWith('nota_') || accion.startsWith('sustituir_')
  if (accion.startsWith('nota_') && !tieneRol(q.quien, ['admin', 'billing'])) return json(403, { error: 'no_autorizado', message: 'Las notas de crédito las hacen Dirección o Facturación.' })
  let doc = UUID.test(b.doc_id ?? '') ? b.doc_id! : null
  if (!doc && !esRel && UUID.test(b.order_id ?? '')) {
    const { data } = await admin.from('fiscal_documents').select('id').eq('order_id', b.order_id).in('status', ['pendiente', 'en_proceso', 'incierto']).order('created_at', { ascending: false }).limit(1).maybeSingle()
    doc = data?.id ?? null
  }
  if (!doc) return json(404, { error: 'sin_solicitud', message: 'Ese pedido no tiene una solicitud de factura abierta. Primero "Solicitar factura".' })
  if (!tieneRol(q.quien, ['admin', 'billing'])) {
    const { data: puede } = await caller.rpc('cfdi_puedo', { p_doc: doc })
    if (puede !== true) return json(403, { error: 'no_autorizado', message: 'Solo puedes facturar los pedidos que tú vendiste.' })
  }

  // Entorno y credenciales: sin ellos se puede ver la vista previa, pero nunca se sale al PAC.
  const ent = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
  const user = Deno.env.get('FACTURAMA_USER') ?? ''; const pass = Deno.env.get('FACTURAMA_PASSWORD') ?? ''
  const configurado = ent.ok && !!user && !!pass
  const deps: DepsPAC | null = configurado && ent.ok ? { fetch, base: ent.base, auth: 'Basic ' + btoa(`${user}:${pass}`) } : null

  // La unidad comercial de cada producto (p. ej. «Media caja/10 viales») acompaña a la línea: con ella la factura
  // lleva CAJAS y no medias (cantidadFiscal). Si no se pudo leer, la línea queda como venía.
  const leer = async (): Promise<Preparado | null> => {
    const { data, error } = await caller.rpc('cfdi_preparar', { p_doc: doc })
    if (error || !data) return null
    const prep = data as Preparado
    const ids = [...new Set((prep.lineas ?? []).map((l) => l.product_id).filter(Boolean))]
    if (ids.length) {
      const { data: prods } = await admin.from('products').select('id, unit').in('id', ids)
      const unidad = new Map((prods ?? []).map((x: { id: string; unit: string | null }) => [x.id, x.unit]))
      prep.lineas = prep.lineas.map((l) => ({ ...l, unidad_venta: unidad.get(l.product_id) ?? null }))
    }
    return prep
  }
  const prep = await leer()
  if (!prep) return json(409, { error: 'preparar', message: 'No se pudo leer la solicitud de factura.' })

  if (esRel) {
    // Se parte de la factura TIMBRADA: sus renglones, su receptor y su forma de pago.
    const base = sinEstado(prep)
    const nota = accion.startsWith('nota_')
    const receptor = !nota && b.receiver && typeof b.receiver === 'object' ? { ...base.receiver, ...(b.receiver as Record<string, string>) } : base.receiver
    const p: Preparado = { ...base, receiver: receptor as Preparado['receiver'] }
    const a = armarConceptos(p, b.forma_pago)
    if (!a.ok) return json(409, { error: 'faltantes', faltantes: a.faltantes, message: a.faltantes.join(' '), requiere_forma_tarjeta: a.faltantes.some((f) => f.includes('crédito (04) o débito (28)')) })
    const n = nota ? armarNota(a, Number(b.monto), String(b.concepto ?? '')) : null
    if (n && !n.ok) return json(409, { error: 'faltantes', faltantes: [n.error], message: n.error })
    const imp = n && n.ok ? n : a
    const resumen = { conceptos: imp.items.length, subtotal: imp.subtotal, iva: imp.iva, total: imp.total, forma_pago: a.formaPago }
    if (accion.endsWith('_preparar')) return json(200, { doc_id: doc, entorno: ent.ok ? ent.entorno : null, configurado, listo: true, faltantes: [], resumen })
    if (!deps || !ent.ok) return json(501, { error: 'config_incompleta', message: ent.ok ? 'Faltan las credenciales de Facturama.' : ent.message })
    const { data: rec, error: eR } = await caller.rpc('fiscal_rel_reclamar', { p_tipo: nota ? 'nota_credito' : 'sustitucion', p_doc: doc, p_provider_env: ent.entorno, p_receiver: nota ? null : receptor,
      p_subtotal: imp.subtotal, p_iva: imp.iva, p_total: imp.total, p_forma_pago: a.formaPago, p_concepto: nota ? String(b.concepto ?? '') : null })
    if (eR || !rec) return json(409, { error: 'reclamo', message: limpio(eR?.message) || 'No se pudo reservar el folio.' })
    const r = rec as IdentidadRelacionado & { id: string; claim_id: string }
    const res = await timbrarEnPAC(deps, n && n.ok ? comprobanteNota(r, p, n, a.formaPago) : comprobanteSustitucion(r, p, a))
    const { error: eG } = await caller.rpc('fiscal_rel_registrar', { p_id: r.id, p_claim: r.claim_id, p_resultado: res.clase, p_uuid: res.uuid ?? null, p_provider_ref: res.providerRef ?? null,
      p_error_code: res.clase === 'timbrado' ? null : (res.code ?? 'desconocido'), p_error_message: res.clase === 'timbrado' ? null : sanitiza(res.message ?? '') })
    const que = nota ? 'La nota de crédito' : 'La factura nueva'
    if (eG) return json(202, { status: 'incierto', rel_id: r.id, serie: r.serie, folio: r.folio, message: `${que}: Facturama respondió pero no se pudo guardar. Usa «Conciliar»; no vuelvas a timbrar.` })
    let correo = false
    if (res.clase === 'timbrado' && res.providerRef) correo = await mandarPorCorreo(deps, res.providerRef, p.receiver?.email_facturacion)
    return json(res.clase === 'timbrado' ? 200 : res.clase === 'fallido' ? 422 : 202, { status: res.clase, rel_id: r.id, uuid: res.uuid ?? null, serie: r.serie, folio: res.clase === 'fallido' ? null : r.folio, entorno: ent.entorno, total: imp.total, correo_enviado: correo,
      message: res.clase === 'timbrado' ? `${que} ${r.serie}-${r.folio} quedó timbrada.` : res.clase === 'fallido' ? `Facturama la rechazó: ${sanitiza(res.message ?? '')}` : 'No hubo respuesta clara de Facturama: NO vuelvas a timbrar; usa «Conciliar».' })
  }

  if (accion === 'preparar') {
    const a = armarConceptos(prep, b.forma_pago)
    return json(200, { doc_id: doc, status: prep.status, entorno: ent.ok ? ent.entorno : null, configurado, listo: a.ok,
      faltantes: a.ok ? [] : a.faltantes, requiere_forma_tarjeta: !a.ok && a.faltantes.some((f) => f.includes('crédito (04) o débito (28)')),
      resumen: a.ok ? { conceptos: a.items.length, subtotal: a.subtotal, iva: a.iva, total: a.total, forma_pago: a.formaPago } : null })
  }
  if (!deps || !ent.ok) return json(501, { error: 'config_incompleta', message: ent.ok ? 'Faltan las credenciales de Facturama.' : ent.message })

  if (accion === 'timbrar') {
    const a = armarConceptos(prep, b.forma_pago)
    if (!a.ok) return json(409, { error: 'faltantes', faltantes: a.faltantes, requiere_forma_tarjeta: a.faltantes.some((f) => f.includes('crédito (04) o débito (28)')) })
    const { data: id, error: eRec } = await caller.rpc('reclamar_cfdi', { p_op_id: op(), p_doc_id: doc, p_provider_env: ent.entorno, p_claim_id: op() })
    if (eRec || !id) return json(409, { error: 'reclamo', message: sanitiza(eRec?.message ?? 'No se pudo reservar el folio.') })
    const r = id as { serie: string; folio: string; provider_date_sent: string; order_number: string; claim_id: string }
    const res = await timbrarEnPAC(deps, comprobante(r, prep, a))
    const { error: eReg } = await caller.rpc('registrar_resultado_cfdi', { p_op_id: op(), p_doc_id: doc, p_claim_id: r.claim_id, p_resultado: res.clase,
      p_uuid: res.uuid ?? null, p_provider_ref: res.providerRef ?? null, p_stamped_at: res.clase === 'timbrado' ? new Date().toISOString() : null,
      p_error_code: res.clase === 'timbrado' ? null : (res.code ?? 'desconocido'), p_error_message: res.clase === 'timbrado' ? null : sanitiza(res.message ?? '') })
    if (eReg) {
      // El PAC respondió pero no se pudo guardar: queda en proceso y la conciliación lo recupera por serie+folio.
      return json(202, { status: 'incierto', serie: r.serie, folio: r.folio, message: 'Facturama respondió pero no se pudo guardar el resultado. Usa "Conciliar con Facturama"; no vuelvas a timbrar.' })
    }
    let correo = false
    const hayCorreo = /@/.test(prep.receiver?.email_facturacion ?? '')
    if (res.clase === 'timbrado' && res.providerRef && hayCorreo) {
      try {
        // VARIOS CORREOS (28 nov 2026): se manda a cada uno (hasta 3); «enviado» si llegó a todos.
        const destinos = String(prep.receiver.email_facturacion).split(/[,;\s]+/).map((x: string) => x.trim()).filter((x: string) => /@/.test(x)).slice(0, 3)
        let todos = destinos.length > 0
        for (const dest of destinos) {
          const qs = new URLSearchParams({ CfdiType: 'issued', CfdiId: String(res.providerRef), Email: dest })
          const m = await fetch(`${deps.base}/Cfdi?${qs.toString()}`, { method: 'POST', headers: { Authorization: deps.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
          todos = todos && m.ok && ((await m.json().catch(() => ({}))) as { success?: boolean }).success === true
        }
        correo = todos
      } catch { /* el CFDI ya existe; el envío se puede repetir desde la pantalla */ }
      // Rastro del envío automático, igual que el manual (`cfdi-send`). Nunca tumba la respuesta: la factura ya existe.
      try {
        // Mismo recurso que el envío manual: el folio del pedido (se busca; si no se pudo, el identificador).
        const { data: fd } = await admin.from('fiscal_documents').select('order_id').eq('id', doc).maybeSingle()
        const { data: ped } = fd?.order_id ? await admin.from('orders').select('external_ref').eq('id', fd.order_id).maybeSingle() : { data: null }
        await caller.rpc('log_audit', { p_action: correo ? 'CFDI enviado' : 'CFDI envío fallido', p_resource: ped?.external_ref ?? fd?.order_id ?? doc,
          p_detail: JSON.stringify({ to: prep.receiver.email_facturacion, at: new Date().toISOString(), result: correo ? 'ok' : 'error', origen: 'al_timbrar' }), p_actor_name: 'Administración' })
      } catch { /* sin rastro: no cambia lo que pasó */ }
    }
    const http = res.clase === 'timbrado' ? 200 : res.clase === 'fallido' ? 422 : 202
    return json(http, { status: res.clase, uuid: res.uuid ?? null, serie: r.serie, folio: r.folio, entorno: ent.entorno, total: a.total, correo_enviado: correo, correo_falta: res.clase === 'timbrado' && !hayCorreo,
      message: res.clase === 'timbrado' ? `CFDI ${r.serie}-${r.folio} timbrado.` : res.clase === 'fallido' ? `Facturama lo rechazó: ${sanitiza(res.message ?? '')}` : 'No hubo respuesta clara de Facturama: NO vuelvas a timbrar; usa "Conciliar con Facturama".' })
  }

  // CONCILIAR
  const { data: idn, error: eId } = await caller.rpc('identidad_cfdi', { p_doc_id: doc })
  if (eId || !idn) return json(409, { error: 'identidad', message: 'No se pudo leer la identidad de esa factura.' })
  const i = idn as { status: string; serie: string; folio: string; provider_date_sent: string; order_number: string; replay_permitido: boolean }
  if (i.status !== 'incierto' && i.status !== 'en_proceso') return json(409, { error: 'no_conciliable', message: `La factura está en estado ${i.status}.` })
  if (i.status === 'en_proceso') {
    // Reclamo abandonado (la función se cortó a medio camino): primero se declara incierto, nunca se asume que no se timbró.
    const { data: d } = await admin.from('fiscal_documents').select('claim_id, claimed_at').eq('id', doc).maybeSingle()
    if (!d?.claimed_at || Date.now() - new Date(d.claimed_at).getTime() < 2 * 60_000) return json(409, { error: 'en_proceso', message: 'Hay un timbrado en curso; espera un par de minutos.' })
    await caller.rpc('registrar_resultado_cfdi', { p_op_id: op(), p_doc_id: doc, p_claim_id: d.claim_id, p_resultado: 'incierto', p_error_code: 'reclamo_abandonado', p_error_message: 'El timbrado no terminó de registrarse.' })
  }
  const busq = await buscarPorSerieFolio(deps, i.serie, i.folio)
  const cand = busq.outcome === 'encontrado' ? busq.candidatos[0] : null
  await caller.rpc('registrar_sondeo_cfdi', { p_op_id: op(), p_doc_id: doc, p_probe_kind: 'lookup_serie_folio', p_outcome: busq.outcome,
    p_candidates: 'candidatos' in busq ? busq.candidatos.length : 0, p_uuid: cand?.uuid ?? null, p_detail: busq.outcome === 'error' ? sanitiza(busq.message) : null })
  if (cand?.uuid) {
    const { error: eAd } = await caller.rpc('adoptar_cfdi', { p_op_id: op(), p_doc_id: doc, p_uuid: cand.uuid, p_provider_ref: cand.providerRef, p_stamped_at: new Date().toISOString(), p_evidencia: `serie ${i.serie} folio ${i.folio}` })
    return eAd ? json(409, { error: 'adoptar', message: sanitiza(eAd.message) }) : json(200, { status: 'timbrado', uuid: cand.uuid, serie: i.serie, folio: i.folio, message: 'La factura sí existía en Facturama: quedó registrada.' })
  }
  if (busq.outcome === 'multiple') return json(409, { status: 'revision_manual', message: 'Facturama tiene más de un comprobante con esa serie y folio: revísalo con Dirección.' })
  if (busq.outcome === 'error') return json(502, { status: 'incierto', message: 'No se pudo consultar Facturama; intenta de nuevo en unos minutos.' })
  if (!i.replay_permitido) return json(409, { status: 'incierto', message: 'No aparece en Facturama y ya pasó la ventana segura de reenvío: Dirección la resuelve como inexistente con dos consultas separadas.' })
  // Reenvío idempotente: MISMA serie, folio y Date (Facturama deduplica por Folio+Date).
  const a = armarConceptos(sinEstado(prep), b.forma_pago)
  if (!a.ok) return json(409, { error: 'faltantes', faltantes: a.faltantes, requiere_forma_tarjeta: a.faltantes.some((f) => f.includes('crédito (04) o débito (28)')) })
  const res = await timbrarEnPAC(deps, comprobante(i, prep, a))
  if (res.clase === 'timbrado' && res.uuid) {
    const { error: eAd } = await caller.rpc('adoptar_cfdi', { p_op_id: op(), p_doc_id: doc, p_uuid: res.uuid, p_provider_ref: res.providerRef ?? null, p_stamped_at: new Date().toISOString(), p_evidencia: 'reenvío con la misma identidad' })
    return eAd ? json(409, { error: 'adoptar', message: sanitiza(eAd.message) }) : json(200, { status: 'timbrado', uuid: res.uuid, serie: i.serie, folio: i.folio, message: `CFDI ${i.serie}-${i.folio} timbrado (reenvío).` })
  }
  return json(res.clase === 'fallido' ? 422 : 202, { status: 'incierto', message: res.clase === 'fallido' ? `Facturama rechazó el reenvío: ${sanitiza(res.message ?? '')}` : 'Sigue sin respuesta clara de Facturama; vuelve a conciliar más tarde.' })
}))

const limpio = (m?: string | null): string => { const t = sanitiza(m ?? '').replace(/^[A-Z_]+:\s*/, '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : '' }

async function mandarPorCorreo(deps: DepsPAC, ref: string, correos: string | null | undefined): Promise<boolean> {
  const destinos = String(correos ?? '').split(/[,;\s]+/).filter((x) => /@/.test(x)).slice(0, 3)
  let todos = destinos.length > 0
  for (const dest of destinos) {
    try {
      const qs = new URLSearchParams({ CfdiType: 'issued', CfdiId: String(ref), Email: dest })
      const m = await fetch(`${deps.base}/Cfdi?${qs.toString()}`, { method: 'POST', headers: { Authorization: deps.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
      todos = todos && m.ok && ((await m.json().catch(() => ({}))) as { success?: boolean }).success === true
    } catch { todos = false }
  }
  return todos
}

// Conciliar un comprobante relacionado que quedó en duda, o cancelar una nota de crédito.
async function relacionadoExistente(accion: string, b: { rel_id?: string; motivo?: unknown }, caller: ReturnType<typeof createClient>, admin: ReturnType<typeof createClient>, esFacturacion: boolean): Promise<Response> {
  if (!UUID.test(b.rel_id ?? '')) return json(400, { error: 'rel_id' })
  const ent = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
  const user = Deno.env.get('FACTURAMA_USER') ?? ''; const pass = Deno.env.get('FACTURAMA_PASSWORD') ?? ''
  if (!ent.ok || !user || !pass) return json(501, { error: 'config_incompleta', message: ent.ok ? 'Faltan las credenciales de Facturama.' : ent.message })
  const deps: DepsPAC = { fetch, base: ent.base, auth: 'Basic ' + btoa(`${user}:${pass}`) }
  const { data } = await admin.from('fiscal_relacionados').select('id, doc_id, tipo, status, serie, folio, claim_id, claimed_at, provider_ref, provider_env').eq('id', b.rel_id).maybeSingle()
  const r = data as { id: string; doc_id: string; tipo: string; status: string; serie: string; folio: string; claim_id: string; claimed_at: string; provider_ref: string | null; provider_env: string } | null
  if (!r) return json(404, { error: 'no_encontrado', message: 'Ese comprobante no existe.' })
  if (r.provider_env !== ent.entorno) return json(409, { error: 'entorno', message: 'Ese comprobante es de otro ambiente de timbrado.' })
  if (!esFacturacion) {
    const { data: puede } = await caller.rpc('cfdi_puedo', { p_doc: r.doc_id })
    if (puede !== true || r.tipo !== 'sustitucion') return json(403, { error: 'no_autorizado', message: 'Solo puedes facturar los pedidos que tú vendiste.' })
  }
  if (accion === 'nota_cancelar') {
    if (b.motivo !== '02' && b.motivo !== '03') return json(422, { error: 'motivo', message: 'Elige el motivo de cancelación (02 o 03).' })
    if (r.tipo !== 'nota_credito' || r.status !== 'timbrado' || !r.provider_ref) return json(409, { error: 'estado', message: 'Esa nota de crédito no se puede cancelar.' })
    let x: { Status?: unknown; Message?: string; message?: string } | null = null; let ok = false
    try {
      const resp = await fetch(`${deps.base}/cfdi/${r.provider_ref}?${new URLSearchParams({ type: 'issued', motive: b.motivo }).toString()}`, { method: 'DELETE', headers: { Authorization: deps.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) })
      const cuerpo = await resp.json().catch(() => ({})); x = Array.isArray(cuerpo) ? cuerpo[0] : cuerpo; ok = resp.ok
    } catch { return json(502, { error: 'incierto', message: 'Facturama no contestó. Espera unos minutos y vuelve a intentar: si ya se canceló, lo dirá.' }) }
    const s = String(x?.Status ?? '').trim().toLowerCase()
    const estado = !ok ? null : s === 'canceled' || s === 'cancelled' ? 'cancelada' : s === 'pending' ? 'pendiente' : s === 'active' ? 'rechazada' : null
    if (!estado) return json(502, { error: 'facturama', message: sanitiza(x?.Message ?? x?.message ?? '') || 'No se pudo cancelar la nota de crédito.' })
    const { error } = await caller.rpc('fiscal_rel_cancelada', { p_id: r.id, p_motivo: b.motivo, p_estado: estado })
    if (error) return json(500, { error: 'guardar', message: 'Facturama contestó pero no se pudo guardar. Vuelve a intentar en unos minutos.' })
    return json(200, { status: estado, message: estado === 'cancelada' ? 'Nota de crédito cancelada.' : estado === 'pendiente' ? 'Cancelación solicitada: falta que el cliente la acepte.' : 'El SAT no la canceló: sigue vigente.' })
  }
  if (r.status !== 'incierto' && r.status !== 'en_proceso') return json(409, { error: 'no_conciliable', message: 'Ese comprobante ya está confirmado.' })
  if (r.status === 'en_proceso' && Date.now() - new Date(r.claimed_at).getTime() < 2 * 60_000) return json(409, { error: 'en_proceso', message: 'Hay un timbrado en curso; espera un par de minutos.' })
  const busq = await buscarPorSerieFolio(deps, r.serie, r.folio)
  const cand = busq.outcome === 'encontrado' ? busq.candidatos[0] : null
  if (cand?.uuid) {
    const { error } = await caller.rpc('fiscal_rel_registrar', { p_id: r.id, p_claim: r.claim_id, p_resultado: 'timbrado', p_uuid: cand.uuid, p_provider_ref: cand.providerRef ?? null })
    return error ? json(409, { error: 'registrar', message: limpio(error.message) }) : json(200, { status: 'timbrado', uuid: cand.uuid, serie: r.serie, folio: r.folio, message: 'Sí existía en Facturama: quedó registrada.' })
  }
  if (busq.outcome === 'error') return json(502, { status: 'incierto', message: 'No se pudo consultar Facturama; intenta de nuevo en unos minutos.' })
  if (busq.outcome === 'multiple') return json(409, { status: 'revision_manual', message: 'Facturama tiene más de un comprobante con esa serie y folio: revísalo con Dirección.' })
  // No aparece. Se da por no timbrado solo si ya pasó una hora desde el intento; antes puede tardar en verse.
  if (Date.now() - new Date(r.claimed_at).getTime() < 60 * 60_000) return json(202, { status: 'incierto', message: 'Todavía no aparece en Facturama. Vuelve a conciliar en una hora; no se timbra otra mientras tanto.' })
  const { error } = await caller.rpc('fiscal_rel_registrar', { p_id: r.id, p_claim: r.claim_id, p_resultado: 'fallido', p_error_code: 'no_existe', p_error_message: 'No existe en Facturama después de una hora.' })
  return error ? json(409, { error: 'registrar', message: limpio(error.message) }) : json(200, { status: 'fallido', message: 'No se timbró: puedes volver a hacerla.' })
}

// ============================================================================
// FACTURA GLOBAL MENSUAL (26 nov 2026). Mismo camino seguro: vista previa sin escribir; el reclamo congela las ventas y la
// identidad ANTES de salir a Facturama; lo dudoso queda `incierto` y se concilia por serie+folio.
// ============================================================================
async function facturaGlobal(accion: string, b: { anio?: number; mes?: number; forma_pago?: string | null; global_id?: string; pedidos?: unknown }, caller: ReturnType<typeof createClient>): Promise<Response> {
  const ent = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
  const user = Deno.env.get('FACTURAMA_USER') ?? ''; const pass = Deno.env.get('FACTURAMA_PASSWORD') ?? ''
  const configurado = ent.ok && !!user && !!pass
  const deps: DepsPAC | null = configurado && ent.ok ? { fetch, base: ent.base, auth: 'Basic ' + btoa(`${user}:${pass}`) } : null

  if (accion === 'global_conciliar') {
    if (!UUID.test(b.global_id ?? '')) return json(400, { error: 'global_id' })
    if (!deps || !ent.ok) return json(501, { error: 'config_incompleta', message: ent.ok ? 'Faltan las credenciales de Facturama.' : ent.message })
    const { data: idn, error } = await caller.rpc('factura_global_identidad', { p_id: b.global_id })
    if (error || !idn) return json(409, { error: 'identidad', message: 'No se pudo leer la factura global.' })
    const i = idn as { status: string; serie: string; folio: string; claim_id: string; claimed_at: string }
    if (i.status !== 'incierto' && i.status !== 'en_proceso') return json(409, { error: 'no_conciliable', message: `La factura global está en estado ${i.status}.` })
    if (i.status === 'en_proceso' && Date.now() - new Date(i.claimed_at).getTime() < 2 * 60_000) return json(409, { error: 'en_proceso', message: 'Hay un timbrado en curso; espera un par de minutos.' })
    const busq = await buscarPorSerieFolio(deps, i.serie, i.folio)
    const cand = busq.outcome === 'encontrado' ? busq.candidatos[0] : null
    if (cand?.uuid) {
      const { error: e } = await caller.rpc('factura_global_registrar', { p_id: b.global_id, p_claim: i.claim_id, p_resultado: 'timbrado', p_uuid: cand.uuid, p_provider_ref: cand.providerRef ?? null })
      return e ? json(409, { error: 'registrar', message: sanitiza(e.message) }) : json(200, { status: 'timbrado', uuid: cand.uuid, serie: i.serie, folio: i.folio, message: 'La factura global sí existía en Facturama: quedó registrada.' })
    }
    if (busq.outcome === 'vacio' && i.status === 'en_proceso') {
      await caller.rpc('factura_global_registrar', { p_id: b.global_id, p_claim: i.claim_id, p_resultado: 'incierto', p_error_code: 'reclamo_abandonado', p_error_message: 'El timbrado no terminó de registrarse.' })
    }
    return json(202, { status: 'incierto', message: busq.outcome === 'error' ? 'No se pudo consultar Facturama; intenta de nuevo en unos minutos.' : 'No aparece en Facturama todavía. Vuelve a conciliar más tarde; no se timbra otra.' })
  }

  const anio = Number(b.anio); const mes = Number(b.mes)
  if (!Number.isInteger(anio) || !Number.isInteger(mes) || mes < 1 || mes > 12) return json(400, { error: 'periodo', message: 'Elige el mes y el año.' })
  const { data, error } = await caller.rpc('factura_global_preparar', { p_anio: anio, p_mes: mes })
  if (error || !data) return json(409, { error: 'preparar', message: sanitiza(error?.message ?? 'No se pudo leer el mes.') })
  const todo = data as PreparadoGlobal & { globales: unknown[] }
  // SELECCIÓN (10 dic 2026): la global lleva SOLO las ventas que marcaron. Timbrar exige la lista; la vista previa sin
  // lista devuelve todas las elegibles para que las marquen.
  const marcadas = Array.isArray(b.pedidos) ? (b.pedidos as unknown[]).filter((x): x is string => typeof x === 'string' && UUID.test(x)) : null
  if (accion === 'global_timbrar' && (!marcadas || !marcadas.length)) return json(400, { error: 'sin_seleccion', message: 'Marca las ventas que entran a la factura global.' })
  const sel = marcadas ? seleccionarGlobal(todo, marcadas) : { ok: true as const, prep: todo }
  if (!sel.ok) return json(409, { error: 'seleccion', message: sel.mensaje })
  const prep = sel.prep as PreparadoGlobal & { globales: unknown[] }
  const elegibles = todo.pedidos.map((o) => ({ order_id: o.order_id, folio: o.folio, total: Number(o.total) }))
  const a = armarGlobal(prep, b.forma_pago)
  const requiereTarjeta = !a.ok && a.faltantes.some((f) => f.includes('crédito (04) o débito (28)'))
  if (accion === 'global_preparar') {
    return json(200, { anio, mes, entorno: ent.ok ? ent.entorno : null, configurado, listo: a.ok, faltantes: a.ok ? [] : a.faltantes, requiere_forma_tarjeta: requiereTarjeta,
      ventas: prep.pedidos.length, ventas_total: prep.pedidos.reduce((s, o) => s + Number(o.total), 0), elegibles,
      resumen: a.ok ? { conceptos: a.items.length, subtotal: a.subtotal, iva: a.iva, total: a.total, forma_pago: a.formaPago } : null, globales: prep.globales })
  }
  // global_timbrar
  if (!a.ok) return json(409, { error: 'faltantes', faltantes: a.faltantes, requiere_forma_tarjeta: requiereTarjeta })
  if (!deps || !ent.ok) return json(501, { error: 'config_incompleta', message: ent.ok ? 'Faltan las credenciales de Facturama.' : ent.message })
  const { data: rec, error: eRec } = await caller.rpc('factura_global_reclamar', { p_anio: anio, p_mes: mes, p_provider_env: ent.entorno, p_pedidos: a.pedidos,
    p_subtotal: a.subtotal, p_iva: a.iva, p_total: a.total, p_forma_pago: a.formaPago })
  if (eRec || !rec) return json(409, { error: 'reclamo', message: sanitiza(eRec?.message ?? 'No se pudo reservar el folio.') })
  const r = rec as { id: string; serie: string; folio: string; provider_date_sent: string; order_number: string; claim_id: string }
  const res = await timbrarEnPAC(deps, comprobanteGlobal(r, prep, a))
  const { error: eReg } = await caller.rpc('factura_global_registrar', { p_id: r.id, p_claim: r.claim_id, p_resultado: res.clase, p_uuid: res.uuid ?? null, p_provider_ref: res.providerRef ?? null,
    p_error_code: res.clase === 'timbrado' ? null : (res.code ?? 'desconocido'), p_error_message: res.clase === 'timbrado' ? null : sanitiza(res.message ?? '') })
  if (eReg) return json(202, { status: 'incierto', serie: r.serie, folio: r.folio, message: 'Facturama respondió pero no se pudo guardar el resultado. Usa "Conciliar"; no vuelvas a timbrar.' })
  const http = res.clase === 'timbrado' ? 200 : res.clase === 'fallido' ? 422 : 202
  return json(http, { status: res.clase, uuid: res.uuid ?? null, serie: r.serie, folio: r.folio, entorno: ent.entorno, total: a.total, ventas: a.pedidos.length,
    message: res.clase === 'timbrado' ? `Factura global ${r.serie}-${r.folio} timbrada (${a.pedidos.length} ventas).` : res.clase === 'fallido' ? `Facturama la rechazó: ${sanitiza(res.message ?? '')}. Las ventas quedaron libres para intentarlo de nuevo.` : 'No hubo respuesta clara de Facturama: NO vuelvas a timbrar; usa "Conciliar".' })
}
