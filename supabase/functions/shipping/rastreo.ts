// ============================================================================
// RASTREO NEUTRAL AL PROVEEDOR (PAQ-A). Cada paquetería reporta sus eventos con su
// propio vocabulario; aquí se traducen a SEIS estados que entiende el resto del
// sistema (Empaque, Dirección y el cliente). Agregar T1 = escribir su traductor;
// las pantallas, la tabla y el cierre de entrega no cambian.
// Módulo PURO (sin red ni Deno): lo prueba vitest desde el frontend.
// ============================================================================
// 8 dic 2026: + 'en_sucursal' (listo para que el cliente lo recoja en la paquetería / ocurre).
export type EstadoRastreo = 'sin_eventos' | 'recolectado' | 'en_transito' | 'en_reparto' | 'en_sucursal' | 'entregado' | 'incidencia'
export interface EventoRastreo { at: string; code: string; description: string; location?: string }
export interface ResumenRastreo {
  estado: EstadoRastreo
  descripcion: string | null
  firmadoPor: string | null
  entregadoAt: string | null
  eventos: EventoRastreo[]
  /** Día en que la paquetería promete entregar (YYYY-MM-DD), si lo publica (Estafeta «Fecha programada de entrega»). */
  promesa?: string | null
}

const txt = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim()

// ── DHL Express (MyDHL API · GET /shipments/{n}/tracking) ───────────────────
// typeCode de los eventos de DHL → estado neutral. Lista conservadora: lo que no
// se reconoce cuenta como "en tránsito" (nunca como entregado ni como incidencia).
// PENDIENTE: confirmar los códigos contra el sandbox de DHL con una guía real.
const DHL_ENTREGADO = new Set(['OK', 'DL'])
const DHL_EN_REPARTO = new Set(['WC'])
const DHL_RECOLECTADO = new Set(['PU'])
const DHL_INCIDENCIA = new Set(['OH', 'NH', 'BA', 'CA', 'RD', 'RT', 'MS', 'DM', 'UD', 'AD', 'BN', 'CM', 'SS'])

// Listo para recoger en la paquetería (DHL en inglés o español; Estafeta «Disponible en oficina» / ocurre).
const EN_SUCURSAL = /ready for (collection|pick ?up)|awaiting collection|held for collection|at (the )?(dhl )?service ?point|disponible en (oficina|sucursal)|disponible para recoger|listo para recoger|\bocurre\b/i
function estadoDeEventoDhl(code: string, description: string): EstadoRastreo {
  const c = code.toUpperCase()
  if (DHL_ENTREGADO.has(c)) return 'entregado'
  if (EN_SUCURSAL.test(description)) return 'en_sucursal'
  if (DHL_EN_REPARTO.has(c)) return 'en_reparto'
  if (DHL_INCIDENCIA.has(c)) return 'incidencia'
  if (DHL_RECOLECTADO.has(c)) return 'recolectado'
  // Sin código reconocible: se intenta por la descripción (inglés o español), solo para los dos casos inequívocos.
  if (!c) {
    if (/^(shipment )?delivered\b|^entregado\b/i.test(description)) return 'entregado'
    if (/with delivery courier|out for delivery|en reparto/i.test(description)) return 'en_reparto'
  }
  return 'en_transito'
}

// Fecha del evento en ISO. MyDHL manda `date` y `time` por separado (hora local del evento) y a veces `GMTOffset`.
// Sin desfase declarado se toma como UTC: el orden entre eventos se conserva; la hora exacta puede variar unas horas.
function fechaEventoDhl(e: Record<string, unknown>): string {
  const ts = txt(e.timestamp)
  if (ts && !Number.isNaN(Date.parse(ts))) return new Date(ts).toISOString()
  const date = txt(e.date), time = txt(e.time) || '00:00:00', off = txt(e.GMTOffset)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  const iso = `${date}T${/^\d{2}:\d{2}(:\d{2})?$/.test(time) ? (time.length === 5 ? time + ':00' : time) : '00:00:00'}${/^[+-]\d{2}:\d{2}$/.test(off) ? off : 'Z'}`
  return Number.isNaN(Date.parse(iso)) ? '' : new Date(iso).toISOString()
}

// deno-lint-ignore no-explicit-any
export function resumenDhl(data: any): ResumenRastreo {
  const sh = Array.isArray(data?.shipments) ? data.shipments[0] : data
  const crudos: Record<string, unknown>[] = Array.isArray(sh?.events) ? sh.events : []
  const eventos: Array<EventoRastreo & { firma: string; estado: EstadoRastreo }> = []
  for (const e of crudos) {
    const at = fechaEventoDhl(e)
    if (!at) continue
    const code = txt(e.typeCode ?? e.statusCode).slice(0, 20)
    const description = txt(e.description).slice(0, 300)
    // deno-lint-ignore no-explicit-any
    const area = Array.isArray((e as any).serviceArea) ? (e as any).serviceArea[0] : null
    // deno-lint-ignore no-explicit-any
    const location = (txt(area?.description) || txt((e as any).location?.address?.addressLocality)).slice(0, 160) || undefined
    eventos.push({ at, code, description, location, firma: txt(e.signedBy).slice(0, 120), estado: estadoDeEventoDhl(code, description) })
  }
  eventos.sort((a, b) => a.at.localeCompare(b.at))
  const limpios: EventoRastreo[] = eventos.map(({ at, code, description, location }) => ({ at, code, description, ...(location ? { location } : {}) }))
  if (!eventos.length) return { estado: 'sin_eventos', descripcion: null, firmadoPor: null, entregadoAt: null, eventos: [] }
  // "Entregado" manda aunque después lleguen eventos administrativos; si no, cuenta el evento MÁS RECIENTE.
  const entrega = [...eventos].reverse().find((e) => e.estado === 'entregado')
  const ultimo = eventos[eventos.length - 1]
  const ref = entrega ?? ultimo
  return {
    estado: ref.estado,
    descripcion: ref.description || null,
    firmadoPor: entrega ? (entrega.firma || null) : null,
    entregadoAt: entrega ? entrega.at : null,
    eventos: limpios,
  }
}

// Texto de "quién recibió" para cerrar la entrega con lo que confirmó la paquetería.
export function recibioSegunPaqueteria(r: ResumenRastreo, proveedor: string): string {
  const p = proveedor.toUpperCase()
  return r.firmadoPor ? `${r.firmadoPor} (confirmado por ${p})` : `Entrega confirmada por ${p}`
}

// ¿Hay que volver a consultar a la paquetería? No si ya se entregó; no si se consultó hace poco (salvo forzado).
export const CACHE_RASTREO_MS = 10 * 60 * 1000
export function debeConsultar(prev: { estado?: string | null; synced_at?: string | null } | null, ahora: number, forzar: boolean): boolean {
  if (prev?.estado === 'entregado') return false
  if (forzar) return true
  const t = prev?.synced_at ? Date.parse(prev.synced_at) : NaN
  return Number.isNaN(t) || ahora - t >= CACHE_RASTREO_MS
}

// ── T1 Envíos · traductor de la API anterior (familia_externa/interna). En la v2.0 el endpoint de rastreo NO está
//    documentado todavía (CONTRATO_T1.rastreo = false): la Edge no lo llama; el traductor queda listo para cuando se confirme.
// T1 resume la guía en una familia externa (inglés) y una interna (español). Se traduce la externa; la interna va en la
// descripción. Lo no reconocido cuenta como "en tránsito" (nunca entregado ni incidencia por adivinar).
const T1_FAMILIA: Record<string, EstadoRastreo> = {
  'in process': 'sin_eventos', 'collected': 'recolectado', 'transit': 'en_transito', 'in transit': 'en_transito', 'out for delivery': 'en_reparto',
  'delivered': 'entregado', 'cancelled': 'incidencia', 'canceled': 'incidencia', 'exception of delivery': 'incidencia', 'exception': 'incidencia', 'returned': 'incidencia',
}
const T1_INTERNA: Record<string, EstadoRastreo> = { 'guia generada': 'sin_eventos', 'recolectado': 'recolectado', 'en camino': 'en_transito', 'en reparto': 'en_reparto', 'entregado': 'entregado', 'cancelado': 'incidencia', 'entrega fallida': 'incidencia', 'direccion incorrecta': 'incidencia', 'dirección incorrecta': 'incidencia', 'retornado a remitente': 'incidencia' }
// deno-lint-ignore no-explicit-any
export function resumenT1(data: any): ResumenRastreo {
  const d = data?.detail ?? {}
  const externa = txt(d.familia_externa).toLowerCase(), interna = txt(d.familia_interna).toLowerCase()
  const estado: EstadoRastreo = T1_FAMILIA[externa] ?? T1_INTERNA[interna] ?? (externa || interna ? 'en_transito' : 'sin_eventos')
  const fecha = txt(d.fecha).replace(' ', 'T')
  const iso = fecha && !/[zZ]|[+-]\d{2}:\d{2}$/.test(fecha) ? `${fecha}-06:00` : fecha   // hora del centro de México (UTC-6 fijo)
  const at = iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toISOString() : ''
  const descripcion = [txt(d.descripcion), txt(d.familia_interna)].filter(Boolean).join(' · ').slice(0, 300) || null
  const eventos: EventoRastreo[] = at ? [{ at, code: txt(d.codigo).slice(0, 20) || estado, description: descripcion ?? '' }] : []
  if (estado === 'sin_eventos' && !eventos.length) return { estado: 'sin_eventos', descripcion: null, firmadoPor: null, entregadoAt: null, eventos: [] }
  return { estado, descripcion, firmadoPor: estado === 'entregado' ? (txt(d.recibe).slice(0, 120) || null) : null, entregadoAt: estado === 'entregado' ? (at || new Date().toISOString()) : null, eventos }
}

// ── Estafeta · WS Pull Tracking (tracking-item-status) — EST-2, 1 dic 2026 ─────────────────────────────
// statusCurrent/status[] con código y nombre en español; fechas «AAAA-MM-DD HH:MM:SS» en hora del centro de México.
// Códigos vistos en el manual: 1 Recibido por Estafeta · 2 En tránsito · 4 En proceso de entrega a oficina ·
// 5 Disponible en oficina · 6 Entregado · 7 Entregado en sucursal Estafeta. Lo no reconocido = en tránsito.
const EST_POR_CODIGO: Record<string, EstadoRastreo> = { '1': 'recolectado', '01': 'recolectado', '2': 'en_transito', '02': 'en_transito', '4': 'en_transito', '04': 'en_transito', '5': 'en_reparto', '05': 'en_reparto', '6': 'entregado', '06': 'entregado', '7': 'entregado', '07': 'entregado' }
function estadoEstafeta(code: string, nombre: string): EstadoRastreo {
  const n = nombre.toLowerCase()
  if (/^entregad/.test(n)) return 'entregado'
  // 8 dic 2026: + motivos que Estafeta escribe en su página pública (ausente, domicilio cerrado, dirección incompleta…).
  if (/devuel|devoluci|excepci|incidenc|no entregad|rechaz|cancel|siniestr|extravi|direcci[oó]n (incorrecta|incompleta)|ausente|domicilio cerrado|no se localiz|no localizad|retenid|da[ñn]ad/.test(n)) return 'incidencia'
  if (EN_SUCURSAL.test(n)) return 'en_sucursal'
  if (EST_POR_CODIGO[code]) return EST_POR_CODIGO[code]
  if (/en proceso de entrega a (oficina|sucursal)/.test(n)) return 'en_transito'   // va a la sucursal, no sale a domicilio
  if (/en ruta de entrega|en reparto|en proceso de entrega/.test(n)) return 'en_reparto'
  if (/recibido por estafeta|recolect/.test(n)) return 'recolectado'
  return 'en_transito'
}
function fechaEstafeta(t: string): string {
  const f = txt(t).replace(' ', 'T')
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(f)) return ''
  const iso = `${f.length === 16 ? f + ':00' : f}-06:00`
  return Number.isNaN(Date.parse(iso)) ? '' : new Date(iso).toISOString()
}
// deno-lint-ignore no-explicit-any
export function resumenEstafeta(data: any): ResumenRastreo {
  const it = Array.isArray(data?.items) ? data.items[0] : null
  if (!it || it.error?.code) return { estado: 'sin_eventos', descripcion: null, firmadoPor: null, entregadoAt: null, eventos: [] }
  const crudos: Record<string, unknown>[] = Array.isArray(it.status) ? it.status : []
  const eventos = crudos.map((e) => {
    const code = txt(e.code).slice(0, 20), nombre = txt(e.spanishName)
    const motivo = e.isReasonCode === true ? txt(e.reasonCodeDescription) : ''
    return { at: fechaEstafeta(txt(e.eventDateTime)), code, description: [nombre, motivo].filter(Boolean).join(' · ').slice(0, 300), location: txt(e.warehouseName).slice(0, 160) || undefined, estado: estadoEstafeta(code, nombre) }
  }).filter((e) => e.at).sort((a, b) => a.at.localeCompare(b.at))
  const cur = it.statusCurrent ?? {}
  const curNombre = txt(cur.spanishName), curAt = fechaEstafeta(txt(cur.localDateTime))
  if (curNombre && curAt && !eventos.some((e) => e.at === curAt && e.code === txt(cur.code))) eventos.push({ at: curAt, code: txt(cur.code), description: curNombre, location: txt(cur.warehouseName) || undefined, estado: estadoEstafeta(txt(cur.code), curNombre) })
  eventos.sort((a, b) => a.at.localeCompare(b.at))
  if (!eventos.length) return { estado: 'sin_eventos', descripcion: null, firmadoPor: null, entregadoAt: null, eventos: [] }
  const entrega = [...eventos].reverse().find((e) => e.estado === 'entregado')
  const ref = entrega ?? eventos[eventos.length - 1]
  const recibio = txt(it.deliveryDetails?.receiverName).replace(/^[A-Z]{2,4}:\s*/, '').slice(0, 120)
  return {
    estado: ref.estado, descripcion: ref.description || null,
    firmadoPor: entrega ? (recibio || null) : null, entregadoAt: entrega ? entrega.at : null,
    eventos: eventos.map(({ at, code, description, location }) => ({ at, code, description, ...(location ? { location } : {}) })),
  }
}

// ── Estafeta · PÁGINA PÚBLICA DE RASTREO (8 dic 2026) ───────────────────────────────────────────────────
// David: «nosotros podemos hacerlo». Sin llaves del WS de Estafeta, se lee la misma página que ve cualquier persona en
// estafeta.com → cs.estafeta.com (sin sesión ni captcha): 1) la búsqueda da el estado actual, quién recibió y el número
// largo de la guía; 2) con ese número, el historial da todos los movimientos. Si Estafeta cambia su página, esto deja de
// reconocer el estado y se queda en «sin eventos» (nunca inventa un entregado).
export const ESTAFETA_PUBLICO = 'https://cs.estafeta.com'
export function urlBusquedaPublicaEstafeta(numero: string): string | null {
  const g = txt(numero).toUpperCase().replace(/[\s-]/g, '')
  const tipo = /^\d{10}$/.test(g) ? 1 : /^[A-Z0-9]{22}$/.test(g) ? 0 : null
  return tipo === null ? null : `${ESTAFETA_PUBLICO}/es/Tracking/searchByGet?wayBill=${encodeURIComponent(g)}&wayBillType=${tipo}&isShipmentDetail=False`
}
const limpiaHtml = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim()
/** «24/11/2026» + «14:04» (hora de México) → ISO. */
function fechaPublicaEstafeta(dia: string, hora: string): string {
  const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt(dia)), h = /^(\d{1,2}):(\d{2})/.exec(txt(hora))
  if (!d || !h) return ''
  return fechaEstafeta(`${d[3]}-${d[2]}-${d[1]}T${h[1].padStart(2, '0')}:${h[2]}`)
}
export interface PaginaEstafeta { waybill: string | null; recibio: string | null; actual: { nombre: string; at: string; lugar: string } | null; marcaRoja?: boolean; programada?: string | null }
/** Lee la página de resultado de una búsqueda (una guía). */
export function leerPaginaEstafeta(html: string): PaginaEstafeta {
  const s = txt(html)
  const wb = /data-shipment-index="([0-9A-Z]{22})"/.exec(s)?.[1] ?? null
  const rec = /Recibió:\s*<span[^>]*>([\s\S]*?)<\/span>/.exec(s)
  const recibio = rec ? limpiaHtml(rec[1]).replace(/^[A-Z0-9]{2,5}:\s*/, '').slice(0, 120) || null : null
  const nom = /class="stateDescription [^"]*fontColorCurrentProcess"\s*>([\s\S]*?)<\/p>/.exec(s)
  const msg = /fontColorCurrentProcessMessage"[^>]*>([\s\S]*?)<\/p>/.exec(s)
  let actual: PaginaEstafeta['actual'] = null
  if (nom) {
    const nombre = limpiaHtml(nom[1]).replace(/\s*Ver Dirección$/i, '')
    const m = /^(\d{1,2}:\d{2})\s+(\d{2}\/\d{2}\/\d{4})\s*(.*)$/.exec(msg ? limpiaHtml(msg[1]) : '')
    if (nombre) actual = { nombre, at: m ? fechaPublicaEstafeta(m[2], m[1]) : '', lugar: m ? m[3].slice(0, 160) : '' }
  }
  // Etapa marcada en ROJO por Estafeta (clases errorStatusBg / stateErrorInfo): solo aparecen cuando hay un problema.
  const marcaRoja = /class="[^"]*\b(errorStatusBg|stateErrorInfo)\b/.test(s)
  const fp = /id="date" name="date">\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(s)
  return { waybill: wb, recibio, actual, marcaRoja, programada: fp ? `${fp[3]}-${fp[2]}-${fp[1]}` : null }
}
// Lo que Estafeta escribe cuando todo va normal. Regla de Alberto: lo que NO sea tránsito, ruta, sucursal o entregado
// es incidencia (intento fallido, rechazo, faltan datos…).
const ESTAFETA_NORMAL = /recibid|tr[aá]nsito|llegada|arrib|centro (operativo|de int)|proceso de entrega|ruta de entrega|reparto|disponible en|entregad|salida|sali[oó]|recolect|documentad|en camino|ocurre|embarcad|asignad|despach/i
export function esMovimientoNormalEstafeta(descripcion: string): boolean { return ESTAFETA_NORMAL.test(descripcion) }
/** Lee el historial (GetTrackingItemHistory): días con sus movimientos (hora · lugar · qué pasó). */
export function eventosHistorialEstafeta(html: string): { at: string; description: string; location?: string }[] {
  const out: { at: string; description: string; location?: string }[] = []
  let dia = ''
  const re = /<div class="historyEventBottom\s*">\s*(\d{2}\/\d{2}\/\d{4})\s*<\/div>|<div class="row eventInfo">([\s\S]*?<\/div>)\s*<\/div>/g
  const h = txt(html)
  for (let m = re.exec(h); m; m = re.exec(h)) {
    if (m[1]) { dia = m[1]; continue }
    const cols = [...m[2].matchAll(/<div class="col-[^"]*">([\s\S]*?)<\/div>/g)].map((c) => limpiaHtml(c[1]))
    if (cols.length < 3 || !dia) continue
    const at = fechaPublicaEstafeta(dia, cols[0])
    if (at && cols[2]) out.push({ at, description: cols[2].slice(0, 300), ...(cols[1] ? { location: cols[1].slice(0, 160) } : {}) })
  }
  return out
}
/** Junta la búsqueda y el historial en el resumen neutral. Sin estado reconocible → «sin eventos». */
export function resumenEstafetaPublico(pagina: PaginaEstafeta, historial: { at: string; description: string; location?: string }[]): ResumenRastreo {
  const vistos = new Set<string>()
  const eventos = [...historial, ...(pagina.actual?.at ? [{ at: pagina.actual.at, description: pagina.actual.nombre, location: pagina.actual.lugar || undefined }] : [])]
    .map((e) => ({ ...e, code: 'WEB', estado: estadoEstafeta('', e.description) }))
    .filter((e) => { const k = `${e.at}|${e.description.toLowerCase()}`; if (vistos.has(k)) return false; vistos.add(k); return true })
    .sort((a, b) => a.at.localeCompare(b.at))
  let estadoActual: EstadoRastreo | null = pagina.actual ? estadoEstafeta('', pagina.actual.nombre) : null
  const ultimoMov = eventos.length ? eventos[eventos.length - 1] : null
  if (estadoActual !== 'entregado' && (pagina.marcaRoja || (ultimoMov && !esMovimientoNormalEstafeta(ultimoMov.description)))) estadoActual = 'incidencia'
  else if (estadoActual === 'en_transito' && ultimoMov && ultimoMov.estado === 'en_sucursal') estadoActual = 'en_sucursal'
  if (!eventos.length && !estadoActual) return { estado: 'sin_eventos', descripcion: null, firmadoPor: null, entregadoAt: null, eventos: [], promesa: pagina.programada ?? null }
  const entrega = [...eventos].reverse().find((e) => e.estado === 'entregado')
  // El estado lo manda la barra de Estafeta (lo que ve el cliente); el historial solo lo detalla.
  const estado: EstadoRastreo = estadoActual ?? eventos[eventos.length - 1].estado
  const ultimo = eventos[eventos.length - 1]
  const esEntregado = estado === 'entregado'
  return {
    estado,
    descripcion: (esEntregado ? (entrega?.description ?? pagina.actual?.nombre) : (ultimo?.description ?? pagina.actual?.nombre)) || null,
    firmadoPor: esEntregado ? pagina.recibio : null,
    entregadoAt: esEntregado ? (entrega?.at ?? pagina.actual?.at ?? null) || null : null,
    eventos: eventos.map(({ at, code, description, location }) => ({ at, code, description, ...(location ? { location } : {}) })),
    promesa: pagina.programada ?? null,
  }
}

// ── RETRASO (8 dic 2026, regla de Alberto) ───────────────────────────────────────────────────────────────
// a) El día que debía llegar, después de las 3:30 pm (hora de Culiacán) y todavía no sale a reparto ni está en sucursal.
// b) Un día entero sin movimiento (no cuentan los domingos: la paquetería no se mueve).
// Devuelve el motivo o null. Entregado, incidencia (ya avisó) y en sucursal (espera al cliente) no son retraso.
const CULIACAN_MS = -7 * 3600_000   // America/Mazatlan, sin horario de verano
export function motivoRetraso(p: { estado: EstadoRastreo | null; ultimoEventoAt: string | null; despachadoAt: string | null; promesa: string | null }, ahora: Date): string | null {
  if (p.estado === 'entregado' || p.estado === 'incidencia' || p.estado === 'en_sucursal') return null
  const local = new Date(ahora.getTime() + CULIACAN_MS)
  const hoy = local.toISOString().slice(0, 10), minutos = local.getUTCHours() * 60 + local.getUTCMinutes()
  // La promesa guardada es «día X 01:00 UTC»: se toma el día X tal cual (nunca adelanta un retraso).
  const promesa = p.promesa && /^\d{4}-\d{2}-\d{2}/.test(p.promesa) ? p.promesa.slice(0, 10) : null
  if (promesa && p.estado !== 'en_reparto' && (hoy > promesa || (hoy === promesa && minutos >= 15 * 60 + 30))) {
    return hoy > promesa ? `Debía llegar el ${promesa.split('-').reverse().join('/')} y aún no sale a reparto` : 'Hoy debía llegar y después de las 3:30 pm aún no sale a reparto'
  }
  const desde = Date.parse(p.ultimoEventoAt ?? p.despachadoAt ?? '')
  if (Number.isNaN(desde)) return null
  let horas = 0
  for (let t = desde; t < ahora.getTime(); t += 3600_000) if (new Date(t + CULIACAN_MS).getUTCDay() !== 0) horas++
  return horas >= 24 ? 'Un día entero sin movimiento en la paquetería' : null
}
