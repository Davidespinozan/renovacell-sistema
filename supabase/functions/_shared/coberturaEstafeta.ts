// COBERTURA ESTAFETA (8 dic 2026, regla de Alberto) · la página pública «Frecuencia de entrega» de Estafeta
// (estafeta.com → frecuenciaentregasitecorecms.azurewebsites.net), con origen = nuestro C.P. de envíos. Dice qué días
// entregan en ese C.P., si es «ocurre forzoso» (solo sucursal), si cobra reexpedición y qué servicios hay (Día Sig., 2 Días,
// Terrestre…). Lo ofrecido trae una palomita (palomitaBloque2.jpg); lo que no, viene sin ella.
// Módulo PURO (sin red): lo prueba vitest. Si Estafeta cambia la página, devuelve ok:false (nunca inventa cobertura).
export const ESTAFETA_FRECUENCIA = 'https://frecuenciaentregasitecorecms.azurewebsites.net'
export interface CoberturaEstafeta {
  ok: boolean
  error?: string
  cp?: string; municipio?: string; estado?: string; plaza?: string
  frecuencia?: string; ocurreForzoso?: boolean; reexpedicion?: boolean
  dias?: string[]; servicios?: string[]; diaSiguiente?: boolean
}
const limpio = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const PALOMITA = /palomitaBloque2/
function campo(html: string, etiqueta: RegExp): string {
  const m = new RegExp(`<strong>\\s*${etiqueta.source}[\\s\\S]*?<div class="col-md-12 noEsInput[^"]*"[^>]*>([\\s\\S]*?)</div>`, 'i').exec(html)
  return m ? limpio(m[1]) : ''
}
/** Lista de un bloque (Días de Entrega / Servicios Ofrecidos): pares etiqueta + celda con o sin palomita. */
function bloque(html: string, titulo: RegExp): string[] {
  const i = html.search(new RegExp(`<h4[^>]*>\\s*${titulo.source}`, 'i'))
  if (i < 0) return []
  const resto = html.slice(i)
  const cuerpo = resto.slice(resto.indexOf('</h4>') + 5)
  const fin = cuerpo.search(/<h4|Costos Adicionales/i)
  const trozo = fin >= 0 ? cuerpo.slice(0, fin) : cuerpo
  const celdas = [...trozo.matchAll(/<div class="col-md-6 col-xs-6">([\s\S]*?)<\/div>/g)].map((m) => m[1])
  const out: string[] = []
  for (let k = 0; k + 1 < celdas.length; k += 2) {
    const etiqueta = limpio(celdas[k])
    if (etiqueta && PALOMITA.test(celdas[k + 1])) out.push(etiqueta)
  }
  return out
}
export function leerFrecuenciaEstafeta(html: string): CoberturaEstafeta {
  const s = String(html ?? '')
  if (/No existe o es inv[aá]lido/i.test(limpio(s))) return { ok: false, error: 'Estafeta no reconoce ese código postal.' }
  if (/postal origen no existe/i.test(limpio(s))) return { ok: false, error: 'Estafeta no reconoce nuestro código postal de origen.' }
  if (!/Modalidad de entrega/i.test(s)) return { ok: false, error: 'Estafeta no devolvió la frecuencia de entrega.' }
  const dias = bloque(s, /D(?:&#237;|í)as de Entrega/i)
  const servicios = bloque(s, /Servicios Ofrecidos/i)
  return {
    ok: true,
    cp: campo(s, /C(?:&#243;|ó)digo Postal:/), estado: campo(s, /Estado/), municipio: campo(s, /Delegaci(?:&#243;|ó)n:/), plaza: campo(s, /Plaza/),
    frecuencia: campo(s, /Frecuencia/), ocurreForzoso: /^s[ií]/i.test(campo(s, /Ocurre Forzoso/)),
    reexpedicion: /Costos de Reexpedici(?:&#243;|ó)n[\s\S]{0,400}?noEsInput[^>]*>\s*S[ií]/i.test(s),
    dias, servicios, diaSiguiente: servicios.some((x) => /d[ií]a sig/i.test(x)),
  }
}
