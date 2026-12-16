// CC-0B · LIMITADOR DE TASA para las Edge Functions públicas (y las caras).
//
// La autoridad es la base: `rate_limit_hit(scope, subject, limit, window, cost)` (ventana
// fija, UPSERT atómico, solo service_role). Este módulo solo decide el SUJETO, aplica la
// configuración y traduce el veredicto a una respuesta. Nada vive en memoria del isolate.
//
// Sujeto:
//   · authenticated → 'uid:<auth.uid()>' (lo dice el JWT, no el cliente).
//   · público → 'ip:<hash>' derivado de la IP; y SIEMPRE además un cubo 'global' por
//     scope, que es la garantía dura: aunque la IP se falsifique, el total por endpoint
//     tiene techo.
//   IP: la ÚNICA cabecera de confianza es `cf-connecting-ip`. Probado en producción
//   (06-oct-2026, sonda temporal detrás del gateway de Supabase): la fija Cloudflare con la
//   IP real del cliente, es estable entre peticiones del mismo cliente (observado v4) y una
//   petición que trae su propia `cf-connecting-ip` recibe 403 (error 1000) ANTES de llegar
//   a la Edge. En cambio `x-forwarded-for` llega reescrita como "cliente, cliente, proxy"
//   con un ÚLTIMO salto que cambia en cada petición (el primer diseño lo usaba y fragmentó
//   el cubo por IP), y `x-real-ip`/`true-client-ip` pasan tal cual las escribe el cliente.
//   Por eso NO hay fallback a otras cabeceras: sin `cf-connecting-ip` válida (ausente,
//   malformada, con comas, demasiado larga) el sujeto es 'ip:desconocida', un cubo
//   compartido y por tanto MÁS estricto; el límite nunca se apaga. Nunca se guarda la IP
//   cruda: se guarda un hash (HMAC con RATE_LIMIT_SALT si existe; SHA-256 si no).
//
// Fallos: si la base no responde o devuelve algo inesperado, `limitar` devuelve
// `permitido: false, estado: 'sin_limiter'` → el endpoint responde 503. Para endpoints con
// costo (IA, Auth, lookups pagados) se prefiere cerrar a abrir.
//
// Sin dependencias de Deno ni de observa: la telemetría se INYECTA (`reportar`) por la
// función que ya la tiene (A3.3); las que A3.3 dejó sin instrumentar siguen sin Sentry.

export interface Regla { limite: number; ventanaSegs: number }
export interface Veredicto {
  permitido: boolean
  estado: 'ok' | 'limitado' | 'sin_limiter'
  scope: string
  restante?: number
  reintentarEn?: number   // segundos
  reiniciaEn?: string      // ISO
  desafio?: boolean        // umbral de abuso superado: un CAPTCHA podría pedirse (seam)
}
// `PromiseLike`: el builder de supabase-js es thenable, no una Promise; así el cliente real
// encaja sin casts y un fake de pruebas también.
export interface ClienteRpc {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}
export type Reportar = (accion: string, clasificacion: 'internal_error' | 'provider_error' | 'unknown' | 'rejected', detalle?: { error?: unknown; mensaje?: string; code?: string | number }) => void

// ---------------------------------------------------------------------------
// CONFIGURACIÓN ÚNICA. Defaults conservadores (desarrollo/pruebas); el dueño puede
// sobreescribir cualquier regla con RATE_LIMITS_JSON = {"scope":{"limite":n,"ventanaSegs":s}}.
// ---------------------------------------------------------------------------
export const LIMITES: Record<string, Regla> = {
  // assistant · landing (público): ráfaga por sujeto, hora por sujeto, techo global por hora.
  assistant_landing_burst:   { limite: 10,  ventanaSegs: 60 },
  assistant_landing_hora:    { limite: 60,  ventanaSegs: 3600 },
  assistant_landing_global:  { limite: 600, ventanaSegs: 3600 },
  // assistant · costo diario (tokens estimados y luego reales) — techo DURO global y por sujeto.
  assistant_tokens_dia:      { limite: 200_000, ventanaSegs: 86400 },
  assistant_tokens_dia_uid:  { limite: 50_000,  ventanaSegs: 86400 },
  // assistant · doctor (autenticado): por uid.
  assistant_doctor_burst:    { limite: 30,  ventanaSegs: 60 },
  // capture-lead (público).
  capture_lead:              { limite: 5,   ventanaSegs: 600 },
  capture_lead_global:       { limite: 100, ventanaSegs: 3600 },
  // register-doctor (público; crea cuentas, sube evidencia, consulta proveedores).
  register_doctor:           { limite: 3,   ventanaSegs: 3600 },
  register_doctor_global:    { limite: 30,  ventanaSegs: 3600 },
  // visitor (CC-1): abrir/reanudar es barato pero crea filas; techo por IP y global.
  visitor_abrir:             { limite: 60,  ventanaSegs: 3600 },
  visitor_abrir_global:      { limite: 3000, ventanaSegs: 3600 },
  visitor_adoptar:           { limite: 10,  ventanaSegs: 3600 },
  // CX-ENLACE: el prerregistro crea un prospecto; consultar la puerta es lectura.
  visitor_prerregistro:        { limite: 8,   ventanaSegs: 3600 },
  visitor_prerregistro_global: { limite: 600, ventanaSegs: 3600 },
  visitor_estado:              { limite: 120, ventanaSegs: 3600 },
  // VERIFICARME: crear la cuenta desde el chat (crea usuario y sube fotos).
  visitor_verificarme:         { limite: 5,   ventanaSegs: 3600 },
  visitor_verificarme_global:  { limite: 200, ventanaSegs: 3600 },
  // INVITACIONES: crear es del personal; ver y aceptar son públicas (con el secreto del enlace).
  invitacion_crear_uid:        { limite: 60,  ventanaSegs: 3600 },
  invitacion_ver:              { limite: 60,  ventanaSegs: 3600 },
  invitacion_aceptar:          { limite: 10,  ventanaSegs: 3600 },
  invitacion_aceptar_global:   { limite: 300, ventanaSegs: 3600 },
  // AUTOFACTURA (QR del recibo): los enlaces son del personal; ver y solicitar son públicas (con la llave del enlace).
  autofactura_enlaces_uid:       { limite: 600, ventanaSegs: 3600 },
  autofactura_ver:               { limite: 60,  ventanaSegs: 3600 },
  autofactura_ver_global:        { limite: 3000, ventanaSegs: 3600 },
  autofactura_solicitar:         { limite: 12,  ventanaSegs: 3600 },
  autofactura_solicitar_global:  { limite: 600, ventanaSegs: 3600 },
  autofactura_descargar:         { limite: 20,  ventanaSegs: 3600 },
  autofactura_descargar_global:  { limite: 1000, ventanaSegs: 3600 },
  // AUTOFACTURA · el cliente se timbra su factura (16 dic 2026): cada compra sale a Facturama pocas veces al día, y hay
  // un techo por hora para todo el sitio. Se cuenta JUSTO antes de reclamar folio (lo que no llega a Facturama no gasta).
  autofactura_timbrar:           { limite: 12,  ventanaSegs: 3600 },
  autofactura_timbrar_pedido:    { limite: 5,   ventanaSegs: 86400 },
  autofactura_timbrar_global:    { limite: 120, ventanaSegs: 3600 },
  // VERIF-VENDEDOR: enlaces temporales a la evidencia (solo personal autorizado).
  verificacion_evidencia_uid:  { limite: 120, ventanaSegs: 3600 },
  // chat (CC-2): abrir es barato; enviar cuesta (y puede llamar a la IA); solicitar asesor es raro.
  chat_abrir:                { limite: 30,  ventanaSegs: 3600 },
  chat_abrir_uid:            { limite: 60,  ventanaSegs: 3600 },
  chat_abrir_global:         { limite: 2000, ventanaSegs: 3600 },
  chat_enviar:               { limite: 30,  ventanaSegs: 60 },
  chat_enviar_uid:           { limite: 60,  ventanaSegs: 60 },
  chat_enviar_global:        { limite: 5000, ventanaSegs: 3600 },
  chat_solicitar:            { limite: 10,  ventanaSegs: 3600 },
  // FOTOS: subir imágenes al chat (pesan más que un mensaje).
  chat_adjuntar:             { limite: 20,  ventanaSegs: 3600 },
  chat_adjuntar_uid:         { limite: 60,  ventanaSegs: 3600 },
  chat_adjuntar_global:      { limite: 2000, ventanaSegs: 3600 },
  // CHAT PRO: "escribiendo…" (el navegador lo manda cada pocos segundos mientras se teclea; no guarda texto).
  chat_escribiendo:          { limite: 40,  ventanaSegs: 60 },
  chat_escribiendo_global:   { limite: 20000, ventanaSegs: 3600 },
  // AVISOS PUSH: activar los avisos en un dispositivo.
  push_suscribir:            { limite: 30,  ventanaSegs: 3600 },
  // ia (CC-4): un turno de IA por mensaje del usuario; ráfaga por sujeto, techo global y costo diario en tokens.
  ia_turno:                  { limite: 20,  ventanaSegs: 60 },
  ia_turno_uid:              { limite: 40,  ventanaSegs: 60 },
  ia_turno_hora:             { limite: 120, ventanaSegs: 3600 },
  ia_turno_global:           { limite: 1500, ventanaSegs: 3600 },
  // ASISTENTE DEL EQUIPO · preguntas del personal: 40/hora por persona y techo diario global de tokens.
  ia_equipo_hora:            { limite: 40,  ventanaSegs: 3600 },
  ia_equipo_tokens_dia:      { limite: 2_000_000, ventanaSegs: 86400 },
  // ANTIBOT · techo por contacto SOLO en canales (WhatsApp/IG/Messenger): una persona real no necesita más; corta bucles con bots.
  ia_turno_canal_hora:       { limite: 30,  ventanaSegs: 3600 },
  ia_turno_canal_dia:        { limite: 100, ventanaSegs: 86400 },
  ia_tokens_dia:             { limite: 3_000_000, ventanaSegs: 86400 },   // R4-C11 · WhatsApp en LIVE para todos: 400k se agotaba con ~50 turnos/día y la IA callaba
  ia_tokens_dia_uid:         { limite: 60_000,  ventanaSegs: 86400 },
  // cart (CC-5): lectura holgada; mutación acotada por sujeto (los controles +/- normales caben) y techo global.
  cart_leer:                 { limite: 120, ventanaSegs: 60 },
  cart_mutar:                { limite: 60,  ventanaSegs: 60 },
  cart_mutar_uid:            { limite: 120, ventanaSegs: 60 },
  cart_global:               { limite: 20000, ventanaSegs: 3600 },
  // checkout (CC-6): revisar es lectura; confirmar es la mutación material (los reintentos idempotentes caben).
  checkout_revisar_uid:      { limite: 30,  ventanaSegs: 60 },
  checkout_confirmar_uid:    { limite: 10,  ventanaSegs: 60 },
  checkout_global:           { limite: 2000, ventanaSegs: 3600 },
}
// Por encima de este múltiplo del límite se marca `desafio` (seam para CAPTCHA).
export const FACTOR_DESAFIO = 2

function envPorDefecto(k: string): string | undefined {
  try { return (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env?.get?.(k) ?? undefined } catch { return undefined }
}

export function regla(scope: string, env: (k: string) => string | undefined = envPorDefecto): Regla {
  const base = LIMITES[scope]
  if (!base) throw new Error(`scope de límite desconocido: ${scope}`)
  try {
    const raw = env('RATE_LIMITS_JSON')
    if (!raw) return base
    const o = JSON.parse(raw)?.[scope]
    const limite = Number(o?.limite), ventanaSegs = Number(o?.ventanaSegs)
    if (Number.isInteger(limite) && limite >= 1 && Number.isInteger(ventanaSegs) && ventanaSegs >= 1 && ventanaSegs <= 604800) {
      return { limite, ventanaSegs }
    }
    return base   // configuración inválida: se ignora, nunca abre ni cierra de más
  } catch {
    return base
  }
}

// ---------------------------------------------------------------------------
// SUJETO
// ---------------------------------------------------------------------------
/** Cabecera que fija el gateway (Cloudflare) y que un cliente NO puede suministrar. */
export const CABECERA_IP_CONFIABLE = 'cf-connecting-ip'
const IP_MAX_LEN = 45
const RE_V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

function esIpv6(t: string): boolean {
  if (!/^[0-9a-f:.]+$/.test(t) || !t.includes(':')) return false
  const dobles = t.split('::').length - 1
  if (dobles > 1) return false
  let cuerpo = t
  if (/\.\d{1,3}$/.test(t)) {                      // IPv4 embebida (::ffff:203.0.113.9)
    const i = t.lastIndexOf(':')
    if (!RE_V4.test(t.slice(i + 1))) return false
    cuerpo = t.slice(0, i + 1) + '0:0'
  }
  const grupos = cuerpo.split(':')
  const llenos = grupos.filter(Boolean)
  if (grupos.length > 9) return false
  if (dobles === 0 && (grupos.length !== 8 || llenos.length !== 8)) return false
  if (dobles === 1 && llenos.length > 7) return false
  return llenos.every((g) => /^[0-9a-f]{1,4}$/.test(g))
}

/**
 * Normaliza UNA dirección IP (v4 o v6) o devuelve null. Rechaza listas (comas), espacios,
 * zonas (%), valores largos y cualquier cosa que no sea una IP bien formada: una cadena
 * arbitraria nunca puede fabricar un sujeto nuevo.
 */
export function normalizarIp(v: string | null | undefined): string | null {
  if (v == null) return null
  const t = v.trim().toLowerCase()
  if (!t || t.length > IP_MAX_LEN || /[\s,%\[\]]/.test(t)) return null
  if (RE_V4.test(t)) return t
  return esIpv6(t) ? t : null
}

/** IP del cliente según la única cabecera confiable; null si falta o es inválida. */
export function ipDe(req: Request): string | null {
  return normalizarIp(req.headers.get(CABECERA_IP_CONFIABLE))
}

async function hash(texto: string, llave: string | undefined): Promise<string> {
  const enc = new TextEncoder()
  if (llave) {
    const k = await crypto.subtle.importKey('raw', enc.encode(llave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = await crypto.subtle.sign('HMAC', k, enc.encode(texto))
    return hex(sig).slice(0, 32)
  }
  const d = await crypto.subtle.digest('SHA-256', enc.encode(texto))
  return hex(d).slice(0, 32)
}
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('')

/** Sujeto público: 'ip:<hash>' o 'ip:desconocida' (cubo compartido, más estricto). */
export async function sujetoPublico(req: Request, env: (k: string) => string | undefined = envPorDefecto): Promise<string> {
  const ip = ipDe(req)
  if (!ip) return 'ip:desconocida'
  return 'ip:' + await hash(ip, env('RATE_LIMIT_SALT'))
}
export const sujetoUid = (uid: string): string => `uid:${uid}`

// ---------------------------------------------------------------------------
// VEREDICTO
// ---------------------------------------------------------------------------
/** Nunca lanza. Un fallo del limitador = no permitido ('sin_limiter'). */
export async function limitar(
  cliente: ClienteRpc, scope: string, sujeto: string,
  opts: { costo?: number; env?: (k: string) => string | undefined; reportar?: Reportar } = {},
): Promise<Veredicto> {
  const env = opts.env ?? envPorDefecto
  let r: Regla
  try { r = regla(scope, env) } catch (e) {
    opts.reportar?.('limitar', 'internal_error', { code: 'scope_desconocido', error: e })
    return { permitido: false, estado: 'sin_limiter', scope }
  }
  try {
    const { data, error } = await cliente.rpc('rate_limit_hit', {
      p_scope: scope, p_subject: sujeto, p_limit: r.limite, p_window_secs: r.ventanaSegs, p_cost: opts.costo ?? 1,
    })
    if (error) {
      opts.reportar?.('limitar', 'internal_error', { code: 'rpc_error', error })
      return { permitido: false, estado: 'sin_limiter', scope }
    }
    const v = data as { allowed?: unknown; count?: unknown; remaining?: unknown; retry_after_secs?: unknown; reset_at?: unknown } | null
    if (!v || typeof v.allowed !== 'boolean') {
      opts.reportar?.('limitar', 'internal_error', { code: 'respuesta_invalida' })
      return { permitido: false, estado: 'sin_limiter', scope }
    }
    const count = Number(v.count ?? 0)
    return {
      permitido: v.allowed,
      estado: v.allowed ? 'ok' : 'limitado',
      scope,
      restante: Number(v.remaining ?? 0),
      reintentarEn: Math.max(1, Number(v.retry_after_secs ?? 1)),
      reiniciaEn: typeof v.reset_at === 'string' ? v.reset_at : undefined,
      desafio: count > r.limite * FACTOR_DESAFIO,
    }
  } catch (e) {
    opts.reportar?.('limitar', 'internal_error', { code: 'exception', error: e })
    return { permitido: false, estado: 'sin_limiter', scope }
  }
}

/** Aplica varias reglas en orden; la primera que no permite, manda. */
export async function limitarTodas(
  cliente: ClienteRpc, reglas: Array<{ scope: string; sujeto: string; costo?: number }>,
  opts: { env?: (k: string) => string | undefined; reportar?: Reportar } = {},
): Promise<Veredicto> {
  let ultimo: Veredicto = { permitido: true, estado: 'ok', scope: '' }
  for (const r of reglas) {
    ultimo = await limitar(cliente, r.scope, r.sujeto, { costo: r.costo, ...opts })
    if (!ultimo.permitido) return ultimo
  }
  return ultimo
}

/** Respuesta controlada: 429 (limitado) o 503 (limitador caído). Sin detalles internos. */
export function respuestaLimite(v: Veredicto, extraHeaders: Record<string, string> = {}): Response {
  if (v.estado === 'sin_limiter') {
    return new Response(JSON.stringify({ error: 'no_disponible', message: 'El servicio no está disponible en este momento. Intenta más tarde.' }),
      { status: 503, headers: { ...extraHeaders, 'Content-Type': 'application/json', 'Retry-After': '30' } })
  }
  const segs = Math.max(1, v.reintentarEn ?? 60)
  return new Response(JSON.stringify({
    error: 'rate_limited', message: 'Demasiadas solicitudes. Espera un momento e intenta de nuevo.',
    retry_after_secs: segs, ...(v.desafio ? { challenge: 'captcha' } : {}),
  }), { status: 429, headers: { ...extraHeaders, 'Content-Type': 'application/json', 'Retry-After': String(segs) } })
}

// ---------------------------------------------------------------------------
// SEAM DE DESAFÍO (Turnstile). Dormido sin TURNSTILE_SECRET: nunca bloquea ni abre.
// Con secreto: un token válido en `cf-turnstile-response` cuenta como "verificado" y el
// endpoint puede decidir perdonar SOLO la ráfaga (nunca el techo diario/global).
// ---------------------------------------------------------------------------
export async function desafioResuelto(
  req: Request, env: (k: string) => string | undefined = envPorDefecto,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (i, o) => fetch(i, o),
): Promise<'no_configurado' | 'ok' | 'fallido'> {
  const secreto = env('TURNSTILE_SECRET')
  if (!secreto) return 'no_configurado'
  const token = req.headers.get('cf-turnstile-response')
  if (!token || token.length > 2048) return 'fallido'
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3000)
    const r = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: secreto, response: token }), signal: ctl.signal,
    })
    clearTimeout(t)
    const d = await r.json().catch(() => ({})) as { success?: unknown }
    return r.ok && d?.success === true ? 'ok' : 'fallido'
  } catch { return 'fallido' }
}

/** Estimación barata de tokens para pre-cargar el costo diario antes de llamar al modelo. */
export function tokensEstimados(textos: string[], maxSalida: number): number {
  const chars = textos.reduce((s, t) => s + (t?.length ?? 0), 0)
  return Math.ceil(chars / 4) + maxSalida
}
