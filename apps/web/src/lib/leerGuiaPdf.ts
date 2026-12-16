// LEER LA GUÍA EN PDF (4 dic 2026, Alberto: «en las de T1 y Estafeta que me deje subir la guía y que solo detecte todo»).
// Lector mínimo de PDF, sin librerías: saca el texto de las etiquetas que generan DHL (MyDHL, también las que salen de T1)
// y Estafeta, y de ese texto la paquetería, el número de guía, el servicio, el peso y el C.P. destino.
// - Flujos FlateDecode (DecompressionStream 'deflate' = zlib, nativo del navegador).
// - Cifrado estándar RC4 (V1/V2, R2/R3) con contraseña de usuario vacía: así vienen las de Estafeta (se abren sin clave).
// - Texto: operadores Tj / TJ / ' / " con cadenas literales o hexadecimales; fuentes estándar (WinAnsi ≈ latin1).
// Lo que no se pueda leer regresa `null`: la pantalla sigue pidiendo el número a mano.

// ---------- MD5 (RFC 1321) ----------
const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)
export function md5(msg: Uint8Array): Uint8Array {
  const len = msg.length, nBlk = ((len + 8) >> 6) + 1
  const w = new Uint32Array(nBlk * 16)
  for (let i = 0; i < len; i++) w[i >> 2] |= msg[i] << ((i % 4) * 8)
  w[len >> 2] |= 0x80 << ((len % 4) * 8)
  w[nBlk * 16 - 2] = (len * 8) >>> 0
  w[nBlk * 16 - 1] = Math.floor(len / 0x20000000)
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  for (let b = 0; b < nBlk; b++) {
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let F: number, g: number
      if (i < 16) { F = (B & C) | (~B & D); g = i } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 } else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      const t = D; D = C; C = B
      const x = (A + F + K[i] + w[b * 16 + g]) >>> 0
      B = (B + ((x << S[i]) | (x >>> (32 - S[i])))) >>> 0
      A = t
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0
  }
  const out = new Uint8Array(16)
  ;[a0, b0, c0, d0].forEach((v, i) => { for (let j = 0; j < 4; j++) out[i * 4 + j] = (v >>> (8 * j)) & 0xff })
  return out
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256); for (let i = 0; i < 256; i++) s[i] = i
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]] }
  const out = new Uint8Array(data.length)
  for (let k = 0, i = 0, j = 0; k < data.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[k] = data[k] ^ s[(s[i] + s[j]) & 255] }
  return out
}

const PAD = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a])
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s }
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255)
const concat = (...xs: Uint8Array[]) => { const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length } return o }

/** Lee una cadena PDF literal «( … )» desde `i` (en el paréntesis). Regresa los bytes y el índice siguiente. */
function literal(src: string, i: number): [Uint8Array, number] {
  const out: number[] = []; let depth = 1; i++
  while (i < src.length && depth > 0) {
    const c = src[i]
    if (c === '\\') {
      const n = src[i + 1]
      const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 }
      if (n in esc) { out.push(esc[n]); i += 2; continue }
      if (/[0-7]/.test(n)) { let o = ''; let k = i + 1; while (k < i + 4 && /[0-7]/.test(src[k])) o += src[k++]; out.push(parseInt(o, 8) & 255); i = k; continue }
      if (n === '\r' || n === '\n') { i += n === '\r' && src[i + 2] === '\n' ? 3 : 2; continue }
      i += 2; continue
    }
    if (c === '(') depth++
    else if (c === ')') { depth--; if (depth === 0) { i++; break } }
    out.push(c.charCodeAt(0) & 255); i++
  }
  return [Uint8Array.from(out), i]
}
const hexa = (h: string) => { const t = h.replace(/[^0-9a-f]/gi, ''); const p = t.length % 2 ? t + '0' : t; return Uint8Array.from(p.match(/../g) ?? [], (x) => parseInt(x, 16)) }

/** Valor de una cadena (literal o hex) en un diccionario: «/O (…)» o «/O <…>». */
function cadenaDe(dict: string, clave: string): Uint8Array | null {
  const m = new RegExp(`/${clave}\\s*([(<])`).exec(dict)
  if (!m) return null
  const at = m.index + m[0].length - 1
  if (m[1] === '(') return literal(dict, at)[0]
  const fin = dict.indexOf('>', at); return hexa(dict.slice(at + 1, fin))
}

async function inflar(b: Uint8Array): Promise<Uint8Array | null> {
  try {
    const ds = new DecompressionStream('deflate')
    const w = ds.writable.getWriter(); void w.write(b as unknown as BufferSource).catch(() => {}); void w.close().catch(() => {})
    const chunks: Uint8Array[] = []; const r = ds.readable.getReader()
    for (;;) { const { value, done } = await r.read(); if (done) break; chunks.push(value) }
    return concat(...chunks)
  } catch { return null }
}

/** Texto del PDF en orden de aparición (una línea por cadena mostrada). */
export async function textoDePdf(buf: ArrayBuffer | Uint8Array): Promise<string> {
  const raw = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const src = latin1(raw)
  // ¿Cifrado? (trailer /Encrypt n g R → diccionario /Filter /Standard)
  let llave: Uint8Array | null = null
  const enc = /\/Encrypt\s+(\d+)\s+(\d+)\s+R/.exec(src)
  if (enc) {
    const od = new RegExp(`(?:^|[^0-9])${enc[1]}\\s+${enc[2]}\\s+obj([\\s\\S]*?)endobj`).exec(src)?.[1] ?? ''
    const V = Number(/\/V\s+(\d+)/.exec(od)?.[1] ?? 0), R = Number(/\/R\s+(\d+)/.exec(od)?.[1] ?? 0)
    if (!/\/Standard/.test(od) || V > 2 || R > 3) throw new Error('cifrado_no_soportado')
    const O = cadenaDe(od, 'O'), P = Number(/\/P\s+(-?\d+)/.exec(od)?.[1] ?? 0)
    const idm = /\/ID\s*\[\s*([(<])/.exec(src)
    const id = idm ? (idm[1] === '(' ? literal(src, idm.index + idm[0].length - 1)[0] : hexa(src.slice(idm.index + idm[0].length, src.indexOf('>', idm.index + idm[0].length)))) : new Uint8Array()
    const n = R >= 3 ? Number(/\/Length\s+(\d+)/.exec(od)?.[1] ?? 128) / 8 : 5
    if (!O) throw new Error('cifrado_no_soportado')
    const p4 = Uint8Array.from([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255])
    let h = md5(concat(PAD, O.subarray(0, 32), p4, id))
    if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n))
    llave = h.subarray(0, n)
  }
  const lineas: string[] = []
  const re = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)\bstream\r?\n/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const dict = m[3]
    const corte = dict.indexOf('endobj')   // un objeto sin flujo: se sigue desde el siguiente objeto
    if (corte >= 0) { re.lastIndex = m.index + m[0].indexOf(m[3]) + corte + 6; continue }
    const ini = m.index + m[0].length
    const lenDirecto = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict)
    let fin = lenDirecto ? ini + Number(lenDirecto[1]) : src.indexOf('endstream', ini)
    if (fin < ini || fin > src.length) fin = src.indexOf('endstream', ini)
    if (fin < 0) break
    re.lastIndex = Math.max(re.lastIndex, fin)
    if (/\/Subtype\s*\/Image|\/Type\s*\/XObject|\/Type\s*\/(?:XRef|ObjStm|Metadata)/.test(dict)) continue
    let datos = raw.subarray(ini, fin)
    if (llave) {
      const on = Number(m[1]), gn = Number(m[2])
      const k = md5(concat(llave, Uint8Array.from([on & 255, (on >> 8) & 255, (on >> 16) & 255, gn & 255, (gn >> 8) & 255]))).subarray(0, Math.min(llave.length + 5, 16))
      datos = rc4(k, datos)
    }
    const flujo = /\/FlateDecode/.test(dict) ? await inflar(datos) : /\/Filter/.test(dict) ? null : datos
    if (!flujo) continue
    const t = latin1(flujo)
    if (!/T[jJ]|['"]/.test(t)) continue
    lineas.push(...textoDeContenido(t))
  }
  return lineas.join('\n')
}

/** Cadenas mostradas por un flujo de contenido. Cada Tj/'/" es una línea; un TJ junta sus partes. */
export function textoDeContenido(t: string): string[] {
  const out: string[] = []
  let i = 0, partes: Uint8Array[] = [], enArreglo = false, pendientes: Uint8Array[] = []
  while (i < t.length) {
    const c = t[i]
    if (c === '(') { const [b, j] = literal(t, i); (enArreglo ? partes : pendientes).push(b); i = j; continue }
    if (c === '<' && t[i + 1] !== '<') { const j = t.indexOf('>', i); (enArreglo ? partes : pendientes).push(hexa(t.slice(i + 1, j))); i = j + 1; continue }
    if (c === '[') { enArreglo = true; partes = []; i++; continue }
    if (c === ']') { enArreglo = false; pendientes = [concat(...partes)]; i++; continue }
    if (c === '%') { const j = t.indexOf('\n', i); i = j < 0 ? t.length : j; continue }
    if (/[A-Za-z'"]/.test(c)) {
      let j = i; while (j < t.length && /[A-Za-z*'"]/.test(t[j])) j++
      const op = t.slice(i, j)
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') { const s = latin1(concat(...pendientes)).replace(/\s+/g, ' ').trim(); if (s) out.push(s) }
      pendientes = []; i = j; continue
    }
    i++
  }
  return out
}

export interface GuiaLeida {
  paqueteria: 'DHL' | 'Estafeta'
  guia: string
  servicio: string | null
  pesoKg: number | null
  cpDestino: string | null
  fecha: string | null
  /** Todo el texto de la etiqueta (para revisar a nombre de quién va). Solo lo pone leerGuiaPdf. */
  texto?: string
}

/** 16 dic 2026 (Toño: «ponen quién recibe pero la guía sale a nombre del cliente») · ¿la etiqueta trae ese nombre?
 *  Sin acentos ni mayúsculas; basta con 2 palabras del nombre (o la única que tenga). */
export function nombreEnGuia(texto: string, nombre: string): boolean {
  const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  const palabras = new Set(norm(texto).split(/[^A-Z0-9Ñ]+/).filter(Boolean))
  const del = norm(nombre).replace(/^\s*NOMBRES?\s*:/, '').split(/[^A-Z0-9Ñ]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w))
  if (!del.length) return true
  return del.filter((w) => palabras.has(w)).length >= Math.min(2, del.length)
}

/** De ese texto: paquetería y número de guía (lo indispensable) + servicio, peso, C.P. destino y fecha si aparecen. */
export function datosDeGuia(texto: string): GuiaLeida | null {
  const t = texto.replace(/\r/g, '')
  const peso = (re: RegExp) => { const x = re.exec(t); return x ? Number(x[1].replace(',', '.')) : null }
  const dhl = /WAYBILL[ ]*(\d{2}(?:[ ]?\d){8})\b/i.exec(t)
  if (dhl) {
    const guia = dhl[1].replace(/\s+/g, '')
    const to = /(?:^To|^Receiver)\s*:([\s\S]*?)(?=^Shipper|^Origin:|^MX-|(?![\s\S]))/m.exec(t)?.[1] ?? ''
    const cp = /\b(\d{5})\b(?=\s+[A-Za-zÁÉÍÓÚáéíóúñÑ])/.exec(to)?.[1] ?? null
    const serv = /^(?:\[[A-Z]\]\s*)?((?:EXPRESS|ECONOMY|DOMESTIC)[A-Z0-9: ]*?)\s*(?:\(\w+\))?\s*$/m.exec(t)?.[1]?.trim() ?? null
    return { paqueteria: 'DHL', guia, servicio: serv, pesoKg: peso(/(\d+(?:[.,]\d+)?)\s*kg\b/i), cpDestino: cp, fecha: /(\d{4}-\d{2}-\d{2})\s+MyDHL/.exec(t)?.[1] ?? null }
  }
  const est = /C[óo]digo de Rastreo:?\s*(\d{10})\b/i.exec(t) ?? (/ESTAFETA|VASCONCELOS NO\. 105/i.test(t) ? /\b([0-9A-Z]{22})\b/.exec(t) : null)
  if (est) {
    const cps = [...t.matchAll(/CP:\s*(\d{5})/g)].map((x) => x[1])
    const serv = /^(Dia Sig\.?|D[ií]a Siguiente|2 D[ií]as|Terrestre|Terr\.?|11:30)/im.exec(t)?.[1] ?? null
    return { paqueteria: 'Estafeta', guia: est[1], servicio: serv ? serv.replace(/^Dia Sig\.?$/i, 'Día siguiente') : null, pesoKg: peso(/(\d+(?:[.,]\d+)?)\s*KG\b/i), cpDestino: cps.length > 1 ? cps[cps.length - 1] : null, fecha: null }
  }
  return null
}

/** Todo junto: archivo → datos de la guía (o null si no es una etiqueta que sepamos leer). */
export async function leerGuiaPdf(archivo: Blob): Promise<GuiaLeida | null> {
  try {
    const texto = await textoDePdf(new Uint8Array(await archivo.arrayBuffer()))
    const d = datosDeGuia(texto)
    return d ? { ...d, texto } : null
  } catch { return null }
}
