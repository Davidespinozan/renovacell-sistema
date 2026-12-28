// Edge Function: PAQUETERÍA server-side (cotizar + crear guía + tracking), llaves
// PROTEGIDAS en el servidor. Multiproveedor: DHL (MyDHL API) como primer provider,
// con un contrato interno ShippingProvider { quote, createShipment, track } listo
// para agregar T1 sin reescribir Packing.
//
// - Acciones NEUTRAS (DHL): 'rate' | 'create_shipment' | 'track'.
// - DHL D1 · 'reconciliar_guia' {order_id, sub: 'consultar'|'resolver', …}: solo Dirección; el servidor consulta a DHL por la
//   referencia CU única del intento y, al resolver, llama al comando `reconciliar_guia` con la identidad de quien decide.
// - Acciones LEGADAS (agregador Envia/mock, intactas): 'quote' | 'label'.
// - Seam: si no hay credenciales del provider pedido → 501 → el cliente cae al mock.
//
// Secrets (solo aquí, nunca en el cliente / VITE / repo):
//   DHL_API_USERNAME, DHL_API_PASSWORD, DHL_ACCOUNT_NUMBER, DHL_API_ENV(test|production)
//   ESTAFETA_API_ENV, ESTAFETA_API_KEY, ESTAFETA_CLIENT_ID, ESTAFETA_CLIENT_SECRET, ESTAFETA_SUSCRIBER_ID, ESTAFETA_CUSTOMER_NUMBER, ESTAFETA_SALES_ORG, ESTAFETA_SERVICIOS (EST-1; ver estafeta.ts)
//   T1_API_ENV (test|production), T1_API_KEY, T1_SHOP_ID (T1 Envíos API v2.0; `provider: 't1'`; el host sale del ambiente; el origen = Configuración → Origen de envíos)
//   (legado) SHIPPING_API_KEY, SHIPPING_API_URL, SHIPPING_RATE_PATH, SHIPPING_LABEL_PATH
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { resolverQuien, tieneRol } from '../_shared/quien.ts'
import { observador } from '../_shared/observa.ts'

// W6-A3.3 · telemetría opcional (no-op sin SENTRY_DSN; nunca altera la respuesta).
const obs = observador('shipping')
import {
  buildRateRequest, parseRates, buildShipmentRequest, parseShipment, parseTracking,
  dhlErrorMessage, dhlBaseUrl, dhlAmbiente, isTrackingNoData, emptyTrackingResult, buildPickupRequest, parsePickup,
  referenciaIntento, urlGetImage, parseGetImage,   // DHL D1
  consultarDHL, decisionPrevia, guiasDistintas, horasDesde, fetchConTimeout, TIMEOUT_COTIZACION_MS, TIMEOUT_GUIA_MS, TIMEOUT_CONSULTA_MS, MINUTOS_MINIMOS_SIN_GUIA, MINUTOS_VIGENCIA_CONSULTA,   // DHL D1 · reconciliación
  type NeutralShipper, type NeutralReceiver, type NeutralPackage, fechaEntregaDhl,   // ENTREGA-SERVICIO
  urlSucursales, parseSucursales, confirmarSucursalDhl, TIMEOUT_SUCURSALES_MS,   // OCURRE DHL (28 dic 2026)
} from './dhl.ts'
import { detectarOcurre, conSucursal, ID_SUCURSAL_DHL, type SucursalDhl } from '../_shared/quienRecibe.ts'   // QUIÉN RECIBE Y OCURRE
import { SERVICIOS_DHL_EXCLUIDOS, servicioDhlPermitido, sinServiciosExcluidos } from '../_shared/cotizarEnvio.ts'   // PAQ-SIMPLE · servicios de DHL prohibidos (ECONOMY SELECT)
import { conCors } from '../_shared/cors.ts'   // CC-0B.2 · lista blanca de orígenes (antes '*')
import { resumenDhl, resumenEstafeta, recibioSegunPaqueteria, debeConsultar, motivoRetraso, urlBusquedaPublicaEstafeta, leerPaginaEstafeta, eventosHistorialEstafeta, resumenEstafetaPublico, ESTAFETA_PUBLICO } from './rastreo.ts'   // PAQ-A · rastreo neutral
import { errorRecoleccion, limpiarRecoleccion, ahoraLocalOrigen, type RecoleccionSolicitada } from './recoleccion.ts'   // PAQ-B · recolección
import { estafetaConfig, cabecerasEstafeta, olvidarTokenEstafeta, buildGuiaEstafeta, parseGuiaEstafeta, errorHttpEstafeta, faltantesEstafeta, faltantesPaquete, estafetaRastreoConfig, buildRastreoEstafeta, urlCotizadorEstafeta, urlRecoleccionEstafeta, urlEstadoRecoleccionEstafeta, buildRecoleccionEstafeta, parseRecoleccionEstafeta, faltantesRecoleccionEstafeta, buildEstadoRecoleccionEstafeta, parseEstadoRecoleccionEstafeta, RUTA_RECOLECCION_ESTAFETA, RUTA_ESTADO_RECOLECCION_ESTAFETA, TIMEOUT_RECOLECCION_ESTAFETA_MS, cabecerasCotizadorEstafeta, buildCotizacionEstafeta, parseCotizacionEstafeta, RUTA_COTIZAR_ESTAFETA, TIMEOUT_COTIZAR_ESTAFETA_MS, RUTA_RASTREO_ESTAFETA, TIMEOUT_RASTREO_ESTAFETA_MS, describirEstafeta, urlRastreoPublicoEstafeta, RUTA_GUIA_ESTAFETA, TIMEOUT_ESTAFETA_MS, CONTRATO_ESTAFETA, type DireccionEstafeta } from './estafeta.ts'   // EST-1 · Estafeta API EstafetaLabel v2.0
import { partirCalle, t1Config, cabecerasAutenticadasT1, olvidarTokenT1, rutaT1, urlT1, RUTAS_T1, CONTRATO_T1, buildQuoteT1, faltantesCotizacion, valorMercancia, parseQuoteT1, datosOrigenT1, datosDestinoT1, faltantesGuia, PISTA_ORIGEN_T1, buildGuideT1, parseGuideT1, errorT1, diagnosticoT1, reintentableCotizacion, esperaReintentoMs, TIMEOUT_MS, describirT1, cabecerasWalletT1, resumenWalletT1, type TarifaT1, type OrigenEnvios } from './t1.ts'   // T1 Envíos API v2.0 (X-Api-Key en sandbox · Keycloak Bearer en el host productivo, T1-LIVE-02)

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// 28 dic 2026 (Alberto: «me marca que otra solicitud está creando la guía, pero nadie más la está haciendo»). Antes cualquier
// error al apartar el intento decía «Otra solicitud…». Solo el choque del índice único (23505) es otra solicitud en curso;
// lo demás (pedido no empacado, cancelado, cancelación por resolver, falla de la base) se dice tal cual.
function rechazoClaim(err: { code?: string; message?: string } | null | undefined): Response {
  if (!err || err.code === '23505') return json(409, { error: 'in_progress', message: 'Otra solicitud está creando la guía de este pedido. Espera unos segundos y vuelve a intentar.' })
  const m = String(err.message ?? '')
  console.warn('[shipping] claim rechazado', err.code, m.slice(0, 200))
  const texto = m.replace(/^[A-Z][A-Z0-9_]{4,}:\s*/, '')
  if (/^(PEDIDO_NO_EMPACADO|PEDIDO_CANCELADO|CANCELACION_SOLICITADA)/.test(m)) return json(409, { error: 'pedido_no_listo', message: texto })
  return json(503, { error: 'claim_fallido', message: 'No se pudo apartar la guía en este momento (' + (texto || 'error de la base') + '). Vuelve a intentar en un minuto; no se generó ninguna guía.' })
}

const LABELS_BUCKET = 'shipping-labels'
const SIGNED_TTL = 3600 // 1 h; label_path persiste → se puede re-firmar luego

// ---- Validación server-side (autoridad; espejo de data/shipping/validate.ts) ----
const s = (v: unknown) => String(v ?? '').trim()
const n = (v: unknown) => { const x = typeof v === 'number' ? v : Number(String(v ?? '').trim()); return Number.isFinite(x) ? x : null }

// Destinatario + paquete (el ORIGEN ya NO viene del cliente; se carga server-side).
function missingReceiverPkg(receiver: NeutralReceiver, pkg: NeutralPackage): string[] {
  const m: string[] = []
  if (!s(receiver?.name)) m.push('nombre del destinatario')
  if (!s(receiver?.address?.line1)) m.push('calle/dirección de entrega')
  if (!s(receiver?.address?.cp)) m.push('código postal (CP) de entrega')
  if (!s(receiver?.address?.city)) m.push('ciudad de entrega')
  if (!s(receiver?.address?.phone)) m.push('teléfono de entrega')
  const w = n(pkg?.weightKg); if (w == null || w <= 0) m.push('peso (kg)')
  const l = n(pkg?.lengthCm); if (l == null || l <= 0) m.push('largo (cm)')
  const a = n(pkg?.widthCm); if (a == null || a <= 0) m.push('ancho (cm)')
  const h = n(pkg?.heightCm); if (h == null || h <= 0) m.push('alto (cm)')
  const pc = n(pkg?.pieces); if (pc == null || pc < 1 || !Number.isInteger(pc)) m.push('número de piezas')
  return m
}

// ORIGEN (shipper) desde company_settings — AUTORIDAD del servidor + gate de go-live.
// Sin fallback a ORIGIN hardcodeado / fiscal / perfil. Si falta config → lista de faltantes.
// deno-lint-ignore no-explicit-any
async function companyShipper(admin: any): Promise<{ shipper: OrigenEnvios; missing: string[] }> {
  // ORIGEN DE ENVÍOS (Configuración → Origen de envíos), nunca el domicilio fiscal. Los campos estructurados (183) los usa T1;
  // DHL sigue leyendo `shipping_address` (que el trigger arma a partir de ellos cuando existen).
  const { data: c } = await admin.from('company_settings')
    .select('shipping_name,shipping_address,shipping_cp,shipping_city,shipping_state,shipping_country,shipping_phone,shipping_email,shipping_street,shipping_ext_number,shipping_int_number,shipping_colonia,shipping_references')
    .eq('id', 'default').maybeSingle()
  const shipper: OrigenEnvios = {
    name: s(c?.shipping_name), addressLine1: s(c?.shipping_address), cp: s(c?.shipping_cp),
    city: s(c?.shipping_city), state: s(c?.shipping_state), country: s(c?.shipping_country) || 'MX',
    phone: s(c?.shipping_phone), email: s(c?.shipping_email),
    calle: s(c?.shipping_street), numeroExt: s(c?.shipping_ext_number), numeroInt: s(c?.shipping_int_number), colonia: s(c?.shipping_colonia), referencias: s(c?.shipping_references),
  }
  const req: [keyof NeutralShipper, string][] = [['name', 'razón social'], ['addressLine1', 'dirección'], ['cp', 'CP'], ['city', 'ciudad'], ['phone', 'teléfono'], ['email', 'email']]
  const missing = req.filter(([k]) => !s(shipper[k])).map(([, l]) => `origen: ${l}`)
  return { shipper, missing }
}

// PAQ-SIMPLE (23 nov 2026) · al vender solo se elige la paquetería (DHL o Estafeta) y se promete una fecha; el SERVICIO lo
// elige Almacén aquí al generar la guía, sin motivo (antes: 409 si no era el vendido). ECONOMY SELECT ('G') nunca se ofrece
// ni se acepta (lista única en _shared/cotizarEnvio.ts).
const errorServicioExcluido = (codigo: string) => ({ error: 'servicio_no_permitido', codigo, excluidos: SERVICIOS_DHL_EXCLUIDOS, message: `El servicio ${codigo} de DHL (${codigo === '5' ? 'Ground Select' : 'Economy Select'}) no se usa en Renovacell: el más básico no se usa. Elige otro servicio.` })

const safeErr = (msg: string) => msg.slice(0, 300)
// deno-lint-ignore no-explicit-any
async function failAttempt(admin: any, id: string, err: string) {
  await admin.from('shipping_attempts').update({ status: 'failed_safe_to_retry', error: safeErr(err), updated_at: new Date().toISOString() }).eq('id', id)
}
// deno-lint-ignore no-explicit-any
async function markUnknown(admin: any, id: string, err: string) {
  await admin.from('shipping_attempts').update({ status: 'unknown_requires_reconciliation', error: safeErr(err), updated_at: new Date().toISOString() }).eq('id', id)
}
async function sha256Hex(str: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
// Payload de etiqueta para una guía existente (idempotente). Costo desde el shipment (server).
// deno-lint-ignore no-explicit-any
async function labelPayload(admin: any, sh: any) {
  let labelUrl = ''
  if (sh.label_path) { const { data: sg } = await admin.storage.from(LABELS_BUCKET).createSignedUrl(sh.label_path, SIGNED_TTL); labelUrl = sg?.signedUrl ?? '' }
  return { provider: s(sh.provider) || 'dhl', ambiente: (sh.provider_meta as Record<string, unknown> | null)?.ambiente ?? undefined, carrier: sh.carrier ?? 'DHL', service: (s(sh.provider) || 'dhl') === 't1' ? `T1 · ${sh.carrier ?? ''}`.trim() : s(sh.provider) === 'estafeta' ? `Estafeta · ${s((sh.provider_meta as Record<string, unknown> | null)?.servicio) || sh.service_code || ''}`.trim() : 'DHL Express', serviceCode: sh.service_code, tracking: sh.tracking_number, labelUrl, amount: Number(sh.provider_cost ?? 0), currency: sh.currency ?? 'MXN', estimatedDeliveryAt: sh.estimated_delivery_at ?? '' }
}

// 4 dic 2026 · Alberto: «las guías de DHL no se están rastreando; ya tenemos la API; se pueden rastrear aunque sean de T1».
// Las guías que se hacen en T1 (o se registran a mano) son guías REALES de la paquetería: se rastrean con la API de esa
// paquetería según el `carrier` («DHL (T1)» → DHL; «Estafeta (T1)» → Estafeta). Las demás (ETN, autobuses…) no tienen API.
export function rastreaCon(provider: string, carrier: string): 'dhl' | 'estafeta' | null {
  const pr = (provider || 'dhl').toLowerCase(), ca = (carrier || '').toLowerCase()
  if (pr === 'dhl') return 'dhl'
  if (pr === 'estafeta') return 'estafeta'
  if (pr === 't1') return ca.includes('dhl') ? 'dhl' : ca.includes('estafeta') ? 'estafeta' : null
  return null
}

type Resumen = ReturnType<typeof resumenDhl>
/** Consulta la paquetería de UN envío y guarda lo que reporte (registrar_rastreo). No cierra nada: eso lo decide quien llama. */
// deno-lint-ignore no-explicit-any
async function consultarPaqueteria(admin: any, sh: { id: string; tracking_number: string | null; provider: string | null; carrier: string | null }): Promise<{ consultado: boolean; aviso: string | null; res: Resumen | null; con: 'dhl' | 'estafeta' | null; fatal?: { status: number; body: unknown } }> {
  const proveedor = s(sh.provider) || 'dhl'
  const con = rastreaCon(proveedor, s(sh.carrier))
  const guia = s(sh.tracking_number).replace(/\s+/g, '')
  const fallo = async (codigo: string | number, quien: string) => {
    obs('sync_tracking', 'provider_error', { code: codigo, mensaje: `${quien} respondió error en rastreo` })
    await admin.rpc('registrar_rastreo', { p_shipment: sh.id, p_provider: proveedor, p_estado: null, p_error: typeof codigo === 'number' ? `${quien} ${codigo}` : 'sin respuesta de la paquetería' })
    return { consultado: false, aviso: 'La paquetería no respondió; se muestra lo último conocido.', res: null, con }
  }
  const guardar = async (res: Resumen) => {
    const { error } = await admin.rpc('registrar_rastreo', { p_shipment: sh.id, p_provider: proveedor, p_estado: res.estado, p_descripcion: res.descripcion, p_firmado_por: res.firmadoPor, p_entregado_at: res.entregadoAt, p_eventos: res.eventos })
    if (error) return { consultado: false, aviso: null, res: null, con, fatal: { status: 500, body: { error: 'No se pudo guardar el rastreo.' } } }
    return { consultado: true, aviso: null, res, con }
  }
  if (con === 'estafeta') {
    // EST-2 · Estafeta (WS Pull Tracking). Sirve también para las guías registradas a mano. Sin llaves: se informa, sin red.
    const rc = estafetaRastreoConfig(Deno.env.get)
    const cuerpo = buildRastreoEstafeta(guia)
    if (!cuerpo) return { consultado: false, aviso: 'El número de guía no tiene el formato de Estafeta (22 caracteres o 10 dígitos).', res: null, con }
    if (!rc.ok) {
      // 8 dic 2026 · sin llaves del WS: la página pública de rastreo de Estafeta (la misma que ve el cliente).
      const url = urlBusquedaPublicaEstafeta(guia)!
      try {
        const cab = { 'User-Agent': 'Mozilla/5.0 (Renovacell rastreo)', 'Accept-Language': 'es-MX' }
        const r = await fetchConTimeout(fetch, url, { headers: cab }, TIMEOUT_CONSULTA_MS)
        if (!r.ok) return await fallo(r.status, 'Estafeta')
        const pagina = leerPaginaEstafeta(await r.text())
        let historial: ReturnType<typeof eventosHistorialEstafeta> = []
        if (pagina.waybill) {
          try {
            const h = await fetchConTimeout(fetch, `${ESTAFETA_PUBLICO}/es/Tracking/GetTrackingItemHistory`, { method: 'POST', headers: { ...cab, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `waybill=${encodeURIComponent(pagina.waybill)}` }, TIMEOUT_CONSULTA_MS)
            if (h.ok) historial = eventosHistorialEstafeta(await h.text())
          } catch (_e) { /* sin historial: basta el estado actual */ }
        }
        return await guardar(resumenEstafetaPublico(pagina, historial))
      } catch (_e) { return await fallo('red', 'Estafeta') }
    }
    try {
      const auth = await cabecerasEstafeta({ ...rc.cfg, suscriberId: '', customerNumber: '', salesOrganization: '', servicios: [], contenido: '' }, fetch)
      if (!auth.ok) throw new Error('auth')
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_RASTREO_ESTAFETA_MS)
      let r: Response
      try { r = await fetch(`${rc.cfg.base}${RUTA_RASTREO_ESTAFETA}`, { method: 'POST', headers: auth.headers, body: JSON.stringify(cuerpo), signal: ctl.signal }) } finally { clearTimeout(to) }
      const data = await r.json().catch(() => ({}))
      if (!r.ok) return await fallo(r.status, 'Estafeta')
      return await guardar(resumenEstafeta(data))
    } catch (_e) { return await fallo('red', 'Estafeta') }
  }
  if (con === 'dhl') {
    const user = Deno.env.get('DHL_API_USERNAME'), pass = Deno.env.get('DHL_API_PASSWORD')
    if (!user || !pass) return { consultado: false, aviso: null, res: null, con, fatal: { status: 501, body: { error: 'not_configured', message: 'DHL no habilitado.' } } }
    const base = dhlBaseUrl(Deno.env.get('DHL_API_ENV'))
    try {
      const r = await fetchConTimeout(fetch, `${base}/shipments/${encodeURIComponent(guia)}/tracking`, { headers: { Authorization: 'Basic ' + btoa(`${user}:${pass}`) } }, TIMEOUT_CONSULTA_MS)
      const data = await r.json().catch(() => ({}))
      if (!r.ok && !isTrackingNoData(r.status, data)) return await fallo(r.status, 'DHL')
      return await guardar(r.ok ? resumenDhl(data) : resumenDhl({}))
    } catch (_e) { return await fallo('red', 'DHL') }
  }
  return { consultado: false, aviso: proveedor === 't1' ? 'Esta guía de T1 es de una paquetería sin rastreo automático; consúltala en la paquetería.' : 'El rastreo automático aún no está disponible para esta paquetería.', res: null, con }
}

async function iguales(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false
  const h = async (t: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))
  const [x, y] = await Promise.all([h(a), h(b)])
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]
  return d === 0
}

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método no permitido' })

  // AUTH: usuario + rol de logística (igual que hoy).
  const sbUrl = Deno.env.get('SUPABASE_URL')!
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const caller = createClient(sbUrl, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const admin = createClient(sbUrl, service, { auth: { persistSession: false } })

  // 4 dic 2026 · RASTREO AUTOMÁTICO (cron cada 15 min, sin usuario): revisa las guías en camino con API (DHL, Estafeta y las
  // de T1 de esas paqueterías), guarda lo que reporten y, si la paquetería dice ENTREGADO, cierra el envío con
  // `rastreo_cerrar_entregado` (solo el servicio). Antes solo se consultaba cuando alguien abría el pedido.
  const secretoCron = (Deno.env.get('CORREOS_CRON_SECRET') ?? '').trim()
  if (req.headers.get('x-cron-secret')) {
    if (!(secretoCron.length >= 32 && await iguales(req.headers.get('x-cron-secret') ?? '', secretoCron))) return json(401, { error: 'no autorizado' })
    const hace = new Date(Date.now() - 30 * 24 * 3600_000).toISOString()
    const { data: envios, error: eErr } = await admin.from('shipments')
      .select('id, tracking_number, provider, carrier, status, dispatched_at, estimated_delivery_at, shipment_tracking(estado, synced_at, ultimo_evento_at, retraso)')
      .eq('status', 'in_transit').not('tracking_number', 'is', null).gte('created_at', hace).order('created_at', { ascending: true }).limit(400)
    if (eErr) return json(500, { error: 'No se pudieron leer los envíos.' })
    const ahora = Date.now()
    // deno-lint-ignore no-explicit-any
    // 4 dic 2026: sin llaves de Estafeta, sus guías (32) llenaban los 30 lugares de cada corrida como «fallas» y las de
    // DHL ya no se revisaban. Hasta que Estafeta esté conectada, el cron no las intenta.
    // 8 dic 2026: Estafeta ya se rastrea sin llaves (página pública), así que vuelve a entrar.
    const toca = (envios ?? []).filter((e: any) => {
      const con = rastreaCon(s(e.provider) || 'dhl', s(e.carrier))
      if (!con) return false
      const t = Array.isArray(e.shipment_tracking) ? e.shipment_tracking[0] : e.shipment_tracking
      if (t?.estado === 'entregado') return true   // ya lo reportó entregado pero quedó sin cerrar: se intenta cerrar otra vez
      const ult = t?.synced_at ? Date.parse(t.synced_at) : NaN
      return Number.isNaN(ult) || ahora - ult >= 25 * 60_000
    // deno-lint-ignore no-explicit-any
    }).sort((a: any, b: any) => Date.parse((a.shipment_tracking?.[0] ?? a.shipment_tracking)?.synced_at ?? '1970-01-01') - Date.parse((b.shipment_tracking?.[0] ?? b.shipment_tracking)?.synced_at ?? '1970-01-01'))
      .slice(0, 30)
    let consultados = 0, cerrados = 0, fallas = 0
    for (let i = 0; i < toca.length; i += 5) {
      // deno-lint-ignore no-explicit-any
      await Promise.all(toca.slice(i, i + 5).map(async (e: any) => {
        const t = Array.isArray(e.shipment_tracking) ? e.shipment_tracking[0] : e.shipment_tracking
        let estado = t?.estado ?? null, recibio: string | null = null
        if (estado !== 'entregado') {
          const r = await consultarPaqueteria(admin, e)
          if (r.consultado) consultados++; else fallas++
          estado = r.res?.estado ?? estado
          if (r.res && estado === 'entregado') recibio = recibioSegunPaqueteria(r.res, r.con!)
          // 8 dic 2026 · RETRASO (regla de Alberto): se calcula en cada vuelta; al aparecer, avisa al vendedor (SQL).
          const ultEv = r.res?.eventos.length ? r.res.eventos[r.res.eventos.length - 1].at : (t?.ultimo_evento_at ?? null)
          const motivo = motivoRetraso({ estado, ultimoEventoAt: ultEv, despachadoAt: e.dispatched_at ?? null, promesa: r.res?.promesa ?? e.estimated_delivery_at ?? null }, new Date())
          if ((motivo ?? null) !== (t?.retraso ?? null) && (r.res || t)) {
            const { error } = await admin.rpc('rastreo_retraso', { p_shipment: e.id, p_motivo: motivo })
            if (error) obs('rastreo_auto', 'internal_error', { code: 'retraso', mensaje: 'no se pudo anotar el retraso' })
          }
        }
        if (estado === 'entregado') {
          const { error } = await admin.rpc('rastreo_cerrar_entregado', { p_shipment: e.id, p_received_by: recibio })
          if (!error) cerrados++; else obs('rastreo_auto', 'internal_error', { code: 'cerrar_entregado', mensaje: 'la paquetería dice entregado pero no se pudo cerrar el envío' })
        }
      }))
    }
    return json(200, { revisados: toca.length, consultados, cerrados, fallas })
  }

  const q = await resolverQuien(caller, admin)
  if (!q.ok) return json(q.status, q.body)
  const who = { user: { id: q.quien.uid } }
  const esLogistica = tieneRol(q.quien, ['admin', 'warehouse', 'packing'])

  // deno-lint-ignore no-explicit-any
  let p: any
  try { p = await req.json() } catch { return json(400, { error: 'JSON inválido.' }) }
  const action = p.action
  // ENVÍOS EXTRA (24 nov 2026) · un pedido puede llevar varios paquetes foráneos: 0 = el principal (lo de siempre), 1..n =
  // los envíos extra. Guía, etiqueta, recolección, rastreo e intentos son POR PAQUETE; sin `paquete` todo es el principal.
  const paquete = Math.max(0, Math.min(10, Math.floor(Number(p.paquete) || 0)))
  // AUXILIAR DE ALMACÉN (rol packing): empaca y despacha, pero las guías (crear, recolección, reconciliar) son de
  // Almacén/Dirección ("la guía la imprime Alberto"). Cotizar, rastrear y ver una etiqueta existente siguen igual.
  if (['create_shipment', 'label', 'schedule_pickup', 'cancel_pickup', 'reconciliar_guia'].includes(action) && !tieneRol(q.quien, ['admin', 'warehouse'])) {
    return json(403, { error: 'solo_almacen', message: 'Las guías las genera Almacén.' })
  }

  // ===================== PAQ-A · RASTREO (sincronizar un envío con la paquetería) =====================
  // Lo puede pedir quien YA ve el envío (logística, el chofer asignado o el dueño del pedido): la visibilidad la
  // decide la RLS de `shipments` con la identidad del llamante. Se consulta a la paquetería como mucho una vez cada
  // 10 min por envío (forzar es solo de logística) y nunca después de entregado.
  if (action === 'sync_tracking') {
    const orderId = s(p.order_id)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    const { data: sh, error: shErr } = await caller.from('shipments')
      .select('id, tracking_number, provider, carrier, status').eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
    if (shErr) return json(500, { error: 'No se pudo leer el envío.' })
    if (!sh) return json(404, { error: 'sin_guia', message: 'Ese pedido no tiene una guía de paquetería a tu alcance.' })
    const proveedor = s(sh.provider) || 'dhl'
    const { data: prev } = await admin.from('shipment_tracking').select('estado, synced_at').eq('shipment_id', sh.id).maybeSingle()
    const cerrado = sh.status === 'delivered' || sh.status === 'cancelado'
    let consultado = false, cierre: 'cerrado' | 'pendiente' | null = null, aviso: string | null = null
    if (!cerrado && debeConsultar(prev, Date.now(), p.force === true && esLogistica)) {
      const r = await consultarPaqueteria(admin, sh)
      if (r.fatal) return json(r.fatal.status, r.fatal.body)
      consultado = r.consultado; aviso = r.aviso
      // La paquetería confirmó la entrega: se cierra con el comando de siempre (confirmar_entrega) y la identidad de quien
      // sincroniza. Solo logística puede cerrar; si quien mira es el cliente, queda anotado y lo cierra el rastreo automático.
      if (r.res?.estado === 'entregado') {
        if (esLogistica) {
          const { error: cErr } = await caller.rpc('confirmar_entrega', { p_shipment_id: sh.id, p_proof_path: null, p_received_by: recibioSegunPaqueteria(r.res, r.con!) })
          cierre = cErr ? 'pendiente' : 'cerrado'
        } else cierre = 'pendiente'
      }
    }
    const { data: tr } = await admin.from('shipment_tracking').select('estado, descripcion, firmado_por, entregado_at, ultimo_evento_at, synced_at, retraso').eq('shipment_id', sh.id).maybeSingle()
    const { data: evs } = await admin.from('shipment_tracking_events').select('ocurrido_at, codigo, descripcion, lugar').eq('shipment_id', sh.id).order('ocurrido_at', { ascending: false }).limit(60)
    return json(200, { shipment_id: sh.id, tracking: sh.tracking_number, carrier: sh.carrier, consultado, cierre, aviso, rastreo: tr ?? null, eventos: evs ?? [] })
  }

  if (!esLogistica) return json(403, { error: 'Solo staff de logística puede cotizar o generar guías.' })

  // ===================== PAQ-A · ETIQUETA DE UNA GUÍA EXISTENTE (reimpresión) =====================
  // Solo logística. No llama a la paquetería ni valida destinatario/paquete: la guía ya existe; se firma de nuevo el
  // enlace del PDF guardado (1 h). Antes solo se podía bajar en el momento de generarla.
  if (action === 'get_label') {
    const orderId = s(p.order_id)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    const { data: sh, error: shErr } = await admin.from('shipments')
      .select('tracking_number, label_path, carrier, service_code, estimated_delivery_at, provider_cost, currency')
      .eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
    if (shErr) return json(500, { error: 'No se pudo leer el envío.' })
    if (!sh?.tracking_number) return json(404, { error: 'sin_guia', message: 'Ese pedido no tiene una guía de paquetería.' })
    if (!sh.label_path) return json(404, { error: 'sin_etiqueta', message: 'Esa guía no tiene una etiqueta guardada.' })
    const label = await labelPayload(admin, sh)
    if (!label.labelUrl) return json(500, { error: 'No se pudo firmar el enlace de la etiqueta.' })
    return json(200, { idempotent: true, label })
  }

  // ===================== PAQ-B · RECOLECCIÓN (agendar / cancelar que la paquetería pase) =====================
  // Solo logística. La guía ya existe; se usa el paquete, el servicio y el origen con los que se generó (del servidor).
  // La confirmación queda en el envío (pickup_confirmation + provider_meta.pickup). Una recolección por guía.
  if (action === 'schedule_pickup' || action === 'cancel_pickup') {
    const orderId = s(p.order_id)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    const { data: sh, error: shErr } = await admin.from('shipments')
      .select('id, tracking_number, provider, status, service_code, package, ship_from, pickup_confirmation, provider_meta')
      .eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
    if (shErr) return json(500, { error: 'No se pudo leer el envío.' })
    if (!sh?.tracking_number) return json(404, { error: 'sin_guia', message: 'Ese pedido no tiene una guía de paquetería.' })
    if (sh.status === 'delivered' || sh.status === 'cancelado') return json(409, { error: 'envio_cerrado', message: 'Ese envío ya está cerrado.' })
    if ((s(sh.provider) || 'dhl') === 't1') return json(422, { error: 'proveedor_sin_recoleccion', message: CONTRATO_T1.recoleccion ? 'Recolección T1 no disponible.' : 'La recolección de T1 aún no está disponible desde el sistema (contrato v2.0 pendiente); agéndala en T1 Cuenta.' })
    // EST-4 · Estafeta: PickUpRest (agendar) y TrackingPickups (estado). No hay cancelación por API: se avisa por teléfono.
    if (s(sh.provider) === 'estafeta') {
      // deno-lint-ignore no-explicit-any
      const metaE = ((sh.provider_meta ?? {}) as Record<string, any>)
      const vigenteE = s(sh.pickup_confirmation)
      if (action === 'cancel_pickup') {
        if (!vigenteE) return json(404, { error: 'sin_recoleccion', message: 'Esa guía no tiene una recolección agendada.' })
        const anterior = { ...(metaE.pickup ?? {}), cancelled_by: who.user.id, cancelled_at: new Date().toISOString(), cancel_reason: s(p.reason).slice(0, 80) || 'Cancelada por el remitente', solo_en_sistema: true }
        const { error: upErr } = await caller.from('shipments').update({ pickup_confirmation: null, provider_meta: { ...metaE, pickup: null, pickup_cancelada: anterior } }).eq('id', sh.id)
        if (upErr) return json(500, { error: 'no_guardada', message: 'No se pudo actualizar el sistema. Vuelve a intentar.' })
        return json(200, { cancelled: true, aviso: `Quitada en el sistema. Estafeta no permite cancelar por internet: llama a Estafeta y cancela la recolección ${vigenteE}.` })
      }
      if (vigenteE) return json(200, { idempotent: true, pickup: metaE.pickup ?? { confirmation: vigenteE } })
      const lc = estafetaConfig(Deno.env.get)
      if (!lc.ok) return json(501, { error: 'estafeta_not_configured', message: lc.motivo === 'invalida' ? `Estafeta mal configurada: ${lc.detalle}` : 'Estafeta aún no está conectada (faltan las llaves).' })
      const cfgE = lc.cfg
      const urlRec = urlRecoleccionEstafeta(Deno.env.get, cfgE.ambiente)
      if (!urlRec) return json(501, { error: 'estafeta_not_configured', message: 'Falta la dirección del servicio de recolección de Estafeta en producción (ESTAFETA_PICKUP_URL).' })
      const { hoy, ahoraMin } = ahoraLocalOrigen(Date.now())
      const pedida = p.pickup as RecoleccionSolicitada
      const motivo = errorRecoleccion(pedida, hoy, ahoraMin)
      if (motivo) return json(422, { error: 'recoleccion_invalida', message: motivo })
      const rec = limpiarRecoleccion(pedida)
      const pkg = sh.package as NeutralPackage | null
      if (!pkg || !(Number(pkg.weightKg) > 0)) return json(422, { error: 'sin_paquete', message: 'El envío no tiene guardadas las medidas del paquete; no se puede agendar la recolección desde aquí.' })
      const { shipper: shE } = await companyShipper(admin)
      const origenR = { empresa: s(shE.name), calle: s(shE.calle), numero: s(shE.numeroExt), interior: s(shE.numeroInt), colonia: s(shE.colonia), ciudad: s(shE.city), estado: s(shE.state), cp: s(shE.cp).replace(/\D/g, ''), referencias: s(shE.referencias), telefono: s(shE.phone), correo: s(shE.email) }
      const faltan = faltantesRecoleccionEstafeta(origenR)
      if (faltan.length) return json(422, { error: 'origen_incompleto', message: `Para pedir la recolección a Estafeta faltan datos de la empresa (Mi cuenta → datos de envío): ${faltan.join(', ')}.` })
      const pkE = { weightKg: Number(pkg.weightKg), lengthCm: Number(pkg.lengthCm), widthCm: Number(pkg.widthCm), heightCm: Number(pkg.heightCm), pieces: Number(pkg.pieces) || 1 }
      let data: unknown = {}
      try {
        const auth = await cabecerasEstafeta(cfgE, fetch)
        if (!auth.ok) return json(502, { error: 'proveedor', message: auth.mensaje })
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_RECOLECCION_ESTAFETA_MS)
        let r: Response
        try { r = await fetch(`${urlRec}${RUTA_RECOLECCION_ESTAFETA}`, { method: 'POST', headers: auth.headers, body: JSON.stringify(buildRecoleccionEstafeta(cfgE, s(q.quien.full_name) || 'Almacén Renovacell', origenR, rec, pkE, s(sh.tracking_number))), signal: ctl.signal }) } finally { clearTimeout(to) }
        data = await r.json().catch(() => ({}))
        if (!r.ok && !(data as { ErrorList?: unknown })?.ErrorList) { obs('schedule_pickup', 'provider_error', { code: r.status, mensaje: 'Estafeta respondió error al agendar la recolección' }); return json(502, { error: 'proveedor', message: `Estafeta no aceptó la solicitud (HTTP ${r.status}).` }) }
      } catch (_e) {
        obs('schedule_pickup', 'provider_error', { code: 'red', mensaje: 'sin respuesta de Estafeta al agendar la recolección' })
        return json(504, { error: 'resultado_desconocido', message: 'Estafeta no respondió. Puede que la recolección SÍ haya quedado agendada: confírmalo con Estafeta antes de volver a intentar.' })
      }
      const l = parseRecoleccionEstafeta(data)
      if (!l.ok) return json(422, { error: 'proveedor', message: l.mensaje })
      const pickup = { confirmation: l.numero, ...rec, ...(l.fecha && l.fecha !== rec.date ? { date: l.fecha, fecha_pedida: rec.date } : {}), requested_by: who.user.id, requested_at: new Date().toISOString() }
      const { error: upErr } = await caller.from('shipments').update({ pickup_confirmation: l.numero, provider_meta: { ...metaE, pickup } }).eq('id', sh.id)
      if (upErr) return json(500, { error: 'no_guardada', message: `Estafeta agendó la recolección (orden ${l.numero}) pero no se pudo guardar en el sistema. Anota ese número.`, pickup })
      return json(200, { pickup })
    }
    if ((s(sh.provider) || 'dhl') !== 'dhl') return json(422, { error: 'proveedor_sin_recoleccion', message: 'La recolección desde el sistema aún no está disponible para esta paquetería.' })
    const user = Deno.env.get('DHL_API_USERNAME'), pass = Deno.env.get('DHL_API_PASSWORD'), account = Deno.env.get('DHL_ACCOUNT_NUMBER')
    if (!user || !pass || !account) return json(501, { error: 'not_configured', message: 'DHL no habilitado.' })
    const base = dhlBaseUrl(Deno.env.get('DHL_API_ENV'))
    const H = { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(`${user}:${pass}`) }
    // deno-lint-ignore no-explicit-any
    const meta = ((sh.provider_meta ?? {}) as Record<string, any>)
    const vigente = s(sh.pickup_confirmation)

    if (action === 'schedule_pickup') {
      if (vigente) return json(200, { idempotent: true, pickup: meta.pickup ?? { confirmation: vigente } })
      const { hoy, ahoraMin } = ahoraLocalOrigen(Date.now())
      const pedida = p.pickup as RecoleccionSolicitada
      const motivo = errorRecoleccion(pedida, hoy, ahoraMin)
      if (motivo) return json(422, { error: 'recoleccion_invalida', message: motivo })
      const rec = limpiarRecoleccion(pedida)
      const pkg = sh.package as NeutralPackage | null
      if (!pkg || !(Number(pkg.weightKg) > 0)) return json(422, { error: 'sin_paquete', message: 'El envío no tiene guardadas las medidas del paquete; no se puede agendar la recolección desde aquí.' })
      const shipper = (sh.ship_from as NeutralShipper | null) ?? (await companyShipper(admin)).shipper
      let data: unknown = {}
      try {
        const r = await fetch(`${base}/pickups`, { method: 'POST', headers: H, body: JSON.stringify(buildPickupRequest(shipper, pkg, account, s(sh.service_code) || 'N', rec)) })
        data = await r.json().catch(() => ({}))
        if (!r.ok) { obs('schedule_pickup', 'provider_error', { code: r.status, mensaje: 'DHL respondió error al agendar la recolección' }); return json(502, { error: 'proveedor', message: dhlErrorMessage(r.status, data) }) }
      } catch (_e) {
        obs('schedule_pickup', 'unknown', { code: 'red', mensaje: 'sin respuesta de DHL al agendar la recolección' })
        return json(504, { error: 'resultado_desconocido', message: 'DHL no respondió. Puede que la recolección SÍ haya quedado agendada: confírmalo con DHL antes de volver a intentar.' })
      }
      const { confirmation } = parsePickup(data)
      if (!confirmation) { obs('schedule_pickup', 'unknown', { code: 'sin_confirmacion', mensaje: 'DHL 2xx sin número de confirmación' }); return json(502, { error: 'sin_confirmacion', message: 'DHL aceptó la solicitud pero no devolvió número de confirmación. Confírmalo con DHL.' }) }
      const pickup = { confirmation, ...rec, requested_by: who.user.id, requested_at: new Date().toISOString() }
      // Se escribe con la identidad de quien agenda (logística): es lo que admite el candado de envíos.
      const { error: upErr } = await caller.from('shipments').update({ pickup_confirmation: confirmation, provider_meta: { ...meta, pickup } }).eq('id', sh.id)
      if (upErr) { obs('schedule_pickup', 'internal_error', { code: 'guardar', mensaje: 'recolección agendada en DHL pero no guardada' }); return json(500, { error: 'no_guardada', message: `DHL agendó la recolección (confirmación ${confirmation}) pero no se pudo guardar en el sistema. Anota ese número.`, pickup }) }
      return json(200, { pickup })
    }

    // cancel_pickup
    if (!vigente) return json(404, { error: 'sin_recoleccion', message: 'Esa guía no tiene una recolección agendada.' })
    const motivoCancel = s(p.reason).slice(0, 80) || 'Cancelada por el remitente'
    const quienPide = (s(q.quien.full_name) || 'Renovacell').slice(0, 45)
    try {
      const r = await fetch(`${base}/pickups/${encodeURIComponent(vigente)}?requestorName=${encodeURIComponent(quienPide)}&reason=${encodeURIComponent(motivoCancel)}`, { method: 'DELETE', headers: H })
      if (!r.ok) { const d = await r.json().catch(() => ({})); obs('cancel_pickup', 'provider_error', { code: r.status, mensaje: 'DHL respondió error al cancelar la recolección' }); return json(502, { error: 'proveedor', message: dhlErrorMessage(r.status, d) }) }
    } catch (_e) {
      obs('cancel_pickup', 'unknown', { code: 'red', mensaje: 'sin respuesta de DHL al cancelar la recolección' })
      return json(504, { error: 'resultado_desconocido', message: 'DHL no respondió. Confirma con DHL si la recolección quedó cancelada.' })
    }
    const pickupAnterior = { ...(meta.pickup ?? {}), cancelled_by: who.user.id, cancelled_at: new Date().toISOString(), cancel_reason: motivoCancel }
    const { error: upErr } = await caller.from('shipments').update({ pickup_confirmation: null, provider_meta: { ...meta, pickup: null, pickup_cancelada: pickupAnterior } }).eq('id', sh.id)
    if (upErr) return json(500, { error: 'no_guardada', message: 'DHL canceló la recolección pero no se pudo actualizar el sistema. Vuelve a intentar.' })
    return json(200, { cancelled: true })
  }

  // ===================== EST-4 · ESTADO DE LA RECOLECCIÓN (Estafeta TrackingPickups) =====================
  // Solo lectura: ¿ya pasó Estafeta? Enviada → Enrutada (pendiente) → Recolectada / Excepción / Cancelada.
  if (action === 'pickup_status') {
    const orderId = s(p.order_id)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    const { data: sh } = await admin.from('shipments').select('provider, pickup_confirmation').eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
    const orden = s(sh?.pickup_confirmation)
    if (!orden) return json(404, { error: 'sin_recoleccion', message: 'Esa guía no tiene una recolección agendada.' })
    if (s(sh?.provider) !== 'estafeta') return json(422, { error: 'proveedor_sin_estado', message: 'El estado de la recolección solo se consulta para Estafeta.' })
    const lc = estafetaConfig(Deno.env.get)
    if (!lc.ok) return json(501, { error: 'estafeta_not_configured', message: 'Estafeta aún no está conectada (faltan las llaves).' })
    const urlEst = urlEstadoRecoleccionEstafeta(Deno.env.get, lc.cfg.ambiente)
    if (!urlEst) return json(501, { error: 'estafeta_not_configured', message: 'Falta la dirección del rastreo de recolecciones de Estafeta en producción (ESTAFETA_PICKUP_STATUS_URL).' })
    try {
      const auth = await cabecerasEstafeta(lc.cfg, fetch)
      if (!auth.ok) return json(502, { error: 'proveedor', message: auth.mensaje })
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_RECOLECCION_ESTAFETA_MS)
      let r: Response
      try { r = await fetch(`${urlEst}${RUTA_ESTADO_RECOLECCION_ESTAFETA}?isSearchByOrder=true`, { method: 'GET', headers: { ...auth.headers, apiKey: lc.cfg.apiKey, RequestPickupOrder: buildEstadoRecoleccionEstafeta(lc.cfg.customerNumber, orden) }, signal: ctl.signal }) } finally { clearTimeout(to) }
      const data = await r.json().catch(() => ({}))
      const l = parseEstadoRecoleccionEstafeta(data)
      if (!l.ok) return json(r.ok ? 422 : 502, { error: 'proveedor', message: l.mensaje })
      return json(200, { orden, ...l })
    } catch (_e) {
      return json(504, { error: 'sin_respuesta', message: 'Estafeta no respondió; intenta en un momento.' })
    }
  }

  // ===================== DIAGNÓSTICO TEMPORAL T1 (retirar tras la comprobación) =====================
  // Solo Dirección, solo sandbox: una lectura GET /t1-shipping/wallet/movements con la llave y el seller_id de los secretos
  // (nada viene del cliente). Devuelve un resumen mínimo; no registra ni devuelve el cuerpo del proveedor.
  if (action === 't1_diagnostico_wallet') {
    if (!tieneRol(q.quien, ['admin'])) return json(403, { error: 'solo_direccion' })
    const conf = t1Config(Deno.env.get)
    if (!conf.ok) return json(503, { error: 't1_config_invalida', message: conf.detalle })
    if (conf.cfg.ambiente !== 'test') return json(409, { error: 'solo_sandbox', message: 'El diagnóstico solo corre en ambiente de pruebas.' })
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15_000)
      let r: Response
      try { r = await fetch(urlT1(conf.cfg, RUTAS_T1.wallet), { method: 'GET', headers: cabecerasWalletT1(conf.cfg), signal: ctl.signal }) } finally { clearTimeout(t) }
      const data = await r.json().catch(() => ({}))
      const res = resumenWalletT1(r.status, data, conf.cfg.shopId)
      console.warn(`[t1] wallet · HTTP ${res.http} · success ${res.success} · seller_coincide ${res.seller_coincide} · ${res.errorType ?? ''} ${res.error ?? ''}`.trim())
      return json(200, res)
    } catch (e) {
      const razon = /abort/i.test(String((e as Error)?.name ?? '') + String((e as Error)?.message ?? '')) ? 'se agotó el tiempo de espera' : 'sin respuesta de la red'
      console.warn(`[t1] wallet · excepcion · ${razon}`)
      return json(502, { error: `No se pudo consultar a T1 (${razon}).` })
    }
  }

  // ===================== PROVIDER T1 ENVÍOS · API v2.0 (acciones neutras, `provider: 't1'`) =====================
  // Autenticación X-Api-Key + shop_id solo aquí; el host sale del AMBIENTE (T1_API_ENV), nunca del cliente. Mismo contrato que
  // DHL: cotizar → el cliente elige SERVICIO (serviceCode "PAQUETERIA|SERVICIO") → el servidor re-cotiza (precio y token
  // autoritativos) → guía con quote_token → etiqueta al bucket privado → finalize_shipment atómico (anti-doble-guía).
  if (action === 'rate' || action === 'create_shipment' || action === 'track') if (s(p.provider) === 't1') {
    const conf = t1Config(Deno.env.get)
    if (!conf.ok) {
      if (conf.motivo === 'sin_configurar') return json(501, { error: 'not_configured', message: `T1 no habilitado. ${conf.detalle}` })
      obs('t1', 'rejected', { code: conf.motivo, mensaje: conf.detalle })
      return json(503, { error: 't1_config_invalida', message: `T1 no puede operar: ${conf.detalle}` })
    }
    const cfg = conf.cfg
    const ambiente = cfg.ambiente
    // T1-LIVE-01 · producción: cotizar solo Dirección y solo con T1_LIVE_COTIZAR=on; GUÍAS live bloqueadas en el servidor
    // (antes de cualquier claim, escritura o llamada). Nada de esto aplica a DHL ni cambia el sandbox.
    if (ambiente === 'production') {
      if (action === 'create_shipment' && !cfg.guiasPermitidas) return json(403, { error: 'guias_live_bloqueadas', message: 'Las guías de T1 en producción están bloqueadas en el servidor. Solo se permite cotizar.' })
      if (!tieneRol(q.quien, ['admin'])) return json(403, { error: 'solo_direccion_live', message: 'En producción, T1 solo lo prueba Dirección por ahora.' })
      if (action === 'rate' && !cfg.cotizarPermitido) return json(409, { error: 'live_cotizacion_desactivada', message: 'La cotización T1 en producción está desactivada (T1_LIVE_COTIZAR).' })
    }
    // T1-LIVE-02 · rutas según el modo (el host productivo no lleva el prefijo /t1-shipping); una ruta no confirmada = 501, sin red.
    const rutaCotizar = rutaT1(cfg, 'cotizar'), rutaGuia = rutaT1(cfg, 'guia')
    if (!rutaCotizar || (action === 'create_shipment' && !rutaGuia)) return json(501, { error: 't1_ruta_no_confirmada', message: 'La ruta de T1 para esta operación en este modo aún no está confirmada por T1.' })
    // T1-LIVE-02 · cabeceras según el modo: api_key (X-Api-Key) o keycloak (Bearer con token en caché y vencimiento anticipado).
    // Se piden DESPUÉS de los bloqueos de producción (nunca se obtiene un token para una operación bloqueada). El token no va a logs.
    const auth = await cabecerasAutenticadasT1(cfg, fetch)
    if (!auth.ok) { obs('t1', 'rejected', { code: `auth_${auth.clase}` }); return json(auth.clase === 'proveedor' || auth.clase === 'sin_respuesta' ? 502 : 503, { error: 't1_autenticacion', clase: auth.clase, message: `T1 no puede operar: ${auth.mensaje}` }) }
    const H = auth.headers
    const conTimeout = async (url: string, init: RequestInit, ms: number) => {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms)
      try { return await fetch(url, { ...init, signal: ctl.signal }) } finally { clearTimeout(t) }
    }
    try {
      if (action === 'track') {
        // CONTRATO_T1.rastreo pendiente: sin red, respuesta vacía explícita (nunca se finge un estado).
        const tn = s(p.tracking)
        if (!tn) return json(400, { error: 'Falta tracking.' })
        return json(200, { ...emptyTrackingResult(tn), message: 'Rastreo de T1 no disponible todavía (contrato v2.0 pendiente).' })
      }
      const { shipper, missing: originMiss } = await companyShipper(admin)
      if (originMiss.length) return json(422, { error: 'shipping_origin_not_configured', message: 'Configura el origen de envíos en Configuración antes de operar paquetería.', missing: originMiss })
      const receiver = p.receiver as NeutralReceiver
      const pkg = p.pkg as NeutralPackage
      const miss = missingReceiverPkg(receiver, pkg)
      if (miss.length) return json(422, { error: 'missing_data', missing: miss })
      // valor_paquete (obligatorio en T1): valor de la mercancía del PEDIDO (renglones), nunca fijo ni inventado.
      const orderIdQ = s(p.order_id)
      if (!orderIdQ) return json(422, { error: 'missing_data', message: 'Para cotizar con T1 hace falta el pedido: T1 exige declarar el valor de la mercancía.', missing: ['pedido (valor de la mercancía)'] })
      const { data: renglones } = await admin.from('order_items').select('qty, unit_price').eq('order_id', orderIdQ)
      const valorPedido = valorMercancia((renglones ?? []) as Array<{ qty: unknown; unit_price: unknown }>)
      if (valorPedido == null) return json(422, { error: 'missing_data', message: 'El pedido no tiene renglones con precio: T1 exige declarar el valor de la mercancía y no se inventa.', missing: ['valor de la mercancía del pedido (renglones con precio)'] })
      const cuerpo = buildQuoteT1(shipper, receiver, pkg, valorPedido, cfg.shopId)   // comercio_id = shop_id (hipótesis contractual, ver t1.ts)
      const faltaQ = faltantesCotizacion(cuerpo)
      if (faltaQ.length) return json(422, { error: 'missing_data', missing: faltaQ })
      // Cotizar es idempotente: 429/5xx se reintenta con espera exponencial (máx. 3 intentos). Nada más se reintenta solo.
      const cotizar = async () => {
        let r: Response | null = null, data: unknown = {}
        for (let intento = 0; intento < 3; intento++) {
          if (intento) await new Promise((res) => setTimeout(res, esperaReintentoMs(intento - 1)))
          r = await conTimeout(urlT1(cfg, rutaCotizar as string), { method: 'POST', headers: H, body: JSON.stringify(cuerpo) }, TIMEOUT_MS.cotizar)
          data = await r.json().catch(() => ({}))
          if (r.status === 401 && cfg.keycloak) olvidarTokenT1(cfg.keycloak)   // token rechazado: el siguiente intento pedirá uno nuevo
          if (!reintentableCotizacion(r.status)) break
        }
        return { status: r!.status, ok: r!.ok, data, lectura: parseQuoteT1(data) }
      }
      if (action === 'rate') {
        const q = await cotizar()
        if (!q.ok) { const e = errorT1(q.status, q.data); console.warn(diagnosticoT1('cotizar', q.status, q.data)); obs('rate', 'provider_error', { code: q.status, mensaje: `T1 cotización: ${e.clase}` }); return json(502, { error: e.mensaje, clase: e.clase }) }
        if (!q.lectura.ok) {
          console.warn(diagnosticoT1(`cotizar/${q.lectura.motivo}`, q.status, q.data))
          obs('rate', 'provider_error', { code: q.lectura.motivo, mensaje: `T1 cotización ${q.lectura.motivo}: ${q.lectura.forma}` })
          return json(502, { error: q.lectura.motivo === 'sin_servicios' ? 'T1 no devolvió servicios para estos datos.' : q.lectura.motivo === 'respuesta_incompleta' ? 'T1 devolvió servicios incompletos (sin total o sin token); no se puede cotizar.' : 'T1 respondió en un formato no reconocido; se registró la forma para revisarlo.', clase: 'contrato', forma: q.lectura.forma })
        }
        // El token de cada servicio se queda en el servidor: el cliente solo ve y elige el servicio.
        return json(200, { rates: q.lectura.tarifas.map(({ token: _t, detalle, ...r }) => ({ ...r, provider: 't1', ambiente, recomendado: detalle.recommended === true, seguro: detalle.insurance, zona_extendida: detalle.extended_zone })), ambiente })
      }
      // create_shipment · la identidad del servicio la fija el cliente (serviceCode) y el precio que VIO (rate.amount): si al
      // re-cotizar cambia cualquiera de los dos, no se compra: se pide confirmar de nuevo (precio_cambio / service_not_available).
      const orderId = s(p.order_id)
      const orderRef = s(p.orderRef) || orderId
      const serviceCode = s(p.rate?.serviceCode) || s(p.serviceCode)
      const montoVisto = Number(p.rate?.amount)
      const idemKey = s(p.idempotencyKey) || (paquete ? `${orderId}:p${paquete}:${serviceCode}` : `${orderId}:${serviceCode}`)
      if (!orderId) return json(400, { error: 'Falta order_id.' })
      if (!serviceCode) return json(400, { error: 'Falta el servicio (elige una tarifa).' })
      if (!Number.isFinite(montoVisto) || montoVisto <= 0) return json(400, { error: 'Falta la tarifa confirmada (vuelve a cotizar).' })
      // Origen: la MISMA fuente que DHL (company_settings · Origen de envíos, nunca el fiscal), por CAMPOS (183): sin heurísticas.
      const origen = datosOrigenT1(shipper), destino = datosDestinoT1(receiver)
      const faltaG = faltantesGuia(origen, destino)
      if (faltaG.length) return json(422, { error: 'missing_data', message: `Faltan datos obligatorios para la guía de T1 (no se inventan). ${faltaG.some((f) => f.startsWith('origen')) ? PISTA_ORIGEN_T1 : ''}`.trim(), missing: faltaG })
      // 0) Guía existente → idempotente (0 llamadas a T1).
      const { data: existing } = await admin.from('shipments')
        .select('tracking_number, label_path, carrier, service_code, estimated_delivery_at, provider_cost, currency, provider, provider_meta')
        .eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
      if (existing?.tracking_number) return json(200, { idempotent: true, label: await labelPayload(admin, existing) })
      // 1) Intento activo/desconocido previo → NO recomprar.
      const { data: active } = await admin.from('shipping_attempts')
        .select('status').eq('order_id', orderId).eq('paquete', paquete).in('status', ['pending', 'succeeded', 'unknown_requires_reconciliation']).limit(1).maybeSingle()
      if (active?.status === 'unknown_requires_reconciliation') return json(409, { error: 'unknown_requires_reconciliation', message: 'Un intento anterior quedó en estado desconocido; requiere reconciliación antes de reintentar.' })
      if (active?.status === 'pending') return json(409, { error: 'in_progress', message: 'Ya hay una guía en proceso para este pedido.' })
      const { data: cancelacion } = await admin.from('order_cancel_requests').select('id').eq('order_id', orderId).eq('status', 'pendiente').limit(1).maybeSingle()
      if (cancelacion) return json(409, { error: 'cancelacion_solicitada', message: 'Este pedido tiene una cancelación por resolver. Dirección decide antes de generar la guía.' })
      // 2) CLAIM durable PRE-proveedor (índice único parcial): doble clic / carrera → 23505 → in_progress.
      const fingerprint = await sha256Hex(JSON.stringify({ shipper, receiver, pkg, serviceCode, provider: 't1', ambiente }))
      const msgRef = `${orderId}-${idemKey}`.slice(0, 36)
      const { data: claim, error: claimErr } = await admin.from('shipping_attempts')
        .insert({ order_id: orderId, paquete, provider: 't1', idempotency_key: idemKey, service_code: serviceCode, request_fingerprint: fingerprint, external_reference: msgRef, status: 'pending' })
        .select('id').single()
      if (claimErr || !claim) return rechazoClaim(claimErr)
      const attemptId = claim.id as string
      // 3) Re-cotización server-side (flujo explícito para un token fresco; el de la primera cotización puede haber vencido).
      //    El servicio debe ser EXACTAMENTE el elegido y el total de T1 el mismo que vio el operador; si no, nueva confirmación.
      let serverRate: TarifaT1 | undefined
      try {
        const q = await cotizar()
        if (!q.ok || !q.lectura.ok) { const msg = q.ok ? (q.lectura.ok ? '' : q.lectura.motivo === 'sin_servicios' ? 'T1 ya no ofrece servicios para estos datos.' : 'T1 respondió una cotización incompleta.') : errorT1(q.status, q.data).mensaje; console.warn(diagnosticoT1('re-cotizar', q.status, q.data)); obs('create_shipment', 'provider_error', { code: q.status, mensaje: 'T1 cotización previa a la guía' }); await failAttempt(admin, attemptId, msg); return json(502, { error: msg }) }
        serverRate = q.lectura.tarifas.find((x) => x.serviceCode === serviceCode)
      } catch (e) {
        obs('create_shipment', 'provider_error', { code: 'rate_exception', error: e })
        await failAttempt(admin, attemptId, `rate: ${(e as Error).message}`)
        return json(502, { error: 'No se pudo re-cotizar con T1 (sin respuesta de la red). Vuelve a cotizar.', clase: 'edge' })
      }
      if (!serverRate) { await failAttempt(admin, attemptId, 'service_not_available'); return json(422, { error: 'service_not_available', message: 'El servicio elegido ya no está disponible para estos datos. Vuelve a cotizar.' }) }
      if (Math.abs(serverRate.amount - montoVisto) > 0.005) {
        await failAttempt(admin, attemptId, `precio_cambio: ${montoVisto} → ${serverRate.amount}`)
        return json(409, { error: 'precio_cambio', message: `T1 cambió el total de ${serverRate.carrier} · ${serverRate.service}: de $${montoVisto.toFixed(2)} a $${serverRate.amount.toFixed(2)}. Vuelve a cotizar y confirma antes de generar la guía.`, anterior: montoVisto, nuevo: serverRate.amount, currency: serverRate.currency })
      }
      // 4) CREAR GUÍA (operación con costo). Excepción/timeout = DESCONOCIDO → reconciliación, SIN reintento.
      let shipResp: Response
      try {
        shipResp = await conTimeout(urlT1(cfg, rutaGuia as string), { method: 'POST', headers: H, body: JSON.stringify(buildGuideT1(serverRate.token, orderRef, cfg.shopId, origen, destino, shipper.name)) }, TIMEOUT_MS.guia)
      } catch (e) {
        obs('create_shipment', 'unknown', { code: 'create_timeout', error: e })
        await markUnknown(admin, attemptId, `create timeout/network: ${(e as Error).message}`)
        return json(409, { error: 'unknown_requires_reconciliation', message: 'No se pudo confirmar el resultado con T1; la guía pudo crearse. Requiere reconciliación (no se reintenta automáticamente).' })
      }
      const shipData = await shipResp.json().catch(() => ({}))
      // 4xx/5xx documentados (400 datos, 401 llave, 402 saldo, 409 token usado/vencido, 500): sin efecto comprobable → intento fallido, el operador decide.
      if (!shipResp.ok) { const e = errorT1(shipResp.status, shipData); console.warn(diagnosticoT1('guia', shipResp.status, shipData)); obs('create_shipment', 'provider_error', { code: shipResp.status, mensaje: `T1 rechazó la guía: ${e.clase}` }); await failAttempt(admin, attemptId, e.mensaje); return json(shipResp.status === 409 ? 409 : 502, { error: e.mensaje, clase: e.clase }) }
      const lg = parseGuideT1(shipData)
      if (!lg.ok) {
        if (lg.motivo === 'rechazada') { obs('create_shipment', 'provider_error', { code: 'rechazada', mensaje: 'T1 2xx con success=false' }); await failAttempt(admin, attemptId, lg.mensaje); return json(502, { error: `T1: ${lg.mensaje}` }) }
        // 2xx sin guía reconocible: no se puede descartar que exista → desconocido, sin reintento.
        obs('create_shipment', 'unknown', { code: lg.motivo, mensaje: `T1 2xx sin guía reconocible: ${lg.forma}` }); await markUnknown(admin, attemptId, `T1 2xx ${lg.motivo}`); return json(409, { error: 'unknown_requires_reconciliation', message: 'T1 respondió sin número de guía reconocible; requiere reconciliación (no se reintenta automáticamente).' })
      }
      const g = lg.guia
      const amount = g.cost ?? serverRate.amount
      const etaDays = Number(serverRate.etaDays ?? 2)
      const estimatedDeliveryAt = new Date(Date.now() + etaDays * 86_400_000).toISOString()
      await admin.from('shipping_attempts').update({ tracking_number: g.tracking, provider_cost: amount, currency: serverRate.currency, quote_ref: serviceCode, updated_at: new Date().toISOString() }).eq('id', attemptId)
      // 6) Etiqueta → Storage privado (best-effort; su fallo NO recompra ni invalida la guía).
      let labelPath: string | null = null
      if (g.labelBase64) {
        try {
          const bytes = Uint8Array.from(atob(g.labelBase64), (c) => c.charCodeAt(0))
          const path = `${orderId}/${g.tracking}.pdf`
          const { error: upErr } = await admin.storage.from(LABELS_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true })
          if (!upErr) labelPath = path
        } catch { /* etiqueta recuperable después; no bloquea ni recompra */ }
      }
      const carrier = g.carrier || serverRate.carrier
      // 7) FINALIZE ATÓMICO. provider_meta.ambiente distingue una guía sandbox de una productiva (sin migración).
      const shipmentRow = {
        order_id: orderId, paquete, carrier, tracking_number: g.tracking, status: 'in_transit',
        estimated_delivery_at: estimatedDeliveryAt, provider: 't1', service_code: serviceCode,
        label_path: labelPath, label_url: labelPath ? null : g.labelUrl, package: pkg, ship_from: shipper, ship_to: receiver,
        // Metadatos pequeños: NUNCA el PDF base64 (va al bucket). guide_link no es permanente: la etiqueta se sirve desde el bucket.
        provider_meta: { trackingNumber: g.tracking, labelFormat: 'PDF', ambiente, paqueteria: g.carrier, servicio: serverRate.service, service_id: serverRate.detalle.service_id, service_name: serverRate.detalle.service_name, order_number: g.orderNumber, guide_link: g.labelUrl, extended_zone: g.extendedZone, total_cotizado: serverRate.amount }, provider_cost: amount,
        currency: serverRate.currency, quote_ref: serviceCode,
      }
      const { error: finErr } = await admin.rpc('finalize_shipment', { p_attempt_id: attemptId, p_shipment: shipmentRow as unknown as never })
      if (finErr) { obs('create_shipment', 'unknown', { code: 'finalize_failed', error: finErr }); await markUnknown(admin, attemptId, `finalize: ${finErr.message}`); return json(409, { error: 'unknown_requires_reconciliation', message: 'La guía de T1 existe pero no se pudo registrar; requiere reconciliación (no se reintenta automáticamente).' }) }
      let labelUrl = g.labelUrl ?? ''
      if (labelPath) { const { data: sg } = await admin.storage.from(LABELS_BUCKET).createSignedUrl(labelPath, SIGNED_TTL); labelUrl = sg?.signedUrl ?? labelUrl }
      return json(200, { label: { provider: 't1', ambiente, carrier, service: serverRate.service, serviceCode, tracking: g.tracking, labelUrl, amount, currency: serverRate.currency, etaDays, estimatedDeliveryAt } })
    } catch (e) {
      // Excepción de NUESTRA Edge (red, timeout, lectura): se distingue de un 5xx del proveedor por la clase y el texto; sin traza interna.
      const razon = /abort/i.test(String((e as Error)?.name ?? '') + String((e as Error)?.message ?? '')) ? 'se agotó el tiempo de espera' : 'sin respuesta de la red'
      console.warn(`[t1] excepcion · ${describirT1(cfg)} · ${razon}`)
      obs('t1', 'provider_error', { code: 'exception', mensaje: describirT1(cfg) })
      return json(502, { error: `No se pudo hablar con T1 (${razon}). Intenta de nuevo en un momento.`, clase: 'edge' })
    }
  }

  // ===================== EST-1 · ESTAFETA (API EstafetaLabel v2.0, `provider: 'estafeta'`) =====================
  // Sin llaves → 501 y Almacén sigue registrando la guía a mano (como hoy). Estafeta no cotiza por esta API: los servicios son
  // los CONTRATADOS (ESTAFETA_SERVICIOS) y el costo es el del contrato. Guía: claim anti-doble-guía → POST /v1/wayBills →
  // PDF al bucket privado → finalize_shipment atómico. Rastreo y recolección: pendientes de contrato (se informa, sin red).
  if (action === 'estafeta_estado') {
    if (!esLogistica) return json(403, { error: 'solo_logistica' })
    const c = estafetaConfig(Deno.env.get)
    return json(200, c.ok ? { api: true, ambiente: c.cfg.ambiente, servicios: c.cfg.servicios } : { api: false, motivo: c.motivo })
  }
  if (s(p.provider) === 'estafeta' && ['rate', 'create_shipment', 'track'].includes(action)) {
    const conf = estafetaConfig(Deno.env.get)
    if (!conf.ok) {
      if (conf.motivo === 'sin_configurar') return json(501, { error: 'not_configured', message: 'Estafeta no está conectado por API; registra la guía a mano.' })
      obs('estafeta', 'rejected', { code: conf.motivo, mensaje: conf.detalle })
      return json(503, { error: 'estafeta_config_invalida', message: `Estafeta no puede operar: ${conf.detalle}` })
    }
    const cfg = conf.cfg, ambiente = cfg.ambiente
    if (action === 'track') {
      const tn = s(p.tracking)
      if (!tn) return json(400, { error: 'Falta tracking.' })
      return json(200, { ...emptyTrackingResult(tn), message: CONTRATO_ESTAFETA.rastreo ? '' : 'El rastreo automático de Estafeta aún no está conectado; consulta la guía en estafeta.com.' })
    }
    if (action === 'rate') {
      const sinPrecio = (aviso?: string) => json(200, { ambiente, ...(aviso ? { aviso } : {}), rates: cfg.servicios.map((sv) => ({ id: `estafeta-${sv.id}`, carrier: 'Estafeta', service: sv.nombre, serviceCode: sv.id, amount: 0, currency: 'MXN', etaDays: sv.dias ?? 0, provider: 'estafeta', ambiente, sinTarifa: true })) })
      // EST-3 · precio con el cotizador de Estafeta; si no se puede, los servicios contratados sin precio (nunca inventado).
      const urlCot = urlCotizadorEstafeta(Deno.env.get, ambiente)
      const { shipper: shQ } = await companyShipper(admin)
      const rq = p.receiver as NeutralReceiver, pq = p.pkg as NeutralPackage
      const cpO = s(shQ.cp).replace(/\D/g, ''), cpD = s(rq?.address?.cp).replace(/\D/g, '')
      const pkq = { weightKg: Number(pq?.weightKg), lengthCm: Number(pq?.lengthCm), widthCm: Number(pq?.widthCm), heightCm: Number(pq?.heightCm), pieces: Number(pq?.pieces) || 1 }
      if (!urlCot || !/^\d{5}$/.test(cpO) || !/^\d{5}$/.test(cpD) || faltantesPaquete(pkq).length) return sinPrecio(!urlCot ? undefined : 'Sin código postal o medidas válidas, Estafeta no puede cotizar.')
      try {
        const auth = await cabecerasEstafeta(cfg, fetch)
        if (!auth.ok) return sinPrecio(auth.mensaje)
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_COTIZAR_ESTAFETA_MS)
        let r: Response
        try { r = await fetch(`${urlCot}${RUTA_COTIZAR_ESTAFETA}`, { method: 'POST', headers: cabecerasCotizadorEstafeta(cfg, auth.headers, Deno.env.get), body: JSON.stringify(buildCotizacionEstafeta(cpO, cpD, pkq)), signal: ctl.signal }) } finally { clearTimeout(to) }
        const data = await r.json().catch(() => ({}))
        const l = r.ok ? parseCotizacionEstafeta(data) : { ok: false as const, mensaje: `Estafeta no respondió la cotización (HTTP ${r.status}).` }
        if (!l.ok) { obs('rate', 'provider_error', { code: r.status, mensaje: 'Estafeta cotización' }); return sinPrecio(l.mensaje) }
        const contratados = new Map(cfg.servicios.map((x) => [x.id, x]))
        const tarifas = l.tarifas.filter((t) => contratados.has(t.codigo))
        if (!tarifas.length) return sinPrecio('Estafeta cotizó servicios que no están en la lista de contratados (ESTAFETA_SERVICIOS).')
        return json(200, { ambiente, rates: tarifas.map((t) => ({ id: `estafeta-${t.codigo}`, carrier: 'Estafeta', service: contratados.get(t.codigo)?.nombre || t.servicio, serviceCode: t.codigo, amount: t.total, currency: 'MXN', etaDays: contratados.get(t.codigo)?.dias ?? 0, provider: 'estafeta', ambiente, sinIva: t.sinIva, ...(t.garantiza ? {} : { nota: `No garantiza el tiempo a este destino${t.maxGarantia ? ` (máximo: ${t.maxGarantia})` : ''}.` }) })) })
      } catch (_e) {
        obs('rate', 'provider_error', { code: 'red', mensaje: 'sin respuesta del cotizador de Estafeta' })
        return sinPrecio('El cotizador de Estafeta no respondió; puedes generar la guía igual.')
      }
    }
    // create_shipment
    const orderId = s(p.order_id)
    const orderRef = s(p.orderRef) || orderId
    const serviceCode = s(p.rate?.serviceCode) || s(p.serviceCode)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    const servicio = cfg.servicios.find((x) => x.id === serviceCode.toUpperCase())
    if (!servicio) return json(422, { error: 'service_not_available', message: 'Ese servicio de Estafeta no está contratado. Elige uno de la lista.' })
    const { shipper, missing: originMiss } = await companyShipper(admin)
    if (originMiss.length) return json(422, { error: 'shipping_origin_not_configured', message: 'Configura el origen de envíos en Configuración antes de operar paquetería.', missing: originMiss })
    const receiver = p.receiver as NeutralReceiver
    const pkg = p.pkg as NeutralPackage
    const miss = missingReceiverPkg(receiver, pkg)
    if (miss.length) return json(422, { error: 'missing_data', missing: miss })
    const pk = { weightKg: Number(pkg.weightKg), lengthCm: Number(pkg.lengthCm), widthCm: Number(pkg.widthCm), heightCm: Number(pkg.heightCm), pieces: Number(pkg.pieces) }
    const faltaPk = faltantesPaquete(pk)
    if (faltaPk.length) return json(422, { error: 'missing_data', message: 'El paquete no cumple los límites de Estafeta.', missing: faltaPk })
    const cDestino = partirCalle(receiver.address.line1)
    const origen: DireccionEstafeta = { contacto: { razonSocial: s(shipper.name), nombre: s(shipper.name), telefono: s(shipper.phone).replace(/\D/g, '').slice(-10), correo: s(shipper.email) }, calle: s(shipper.calle), numero: s(shipper.numeroExt), interior: s(shipper.numeroInt), colonia: s(shipper.colonia), municipio: s(shipper.city), estado: s(shipper.state), cp: s(shipper.cp).replace(/\D/g, ''), referencias: s(shipper.referencias) }
    const destino: DireccionEstafeta = { contacto: { razonSocial: s(receiver.name), nombre: s(receiver.name), telefono: s(receiver.address.phone).replace(/\D/g, '').slice(-10), correo: s(receiver.email) }, calle: cDestino.calle, numero: cDestino.numero, interior: '', colonia: s(receiver.address.colonia), municipio: s(receiver.address.city), estado: s(receiver.address.state), cp: s(receiver.address.cp).replace(/\D/g, ''), referencias: s(receiver.address.refs) }
    const faltaG = faltantesEstafeta(origen, destino)
    if (faltaG.length) return json(422, { error: 'missing_data', message: 'Faltan datos obligatorios para la guía de Estafeta (no se inventan).', missing: faltaG })
    // 0) Guía existente → idempotente (sin llamar a Estafeta).
    const { data: existing } = await admin.from('shipments')
      .select('tracking_number, label_path, carrier, service_code, estimated_delivery_at, provider_cost, currency, provider, provider_meta')
      .eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).neq('status', 'cancelado').limit(1).maybeSingle()
    if (existing?.tracking_number) return json(200, { idempotent: true, label: await labelPayload(admin, existing) })
    const { data: active } = await admin.from('shipping_attempts')
      .select('status').eq('order_id', orderId).eq('paquete', paquete).in('status', ['pending', 'unknown_requires_reconciliation']).limit(1).maybeSingle()
    if (active?.status === 'unknown_requires_reconciliation') return json(409, { error: 'unknown_requires_reconciliation', message: 'Un intento anterior quedó en estado desconocido; revisa en el portal de Estafeta si la guía existe y regístrala a mano.' })
    if (active?.status === 'pending') return json(409, { error: 'in_progress', message: 'Ya hay una guía en proceso para este pedido.' })
    const { data: cancelacion } = await admin.from('order_cancel_requests').select('id').eq('order_id', orderId).eq('status', 'pendiente').limit(1).maybeSingle()
    if (cancelacion) return json(409, { error: 'cancelacion_solicitada', message: 'Este pedido tiene una cancelación por resolver. Dirección decide antes de generar la guía.' })
    const idemKey = s(p.idempotencyKey) || (paquete ? `${orderId}:p${paquete}:est${servicio.id}` : `${orderId}:est${servicio.id}`)
    const fingerprint = await sha256Hex(JSON.stringify({ origen, destino, pk, servicio: servicio.id, provider: 'estafeta', ambiente }))
    const msgRef = s(orderRef).slice(0, 30)
    const { data: claim, error: claimErr } = await admin.from('shipping_attempts')
      .insert({ order_id: orderId, paquete, provider: 'estafeta', idempotency_key: idemKey, service_code: servicio.id, request_fingerprint: fingerprint, external_reference: msgRef, status: 'pending' })
      .select('id').single()
    if (claimErr || !claim) return rechazoClaim(claimErr)
    const attemptId = claim.id as string
    const auth = await cabecerasEstafeta(cfg, fetch)
    if (!auth.ok) { await failAttempt(admin, attemptId, auth.mensaje); obs('estafeta', 'rejected', { code: 'auth', mensaje: describirEstafeta(cfg) }); return json(502, { error: 'estafeta_autenticacion', message: auth.mensaje }) }
    const cuerpo = buildGuiaEstafeta(cfg, servicio.id, msgRef || orderId.slice(0, 30), origen, destino, pk)
    let r: Response
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_ESTAFETA_MS.guia)
      try { r = await fetch(`${cfg.base}${RUTA_GUIA_ESTAFETA}`, { method: 'POST', headers: auth.headers, body: JSON.stringify(cuerpo), signal: ctl.signal }) } finally { clearTimeout(to) }
    } catch (e) {
      obs('create_shipment', 'unknown', { code: 'estafeta_timeout', error: e })
      await markUnknown(admin, attemptId, `estafeta timeout/red: ${(e as Error).message}`)
      return json(409, { error: 'unknown_requires_reconciliation', message: 'No se pudo confirmar el resultado con Estafeta; la guía pudo crearse. Revisa en su portal antes de reintentar.' })
    }
    const data = await r.json().catch(() => ({}))
    if (r.status === 401) olvidarTokenEstafeta(cfg)
    if (!r.ok) { const msg = errorHttpEstafeta(r.status, data); obs('create_shipment', 'provider_error', { code: r.status, mensaje: 'Estafeta rechazó la guía' }); await failAttempt(admin, attemptId, msg); return json(502, { error: msg }) }
    const lg = parseGuiaEstafeta(data)
    if (!lg.ok) {
      if (lg.motivo === 'rechazada') { obs('create_shipment', 'provider_error', { code: lg.codigo, mensaje: 'Estafeta código de error' }); await failAttempt(admin, attemptId, lg.mensaje); return json(502, { error: lg.mensaje, codigo: lg.codigo }) }
      obs('create_shipment', 'unknown', { code: 'sin_guia', mensaje: lg.forma }); await markUnknown(admin, attemptId, 'Estafeta 2xx sin guía')
      return json(409, { error: 'unknown_requires_reconciliation', message: 'Estafeta respondió sin número de guía; revisa en su portal antes de reintentar.' })
    }
    const g = lg.guia
    await admin.from('shipping_attempts').update({ tracking_number: g.waybill, currency: 'MXN', quote_ref: servicio.id, updated_at: new Date().toISOString() }).eq('id', attemptId)
    let labelPath: string | null = null
    if (g.pdfBase64) {
      try {
        const bytes = Uint8Array.from(atob(g.pdfBase64), (c) => c.charCodeAt(0))
        const path = `${orderId}/${g.waybill}.pdf`
        const { error: upErr } = await admin.storage.from(LABELS_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true })
        if (!upErr) labelPath = path
      } catch { /* la guía existe; la etiqueta se puede bajar del portal */ }
    }
    const estimatedDeliveryAt = servicio.dias ? new Date(Date.now() + servicio.dias * 86_400_000).toISOString() : null
    const shipmentRow = {
      order_id: orderId, paquete, carrier: 'Estafeta', tracking_number: g.waybill, status: 'in_transit',
      estimated_delivery_at: estimatedDeliveryAt, provider: 'estafeta', service_code: servicio.id,
      label_path: labelPath, package: pkg, ship_from: shipper, ship_to: receiver,
      provider_meta: { trackingNumber: g.waybill, codigo_rastreo: g.tracking, labelFormat: 'PDF', ambiente, servicio: servicio.nombre, tracking_url: urlRastreoPublicoEstafeta(g.waybill) },
      provider_cost: Number(p.rate?.amount) > 0 ? Math.round(Number(p.rate.amount) * 100) / 100 : null, currency: 'MXN', quote_ref: servicio.id,   // EST-3 · el total cotizado (con IVA) que vio Almacén
    }
    const { error: finErr } = await admin.rpc('finalize_shipment', { p_attempt_id: attemptId, p_shipment: shipmentRow as unknown as never })
    if (finErr) { obs('create_shipment', 'unknown', { code: 'finalize_failed', error: finErr }); await markUnknown(admin, attemptId, `finalize: ${finErr.message}`); return json(409, { error: 'unknown_requires_reconciliation', message: `La guía ${g.waybill} de Estafeta existe pero no se pudo registrar; regístrala a mano con ese número.` }) }
    let labelUrl = ''
    if (labelPath) { const { data: sg } = await admin.storage.from(LABELS_BUCKET).createSignedUrl(labelPath, SIGNED_TTL); labelUrl = sg?.signedUrl ?? '' }
    return json(200, { label: { provider: 'estafeta', ambiente, carrier: 'Estafeta', service: servicio.nombre, serviceCode: servicio.id, tracking: g.waybill, labelUrl, amount: Number(p.rate?.amount) > 0 ? Number(p.rate.amount) : 0, currency: 'MXN', etaDays: servicio.dias ?? 0, estimatedDeliveryAt: estimatedDeliveryAt ?? '' } })
  }

  // ===================== DHL D1 · RECONCILIACIÓN DE UN INTENTO DESCONOCIDO (solo Dirección) =====================
  // `consultar`: el servidor busca en DHL por la referencia CU del intento (y por número si Dirección trae uno del portal) y
  // devuelve los hechos sin decidir nada. `resolver`: repite la consulta y llama al comando `reconciliar_guia` con la identidad
  // de Dirección (sin_guia bajo riesgo declarado, o guia_confirmada si coincide con el snapshot). Si queda guía confirmada,
  // intenta recuperar la etiqueta (get-image) como best-effort.
  if (action === 'reconciliar_guia') {
    if (!tieneRol(q.quien, ['admin'])) return json(403, { error: 'solo_direccion', message: 'Solo Dirección reconcilia un intento de guía en estado desconocido.' })
    const orderId = s(p.order_id), sub = s(p.sub)
    if (!orderId) return json(400, { error: 'Falta order_id.' })
    if (sub !== 'consultar' && sub !== 'resolver') return json(400, { error: 'sub inválido (consultar | resolver).' })
    const user = Deno.env.get('DHL_API_USERNAME'), pass = Deno.env.get('DHL_API_PASSWORD'), account = Deno.env.get('DHL_ACCOUNT_NUMBER')
    if (!user || !pass || !account) return json(501, { error: 'not_configured', message: 'DHL no habilitado.' })
    const base = dhlBaseUrl(Deno.env.get('DHL_API_ENV'))
    const authz = 'Basic ' + btoa(`${user}:${pass}`)
    const { data: at, error: atErr } = await admin.from('shipping_attempts')
      .select('id, order_id, provider, status, external_reference, created_at, updated_at, service_code, request, provider_cost, currency')
      .eq('order_id', orderId).eq('status', 'unknown_requires_reconciliation').limit(1).maybeSingle()
    if (atErr) return json(500, { error: 'No se pudo leer el intento.' })
    if (!at) return json(404, { error: 'sin_intento_desconocido', message: 'Este pedido no tiene un intento de guía en estado desconocido.' })
    if ((s(at.provider) || 'dhl') !== 'dhl') return json(422, { error: 'proveedor_no_soportado', message: 'La reconciliación desde el sistema solo existe para DHL.' })
    const referencia = referenciaIntento(s(at.external_reference) || String(at.id))
    const trackingPortal = s(p.tracking) || undefined
    if (trackingPortal && !/^\d{10}$/.test(trackingPortal)) return json(422, { error: 'tracking_invalido', message: 'Una guía de DHL Express tiene 10 dígitos.' })
    const creadoEnMs = Date.parse(String(at.created_at))
    const consulta = await consultarDHL({ base, authz, account, referencia, creadoEnMs, tracking: trackingPortal, fetchImpl: fetch })
    if (consulta.por_referencia.resultado === 'error') obs('reconciliar_guia', 'provider_error', { code: consulta.por_referencia.http ?? 'red', mensaje: 'DHL no respondió la búsqueda por referencia' })
    const resumen = {
      intento: { id: at.id, creado: at.created_at, actualizado: at.updated_at, horas: Math.round(horasDesde(String(at.updated_at ?? at.created_at)) * 10) / 10, referencia, servicio: at.service_code, con_snapshot: !!at.request, costo: at.provider_cost, moneda: at.currency },
      consulta, guias_distintas: guiasDistintas(consulta),
      reglas: { minutos_minimos_sin_guia: MINUTOS_MINIMOS_SIN_GUIA, minutos_vigencia_consulta: MINUTOS_VIGENCIA_CONSULTA, advertencia: 'Un 404 de DHL no prueba que la guía no exista.' },
    }
    if (sub === 'consultar') return json(200, resumen)
    // resolver · la evidencia es la consulta del servidor; el cliente solo aporta la decisión, el motivo y sus confirmaciones.
    const resolucion = s(p.resolucion), motivo = s(p.motivo), opId = s(p.op_id)
    if (!opId) return json(400, { error: 'Falta op_id.' })
    const consultaRpc = { ...consulta, portal_revisado: p.portal_revisado === true, acepta_duplicado_tardio: p.acepta_duplicado_tardio === true }
    const { data: res, error: rpcErr } = await caller.rpc('reconciliar_guia', { p_op_id: opId, p_attempt: at.id, p_resolucion: resolucion, p_consulta: consultaRpc as unknown as never, p_motivo: motivo, p_tracking: trackingPortal ?? null } as never)
    if (rpcErr) {
      const code = /^([A-Z_]{4,})\b/.exec(rpcErr.message ?? '')?.[1]
      return json(code ? 409 : 500, { error: code ?? 'reconciliacion_fallida', message: rpcErr.message, ...resumen })
    }
    // deno-lint-ignore no-explicit-any
    const resultado = (res ?? {}) as Record<string, any>
    let etiqueta: 'no_aplica' | 'guardada' | 'no_disponible' = 'no_aplica'
    if (resultado.resolucion === 'guia_confirmada' && resultado.tracking && resultado.shipment_id) {
      try {
        const r = await fetchConTimeout(fetch, urlGetImage(base, String(resultado.tracking), account, creadoEnMs), { headers: { Authorization: authz } }, TIMEOUT_CONSULTA_MS)
        const d = await r.json().catch(() => ({}))
        const b64 = r.ok ? parseGetImage(d) : null
        if (b64) {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
          const path = `${orderId}/${resultado.tracking}.pdf`
          const { error: upErr } = await admin.storage.from(LABELS_BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true })
          // Se escribe con la identidad de Dirección (es lo que admite el candado de envíos).
          if (!upErr) { const { error: lbErr } = await caller.from('shipments').update({ label_path: path }).eq('id', String(resultado.shipment_id)); etiqueta = lbErr ? 'no_disponible' : 'guardada' }
          else etiqueta = 'no_disponible'
        } else {
          etiqueta = 'no_disponible'
          obs('reconciliar_guia', 'provider_error', { code: r.status, mensaje: 'DHL no devolvió la etiqueta al reconciliar (get-image)' })
        }
      } catch { etiqueta = 'no_disponible' }
    }
    return json(200, { resultado, etiqueta, ...resumen })
  }

  // ===================== PROVIDER DHL (acciones neutras) =====================
  if (action === 'rate' || action === 'create_shipment' || action === 'track') {
    const user = Deno.env.get('DHL_API_USERNAME')
    const pass = Deno.env.get('DHL_API_PASSWORD')
    const account = Deno.env.get('DHL_ACCOUNT_NUMBER')
    if (!user || !pass || !account) return json(501, { error: 'not_configured', message: 'DHL no habilitado. Carga DHL_API_USERNAME/PASSWORD/ACCOUNT_NUMBER.' })
    const base = dhlBaseUrl(Deno.env.get('DHL_API_ENV'))
    const authz = 'Basic ' + btoa(`${user}:${pass}`)
    const H = { 'Content-Type': 'application/json', Authorization: authz }

    try {
      if (action === 'track') {
        const tn = s(p.tracking)
        if (!tn) return json(400, { error: 'Falta tracking.' })
        const r = await fetch(`${base}/shipments/${encodeURIComponent(tn)}/tracking`, { headers: { Authorization: authz } })
        const data = await r.json().catch(() => ({}))
        if (!r.ok) {
          // Guía válida sin eventos todavía (404 / "No data found") → éxito de dominio,
          // no error. Auth (401/403), request inválido (400) y otros 5xx SIGUEN siendo error.
          if (isTrackingNoData(r.status, data)) return json(200, emptyTrackingResult(tn))
          obs('track', 'provider_error', { code: r.status, mensaje: 'DHL respondió error en rastreo' })
          return json(502, { error: dhlErrorMessage(r.status, data) })
        }
        return json(200, { tracking: tn, ...parseTracking(data) })
      }

      // ORIGEN server-side (autoridad + gate go-live). NUNCA se confía el shipper del cliente.
      const { shipper, missing: originMiss } = await companyShipper(admin)
      if (originMiss.length) return json(422, { error: 'shipping_origin_not_configured', message: 'Configura el origen de envíos en Configuración antes de operar paquetería.', missing: originMiss })

      let receiver = p.receiver as NeutralReceiver
      const pkg = p.pkg as NeutralPackage
      const miss = missingReceiverPkg(receiver, pkg)
      if (miss.length) return json(422, { error: 'missing_data', missing: miss })

      let sucursal: SucursalDhl | null = null   // OCURRE DHL · se confirma más abajo, antes de reservar el intento

      if (action === 'rate') {
        const r = await fetchConTimeout(fetch, `${base}/rates`, { method: 'POST', headers: H, body: JSON.stringify(buildRateRequest(shipper, receiver, pkg, account)) }, TIMEOUT_COTIZACION_MS)
        const data = await r.json().catch(() => ({}))
        if (!r.ok) { obs('rate', 'provider_error', { code: r.status, mensaje: 'DHL respondió error en cotización' }); return json(502, { error: dhlErrorMessage(r.status, data) }) }
        const rates = sinServiciosExcluidos(parseRates(data))   // PAQ-SIMPLE · sin ECONOMY SELECT
        if (!rates.length) { obs('rate', 'provider_error', { code: 'sin_tarifas', mensaje: 'DHL no devolvió tarifas' }); return json(502, { error: 'DHL no devolvió tarifas para estos datos.' }) }
        return json(200, { rates })
      }

      // ================= create_shipment (P0: anti-doble-guía + precio autoritativo) =================
      const orderId = s(p.order_id)
      const orderRef = s(p.orderRef) || orderId
      const productCode = s(p.rate?.serviceCode) || s(p.serviceCode) // el cliente SOLO elige servicio
      const idemKey = s(p.idempotencyKey) || (paquete ? `${orderId}:p${paquete}:${productCode}` : `${orderId}:${productCode}`)
      if (!orderId) return json(400, { error: 'Falta order_id.' })
      if (!productCode) return json(400, { error: 'Falta el código de servicio (elige una tarifa).' })
      if (!servicioDhlPermitido(productCode)) return json(422, errorServicioExcluido(productCode))   // PAQ-SIMPLE · Almacén elige el servicio (sin motivo), nunca ECONOMY SELECT

      // 0) Guía existente → idempotente (0 llamadas a DHL).
      const { data: existing } = await admin.from('shipments')
        .select('tracking_number, label_path, carrier, service_code, estimated_delivery_at, provider_cost, currency')
        .eq('order_id', orderId).eq('paquete', paquete).not('tracking_number', 'is', null).limit(1).maybeSingle()
      if (existing?.tracking_number) return json(200, { idempotent: true, label: await labelPayload(admin, existing) })

      // 1) Intento activo/desconocido previo → NO recomprar.
      const { data: active } = await admin.from('shipping_attempts')
        .select('status').eq('order_id', orderId).eq('paquete', paquete).in('status', ['pending', 'succeeded', 'unknown_requires_reconciliation']).limit(1).maybeSingle()
      if (active?.status === 'unknown_requires_reconciliation')
        return json(409, { error: 'unknown_requires_reconciliation', message: 'Un intento anterior quedó en estado desconocido; requiere reconciliación antes de reintentar.' })
      if (active?.status === 'pending')
        return json(409, { error: 'in_progress', message: 'Ya hay una guía en proceso para este pedido.' })

      // 1b) Cancelación solicitada → Dirección decide antes de enviar (la base también lo bloquea al crear el intento).
      const { data: cancelacion } = await admin.from('order_cancel_requests').select('id').eq('order_id', orderId).eq('status', 'pendiente').limit(1).maybeSingle()
      if (cancelacion) return json(409, { error: 'cancelacion_solicitada', message: 'Este pedido tiene una cancelación por resolver. Dirección decide antes de generar la guía.' })

      // 1c) DHL D1 · Si a este pedido ya se le resolvió un intento como `sin_guia`, ANTES de comprar se busca en DHL por la
      //     referencia de ese intento: si la guía apareció tarde no se recompra; si DHL no responde o es ambiguo, no se crea
      //     (fail-closed). Un 404 sin resultados es lo único que deja seguir.
      const { data: cerrados } = await admin.from('shipping_attempts')
        .select('id, external_reference, created_at')
        .eq('order_id', orderId).eq('paquete', paquete).eq('status', 'failed_safe_to_retry').eq('reconciliacion->>resolucion', 'sin_guia')
        .order('reconciled_at', { ascending: false }).limit(3)
      for (const c of (cerrados ?? []) as Array<{ id: string; external_reference: string | null; created_at: string }>) {
        const previa = await consultarDHL({ base, authz, account, referencia: referenciaIntento(s(c.external_reference) || c.id), creadoEnMs: Date.parse(c.created_at), fetchImpl: fetch })
        const decision = decisionPrevia(previa)
        if (decision === 'guia_hallada') {
          obs('create_shipment', 'rejected', { code: 'guia_hallada_tarde', mensaje: 'DHL devolvió una guía para un intento cerrado como sin guía' })
          return json(409, { error: 'guia_hallada_tarde', message: 'DHL ya tiene una guía para un intento de este pedido que se había cerrado como "sin guía". No se genera otra: Dirección debe revisarla en el portal y, si procede, reconciliarla.', guias: guiasDistintas(previa) })
        }
        if (decision === 'fallo') {
          obs('create_shipment', 'provider_error', { code: previa.por_referencia.http ?? 'red', mensaje: 'DHL no respondió la consulta previa a la guía' })
          return json(503, { error: 'consulta_previa_fallida', message: 'No se pudo comprobar con DHL si existe una guía anterior para este pedido. No se genera una nueva hasta poder comprobarlo.' })
        }
      }

      // OCURRE DHL (28 dic 2026) · si el destino es Ocurre (o viene una sucursal elegida), la guía SOLO se compra a una
      // sucursal que DHL confirme en este momento: existe, está activa y entrega paquetes. La dirección de la guía es la
      // de DHL (no la que se tecleó) y las referencias llevan «OCURRE DHL [ID]». Sin sucursal confirmada no hay guía.
      {
        const oc = detectarOcurre(receiver?.address)
        const idSuc = (s(p.sucursal_dhl) || oc.sucursalId || '').toUpperCase()
        if (idSuc || (oc.es && oc.paqueteria !== 'estafeta')) {
          if (!ID_SUCURSAL_DHL.test(idSuc)) return json(422, { error: 'ocurre_sin_sucursal', message: 'Es Ocurre DHL y no trae la sucursal real de DHL. Elige la sucursal de la lista antes de hacer la guía.' })
          const c = await confirmarSucursalDhl(fetch, base, authz, idSuc)
          if (!c.ok) {
            obs('create_shipment', 'rejected', { code: `sucursal_${c.motivo}`, mensaje: 'DHL no confirmó la sucursal del Ocurre' })
            return json(c.motivo === 'fallo' ? 503 : 422, { error: c.motivo === 'fallo' ? 'sucursal_sin_respuesta' : 'sucursal_no_confirmada',
              message: c.motivo === 'fallo' ? 'DHL no respondió al confirmar la sucursal del Ocurre. No se hizo la guía; intenta de nuevo en un momento.' : `DHL no confirma la sucursal ${idSuc} (no existe, no está activa o no entrega paquetes). Elige otra sucursal.` })
          }
          sucursal = c.sucursal
          receiver = { ...receiver, address: conSucursal(receiver.address, c.sucursal) }
        }
      }

      // 2) CLAIM durable PRE-proveedor con exclusión real (índice único parcial). Carrera → 23505.
      //    DHL D1 · el id del intento se fija aquí para que viaje a DHL como Message-Reference (único por petición) y, sin
      //    guiones, como referencia CU de la guía; el snapshot `request` es lo que permite reconciliar sin inventar datos.
      const fingerprint = await sha256Hex(JSON.stringify({ shipper, receiver, pkg, productCode }))
      const attemptId = crypto.randomUUID()
      const msgRef = attemptId
      const referencia = referenciaIntento(attemptId)
      const { data: claim, error: claimErr } = await admin.from('shipping_attempts')
        .insert({ id: attemptId, order_id: orderId, paquete, provider: 'dhl', idempotency_key: idemKey, service_code: productCode, request_fingerprint: fingerprint, external_reference: msgRef, status: 'pending', request: { shipper, receiver, pkg, productCode, orderRef } })
        .select('id').single()
      if (claimErr || !claim) return rechazoClaim(claimErr)

      // 3) RE-COTIZACIÓN server-side = AUTORIDAD del precio/servicio/ETA (liga el precio al paquete real;
      //    ignora cualquier amount/etaDays del cliente). Falla aquí = solo cotización → safe retry.
      let serverRate: { id: string; service: string; serviceCode?: string; amount: number; currency: string; etaDays: number } | undefined
      try {
        const rq = await fetchConTimeout(fetch, `${base}/rates`, { method: 'POST', headers: H, body: JSON.stringify(buildRateRequest(shipper, receiver, pkg, account)) }, TIMEOUT_COTIZACION_MS)
        const rd = await rq.json().catch(() => ({}))
        if (!rq.ok) { obs('create_shipment', 'provider_error', { code: rq.status, mensaje: 'DHL respondió error en cotización previa a la guía' }); await failAttempt(admin, attemptId, dhlErrorMessage(rq.status, rd)); return json(502, { error: dhlErrorMessage(rq.status, rd) }) }
        serverRate = sinServiciosExcluidos(parseRates(rd)).find((x) => String(x.serviceCode) === productCode)
      } catch (e) {
        obs('create_shipment', 'provider_error', { code: 'rate_exception', error: e })
        await failAttempt(admin, attemptId, `rate: ${(e as Error).message}`)
        return json(502, { error: `Error con DHL (cotización): ${(e as Error).message}` })
      }
      if (!serverRate) { await failAttempt(admin, attemptId, 'service_not_available'); return json(422, { error: 'service_not_available', message: 'El servicio elegido ya no está disponible para estos datos. Vuelve a cotizar.' }) }

      // 4) CREAR GUÍA. Excepción o timeout durante el POST = resultado DESCONOCIDO (no se prueba que DHL no la
      //    creó) → unknown_requires_reconciliation, SIN retry automático (preferible bloquear a duplicar).
      let shipResp: Response
      try {
        shipResp = await fetchConTimeout(fetch, `${base}/shipments`, { method: 'POST', headers: { ...H, 'Message-Reference': msgRef, 'Message-Reference-Date': new Date().toUTCString() }, body: JSON.stringify(buildShipmentRequest(shipper, receiver, pkg, account, productCode, orderRef, referencia, { sucursalId: sucursal?.id, retenerEnSucursal: Deno.env.get('DHL_OCURRE_EN_GUIA') === '1' })) }, TIMEOUT_GUIA_MS)
      } catch (e) {
        obs('create_shipment', 'unknown', { code: 'create_timeout', error: e })
        await markUnknown(admin, attemptId, `create timeout/network: ${(e as Error).message}`)
        return json(409, { error: 'unknown_requires_reconciliation', message: 'No se pudo confirmar el resultado con DHL; la guía pudo crearse. Requiere reconciliación (no se reintenta automáticamente).' })
      }
      const shipData = await shipResp.json().catch(() => ({}))
      // Un 5xx/408/429 de DHL (o de su gateway) en la CREACIÓN no prueba que la guía no exista: se trata como
      // desconocido (reconciliación) en vez de "reintentar seguro", que podía comprar una segunda guía.
      if (shipResp.status >= 500 || shipResp.status === 408 || shipResp.status === 429) {
        obs('create_shipment', 'unknown', { code: shipResp.status, mensaje: 'DHL respondió error de servidor al crear la guía' })
        await markUnknown(admin, attemptId, `create ${shipResp.status}: ${dhlErrorMessage(shipResp.status, shipData)}`)
        return json(409, { error: 'unknown_requires_reconciliation', message: 'DHL respondió con error de su lado; la guía pudo crearse. Requiere reconciliación (no se reintenta automáticamente).' })
      }
      if (!shipResp.ok) { obs('create_shipment', 'provider_error', { code: shipResp.status, mensaje: 'DHL rechazó la creación de la guía' }); await failAttempt(admin, attemptId, dhlErrorMessage(shipResp.status, shipData)); return json(502, { error: dhlErrorMessage(shipResp.status, shipData) }) }
      const { tracking, labelBase64, labelFormat } = parseShipment(shipData)
      if (!tracking) { obs('create_shipment', 'unknown', { code: 'sin_tracking', mensaje: 'DHL 2xx sin tracking' }); await markUnknown(admin, attemptId, 'DHL 2xx sin tracking'); return json(409, { error: 'unknown_requires_reconciliation', message: 'DHL respondió sin número de guía; requiere reconciliación.' }) }

      // 5) Evidencia inmediata (tracking + costo del SERVIDOR) en el intento, antes de finalizar.
      const etaDays = Number(serverRate.etaDays ?? 2)
      const estimatedDeliveryAt = fechaEntregaDhl((serverRate as { entregaAt?: string }).entregaAt, etaDays)   // la fecha exacta de DHL
      const quoteRef = String(serverRate.id ?? productCode)
      await admin.from('shipping_attempts').update({ tracking_number: tracking, provider_cost: serverRate.amount, currency: serverRate.currency, quote_ref: quoteRef, updated_at: new Date().toISOString() }).eq('id', attemptId)

      // 6) Etiqueta → Storage privado (best-effort; su fallo NO recompra ni invalida la guía).
      let labelPath: string | null = null
      if (labelBase64) {
        try {
          const bytes = Uint8Array.from(atob(labelBase64), (c) => c.charCodeAt(0))
          const path = `${orderId}/${tracking}.${labelFormat.toLowerCase() === 'zpl' ? 'zpl' : 'pdf'}`
          const { error: upErr } = await admin.storage.from(LABELS_BUCKET).upload(path, bytes, { contentType: labelFormat.toLowerCase() === 'zpl' ? 'application/octet-stream' : 'application/pdf', upsert: true })
          if (!upErr) labelPath = path
        } catch { /* etiqueta recuperable después; no bloquea ni recompra */ }
      }

      // 7) FINALIZE ATÓMICO: shipment + cierre del intento en una transacción. Falla = la guía EXISTE
      //    (tracking ya guardado) → reconciliación, nunca recompra.
      const shipmentRow = {
        order_id: orderId, paquete, carrier: 'DHL', tracking_number: tracking, status: 'in_transit',
        estimated_delivery_at: estimatedDeliveryAt, provider: 'dhl', service_code: productCode,
        label_path: labelPath, package: pkg, ship_from: shipper, ship_to: receiver,
        provider_meta: { trackingNumber: tracking, labelFormat, ambiente: dhlAmbiente(Deno.env.get('DHL_API_ENV')), ...(sucursal ? { ocurre_dhl: sucursal } : {}) }, provider_cost: serverRate.amount,
        currency: serverRate.currency, quote_ref: quoteRef,
      }
      const { error: finErr } = await admin.rpc('finalize_shipment', { p_attempt_id: attemptId, p_shipment: shipmentRow as unknown as never })
      if (finErr) { obs('create_shipment', 'unknown', { code: 'finalize_failed', error: finErr }); await markUnknown(admin, attemptId, `finalize: ${finErr.message}`); return json(409, { error: 'unknown_requires_reconciliation', message: 'La guía se creó en DHL pero falló el guardado local; requiere reconciliación (no se reintenta automáticamente).' }) }

      let labelUrl = ''
      if (labelPath) { const { data: sg } = await admin.storage.from(LABELS_BUCKET).createSignedUrl(labelPath, SIGNED_TTL); labelUrl = sg?.signedUrl ?? '' }
      return json(200, { label: { provider: 'dhl', carrier: 'DHL', service: serverRate.service ?? 'DHL Express', serviceCode: productCode, tracking, labelUrl, amount: serverRate.amount, currency: serverRate.currency, etaDays, estimatedDeliveryAt, ambiente: dhlAmbiente(Deno.env.get('DHL_API_ENV')) } })
    } catch (e) {
      obs('dhl', 'provider_error', { code: 'exception', error: e })
      return json(502, { error: `Error con DHL: ${(e as Error).message}` })
    }
  }

  // OCURRE DHL (28 dic 2026, Alberto) · las sucursales REALES de DHL cerca de un C.P. (o una por su ID), para que la venta
  // elija de la lista en vez de escribir la dirección a mano. Lo puede pedir cualquiera con sesión (Ventas la usa al levantar
  // el pedido): son datos públicos de DHL y no se compra nada. Misma cuenta de MyDHL que las guías.
  if (action === 'dhl_sucursales') {
    const user = Deno.env.get('DHL_API_USERNAME')
    const pass = Deno.env.get('DHL_API_PASSWORD')
    if (!user || !pass) return json(501, { error: 'not_configured', message: 'DHL no habilitado. Carga DHL_API_USERNAME/PASSWORD.' })
    const url = urlSucursales(dhlBaseUrl(Deno.env.get('DHL_API_ENV')), { cp: s(p.cp), city: s(p.city), state: s(p.state), id: s(p.id) })
    if (!url) return json(400, { error: 'faltan_datos', message: 'Pon el C.P. o la ciudad para buscar sucursales DHL.' })
    try {
      const r = await fetchConTimeout(fetch, url, { headers: { Authorization: 'Basic ' + btoa(`${user}:${pass}`) } }, TIMEOUT_SUCURSALES_MS)
      const data = await r.json().catch(() => ({}))
      // Diagnóstico (datos públicos de DHL): qué respondió y por qué se descartó cada sucursal, para ver de un vistazo si
      // es la cuenta (sin el servicio) o la forma de los datos de DHL México.
      const crudos = Array.isArray(data?.servicePoints) ? data.servicePoints : []
      // deno-lint-ignore no-explicit-any
      const diagnostico = { dhl_http: r.status, dhl_detalle: r.ok ? null : dhlErrorMessage(r.status, data), crudos: crudos.length, muestra: crudos.slice(0, 3).map((x: any) => ({ facilityId: x?.facilityId ?? null, svpStatus: x?.svpStatus ?? null, shipmentCollection: x?.servicePointCapabilities?.shipmentCollection ?? null, zipCode: x?.address?.zipCode ?? null, line1: x?.address?.addressLine1 ?? null, tipo: x?.servicePointType ?? null })) }
      if (r.status === 404) return json(200, { sucursales: [], diagnostico })
      if (!r.ok) { obs('dhl_sucursales', 'provider_error', { code: r.status, mensaje: 'DHL respondió error al buscar sucursales' }); return json(502, { error: dhlErrorMessage(r.status, data), diagnostico }) }
      return json(200, { sucursales: parseSucursales(data), diagnostico })
    } catch (e) {
      obs('dhl_sucursales', 'provider_error', { code: 'exception', error: e })
      return json(502, { error: 'DHL no respondió al buscar sucursales.' })
    }
  }

  // ============ PROVIDER LEGADO (agregador Envia/mock) — intacto ============
  const key = Deno.env.get('SHIPPING_API_KEY')
  if (!key) return json(501, { error: 'not_configured', message: 'Paquetería no habilitada. Agrega SHIPPING_API_KEY o credenciales DHL.' })
  const legacyBase = (Deno.env.get('SHIPPING_API_URL') ?? 'https://api.envia.com').replace(/\/$/, '')
  const ratePath = Deno.env.get('SHIPPING_RATE_PATH') ?? '/ship/rate/'
  const labelPath = Deno.env.get('SHIPPING_LABEL_PATH') ?? '/ship/generate/'
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }
  const norm = (str: string): string => str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '')
  // deno-lint-ignore no-explicit-any
  function pick(o: any, cands: string[]): string | undefined {
    if (!o || typeof o !== 'object') return undefined
    for (const k of Object.keys(o)) { const nk = norm(k); if (cands.some((c) => nk === norm(c) || nk.includes(norm(c))) && (typeof o[k] === 'string' || typeof o[k] === 'number')) return String(o[k]) }
    return undefined
  }
  // deno-lint-ignore no-explicit-any
  const addr = (a: any) => ({ name: a.name, street: a.street, city: a.city, state: a.state, country: 'MX', postalCode: a.zip, phone: a.phone })
  // deno-lint-ignore no-explicit-any
  const buildLegacy = (o: any, d: any, parcel: any, carrier?: string) => ({ origin: addr(o), destination: addr(d), packages: [{ content: 'Producto', amount: 1, type: 'box', weight: parcel.weightKg, weightUnit: 'KG', lengthUnit: 'CM', dimensions: { length: parcel.lengthCm, width: parcel.widthCm, height: parcel.heightCm } }], shipment: carrier ? { carrier, type: 1 } : { type: 1 } })
  try {
    if (action === 'quote') {
      const r = await fetch(legacyBase + ratePath, { method: 'POST', headers, body: JSON.stringify(buildLegacy(p.origin, p.destination, p.parcel)) })
      const data = await r.json().catch(() => ({}))
      // deno-lint-ignore no-explicit-any
      const rows: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
      const rates = rows.map((x, i) => ({ id: String(pick(x, ['rateid', 'id']) ?? `${pick(x, ['carrier']) ?? 'rate'}-${i}`), carrier: pick(x, ['carrier', 'carriername', 'provider']) ?? 'Paquetería', service: pick(x, ['servicedescription', 'service', 'servicename']) ?? '—', amount: Math.round(Number(pick(x, ['totalprice', 'amount', 'price', 'total']) ?? 0)), currency: (pick(x, ['currency']) ?? 'MXN').toUpperCase(), etaDays: Number(pick(x, ['deliveryestimate', 'deliverydays', 'days', 'etadays']) ?? 0) || 3 })).filter((rt) => rt.amount > 0)
      if (rates.length === 0) return json(502, { error: 'El agregador no devolvió tarifas.' })
      return json(200, { rates })
    }
    if (action === 'label') {
      const rate = p.rate ?? {}
      const r = await fetch(legacyBase + labelPath, { method: 'POST', headers, body: JSON.stringify(buildLegacy(p.origin, p.destination, p.parcel, rate.carrier)) })
      const data = await r.json().catch(() => ({}))
      const d = data?.data?.[0] ?? data?.data ?? data ?? {}
      const etaDays = Number(rate.etaDays ?? pick(d, ['deliveryestimate', 'deliverydays']) ?? 3)
      return json(200, { label: { carrier: rate.carrier ?? pick(d, ['carrier']) ?? 'Paquetería', service: rate.service ?? pick(d, ['service', 'servicedescription']) ?? '—', tracking: pick(d, ['trackingnumber', 'tracking', 'trackingnum']) ?? '', labelUrl: pick(d, ['label', 'labelurl', 'url', 'trackurl']) ?? '', amount: Math.round(Number(rate.amount ?? pick(d, ['totalprice', 'amount']) ?? 0)), etaDays, estimatedDeliveryAt: new Date(Date.now() + etaDays * 86_400_000).toISOString() } })
    }
    return json(400, { error: 'action inválida (usa rate | create_shipment | track | quote | label).' })
  } catch (e) {
    obs('agregador', 'provider_error', { code: 'exception', error: e })
    return json(502, { error: `Error con el agregador: ${(e as Error).message}` })
  }
}))
