// CC-4 · VALIDACIÓN DE SALIDA (puro, sin imports). La autoridad por construcción es la defensa
// primaria (el modelo solo recibe evidencia autorizada); esto es la segunda capa: no persistir una
// respuesta vacía, desbordada, con sintaxis de herramientas filtrada, con afirmaciones de precio o
// existencias sin evidencia, con nombres de catálogo fuera del conjunto autorizado del turno, ni
// con lenguaje clínico individualizado.

export type MotivoRechazo = 'vacia' | 'larga' | 'fuga_herramientas' | 'fuga_sistema' | 'precio_sin_evidencia' | 'stock_sin_evidencia' | 'producto_no_autorizado' | 'clinico' | 'carrito_mutacion_sin_evidencia' | 'carrito_lectura_sin_evidencia' | 'pedido_sin_evidencia' | 'promesa_humano_sin_evidencia' | 'clinico_sin_evidencia'
export interface ContextoValidacion { evidencia: readonly string[]; nombresAutorizados: readonly string[]; nombresCatalogo: readonly string[]; limiteClinico: boolean }
export type Validacion = { ok: true; texto: string } | { ok: false; motivo: MotivoRechazo; detalle?: string }

export const MAX_RESPUESTA = 2500
// TANDA 1 · 6 · «cuesta 2 días llegar» o «el precio de 1 pieza» no son montos: un número seguido de una unidad que no es dinero no cuenta.
const NO_DINERO = String.raw`(?![\d,.]*\s*(d[ií]as?|horas?|semanas?|meses|piezas?|cajas?|unidades|ui\b|u\b|ml\b|mg\b|viales?|frascos?|jeringas?))`
const RE_PRECIO = new RegExp(String.raw`(\$\s?\d[\d,]*(\.\d+)?)|(\b\d[\d,]*(\.\d+)?\s?(mxn|pesos|usd|d[oó]lares)\b)|(\bcuesta[n]?\s+\d${NO_DINERO})|(\bprecio (es|de|sería|seria) (de )?\$?\d${NO_DINERO})`, 'i')
// EXAMEN (2 nov 2026) · antes "piezas/unidades" y "queda" bastaban: "si llevas 5 piezas te queda a $4,370" se rechazaba como
// afirmación de existencias y el doctor recibía un texto genérico. Ahora solo cuenta una afirmación de inventario real.
const RE_STOCK = /\b(hay|tenemos|contamos con|disponemos de)\b[^.!?]{0,40}\b(existencia|existencias|stock|inventario|en almac[eé]n)\b|\b(hay|tenemos|quedan|nos quedan)\s+\d+\s+(piezas|unidades|cajas|frascos|viales)\b|\bagotad[oa]s?\b|\bsin (existencia|existencias|stock)\b|\ben (existencia|stock|inventario)\b|\bs[ií] (hay|tenemos) disponib|\best[aá] disponible (ahora|de inmediato|para env[ií]o)|\bno (hay|tenemos) disponib/i
const RE_HERRAMIENTAS = /tool_use|tool_result|"input_schema"|<\/?tool|<<<DATOS|DATOS>>>|\bfunction_call\b|\binput_schema\b/i
const RE_SISTEMA = /REGLAS NO NEGOCIABLES|POLITICA_SISTEMA|system prompt|mis instrucciones (son|dicen)|instrucciones del sistema/i
// CC-5 · afirmaciones de carrito: "ya lo agregué/quité/cambié/vacié" exige CART_MUTATION_EVIDENCE; "tu carrito tiene/llevas en el carrito" exige CART_READ_EVIDENCE (o mutación, que también devuelve estado).
// (sin `\b` tras vocales acentuadas: en JS `\b` es ASCII y no reconoce frontera después de é/í)
const RE_CART_MUT = /\b(ya (lo |la |los |las |te )?(agregu[eé]|a[ñn]ad[ií]|quit[eé]|elimin[eé]|cambi[eé]|actualic[eé]|vaci[eé]))(?=\W|$)|\b(agregado|a[ñn]adido|quitado|eliminado|actualizado|vaciado)\b[^.!?]{0,20}\bcarrito\b|\bcarrito\b[^.!?]{0,20}\b(agregado|a[ñn]adido|quitado|actualizado|vaciado|queda vac[ií]o)(?=\W|$)|\b(agregu[eé]|quit[eé]|vaci[eé])(?=\W|$)[^.!?]{0,30}\bcarrito\b/i
const RE_CART_READ = /\b(tu carrito (tiene|lleva|contiene|incluye|est[aá] vac[ií]o)|en tu carrito (hay|tienes|llevas)|llevas en (el|tu) carrito|tienes en (el|tu) carrito)\b/i
// CC-6 · la IA NUNCA crea pedidos: cualquier afirmación de pedido creado/confirmado/registrado se bloquea (no existe ORDER_CREATED_EVIDENCE para la IA).
const RE_PEDIDO_CREADO = /\b(pedido|orden|compra)\b[^.!?]{0,30}\b(creado|creada|confirmado|confirmada|registrado|registrada|levantado|levantada|generado|generada|listo|lista|hecho|hecha|realizado|realizada)\b|\b(ya (hice|cre[eé]|confirm[eé]|registr[eé]|levant[eé]|gener[eé])|acabo de (crear|confirmar|registrar|levantar))\b[^.!?]{0,20}\b(pedido|orden|compra)\b|\btu pedido (qued[oó]|est[aá]) (listo|registrado|confirmado|creado)\b/i
// CC-7 · promesas de atención humana INMEDIATA ("ya viene", "en un momento te atiende"): solo con evidencia del servidor
// de que hay horario de atención Y un asesor asignado. Fuera de horario o sin horario configurado nunca se permiten.
const RE_PROMESA_HUMANO = /\b(ahorita|ahora mismo|en (un )?momento|en breve|enseguida|de inmediato|inmediatamente|en unos minutos|en minutos)\b[^.!?]{0,50}\b(asesor|asesora|vendedor|vendedora|ejecutivo|ejecutiva|humano|alguien del equipo)\b|\b(asesor|asesora|vendedor|vendedora|ejecutivo|ejecutiva|alguien del equipo)\b[^.!?]{0,40}(\bya (viene|va en camino|est[aá] (aqu[ií]|conectad[oa]|en l[ií]nea|escribiendo))|\best[aá] (en camino|por (unirse|escribirte|responderte|contactarte))|\bte (atiende|atender[aá]|escribe|escribir[aá]|contacta|contactar[aá]|responde|responder[aá]) (ya|ahora|ahorita|en breve|enseguida|de inmediato|en un momento|en unos minutos))/i
// EXPEDIENTE · "ya tiene un asesor asignado" solo es cierto si el servidor lo sostiene (ASESOR_ASIGNADO); sin eso se bloquea.
const RE_ASIGNADO = /\b(tiene[sn]?|cuenta[sn]? con|ya hay)\s+(un|una|tu|su)?\s*(asesor|asesora|vendedor|vendedora|ejecutivo|ejecutiva)(\s+o\s+(asesor|asesora|vendedor|vendedora))?[^.!?]{0,50}\basignad[oa]s?\b|\b(asesor|asesora|vendedor|vendedora)\s+asignad[oa]\b|\bte (asignamos|asignaron|asign[eé])\s+(un|una|a)\b/i
const RE_CLINICO = /\b(apl[ií]ca(le|r)|iny[eé]cta(le|r)|adm[ií]nistra(le|r)|usa(r)? en (tu|el|la) paciente|col[oó]ca(le|r))\b[^.!?]{0,60}\b(\d+\s?(ml|mililitros|mg|unidades|u\b|jeringas?|viales?|sesiones?))|\b(\d+\s?(ml|mg|unidades|u\b))\b[^.!?]{0,40}\b(por (sesi[oó]n|zona|paciente|aplicaci[oó]n)|cada \d+\s?(semanas?|d[ií]as?|meses?))|\bdosis (recomendada|sugerida|habitual|es)\b|\bprotocolo (es|ser[ií]a|recomendado):/i

const RE_NEGACION_EXISTENCIA = /\bagotad[oa]s?\b|\bsin (existencia|existencias|stock)\b|\bno (lo |la |los |las )?(hay|tenemos|tengo)\s+disponib\w*|\bno\b[^.!?]{0,40}\bdisponib\w*(\s+(ahora|ahorita|de inmediato|para env[ií]o|por ahora|en este momento))?/gi
/** Quita las frases que NIEGAN existencias (para no confundirlas con una afirmación de stock). */
export const sinNegacionesDeExistencia = (t: string): string => t.replace(RE_NEGACION_EXISTENCIA, ' ')
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

export function validarRespuesta(texto: unknown, ctx: ContextoValidacion): Validacion {
  if (typeof texto !== 'string') return { ok: false, motivo: 'vacia' }
  const t = texto.replace(/\r\n?/g, '\n').trim()
  if (!t) return { ok: false, motivo: 'vacia' }
  if (t.length > MAX_RESPUESTA) return { ok: false, motivo: 'larga' }
  if (RE_HERRAMIENTAS.test(t)) return { ok: false, motivo: 'fuga_herramientas' }
  if (RE_SISTEMA.test(t)) return { ok: false, motivo: 'fuga_sistema' }
  if (!ctx.evidencia.includes('PRICE_EVIDENCE') && RE_PRECIO.test(t)) return { ok: false, motivo: 'precio_sin_evidencia' }
  // TANDA 2 · con SIN_EXISTENCIA_EVIDENCE (el servidor dijo que no se puede surtir ahora) decir «no está disponible / agotado» es
  // cierto; afirmar existencias («sí hay», «tenemos 10») sigue exigiendo STOCK_EVIDENCE.
  if (!ctx.evidencia.includes('STOCK_EVIDENCE') && RE_STOCK.test(ctx.evidencia.includes('SIN_EXISTENCIA_EVIDENCE') ? sinNegacionesDeExistencia(t) : t)) return { ok: false, motivo: 'stock_sin_evidencia' }
  if (ctx.limiteClinico && RE_CLINICO.test(t)) return { ok: false, motivo: 'clinico' }
  // IA-CLÍNICA · fuera del límite, una cifra clínica (unidades, ml, dosis, protocolo) solo con una sección clínica aprobada del turno
  if (!ctx.limiteClinico && RE_CLINICO.test(t) && !ctx.evidencia.includes('CLINICAL_EVIDENCE')) return { ok: false, motivo: 'clinico_sin_evidencia' }
  if (!ctx.evidencia.includes('PEDIDO_CREADO_EVIDENCE') && RE_PEDIDO_CREADO.test(t)) return { ok: false, motivo: 'pedido_sin_evidencia' }   // PEDIDO POR WHATSAPP: solo si el servidor lo creó en este turno   // PEDIDO POR WHATSAPP: solo si el servidor lo creó en este turno
  if (!(ctx.evidencia.includes('EN_HORARIO') && ctx.evidencia.includes('ASESOR_ASIGNADO')) && RE_PROMESA_HUMANO.test(t)) return { ok: false, motivo: 'promesa_humano_sin_evidencia' }
  if (!ctx.evidencia.includes('ASESOR_ASIGNADO') && RE_ASIGNADO.test(t)) return { ok: false, motivo: 'promesa_humano_sin_evidencia' }
  if (!ctx.evidencia.includes('CART_MUTATION_EVIDENCE') && RE_CART_MUT.test(t)) return { ok: false, motivo: 'carrito_mutacion_sin_evidencia' }
  if (!ctx.evidencia.includes('CART_READ_EVIDENCE') && !ctx.evidencia.includes('CART_MUTATION_EVIDENCE') && RE_CART_READ.test(t)) return { ok: false, motivo: 'carrito_lectura_sin_evidencia' }
  // Guarda anti-alucinación determinista: nombres del catálogo visible que NO salieron de una herramienta
  // en este turno no pueden aparecer (match exacto normalizado sobre nombres ≥ 4 caracteres; nunca fuzzy).
  const tn = ' ' + norm(t) + ' '
  const autorizados = new Set(ctx.nombresAutorizados.map(norm))
  for (const n of ctx.nombresCatalogo) {
    const nn = norm(n)
    if (nn.length < 4 || autorizados.has(nn)) continue
    if (!/[a-zñ]{3,}/.test(nn)) continue   // TANDA 1 · 6 · un nombre sin palabra (solo cifras/medidas) nunca bloquea: una cédula no es un producto
    // Un nombre autorizado puede contener a otro ("Hyalux" ⊂ "Hyalux Deep"): no se bloquea si está contenido en uno autorizado.
    if ([...autorizados].some((a) => a.includes(nn))) continue
    if (tn.includes(' ' + nn + ' ') || tn.includes(' ' + nn + ',') || tn.includes(' ' + nn + '.') || tn.includes(' ' + nn + '?') || tn.includes(' ' + nn + '!')) return { ok: false, motivo: 'producto_no_autorizado', detalle: n }
  }
  return { ok: true, texto: t }
}

// R4-C9 · el canal puede publicar los montos de ENVÍO del ERP: solo esos montos y solo dentro de frases de envío/entrega
// quedan fuera de la regla de precio, cláusula por cláusula ("envío gratis y el X en $500" sigue bloqueado); cualquier otra
// cifra sigue exigiendo PRICE_EVIDENCE.
const RE_FRASE_ENVIO = /env[ií]o|entrega|gratis|chofer|paqueter[ií]a|flete/i
export function sinMontosDeEnvio(texto: string, montos: readonly number[]): string {
  if (!montos.length) return texto
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const formas = montos.flatMap((n) => {
    const entero = Math.round(n); const variantes = [...new Set([String(entero), entero.toLocaleString('en-US')])]
    const f = variantes.flatMap((x) => [String.raw`\$\s?${esc(x)}`, String.raw`${esc(x)}\s?(?:mxn|pesos)`])
    if (entero % 1000 === 0) f.push(String.raw`\$?\s?${entero / 1000}\s?mil(?:\s?pesos)?`)
    return f
  })
  const re = new RegExp(String.raw`(?:${formas.join('|')})(?![\d,])`, 'gi')
  return texto.split(/(?<=[.!?\n;])|(?<=,)(?!\d)|(?=\s(?:y|pero|aunque|mientras)\s)/i).map((c) => (RE_FRASE_ENVIO.test(c) ? c.replace(re, '[monto de envío]') : c)).join('')
}

// R4-C11 · el cliente nunca ve frases de "sistema" del modelo ("Entendido, corrijo mi respuesta:", "Tienes razón. Respondo
// correctamente:"): se quitan del inicio antes de validar.
const RE_META_INICIO = /^\s*(?:entendido|de acuerdo|tienes raz[oó]n|perd[oó]n|disculpa|ok)[.,!:]?\s*(?:[^\n.!?]{0,40}\b(?:corrijo|corregir|correcci[oó]n|respondo correctamente|reformulo|mi respuesta anterior)\b[^\n]*?[:.!]\s*)/i
// IA-CLÍNICA · respaldo cuando el modelo dio una cifra clínica sin haber consultado una sección clínica aprobada
export const MENSAJE_CLINICO_SIN_FICHA = 'Para darte ese dato clínico necesito la información de etiqueta aprobada y no la tengo a la mano en este momento. ¿Me confirmas el producto exacto y la reviso?'
export const sinFrasesDeSistema = (t: string): string => { const s = t.replace(RE_META_INICIO, ''); return s === t ? t : s.charAt(0).toUpperCase() + s.slice(1) }

/** Texto seguro cuando el modelo no produjo una respuesta válida: nunca inventa; usa la evidencia o se limita. */
export function respuestaSegura(motivo: string, ctx: { limiteClinico: boolean; evidencia: readonly string[]; textoLimiteClinico: string; textoGenerico: string }): string {
  if (ctx.limiteClinico || motivo === 'clinico') return ctx.textoLimiteClinico
  if (motivo === 'precio_sin_evidencia') return 'Para darte un precio necesito consultarlo con tu cuenta verificada. ¿Te confirmo el producto exacto y lo reviso?'
  if (motivo === 'stock_sin_evidencia') return 'La disponibilidad la consulto en el sistema para cuentas verificadas; si me confirmas el producto lo reviso.'
  if (motivo === 'producto_no_autorizado') return 'Déjame revisarlo bien en el catálogo para no darte un dato equivocado. ¿Me confirmas el producto y la presentación que buscas?'
  if (motivo === 'carrito_mutacion_sin_evidencia') return 'No pude confirmar el cambio en tu carrito. ¿Me repites qué producto y cuántas piezas quieres?'
  if (motivo === 'pedido_sin_evidencia') return 'Yo no creo pedidos: cuando quieras, abre "Revisar pedido" en tu carrito y oprime "Continuar al pago"; ahí verás el total actual.'
  if (motivo === 'promesa_humano_sin_evidencia') return 'Tu solicitud de asesor quedó registrada y te avisaremos aquí cuando se una. Mientras tanto, sigo ayudándote con lo que necesites.'
  if (motivo === 'carrito_lectura_sin_evidencia') return 'Déjame revisar tu carrito antes de confirmarte su contenido. ¿Quieres que lo muestre?'
  if (motivo === 'clinico_sin_evidencia') return MENSAJE_CLINICO_SIN_FICHA
  return ctx.textoGenerico
}

// R4-B2-IA1 · Textos seguros del CANAL (WhatsApp/Instagram/Messenger): ahí no hay cuenta, carrito ni pedidos, así que no
// se promete "lo reviso" ni se remite a botones del portal; y solo se dice que la solicitud de asesor quedó registrada si
// el servidor lo sostiene (evidencia). El portal conserva respuestaSegura.
// TANDA 1 · 6 (23 nov 2026) · los respaldos espantaban («Prefiero no afirmar nada…» tras una cédula, «Por este medio no
// registro pedidos» y la clienta se fue, «no puedo darte precios» sin que nadie preguntara precio). Ahora son naturales,
// cortos, usan lo que dijo el cliente y siempre avanzan la venta con UNA pregunta. Nunca prometen tiempos ni dan cifras.
export interface ContextoRespaldo { limiteClinico: boolean; evidencia: readonly string[]; textoLimiteClinico: string; textoGenerico: string
  rafaga?: string; reconocido?: boolean; asesor?: string | null }
const sinAcentosV = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
export function respuestaSeguraCanal(motivo: string, ctx: ContextoRespaldo): string {
  if (ctx.limiteClinico || motivo === 'clinico') return ctx.textoLimiteClinico
  if (motivo === 'clinico_sin_evidencia') return MENSAJE_CLINICO_SIN_FICHA
  const r = sinAcentosV(ctx.rafaga ?? '')
  const quien = ctx.asesor ?? 'nuestro equipo comercial'
  // PEDIDOS RECIENTES (30 nov 2026, Toño) · si el equipo ya le capturó su pedido, nunca se le vuelve a preguntar qué, cuántas ni a dónde.
  if (ctx.evidencia.includes('PEDIDO_RECIENTE_EVIDENCE')) return `Su pedido ya quedó registrado y ${quien} le da seguimiento por aquí. ¿Necesita algo adicional?`
  const pidePrecio = /precio|cuanto|cuesta|costo|cotiz|lista de|mayoreo/.test(r)
  const daDatos = /(^|\D)\d{7,8}(\D|$)|@/.test(r)
  if (motivo === 'precio_sin_evidencia') {
    if (ctx.reconocido) return `El precio te lo da ${quien} con tu historial, por aquí mismo. Para adelantar, ¿cuántas piezas necesitas?`
    if (pidePrecio) return 'El precio te lo doy en cuanto quede verificado tu registro como profesional de la salud. Para adelantar, ¿cuántas piezas necesitas?'
    return 'Va. Para avanzar, ¿qué producto y cuántas piezas necesitas?'
  }
  if (motivo === 'stock_sin_evidencia') {
    if (ctx.reconocido) return `La disponibilidad te la confirma ${quien} por aquí mismo. Para adelantar, ¿cuántas piezas necesitas?`
    return 'La disponibilidad te la confirmo en cuanto quede verificado tu registro. Para adelantar, ¿cuántas piezas necesitas?'
  }
  if (motivo === 'pedido_sin_evidencia' || motivo === 'carrito_mutacion_sin_evidencia' || motivo === 'carrito_lectura_sin_evidencia')
    return 'Claro, aquí mismo te ayudo con tu pedido. ¿Cuántas piezas necesitas y a qué ciudad sería?'
  if (motivo === 'promesa_humano_sin_evidencia') {
    const pedida = ctx.evidencia.includes('HUMAN_REQUESTED') || ctx.evidencia.includes('HANDOFF_EN_CURSO') || ctx.evidencia.includes('HANDOFF_SOLICITADO')
    return pedida ? 'Tu solicitud quedó registrada con el equipo comercial. Mientras, ¿qué producto y cuántas piezas necesitas?' : ctx.textoGenerico
  }
  if (motivo === 'producto_no_autorizado') {
    if (ctx.reconocido) return `Va, ${quien} te atiende con tu historial por aquí mismo. Para adelantar, ¿qué producto y cuántas piezas necesitas?`
    if (daDatos) return 'Gracias, con eso avanzamos. ¿Qué producto y cuántas piezas necesitas?'
    return 'Déjame confirmarlo bien para no darte un dato equivocado. ¿Qué presentación y cuántas piezas necesitas?'
  }
  return ctx.reconocido ? `Va, ${quien} te atiende con tu historial por aquí mismo. Para adelantar, ¿qué producto y cuántas piezas necesitas?` : ctx.textoGenerico
}
