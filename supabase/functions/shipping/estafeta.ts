// ESTAFETA · API EstafetaLabel REST v2.0 (manual técnico «Generación de Guías», 06/03/25) — EST-1, 1 dic 2026.
// Funciones PURAS (sin red) para que la Edge `shipping` genere guías de Estafeta con `provider: 'estafeta'`.
// Autenticación: OAuth 2.0 client_credentials contra el tenant de Estafeta en Microsoft + cabecera `apikey`.
// Las llaves viven SOLO en secretos de Supabase (nunca en archivos, cliente ni logs).
//
// Secretos:
//   ESTAFETA_API_ENV        test | production
//   ESTAFETA_API_KEY        llave del portal (cabecera apikey)
//   ESTAFETA_CLIENT_ID      Client Id del portal (OAuth)
//   ESTAFETA_CLIENT_SECRET  Secret del portal (OAuth)
//   ESTAFETA_SUSCRIBER_ID   identificador de grupo cliente (4)            ← lo da el ejecutivo de Estafeta
//   ESTAFETA_CUSTOMER_NUMBER número de cliente (7)                         ← idem
//   ESTAFETA_SALES_ORG      oficina a la que pertenece la cuenta (3)       ← idem
//   ESTAFETA_SERVICIOS      servicios contratados "70:Terrestre,60:Día siguiente" (clave:nombre[:días])
//   ESTAFETA_LABEL_URL      (opcional) base del servicio; producción NO opera sin ella (host productivo sin confirmar)
//   ESTAFETA_CONTENIDO      (opcional) texto «contenido» de la guía (25 car.), por defecto «Productos de salud»
//
// Pendiente de contrato (sin red, se informa): cotización (QuoterRest), rastreo (PullTracking) y recolección (PickUpRest).
// La dirección va SIN catálogos (bUsedCode=false): Estafeta completa municipio y estado desde el C.P. (manual, p. 27).

export type AmbienteEstafeta = 'test' | 'production'
/** Host del servicio por ambiente. QA = el de los ejemplos del manual; producción se carga con ESTAFETA_LABEL_URL al aprobarse. */
export const HOSTS_ESTAFETA: Record<AmbienteEstafeta, string | null> = { test: 'https://apimlabelqa.estafeta.com/labelrest', production: null }
export const TOKEN_ESTAFETA = { url: 'https://login.microsoftonline.com/2a3f6c70-006d-4bba-9bd9-2c200073ca62/oauth2/v2.0/token', scope: 'https://graph.microsoft.com/.default', margenSeg: 60, expiraSegPorDefecto: 3600 } as const
export const RUTA_GUIA_ESTAFETA = '/v1/wayBills?outputType=FILE_PDF&outputGroup=REQUEST&responseMode=SYNC_INLINE'
export const CONTRATO_ESTAFETA = { guia: true, cotizacion: false, rastreo: false, recoleccion: false } as const
export const TIMEOUT_ESTAFETA_MS = { token: 10_000, guia: 30_000 } as const
export const ESTAFETA_SECRETOS = ['ESTAFETA_API_ENV', 'ESTAFETA_API_KEY', 'ESTAFETA_CLIENT_ID', 'ESTAFETA_CLIENT_SECRET', 'ESTAFETA_SUSCRIBER_ID', 'ESTAFETA_CUSTOMER_NUMBER', 'ESTAFETA_SALES_ORG', 'ESTAFETA_SERVICIOS'] as const

export interface ServicioEstafeta { id: string; nombre: string; dias: number | null }
export interface ConfigEstafeta {
  ambiente: AmbienteEstafeta; base: string; apiKey: string; clientId: string; clientSecret: string
  suscriberId: string; customerNumber: string; salesOrganization: string; servicios: ServicioEstafeta[]; contenido: string
}
export type LecturaConfig = { ok: true; cfg: ConfigEstafeta } | { ok: false; motivo: 'sin_configurar' | 'invalida'; detalle: string }

const limpia = (t?: string | null) => String(t ?? '').replace(/\s+/g, ' ').trim()
const RELLENO = /^\s*$|^\.{2,}$|^<.*>$|^cambiar|^xxx+$|^tu[_ -]|^your[_ -]/i

/** «70:Terrestre,60:Día siguiente:1» → servicios (clave de 2 caracteres, nombre, días opcionales). */
export function leerServicios(raw: string | undefined): ServicioEstafeta[] {
  return String(raw ?? '').split(',').map((x) => x.split(':').map((y) => y.trim())).filter((p) => /^[A-Z0-9]{2}$/i.test(p[0] ?? ''))
    .map(([id, nombre, dias]) => ({ id: id.toUpperCase(), nombre: nombre || `Servicio ${id}`, dias: /^\d{1,2}$/.test(dias ?? '') ? Number(dias) : null }))
}

/** Lee la configuración del ambiente. Sin llaves = sin configurar (501, Almacén sigue a mano); datos mal formados = inválida. */
export function estafetaConfig(env: (k: string) => string | undefined, hosts: Record<AmbienteEstafeta, string | null> = HOSTS_ESTAFETA): LecturaConfig {
  const v = (k: string) => limpia(env(k))
  const faltan = ESTAFETA_SECRETOS.filter((k) => RELLENO.test(v(k)))
  if (faltan.length === ESTAFETA_SECRETOS.length || ['ESTAFETA_API_KEY', 'ESTAFETA_CLIENT_ID', 'ESTAFETA_CLIENT_SECRET'].some((k) => faltan.includes(k as never))) {
    return { ok: false, motivo: 'sin_configurar', detalle: `Faltan: ${faltan.join(', ')}.` }
  }
  if (faltan.length) return { ok: false, motivo: 'invalida', detalle: `Faltan datos de la cuenta: ${faltan.join(', ')}.` }
  const amb = v('ESTAFETA_API_ENV').toLowerCase()
  if (amb !== 'test' && amb !== 'production') return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_API_ENV debe ser test o production.' }
  const ambiente = amb as AmbienteEstafeta
  const base = (v('ESTAFETA_LABEL_URL') || hosts[ambiente] || '').replace(/\/+$/, '')
  if (!/^https:\/\/[a-z0-9.-]+\.estafeta\.com(\/[\w./-]*)?$/i.test(base)) return { ok: false, motivo: 'invalida', detalle: ambiente === 'production' ? 'Falta ESTAFETA_LABEL_URL de producción (la da Estafeta al aprobar las pruebas).' : 'ESTAFETA_LABEL_URL no es un host de Estafeta.' }
  const servicios = leerServicios(env('ESTAFETA_SERVICIOS'))
  if (!servicios.length) return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_SERVICIOS no trae servicios válidos (ej. "70:Terrestre").' }
  const suscriberId = v('ESTAFETA_SUSCRIBER_ID'), customerNumber = v('ESTAFETA_CUSTOMER_NUMBER'), salesOrganization = v('ESTAFETA_SALES_ORG')
  if (suscriberId.length > 4) return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_SUSCRIBER_ID lleva máximo 4 caracteres.' }
  if (!/^\d{1,7}$/.test(customerNumber)) return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_CUSTOMER_NUMBER son hasta 7 dígitos.' }
  if (salesOrganization.length > 3) return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_SALES_ORG lleva máximo 3 caracteres.' }
  return { ok: true, cfg: { ambiente, base, apiKey: v('ESTAFETA_API_KEY'), clientId: v('ESTAFETA_CLIENT_ID'), clientSecret: v('ESTAFETA_CLIENT_SECRET'), suscriberId, customerNumber: customerNumber.padStart(7, '0'), salesOrganization, servicios, contenido: sinProhibidos(v('ESTAFETA_CONTENIDO') || 'Productos de salud').slice(0, 25) } }
}
export const describirEstafeta = (cfg: ConfigEstafeta) => `Estafeta ${cfg.ambiente === 'test' ? 'pruebas' : 'producción'} · cliente …${cfg.customerNumber.slice(-3)}`

// ── Token OAuth (en caché por instancia; nunca a logs) ──────────────────────────────────────────────
export function buildTokenRequestEstafeta(cfg: Pick<ConfigEstafeta, 'clientId' | 'clientSecret'>) {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: TOKEN_ESTAFETA.scope }).toString()
  return { url: TOKEN_ESTAFETA.url, init: { method: 'POST' as const, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body } }
}
// deno-lint-ignore no-explicit-any
export function leerTokenEstafeta(status: number, data: any, ahora = Date.now()): { ok: true; token: string; expiraEn: number } | { ok: false; mensaje: string } {
  const t = typeof data?.access_token === 'string' ? data.access_token : ''
  if (status >= 200 && status < 300 && t) return { ok: true, token: t, expiraEn: ahora + (Number(data?.expires_in) > 0 ? Number(data.expires_in) : TOKEN_ESTAFETA.expiraSegPorDefecto) * 1000 }
  return { ok: false, mensaje: status === 400 || status === 401 ? 'Estafeta rechazó el Client ID o el Secret.' : `Estafeta no entregó el token (HTTP ${status}).` }
}
const tokens = new Map<string, { token: string; expiraEn: number }>()
export function olvidarTokenEstafeta(cfg: Pick<ConfigEstafeta, 'clientId'>) { tokens.delete(cfg.clientId) }
export async function cabecerasEstafeta(cfg: ConfigEstafeta, f: typeof fetch, ahora = () => Date.now()): Promise<{ ok: true; headers: Record<string, string> } | { ok: false; mensaje: string }> {
  let t = tokens.get(cfg.clientId)
  if (!t || t.expiraEn - TOKEN_ESTAFETA.margenSeg * 1000 <= ahora()) {
    const rq = buildTokenRequestEstafeta(cfg)
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_ESTAFETA_MS.token)
    try {
      const r = await f(rq.url, { ...rq.init, signal: ctl.signal })
      const l = leerTokenEstafeta(r.status, await r.json().catch(() => ({})), ahora())
      if (!l.ok) return l
      t = { token: l.token, expiraEn: l.expiraEn }; tokens.set(cfg.clientId, t)
    } catch { return { ok: false, mensaje: 'Sin respuesta del servicio de acceso de Estafeta.' } } finally { clearTimeout(to) }
  }
  return { ok: true, headers: { apikey: cfg.apiKey, Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' } }
}

// ── Dirección (sin catálogos) ──────────────────────────────────────────────────────────────────────
/** El manual prohíbe $ ^ | ~ en nombres y domicilios. */
export const sinProhibidos = (t?: string | null) => limpia(t).replace(/[$^|~]/g, '')
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
// Catálogo RoadType y SettlementType de Estafeta (CATALOGOS.xlsx): palabra con que suele empezar el texto → abreviatura.
const TIPOS_VIA: Array<[RegExp, string]> = [
  [/^(AV|AVE|AVENIDA)\b\.?/, 'Av'], [/^(BLVD|BLV|BOULEVARD|BULEVAR)\b\.?/, 'Blv'], [/^(CALZ|CALZADA)\b\.?/, 'Calz'], [/^(CARR|CARRETERA)\b\.?/, 'Carr'],
  [/^(PRIV|PRIVADA)\b\.?/, 'Priv'], [/^(CDA|CERRADA)\b\.?/, 'Cda'], [/^(CTO|CIRCUITO)\b\.?/, 'Cto'], [/^(CJON|CALLEJON)\b\.?/, 'Cjon'],
  [/^(PROL|PROLONGACION)\b\.?/, 'Prol'], [/^(PERIF|PERIFERICO)\b\.?/, 'Perif'], [/^(PSO|PASEO)\b\.?/, 'Pso'], [/^(AND|ANDADOR)\b\.?/, 'And'],
  [/^(CAM|CAMINO)\b\.?/, 'Cam'], [/^(LIB|LIBRAMIENTO)\b\.?/, 'Lib'], [/^(RET|RETORNO)\b\.?/, 'Ret'], [/^(PZA|PLAZA)\b\.?/, 'Pza'], [/^EJE\b/, 'Eje'],
  [/^(C|CALLE)\b\.?/, 'C'],
]
const TIPOS_ASENTAMIENTO: Array<[RegExp, string]> = [
  [/^(FRACC|FRACCIONAMIENTO)\b\.?/, 'Fracc'], [/^(COL|COLONIA)\b\.?/, 'Col'], [/^(RESID|RESIDENCIAL)\b\.?/, 'Resid'], [/^(BO|BARRIO)\b\.?/, 'Bo'],
  [/^(EJ|EJIDO)\b\.?/, 'Ej'], [/^(U\.?\s?H|UNIDAD HABITACIONAL)\b\.?/, 'Uh'], [/^(COND|CONDOMINIO)\b\.?/, 'Cond'], [/^(PQ\.? ?IND|PARQUE INDUSTRIAL)\b\.?/, 'Pqind'],
  [/^(Z\.? ?IND|ZONA INDUSTRIAL)\b\.?/, 'Zind'], [/^(AMPL|AMPLIACION)\b\.?/, 'Ampl'], [/^(PBO|PUEBLO)\b\.?/, 'Pbo'], [/^(HDA|HACIENDA)\b\.?/, 'Hda'], [/^(VILLA)\b\.?/, 'Va'],
]
/** «Av. Obregón» → { tipo: 'Av', nombre: 'Obregón' }; sin prefijo reconocido → tipo por defecto y el texto completo. */
export function partirTipo(texto: string, tipos: Array<[RegExp, string]>, porDefecto: string): { tipo: string; nombre: string } {
  const t = sinProhibidos(texto)
  for (const [re, ab] of tipos) {
    const m = re.exec(sinAcentos(t))
    if (m) { const resto = t.slice(m[0].length).replace(/^[\s.,]+/, ''); if (resto.length >= 2) return { tipo: ab, nombre: resto } }
  }
  return { tipo: porDefecto, nombre: t }
}
const ESTADOS: Record<string, string> = {
  AGUASCALIENTES: 'AGS', 'BAJA CALIFORNIA': 'BC', 'BAJA CALIFORNIA SUR': 'BCS', CAMPECHE: 'CAMP', COAHUILA: 'COAH', 'COAHUILA DE ZARAGOZA': 'COAH', COLIMA: 'COL',
  CHIAPAS: 'CHIS', CHIHUAHUA: 'CHIH', 'CIUDAD DE MEXICO': 'CDMX', CDMX: 'CDMX', 'DISTRITO FEDERAL': 'CDMX', DURANGO: 'DGO', GUANAJUATO: 'GTO', GUERRERO: 'GRO',
  HIDALGO: 'HGO', JALISCO: 'JAL', 'ESTADO DE MEXICO': 'MEX', MEXICO: 'MEX', EDOMEX: 'MEX', MICHOACAN: 'MICH', 'MICHOACAN DE OCAMPO': 'MICH', MORELOS: 'MOR',
  NAYARIT: 'NAY', 'NUEVO LEON': 'NL', OAXACA: 'OAX', PUEBLA: 'PUE', QUERETARO: 'QRO', 'QUINTANA ROO': 'QR', 'SAN LUIS POTOSI': 'SLP', SINALOA: 'SIN', SONORA: 'SON',
  TABASCO: 'TAB', TAMAULIPAS: 'TAMPS', TLAXCALA: 'TLAX', VERACRUZ: 'VER', 'VERACRUZ DE IGNACIO DE LA LLAVE': 'VER', YUCATAN: 'YUC', ZACATECAS: 'ZAC',
}
/** Nombre del estado → abreviatura del catálogo State de Estafeta (Estafeta además lo completa desde el C.P.). */
export function abreviaturaEstado(estado?: string | null): string {
  const k = sinAcentos(limpia(estado)).replace(/[.]/g, '').replace(/\s+/g, ' ')
  return ESTADOS[k] ?? (Object.values(ESTADOS).includes(k) ? k : k.slice(0, 5))
}

export interface DireccionEstafeta {
  contacto: { razonSocial: string; nombre: string; telefono: string; correo: string }
  calle: string; numero: string; interior: string; colonia: string; municipio: string; estado: string; cp: string; referencias: string
}
const tel10 = (t?: string | null) => limpia(t).replace(/\D/g, '').slice(-10)
const correoOk = (e?: string | null) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(limpia(e)) ? limpia(e) : '')

/** Lo que falta para la guía, en palabras y por lado (nada se inventa). */
export function faltantesEstafeta(origen: DireccionEstafeta, destino: DireccionEstafeta): string[] {
  const rev = (d: DireccionEstafeta, lado: string) => {
    const m: string[] = []
    if (!d.contacto.nombre) m.push(`${lado}: nombre de contacto`)
    if (!d.calle) m.push(`${lado}: calle`)
    if (!d.numero) m.push(`${lado}: número exterior`)
    if (!d.colonia) m.push(`${lado}: colonia`)
    if (!/^\d{5}$/.test(d.cp)) m.push(`${lado}: código postal (5 dígitos)`)
    if (!/^\d{10}$/.test(d.contacto.telefono)) m.push(`${lado}: teléfono (10 dígitos)`)
    return m
  }
  return [...rev(origen, 'origen'), ...rev(destino, 'destino')]
}

function domicilio(d: DireccionEstafeta) {
  const via = partirTipo(d.calle, TIPOS_VIA, 'C'), col = partirTipo(d.colonia, TIPOS_ASENTAMIENTO, 'Col')
  return {
    bUsedCode: false,
    roadTypeAbbName: via.tipo, roadName: via.nombre.slice(0, 50),
    townShipName: sinProhibidos(d.municipio).slice(0, 40) || 'NA',
    settlementTypeAbbName: col.tipo, settlementName: col.nombre.slice(0, 57),
    stateAbbName: abreviaturaEstado(d.estado).slice(0, 5), zipCode: d.cp, countryName: 'MEX',
    externalNum: sinProhibidos(d.numero).slice(0, 20),
    ...(d.interior ? { indoorInformation: sinProhibidos(d.interior).slice(0, 40) } : {}),
    ...(d.referencias ? { addressReference: sinProhibidos(d.referencias).slice(0, 80) } : {}),
  }
}
function contacto(d: DireccionEstafeta) {
  return {
    corporateName: sinProhibidos(d.contacto.razonSocial || d.contacto.nombre).slice(0, 50),
    contactName: sinProhibidos(d.contacto.nombre).slice(0, 30),
    cellPhone: d.contacto.telefono, telephone: d.contacto.telefono,
    ...(d.contacto.correo ? { email: d.contacto.correo } : {}),
  }
}

export interface PaqueteEstafeta { weightKg: number; lengthCm: number; widthCm: number; heightCm: number; pieces: number }
/** Peso: 0.1–70.99 kg con 2 decimales; medidas enteras (paquete: máx 150 largo, 115 ancho/alto). */
export function faltantesPaquete(pkg: PaqueteEstafeta): string[] {
  const m: string[] = []
  if (!(pkg.weightKg >= 0.1 && pkg.weightKg <= 70.99)) m.push('peso entre 0.1 y 70.99 kg')
  if (!(pkg.lengthCm >= 1 && pkg.lengthCm <= 150)) m.push('largo de 1 a 150 cm')
  if (!(pkg.widthCm >= 1 && pkg.widthCm <= 115)) m.push('ancho de 1 a 115 cm')
  if (!(pkg.heightCm >= 1 && pkg.heightCm <= 115)) m.push('alto de 1 a 115 cm')
  if (!(Number.isInteger(pkg.pieces) && pkg.pieces >= 1 && pkg.pieces <= 20)) m.push('piezas de 1 a 20')
  return m
}

/** Cuerpo de POST /v1/wayBills (manual, «Generación de guías mensajería y paquetería»). */
export function buildGuiaEstafeta(cfg: ConfigEstafeta, servicio: string, referencia: string, origen: DireccionEstafeta, destino: DireccionEstafeta, pkg: PaqueteEstafeta) {
  return {
    identification: { suscriberId: cfg.suscriberId, customerNumber: cfg.customerNumber },
    systemInformation: { id: 'RCEL', name: 'Renovacell', version: '1.0' },
    labelDefinition: {
      wayBillDocument: { content: cfg.contenido, referenceNumber: sinProhibidos(referencia).slice(0, 30) },
      itemDescription: { parcelId: 4, weight: Math.round(pkg.weightKg * 100) / 100, height: Math.ceil(pkg.heightCm), length: Math.ceil(pkg.lengthCm), width: Math.ceil(pkg.widthCm) },
      serviceConfiguration: { quantityOfLabels: pkg.pieces, serviceTypeId: servicio, salesOrganization: cfg.salesOrganization, originZipCodeForRouting: origen.cp, isInsurance: false, isReturnDocument: false },
      location: {
        isDRAAlternative: false,
        origin: { contact: contacto(origen), address: domicilio(origen) },
        destination: { isDeliveryToPUDO: false, homeAddress: { contact: contacto(destino), address: domicilio(destino) } },
      },
    },
  }
}

// ── Respuesta ─────────────────────────────────────────────────────────────────────────────────────
const ERRORES: Record<number, string> = {
  2: 'El código postal no es válido para Estafeta.',
  3: 'Se acabó el rango de guías del servicio elegido; pide a Estafeta que lo amplíe.',
  6: 'El peso no es válido para este servicio.',
  101: 'Estafeta no tiene cobertura en ese código postal para el servicio elegido.',
  102: 'Estafeta no pudo calcular la ruta del envío.',
  103: 'La fecha de vigencia de la guía no es válida.',
  121: 'Revisa el peso y las medidas del paquete.',
  123: 'La configuración del servicio no es válida (servicio, oficina o número de etiquetas).',
  131: 'El valor declarado para el seguro no es válido.',
  141: 'Algún dato del domicilio es incorrecto.',
  151: 'Error en los datos de la mercancía (carta porte).',
  501: 'El servicio no está registrado en la cuenta o el peso no es válido.',
}
export const mensajeCodigoEstafeta = (code: number, desc?: string) => ERRORES[code] ?? `Estafeta rechazó la guía (código ${code}${desc ? `: ${limpia(desc).slice(0, 120)}` : ''}).`

export type LecturaGuiaEstafeta =
  | { ok: true; guia: { waybill: string; tracking: string; pdfBase64: string | null } }
  | { ok: false; motivo: 'rechazada'; codigo: number; mensaje: string }
  | { ok: false; motivo: 'sin_guia'; forma: string }
// deno-lint-ignore no-explicit-any
export function parseGuiaEstafeta(data: any): LecturaGuiaEstafeta {
  const r = data?.labelPetitionResult ?? data?.labelIndividualResult ?? data?.labelIndivResult
  const code = Number(r?.result?.code)
  if (Number.isFinite(code) && code !== 0) return { ok: false, motivo: 'rechazada', codigo: code, mensaje: mensajeCodigoEstafeta(code, r?.result?.description) }
  const el = Array.isArray(r?.elements) ? r.elements[0] : null
  const waybill = limpia(el?.wayBill ?? el?.waylbill ?? el?.waybill), tracking = limpia(el?.trackingCode)
  if (!waybill && !tracking) return { ok: false, motivo: 'sin_guia', forma: Object.keys(data ?? {}).join(',').slice(0, 120) }
  const pdf = typeof data?.data === 'string' && data.data.length > 100 ? data.data : (typeof el?.data === 'string' ? el.data : null)
  return { ok: true, guia: { waybill: waybill || tracking, tracking: tracking || waybill, pdfBase64: pdf } }
}
/** Error HTTP del servicio en palabras (sin exponer el cuerpo crudo). */
// deno-lint-ignore no-explicit-any
export function errorHttpEstafeta(status: number, data: any): string {
  const r = data?.labelPetitionResult?.result ?? data?.result
  if (Number.isFinite(Number(r?.code)) && Number(r.code) !== 0) return mensajeCodigoEstafeta(Number(r.code), r?.description)
  if (status === 401 || status === 403) return 'Estafeta rechazó la llave de acceso (API Key o token).'
  if (status === 400) return `Estafeta no aceptó los datos de la guía${limpia(data?.message ?? data?.error) ? `: ${limpia(data?.message ?? data?.error).slice(0, 160)}` : '.'}`
  if (status === 429) return 'Estafeta está recibiendo demasiadas solicitudes; intenta en un minuto.'
  return `Estafeta respondió con error (HTTP ${status}). Intenta de nuevo en un momento.`
}
export const urlRastreoPublicoEstafeta = (guia: string) => `https://www.estafeta.com/Herramientas/Rastreo?guias=${encodeURIComponent(guia)}`

// ── EST-2 · RASTREO (WS Pull Tracking, método tracking-item-status) ───────────────────────────────────
// Mismo acceso OAuth del portal; puede tener llaves propias (ESTAFETA_TRACKING_*), si no usa las de guías. Solo necesita
// llaves (no datos de cuenta), así que también rastrea las guías de Estafeta registradas A MANO.
// OJO: el host de pruebas solo conoce guías de pruebas; las guías reales se rastrean con el host productivo
// (ESTAFETA_TRACKING_URL, que Estafeta entrega al aprobar las pruebas).
export const HOSTS_RASTREO_ESTAFETA: Record<AmbienteEstafeta, string | null> = { test: 'https://apimwstrackingitemqa.estafeta.com/v1/ws_trackingitems', production: null }
export const RUTA_RASTREO_ESTAFETA = '/tracking-item-status'
export const TIMEOUT_RASTREO_ESTAFETA_MS = 15_000
export interface ConfigRastreoEstafeta { ambiente: AmbienteEstafeta; base: string; apiKey: string; clientId: string; clientSecret: string }
export function estafetaRastreoConfig(env: (k: string) => string | undefined, hosts: Record<AmbienteEstafeta, string | null> = HOSTS_RASTREO_ESTAFETA): { ok: true; cfg: ConfigRastreoEstafeta } | { ok: false; motivo: 'sin_configurar' | 'invalida'; detalle: string } {
  const v = (k: string) => limpia(env(k))
  const apiKey = v('ESTAFETA_TRACKING_API_KEY') || v('ESTAFETA_API_KEY'), clientId = v('ESTAFETA_TRACKING_CLIENT_ID') || v('ESTAFETA_CLIENT_ID'), clientSecret = v('ESTAFETA_TRACKING_CLIENT_SECRET') || v('ESTAFETA_CLIENT_SECRET')
  if ([apiKey, clientId, clientSecret].some((x) => RELLENO.test(x))) return { ok: false, motivo: 'sin_configurar', detalle: 'Faltan las llaves de rastreo de Estafeta.' }
  const amb = (v('ESTAFETA_TRACKING_ENV') || v('ESTAFETA_API_ENV')).toLowerCase()
  if (amb !== 'test' && amb !== 'production') return { ok: false, motivo: 'invalida', detalle: 'ESTAFETA_API_ENV debe ser test o production.' }
  const ambiente = amb as AmbienteEstafeta
  const base = (v('ESTAFETA_TRACKING_URL') || hosts[ambiente] || '').replace(/\/+$/, '')
  if (!/^https:\/\/[a-z0-9.-]+\.estafeta\.com(\/[\w./-]*)?$/i.test(base)) return { ok: false, motivo: 'invalida', detalle: ambiente === 'production' ? 'Falta ESTAFETA_TRACKING_URL de producción.' : 'ESTAFETA_TRACKING_URL no es un host de Estafeta.' }
  return { ok: true, cfg: { ambiente, base, apiKey, clientId, clientSecret } }
}
/** Cuerpo de tracking-item-status: guía de 22 caracteres (searchType 0) o código de rastreo de 10 dígitos (searchType 1). */
export function buildRastreoEstafeta(numero: string): { searchType: 0 | 1; inputType: 0; itemsSearch: string[] } | null {
  const g = limpia(numero).toUpperCase().replace(/[\s-]/g, '')
  if (/^\d{10}$/.test(g)) return { searchType: 1, inputType: 0, itemsSearch: [g] }
  if (/^[A-Z0-9]{22}$/.test(g)) return { searchType: 0, inputType: 0, itemsSearch: [g] }
  return null
}

// ── EST-3 · COTIZADOR (WS Cotizador, método /batch: es el que devuelve ServiceCode, que la guía necesita) ─────────────────
// Cabeceras: apiKey + Authorization + Customer (número de cliente) + Sales_organization. Precios SIN IVA (manual): se
// muestra el total con IVA (TotalAmount × (1 + VATApplied/100)) y se guarda el desglose. Si no se puede cotizar, la guía
// sigue con los servicios contratados y «Tarifa de su contrato» (nunca se inventa un precio).
export const HOSTS_COTIZADOR_ESTAFETA: Record<AmbienteEstafeta, string | null> = { test: 'https://apimwscotizadorqa.estafeta.com/test/Cotizacion/rest/Cotizador', production: null }
export const RUTA_COTIZAR_ESTAFETA = '/batch'
export const TIMEOUT_COTIZAR_ESTAFETA_MS = 15_000
export function urlCotizadorEstafeta(env: (k: string) => string | undefined, ambiente: AmbienteEstafeta): string | null {
  const u = (limpia(env('ESTAFETA_QUOTE_URL')) || HOSTS_COTIZADOR_ESTAFETA[ambiente] || '').replace(/\/+$/, '')
  return /^https:\/\/[a-z0-9.-]+\.estafeta\.com(\/[\w./-]*)?$/i.test(u) ? u : null
}
export function cabecerasCotizadorEstafeta(cfg: ConfigEstafeta, base: Record<string, string>, env: (k: string) => string | undefined): Record<string, string> {
  const k = limpia(env('ESTAFETA_QUOTE_API_KEY')) || cfg.apiKey
  return { ...base, apikey: k, apiKey: k, Customer: cfg.customerNumber, Sales_organization: cfg.salesOrganization }
}
export function buildCotizacionEstafeta(origenCp: string, destinoCp: string, pkg: PaqueteEstafeta) {
  const d = { Length: Math.ceil(pkg.lengthCm), Width: Math.ceil(pkg.widthCm), Height: Math.ceil(pkg.heightCm), Weight: Math.round(pkg.weightKg * 100) / 100 }
  return { OriginZipCode: origenCp, requestDestination: [{ ZipCode: destinoCp, itemInformations: Array.from({ length: Math.max(1, pkg.pieces) }, () => ({ PackagingType: 'Paquete', PackagingTypeName: 'Paquete', IsInsurance: false, Value: 0.1, Dimension: d })) }] }
}
export interface TarifaEstafeta { codigo: string; servicio: string; modalidad: string; sinIva: number; iva: number; total: number; garantiza: boolean; maxGarantia: string | null; zona: number | null }
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : NaN }
const verdadero = (v: unknown) => v === true || String(v).toLowerCase() === 'true'
// deno-lint-ignore no-explicit-any
export function parseCotizacionEstafeta(data: any): { ok: true; tarifas: TarifaEstafeta[] } | { ok: false; mensaje: string } {
  if (Number.isFinite(num(data?.Code)) && num(data?.Code) !== 0 && (data?.MessageError || data?.Message)) return { ok: false, mensaje: mensajeCotizador(num(data.Code), String(data.MessageError ?? data.Message)) }
  const dq = Array.isArray(data?.DestinationQuotations) ? data.DestinationQuotations[0] : null
  if (!dq) return { ok: false, mensaje: 'Estafeta no devolvió cotización.' }
  if (dq.Result && Number(dq.Result) !== 0) return { ok: false, mensaje: mensajeCotizador(Number(dq.Result), String(dq.ResultDescription ?? '')) }
  const porCodigo = new Map<string, TarifaEstafeta>()
  for (const q of Array.isArray(dq.Quotation) ? dq.Quotation : []) {
    const codigo = limpia(q?.ServiceCode).toUpperCase(), c = q?.ServiceCost ?? {}
    const sinIva = num(c.TotalAmount)
    if (!codigo || !(sinIva > 0)) continue
    const iva = Number.isFinite(num(c.VATApplied)) ? num(c.VATApplied) : 16
    const t: TarifaEstafeta = { codigo, servicio: limpia(q.ServiceName) || codigo, modalidad: limpia(q.Modality), sinIva: Math.round(sinIva * 100) / 100, iva, total: Math.round(sinIva * (1 + iva / 100) * 100) / 100, garantiza: verdadero(c.CoversWarranty), maxGarantia: limpia(c.MaxWarranty) || null, zona: Number.isFinite(num(q.DeliveryZone)) ? num(q.DeliveryZone) : null }
    const prev = porCodigo.get(codigo)
    if (!prev) porCodigo.set(codigo, t)
    else { prev.sinIva += t.sinIva; prev.total = Math.round((prev.total + t.total) * 100) / 100 }   // varias piezas: suma
  }
  const tarifas = [...porCodigo.values()]
  return tarifas.length ? { ok: true, tarifas } : { ok: false, mensaje: 'Estafeta no devolvió servicios con precio para este destino.' }
}
const ERR_COT: Record<number, string> = { 2: 'La cuenta no tiene servicios cotizados con Estafeta.', 3: 'Estafeta no reconoce el número de cliente.', 4: 'El código postal de origen no tiene cobertura de Estafeta.', 5: 'Estafeta no tiene cobertura en ese código postal de destino.', 6: 'Faltan las medidas del paquete.', 7: 'Falta la oficina (salesOrganization) de la cuenta.', 11: 'El peso o las medidas están fuera de los límites de Estafeta.' }
export const mensajeCotizador = (code: number, desc: string) => ERR_COT[code] ?? `Estafeta no cotizó (código ${code}${desc ? `: ${limpia(desc).slice(0, 120)}` : ''}).`

// ── EST-4 · RECOLECCIÓN (PickUpRest «NewPickup») y su ESTADO (TrackingPickups «pickupOrders») ─────────────────────────────
// Mismo token OAuth y apiKey. Una orden por guía (igual que DHL); el domicilio es el de la empresa (Mi cuenta → envíos)
// y debe coincidir con el catálogo ACO de Estafeta (CP ↔ estado ↔ ciudad ↔ colonia). Estafeta no publica cancelación por
// API: se cancela por teléfono/portal y en el sistema solo se quita la marca.
export const HOSTS_RECOLECCION_ESTAFETA: Record<AmbienteEstafeta, string | null> = { test: 'https://apimwspickupqa.estafeta.com/test/v2/MiEstafetaServices/rest/PickupAPI', production: null }
export const HOSTS_ESTADO_RECOLECCION_ESTAFETA: Record<AmbienteEstafeta, string | null> = { test: 'https://apimwspickupqa.estafeta.com/miestafetaservices/rest/pickuporders', production: null }
export const RUTA_RECOLECCION_ESTAFETA = '/NewPickup'
export const RUTA_ESTADO_RECOLECCION_ESTAFETA = '/pickupOrders'
export const TIMEOUT_RECOLECCION_ESTAFETA_MS = 20_000
const urlEstafetaDe = (v: string | undefined, porDefecto: string | null) => {
  const u = (limpia(v) || porDefecto || '').replace(/\/+$/, '')
  return /^https:\/\/[a-z0-9.-]+\.estafeta\.com(\/[\w./-]*)?$/i.test(u) ? u : null
}
export const urlRecoleccionEstafeta = (env: (k: string) => string | undefined, a: AmbienteEstafeta) => urlEstafetaDe(env('ESTAFETA_PICKUP_URL'), HOSTS_RECOLECCION_ESTAFETA[a])
export const urlEstadoRecoleccionEstafeta = (env: (k: string) => string | undefined, a: AmbienteEstafeta) => urlEstafetaDe(env('ESTAFETA_PICKUP_STATUS_URL'), HOSTS_ESTADO_RECOLECCION_ESTAFETA[a])

export interface OrigenRecoleccion { empresa: string; calle: string; numero: string; interior?: string; colonia: string; ciudad: string; estado: string; cp: string; referencias?: string; telefono?: string; correo: string }
export interface DatosRecoleccion { date: string; ready: string; close: string; location: string; instructions?: string }
const MAY = (t?: string | null) => sinAcentos(sinProhibidos(t))
export function faltantesRecoleccionEstafeta(o: OrigenRecoleccion): string[] {
  const f: string[] = []
  if (!/^\d{5}$/.test(o.cp)) f.push('código postal')
  if (!limpia(o.calle)) f.push('calle')
  if (!limpia(o.numero)) f.push('número exterior')
  if (!limpia(o.colonia)) f.push('colonia')
  if (!limpia(o.ciudad)) f.push('ciudad o municipio')
  if (!limpia(o.estado)) f.push('estado')
  if (!correoOk(o.correo)) f.push('correo')
  return f
}
// AM si el paquete está listo antes del mediodía; si no, PM (únicos valores que acepta Estafeta).
export const parteDelDia = (ready: string) => (/^(\d{2}):/.exec(ready)?.[1] ?? '12') < '12' ? 'AM' : 'PM'
export function buildRecoleccionEstafeta(cfg: Pick<ConfigEstafeta, 'customerNumber'>, solicitante: string, o: OrigenRecoleccion, rec: DatosRecoleccion, pkg: PaqueteEstafeta, guia: string) {
  const nombre = sinProhibidos(solicitante).slice(0, 255) || 'Renovacell'
  const ref = [rec.location, rec.instructions, `listo de ${rec.ready} a ${rec.close}`, o.referencias].map((x) => sinProhibidos(x)).filter(Boolean).join(' · ').slice(0, 500)
  return {
    AccountNumber: cfg.customerNumber, RequesterName: nombre, RequesterEmail: correoOk(o.correo), PickupType: 'MP', PickupDayPart: parteDelDia(rec.ready), PickupDate: rec.date,
    PickupAddress: { ShortName: sinProhibidos(o.empresa).slice(0, 250) || 'Renovacell', Country: 'Mexico', PostalCode: o.cp, State: MAY(o.estado), City: MAY(o.ciudad), Neighborhood: MAY(o.colonia), Address1: sinProhibidos(o.calle).slice(0, 250), ExternalNumber: sinProhibidos(o.numero).slice(0, 50), ...(limpia(o.interior) ? { InternalNumber: sinProhibidos(o.interior).slice(0, 50) } : {}), ...(ref ? { ReferenceData: ref } : {}) },
    PickupPackageList: [{ PackageType: 'PKG', Length: Math.ceil(pkg.lengthCm), Width: Math.ceil(pkg.widthCm), Height: Math.ceil(pkg.heightCm), Weight: Math.round(pkg.weightKg * 100) / 100, Quantity: Math.max(1, Math.floor(pkg.pieces) || 1), Description: 'Paquete', Waybills: [{ WaybillNumber: guia }] }],
    PickupAlert_Primary: { Name: nombre, EmailAddress: correoOk(o.correo), ...(tel10(o.telefono) ? { PhoneNumber: tel10(o.telefono) } : {}) },
  }
}
const ERR_REC: Array<[RegExp, string]> = [
  [/invalid account/i, 'Estafeta no reconoce el número de cliente.'],
  [/coverage/i, 'Estafeta no recolecta en el código postal de la empresa.'],
  [/city|state/i, 'El código postal, la ciudad y el estado de la empresa no coinciden con el catálogo de Estafeta (revisa Mi cuenta → datos de envío).'],
  [/cut time/i, 'Estafeta ya cerró las recolecciones de hoy; elige el día siguiente.'],
  [/next (date|day) (is )?available|next available/i, 'Estafeta no recolecta ese día; elige otra fecha.'],
  [/not available on the selected day/i, 'Estafeta no recolecta ese día en esta zona; elige otra fecha.'],
  [/email/i, 'El correo de la empresa no es válido para Estafeta.'],
  [/mandatory|external ?number/i, 'Falta el número exterior en la dirección de la empresa.'],
  [/internal error/i, 'Estafeta tuvo un error interno; intenta más tarde.'],
]
export function mensajeRecoleccionEstafeta(errores: unknown): string {
  const lista = (Array.isArray(errores) ? errores : []).map((e) => limpia(String(e))).filter(Boolean)
  const palabras = [...new Set(lista.map((e) => ERR_REC.find(([r]) => r.test(e))?.[1] ?? null).filter(Boolean))] as string[]
  if (palabras.length) return palabras.join(' ')
  return lista.length ? `Estafeta rechazó la recolección: ${lista.join('; ').slice(0, 200)}` : 'Estafeta rechazó la recolección sin decir por qué.'
}
// deno-lint-ignore no-explicit-any
export function parseRecoleccionEstafeta(data: any): { ok: true; numero: string; fecha: string | null } | { ok: false; mensaje: string } {
  const r = data?.NewPickupResponse ?? data
  const numero = limpia(r?.PickupNumber)
  if (verdadero(r?.Success) && numero) return { ok: true, numero, fecha: limpia(r?.ScheduleDate).slice(0, 10) || null }
  return { ok: false, mensaje: mensajeRecoleccionEstafeta(r?.ErrorList) }
}
export const buildEstadoRecoleccionEstafeta = (cliente: string, orden: string) => JSON.stringify({ customerCode: cliente, orders: [{ code: orden }] })
export type EstadoRecoleccion = 'enviada' | 'planificada' | 'enrutada' | 'recolectada' | 'excepcion' | 'cancelada' | 'desconocido'
const ESTADOS_REC: Array<[RegExp, EstadoRecoleccion]> = [[/recolectad|collected/i, 'recolectada'], [/cancel/i, 'cancelada'], [/excepcion|exception/i, 'excepcion'], [/enrutad|pending to collect/i, 'enrutada'], [/planific/i, 'planificada'], [/enviad|received/i, 'enviada']]
// deno-lint-ignore no-explicit-any
export function parseEstadoRecoleccionEstafeta(data: any): { ok: true; estado: EstadoRecoleccion; texto: string; cuando: string | null; programada: string | null; recolectados: number | null } | { ok: false; mensaje: string } {
  if (data?.code && !data?.orders) return { ok: false, mensaje: `Estafeta no dio el estado (${limpia(data.description) || data.code}).` }
  const o = Array.isArray(data?.orders) ? data.orders[0] : null
  if (!o) return { ok: false, mensaje: 'Estafeta no devolvió la recolección.' }
  if (Number(o.resultCode) !== 0) return { ok: false, mensaje: limpia(o.resultDescription) || 'Estafeta no encontró la recolección.' }
  const hist = (Array.isArray(o.history) ? o.history : []).slice().sort((a: any, b: any) => String(b?.dateTime ?? '').localeCompare(String(a?.dateTime ?? '')))   // deno-lint-ignore no-explicit-any
  const u = hist[0] ?? {}
  const base = `${limpia(u.status)} ${limpia(u.wsStatusSp)} ${limpia(u.wsStatusEn)}`
  const estado = ESTADOS_REC.find(([r]) => r.test(base))?.[1] ?? 'desconocido'
  const dt = limpia(u.dateTime)
  return { ok: true, estado, texto: limpia(u.wsStatusSp) || limpia(u.status) || 'Sin movimientos', cuando: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(dt) ? dt.replace(' ', 'T') + '-06:00' : null, programada: limpia(o.orderInfo?.scheduledDate) || null, recolectados: Number.isFinite(Number(u.pickupsItems)) && Number(u.pickupsItems) > 0 ? Number(u.pickupsItems) : null }
}
