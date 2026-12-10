// WHATSAPP (WA-1) · piezas puras del canal: leer los mensajes entrantes del payload de Meta (Cloud API) y el modo del
// canal. Sin red ni base de datos: se prueban en vitest.
import { textoUbicacion } from './ubicacion.ts'

// R4-C13 · `media`: imagen o PDF que la IA puede ver (se descarga de Meta al responder; no se guarda).
export interface MediaWA { id: string; mime: string; tipo: 'image' | 'document' }
// NOTAS DE VOZ (15 nov 2026) · audio o video del cliente: se guarda en la conversación para que el equipo lo escuche/vea.
// DOCUMENTOS (20 nov 2026) · también lo que el cliente manda "como documento" (su comprobante en PDF, un Word, un Excel,
// una foto sin comprimir): antes solo quedaba el texto "Envió un documento por WhatsApp." y el equipo no podía abrirlo.
export interface ArchivoWA { id: string; mime: string; tipo: 'audio' | 'video' | 'document'; nombre?: string }
export interface EntranteWA { wa_id: string; nombre: string; wamid: string; texto: string; media?: MediaWA; archivo?: ArchivoWA
  /** STICKERS (17 nov 2026) · reacción, sticker o algo que WhatsApp no entrega: se muestra, pero la IA no contesta a eso solo. */
  sinRespuesta?: boolean
  /** NO VISIBLE (10 dic 2026, David): foto de una sola vista, nota de video, encuesta… Meta no entrega el contenido; el sistema
   *  le pide al cliente al instante que lo mande de otra forma (TEXTO_REENVIO). */
  noVisible?: boolean
  /** RESPONDER · el cliente respondió citando este mensaje (wamid). */
  citado?: string }

const ETIQUETA: Record<string, string> = {
  image: 'Envió una imagen por WhatsApp.', audio: 'Envió un audio por WhatsApp.', voice: 'Envió un audio por WhatsApp.',
  video: 'Envió un video por WhatsApp.', document: 'Envió un documento por WhatsApp.', sticker: 'Envió un sticker por WhatsApp.',
  location: 'Compartió una ubicación por WhatsApp.', contacts: 'Compartió un contacto por WhatsApp.',
  unsupported: 'Mandó algo que WhatsApp no deja ver fuera del teléfono (una encuesta, una foto de una sola vista u otro). Pídele que lo mande de otra forma.',
}

/** Lo que el sistema le contesta solo al cliente cuando manda algo que no se puede ver (y lo que manda el botón del chat). */
export const TEXTO_REENVIO = 'Disculpa, no alcancé a ver lo último que me enviaste: aquí no se abren las fotos o videos de una sola vista, las notas de video ni las encuestas. ¿Me lo mandas como foto normal o por escrito, por favor?'
export const PREFIJO_NO_VISIBLE = 'Mandó algo que WhatsApp no deja ver'

export const MIME_IMAGEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const MIME_AUDIO_WA = ['audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/amr', 'audio/mp4']
export const MIME_VIDEO_WA = ['video/mp4', 'video/3gpp']
/** Lo que se guarda cuando llega como DOCUMENTO: PDF, Office, texto y fotos (más audio/video adjuntados como archivo). */
export const MIME_DOC_WA = [
  'application/pdf', 'text/plain', 'text/csv', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', ...MIME_AUDIO_WA, ...MIME_VIDEO_WA,
]

/** Mensajes ENTRANTES de WhatsApp (entry[].changes[].value.messages[]). Ignora acuses (statuses) y lo que no trae wamid. */
export function extraerWhatsApp(payload: unknown): EntranteWA[] {
  const out: EntranteWA[] = []
  const p = (payload ?? {}) as Record<string, unknown>
  if (p.object !== 'whatsapp_business_account') return out
  for (const entry of (Array.isArray(p.entry) ? p.entry : []) as Record<string, unknown>[]) {
    for (const change of (Array.isArray(entry.changes) ? entry.changes : []) as Record<string, unknown>[]) {
      const v = (change.value ?? {}) as Record<string, unknown>
      const nombres = new Map<string, string>()
      for (const c of (Array.isArray(v.contacts) ? v.contacts : []) as Record<string, unknown>[]) {
        const wa = String(c?.wa_id ?? ''); if (wa) nombres.set(wa, String((c?.profile as Record<string, unknown>)?.name ?? ''))
      }
      for (const m of (Array.isArray(v.messages) ? v.messages : []) as Record<string, unknown>[]) {
        const wa_id = String(m.from ?? '').replace(/\D/g, ''); const wamid = String(m.id ?? '')
        if (!/^[0-9]{8,15}$/.test(wa_id) || wamid.length < 8) continue
        const tipo = String(m.type ?? 'text')
        let texto = ''
        if (tipo === 'text') texto = String((m.text as Record<string, unknown>)?.body ?? '')
        else if (tipo === 'button') texto = String((m.button as Record<string, unknown>)?.text ?? '')
        else if (tipo === 'interactive') {
          const i = (m.interactive ?? {}) as Record<string, Record<string, unknown> | undefined>
          texto = String(i.button_reply?.title ?? i.list_reply?.title ?? '')
        }
        else if (tipo === 'location') {
          // UBICACIÓN DEL CLIENTE (26 nov 2026, Roberto: «me mandó una ubicación y no puedo verla»): antes solo quedaba el
          // texto «Compartió una ubicación…» y se perdían las coordenadas. Ahora se guarda como la que manda el equipo
          // («📍 nombre / dirección / enlace de Maps»), y en el hilo se ve como tarjeta con el mapa a un toque.
          const l = (m.location ?? {}) as Record<string, unknown>
          const lat = Number(l.latitude), lng = Number(l.longitude)
          const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
          const direccion = String(l.address ?? '').trim()
          if (ok || direccion) texto = textoUbicacion({ nombre: String(l.name ?? '').trim() || 'Ubicación que compartió el cliente', direccion, lat: ok ? lat : null, lng: ok ? lng : null })
        }
        else if (tipo === 'reaction') {
          // Reacción a un mensaje (👍, ❤️…). Quitar la reacción llega con emoji vacío: no es un mensaje nuevo.
          const emoji = String((m.reaction as Record<string, unknown>)?.emoji ?? '').trim()
          if (!emoji) continue
          texto = `Reaccionó con ${emoji}`
        }
        const pie = String(((m as Record<string, Record<string, unknown>>)[tipo])?.caption ?? '').trim()
        if (!texto.trim()) texto = (ETIQUETA[tipo] ?? 'Envió un mensaje por WhatsApp.') + (pie ? ` «${pie}»` : '')
        const obj = (m as Record<string, Record<string, unknown>>)[tipo] ?? {}
        const mime = String(obj.mime_type ?? '').toLowerCase().split(';')[0].trim(); const mediaId = String(obj.id ?? '')
        // El sticker es una imagen WEBP (a veces animada): se guarda y se ve como imagen.
        const media: MediaWA | undefined = /^[0-9]{5,30}$/.test(mediaId) && ((tipo === 'image' && MIME_IMAGEN.includes(mime)) || (tipo === 'sticker' && (mime === 'image/webp' || mime === '')) || (tipo === 'document' && mime === 'application/pdf'))
          ? { id: mediaId, mime: tipo === 'sticker' ? 'image/webp' : mime, tipo: tipo === 'document' ? 'document' : 'image' } : undefined
        const nombreDoc = tipo === 'document' ? String(obj.filename ?? '').replace(/[\u0000-\u001f/\\]+/g, ' ').trim().slice(0, 200) : ''
        const archivo: ArchivoWA | undefined = !/^[0-9]{5,30}$/.test(mediaId) ? undefined
          : (tipo === 'audio' && MIME_AUDIO_WA.includes(mime)) || (tipo === 'video' && MIME_VIDEO_WA.includes(mime)) ? { id: mediaId, mime, tipo: tipo as 'audio' | 'video' }
          : tipo === 'document' && MIME_DOC_WA.includes(mime) ? { id: mediaId, mime, tipo: 'document', ...(nombreDoc ? { nombre: nombreDoc } : {}) }
          : undefined
        const sinRespuesta = tipo === 'reaction' || tipo === 'sticker' || tipo === 'unsupported'
        const noVisible = tipo === 'unsupported'
        const ctxId = String((m.context as Record<string, unknown> | undefined)?.id ?? '')
        const citado = tipo !== 'reaction' && ctxId.length >= 8 && ctxId.length <= 200 ? ctxId : ''
        out.push({ wa_id, nombre: (nombres.get(wa_id) ?? '').trim().slice(0, 120), wamid: wamid.slice(0, 200), texto: texto.slice(0, 4000), ...(media ? { media } : {}), ...(archivo ? { archivo } : {}), ...(sinRespuesta ? { sinRespuesta } : {}), ...(noVisible ? { noVisible } : {}), ...(citado ? { citado } : {}) })
      }
    }
  }
  return out
}

/** espejo (por defecto): solo registra en Conversaciones. activo: además entra a la cola de su vendedora o Dirección. */
export function modoWhatsApp(env: (k: string) => string | undefined): 'espejo' | 'activo' {
  return (env('WA_MODO') ?? '').trim().toLowerCase() === 'activo' ? 'activo' : 'espejo'
}

// ── WA-2 · salida ─────────────────────────────────────────────────────────────────────────────────
export interface ConfigWA { token: string; phoneId: string; version: string }
/** Llaves de envío (WHATSAPP_TOKEN, WHATSAPP_PHONE_ID). Sin ellas no se manda nada (falla cerrado). */
export function configWA(env: (k: string) => string | undefined): ConfigWA | null {
  const token = (env('WHATSAPP_TOKEN') ?? '').trim(); const phoneId = (env('WHATSAPP_PHONE_ID') ?? '').trim()
  return token && /^[0-9]{5,30}$/.test(phoneId) ? { token, phoneId, version: (env('META_GRAPH_VERSION') ?? 'v21.0').trim() } : null
}
/** Cuerpo de un mensaje de texto de la Cloud API (vista previa de enlaces activada). */
export function cuerpoTexto(para: string, texto: string): Record<string, unknown> {
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'text', text: { preview_url: true, body: texto.slice(0, 4096) } }
}
/** FOTOS AL CLIENTE (2 nov 2026) · imagen o PDF por enlace temporal: Meta la descarga y se la entrega como foto/documento.
 *  El pie es el texto del mensaje, salvo el marcador "Envió una imagen." (ese no se le manda al cliente). */
export function cuerpoMedia(para: string, tipo: 'image' | 'document' | 'video', enlace: string, pie?: string | null, nombre?: string | null): Record<string, unknown> {
  const p = (pie ?? '').trim().slice(0, 1024)
  const media: Record<string, unknown> = { link: enlace, ...(p ? { caption: p } : {}), ...(tipo === 'document' ? { filename: (nombre || 'documento.pdf').slice(0, 240) } : {}) }
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: tipo, [tipo]: media }
}
/** WA-PLANTILLAS (3 nov 2026) · plantilla aprobada por Meta (la única forma de escribirle fuera de las 24 h). */
export function cuerpoPlantilla(para: string, nombre: string, idioma: string, parametros: string[]): Record<string, unknown> {
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'template',
    template: { name: nombre, language: { code: idioma }, ...(parametros.length ? { components: [{ type: 'body', parameters: parametros.map((t) => ({ type: 'text', text: String(t).slice(0, 200) })) }] } : {}) },
  }
}
/** R4-C8 · marca el mensaje del cliente como leído y muestra "escribiendo…" (hasta 25 s o hasta la respuesta). No es un mensaje. */
export function cuerpoEscribiendo(wamid: string): Record<string, unknown> {
  return { messaging_product: 'whatsapp', status: 'read', message_id: wamid, typing_indicator: { type: 'text' } }
}
/** Lee la respuesta de Meta: wamid si se aceptó; si no, el error en una línea (sin datos del token). */
export function leerRespuestaEnvio(status: number, cuerpo: unknown): { ok: true; wamid: string } | { ok: false; error: string } {
  const c = (cuerpo ?? {}) as { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number } }
  const wamid = c.messages?.[0]?.id
  if (status >= 200 && status < 300 && wamid) return { ok: true, wamid }
  return { ok: false, error: `Meta ${status}${c.error?.code ? ` (${c.error.code})` : ''}: ${(c.error?.message ?? 'sin detalle').slice(0, 200)}` }
}
/** Acuses de entrega (statuses): sent | delivered | read | failed de NUESTROS mensajes. */
export function extraerEstados(payload: unknown): Array<{ wamid: string; estado: string; error: string | null }> {
  const out: Array<{ wamid: string; estado: string; error: string | null }> = []
  const p = (payload ?? {}) as Record<string, unknown>
  if (p.object !== 'whatsapp_business_account') return out
  for (const entry of (Array.isArray(p.entry) ? p.entry : []) as Record<string, unknown>[]) {
    for (const change of (Array.isArray(entry.changes) ? entry.changes : []) as Record<string, unknown>[]) {
      const v = (change.value ?? {}) as Record<string, unknown>
      for (const s of (Array.isArray(v.statuses) ? v.statuses : []) as Record<string, unknown>[]) {
        const wamid = String(s.id ?? ''); const estado = String(s.status ?? '')
        if (wamid.length < 8 || !['sent', 'delivered', 'read', 'failed'].includes(estado)) continue
        const e = (Array.isArray(s.errors) ? s.errors[0] : null) as { title?: string; message?: string } | null
        out.push({ wamid, estado, error: e ? String(e.message ?? e.title ?? '').slice(0, 200) : null })
      }
    }
  }
  return out
}

// IA MEJOR QUE EL HUMANO · E · código de vínculo que el doctor manda desde SU WhatsApp ("Conectar mi WhatsApp RC-123456").
// Solo un mensaje corto que trae el código cuenta (no cualquier número dentro de una conversación larga).
export function codigoVinculo(texto: string): string | null {
  const t = (texto ?? '').trim()
  if (t.length > 80) return null
  const m = t.match(/\bRC-?\s?(\d{6})\b/i)
  return m ? 'RC-' + m[1] : null
}
