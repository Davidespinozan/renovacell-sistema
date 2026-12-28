// ============================================================================
// QUIÉN RECIBE Y OCURRE (28 dic 2026, Alberto: «que el sistema sea inteligente y revise bien cuando el paquete va a nombre
// de otra persona y que si es un ocurre, que busque que sea un ocurre real y lo marque en la guía, al igual si va a nombre
// de dos personas»).
//
// Lo que se vio en los pedidos reales (60 días, 68 Ocurre de 241 DHL): el Ocurre se escribe a mano en las referencias y
// cada quien lo escribe distinto («OCURRE DHL GALERIAS AGUASCALIENTES», «OCURRE DHL · recoge en sucursal», «OCURRE
// ESTAFETA…»); el nombre de quien recoge a veces viene en las referencias y no en «quién recibe» («RECIBE DANIELA
// IBARRA», «OCURRE DHL Erika Escobedo Y/O Juan Abad»), y dos personas se separan con «y/o», «Y/O», «/» o «y».
//
// Aquí vive la regla ÚNICA que usan la venta, Almacén (la ventana de la guía) y el servidor (Edge `shipping`):
//   · separar y juntar a las personas que pueden recibir («Ana Ruiz y/o Juan Pérez») y sus teléfonos;
//   · reconocer un Ocurre y de qué paquetería, y si ya trae la sucursal REAL de DHL (su ID de 6 caracteres);
//   · revisar el destinatario y decir, en palabras, qué hay que cuidar (y qué bloquea la guía).
// Sin dependencias: se importa tal cual desde la app (Vite) y desde Deno.
// ============================================================================

export interface SucursalDhl {
  /** facilityId de DHL: 6 letras/números (p. ej. «AGU004»). Es lo que la guía usa para mandarlo a esa sucursal. */
  id: string
  nombre: string
  line1: string
  colonia?: string
  cp: string
  city: string
  state: string
  horario?: string | null
  distancia?: string | null
}

export type PaqOcurre = 'dhl' | 'estafeta' | null
export interface Ocurre { es: boolean; paqueteria: PaqOcurre; sucursalId: string | null }

export const ID_SUCURSAL_DHL = /^[A-Z0-9]{6}$/
const limpia = (t?: string | null) => String(t ?? '').replace(/\s+/g, ' ').trim()
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const palabras = (t: string) => limpia(t).split(' ').filter(Boolean)

// ---- Personas ---------------------------------------------------------------
/** «Ana Ruiz y/o Juan Pérez», «ANA RUIZ / JUAN PÉREZ», «María Boyzo y Cecilia Elena» → dos personas. «y» sola separa solo
 *  cuando ambos lados son nombres completos (2+ palabras), para no partir «Clínica Salud y Belleza». */
export function separarPersonas(texto?: string | null): string[] {
  const t = limpia(texto)
  if (!t) return []
  const fuertes = t.split(/\s*\by\s*\/\s*o\b\s*|\s+\/\s*|\s*\/\s+|(?<=[a-záéíóúñ]{2})\/(?=[a-záéíóúñ]{2})/i).map(limpia).filter(Boolean)
  const out: string[] = []
  for (const parte of fuertes) {
    const m = /^(.+?)\s+[yY]\s+(.+)$/.exec(parte)
    if (m && palabras(m[1]).length >= 2 && palabras(m[2]).length >= 2) out.push(limpia(m[1]), limpia(m[2]))
    else out.push(parte)
  }
  // Sin duplicados (mismo nombre escrito dos veces) y sin restos de una sola letra.
  const vistos = new Set<string>()
  return out.filter((p) => p.length >= 2 && !vistos.has(sinAcentos(p).toUpperCase()) && vistos.add(sinAcentos(p).toUpperCase()))
}
/** Como va en la guía: «Ana Ruiz y/o Juan Pérez». */
export const juntarPersonas = (p: string[]): string => p.map(limpia).filter(Boolean).join(' y/o ')

/** Teléfonos escritos juntos («667 123 4567 / 667 765 4321») → solo dígitos, cada uno de 10+. */
export function separarTelefonos(texto?: string | null): string[] {
  return String(texto ?? '').split(/\s*[\/,;|]\s*|\s+y\s+|\s{2,}/i)
    .map((x) => x.replace(/[^\d+]/g, '')).filter((x) => x.replace(/\D/g, '').length >= 10)
}
const diez = (t: string) => t.replace(/\D/g, '').slice(-10)
export const mismoTelefono = (a?: string | null, b?: string | null): boolean => !!a && !!b && diez(a).length === 10 && diez(a) === diez(b)

/** ¿Es la misma persona? Basta con 2 palabras del nombre (o todas, si tiene menos), sin acentos ni mayúsculas. */
export function mismaPersona(a?: string | null, b?: string | null): boolean {
  const w = (x: string) => sinAcentos(x).toUpperCase().split(/[^A-Z0-9Ñ]+/).filter((p) => p.length >= 3)
  const A = w(limpia(a)), B = new Set(w(limpia(b)))
  if (!A.length || !B.size) return false
  return A.filter((p) => B.has(p)).length >= Math.min(2, A.length, B.size)
}

// ---- Ocurre -----------------------------------------------------------------
/** Marca que se guarda en las referencias del pedido cuando la sucursal salió de la lista REAL de DHL. */
export const marcaSucursal = (s: Pick<SucursalDhl, 'id' | 'nombre'>): string => `OCURRE DHL [${s.id}] · ${limpia(s.nombre)}`.slice(0, 120)
const RE_ID = /OCURRE\s+DHL\s*\[([A-Z0-9]{6})\]/i

export function detectarOcurre(a?: { refs?: string | null; line1?: string | null; colonia?: string | null } | null): Ocurre {
  const t = sinAcentos([a?.refs, a?.line1, a?.colonia].map(limpia).join(' · ')).toUpperCase()
  if (!/\bOCURRE\b/.test(t)) return { es: false, paqueteria: null, sucursalId: null }
  const id = RE_ID.exec(t)?.[1] ?? null
  const paqueteria: PaqOcurre = id || /OCURRE\W{0,4}DHL|DHL\W{0,4}OCURRE/.test(t) ? 'dhl' : /ESTAFETA/.test(t) ? 'estafeta' : /\bDHL\b/.test(t) ? 'dhl' : null
  return { es: true, paqueteria, sucursalId: id }
}

/** Nombres escritos en las referencias cuando «quién recibe» quedó vacío: «RECIBE DANIELA IBARRA», «OCURRE DHL Erika
 *  Escobedo Y/O Juan Abad». Solo se toman con una señal clara (RECIBE / RECOGE o un «y/o»): «OCURRE DHL GALERIAS
 *  AGUASCALIENTES» es el nombre de la sucursal, no de una persona. */
export function personasEnReferencias(refs?: string | null): string[] {
  const t = limpia(refs)
  if (!t) return []
  const quita = (x: string) => limpia(x.replace(/OCURRE\s*-?\s*(DHL|ESTAFETA)?\s*-?/gi, ' ').replace(/\[[A-Z0-9]{6}\]/gi, ' ').replace(/recoge en sucursal/gi, ' '))
  const m = /\bRECIB(?:E|EN)\b\s*:?\s*(.+)$|\bRECOGE(?:N)?\b(?!\s+en\s+sucursal)\s*:?\s*(.+)$/i.exec(t)
  if (m) return separarPersonas(quita((m[1] ?? m[2] ?? '').split('·')[0]))
  const conYo = t.split('·').find((seg) => /\by\s*\/\s*o\b/i.test(seg))
  return conYo ? separarPersonas(quita(conYo)) : []
}

// ---- Revisión del destinatario ----------------------------------------------
export interface AvisoRecibe { nivel: 'bloquea' | 'ojo' | 'info'; clave: string; texto: string }
export interface RevisionRecibe {
  personas: string[]
  /** Como va en la guía: «Ana Ruiz y/o Juan Pérez» (o el cliente, si no se dijo otra cosa). */
  nombreGuia: string
  telefonos: string[]
  ocurre: Ocurre
  /** La guía va a nombre de alguien que NO es el cliente. */
  recibeOtro: boolean
  avisos: AvisoRecibe[]
}

export function revisarQuienRecibe(i: {
  contacto?: string | null; telefono?: string | null; refs?: string | null; line1?: string | null; colonia?: string | null
  cliente?: string | null; telCliente?: string | null
  /** Con qué paquetería se hace la guía ('dhl', 'estafeta', …). */
  paqueteria?: string | null
  /** La sucursal DHL ya elegida de la lista real (en la venta o aquí mismo). */
  sucursal?: SucursalDhl | null
}): RevisionRecibe {
  const avisos: AvisoRecibe[] = []
  const cliente = limpia(i.cliente)
  let personas = separarPersonas(i.contacto)
  if (!personas.length) {
    const enRefs = personasEnReferencias(i.refs)
    if (enRefs.length) {
      personas = enRefs
      avisos.push({ nivel: 'ojo', clave: 'nombre_en_refs', texto: `El nombre de quien recibe venía en las referencias: ${juntarPersonas(enRefs)}. La guía va a ese nombre.` })
    }
  }
  if (!personas.length && cliente) personas = [cliente]
  const nombreGuia = juntarPersonas(personas)
  const recibeOtro = !!cliente && personas.length > 0 && !personas.some((p) => mismaPersona(p, cliente))
  const telefonos = separarTelefonos(i.telefono)

  if (personas.length >= 2) {
    avisos.push({ nivel: 'info', clave: 'dos_personas', texto: `Va a nombre de ${personas.length === 2 ? 'dos personas' : `${personas.length} personas`}: ${nombreGuia}. Cualquiera puede recibir o recoger con su identificación.` })
    if (telefonos.length < 2) avisos.push({ nivel: 'info', clave: 'un_telefono', texto: telefonos.length ? 'Solo hay un teléfono para las dos personas: DHL llamará a ese.' : 'No hay teléfono de quien recibe.' })
  } else if (recibeOtro) {
    avisos.push({ nivel: 'info', clave: 'otra_persona', texto: `La guía va a nombre de ${nombreGuia} (quien recibe), no del cliente ${cliente}.` })
  }
  // Teléfono del cliente puesto por error a quien recibe: DHL llamaría al cliente y no a quien va a recoger.
  if (recibeOtro && i.telCliente && telefonos.some((t) => mismoTelefono(t, i.telCliente))) {
    avisos.push({ nivel: 'ojo', clave: 'tel_del_cliente', texto: `El teléfono de quien recibe es el mismo del cliente. Si DHL llama, contestará ${cliente}, no ${personas[0]}. Pide el teléfono de quien recibe si lo tienes.` })
  }

  const ocurre = detectarOcurre(i)
  const conDhl = (i.paqueteria ?? 'dhl') === 'dhl'
  if (i.sucursal && conDhl) {
    avisos.push({ nivel: 'info', clave: 'ocurre_ok', texto: `Ocurre DHL confirmado por DHL: ${i.sucursal.nombre} (${i.sucursal.id}). La guía va a esa sucursal y dice OCURRE.` })
  } else if (ocurre.es && ocurre.paqueteria === 'estafeta' && conDhl) {
    avisos.push({ nivel: 'ojo', clave: 'ocurre_otra_paq', texto: 'La venta dice Ocurre ESTAFETA, pero la guía es de DHL. Revisa con Ventas antes de hacerla.' })
  } else if (ocurre.es && ocurre.paqueteria === 'dhl' && !conDhl && i.paqueteria !== 'estafeta') {
    avisos.push({ nivel: 'ojo', clave: 'ocurre_dhl_otra_paq', texto: 'La venta dice Ocurre DHL y la guía se hace con otra paquetería. Revisa que la sucursal sea de la paquetería de la guía.' })
  } else if (ocurre.es && ocurre.paqueteria === 'dhl' && i.paqueteria === 'estafeta') {
    avisos.push({ nivel: 'ojo', clave: 'ocurre_otra_paq', texto: 'La venta dice Ocurre DHL, pero la guía es de Estafeta. Revisa con Ventas antes de hacerla.' })
  } else if (ocurre.es && conDhl) {
    avisos.push({ nivel: 'bloquea', clave: 'ocurre_sin_sucursal', texto: ocurre.sucursalId
      ? `Es Ocurre DHL en la sucursal ${ocurre.sucursalId}: DHL tiene que confirmarla antes de hacer la guía.`
      : 'Es Ocurre DHL, pero no se eligió la sucursal real de DHL. Elígela abajo para poder hacer la guía.' })
  }
  if (ocurre.es && personas.length) {
    avisos.push({ nivel: 'info', clave: 'ocurre_identificacion', texto: `En Ocurre lo recoge ${nombreGuia} en la sucursal con identificación oficial: el nombre de la guía debe ser igual al de su INE.` })
  }
  return { personas, nombreGuia, telefonos, ocurre, recibeOtro, avisos }
}

/** El destinatario de la guía mandado a la sucursal DHL: la dirección es la de DHL (no la del cliente), el teléfono y el
 *  nombre siguen siendo los de quien recoge, y las referencias llevan la marca con el ID de la sucursal. */
export function conSucursal<A extends { line1: string; colonia?: string; cp?: string; city?: string; state?: string; refs?: string; phone?: string }>(a: A, s: SucursalDhl): A {
  return { ...a, line1: s.line1, colonia: s.colonia || undefined, cp: s.cp, city: s.city, state: s.state, refs: marcaSucursal(s) }
}

// ---- Horario de la sucursal ---------------------------------------------------
const DIA: Record<string, string> = { MONDAY: 'lun', TUESDAY: 'mar', WEDNESDAY: 'mié', THURSDAY: 'jue', FRIDAY: 'vie', SATURDAY: 'sáb', SUNDAY: 'dom' }
const ORDEN = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']
/** [{dayOfWeek:'MONDAY',openingTime:'10:00',closingTime:'16:30'},…] → «lun–vie 10:00–16:30 · sáb 10:00–14:00». */
export function horarioSucursal(h: unknown): string | null {
  if (!Array.isArray(h)) return null
  const por = new Map<string, string>()
  for (const x of h as Array<{ dayOfWeek?: string; openingTime?: string; closingTime?: string }>) {
    const d = String(x?.dayOfWeek ?? '').toUpperCase()
    if (DIA[d] && x?.openingTime && x?.closingTime) por.set(d, `${x.openingTime}–${x.closingTime}`)
  }
  const tramos: string[] = []
  let i = 0
  while (i < ORDEN.length) {
    const v = por.get(ORDEN[i])
    if (!v) { i++; continue }
    let j = i
    while (j + 1 < ORDEN.length && por.get(ORDEN[j + 1]) === v) j++
    tramos.push(`${DIA[ORDEN[i]]}${j > i ? `–${DIA[ORDEN[j]]}` : ''} ${v}`)
    i = j + 1
  }
  return tramos.length ? tramos.join(' · ') : null
}
