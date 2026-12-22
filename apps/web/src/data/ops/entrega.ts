import type { ShippingAddress } from './shippingAddress'
// ENT-0 · Entrega del pedido: lo que el SERVIDOR decide (opciones permitidas, flete por regla, promesa de llegada con el
// corte de las 15:30) y lo que aquí solo se muestra. El cliente nunca manda el flete: manda el id de la opción elegida.
import { hasSupabase, supabase } from '../../lib/supabase'
import { sumarDias } from '../periodo'
import { promesaDeServicios } from '../../../../../supabase/functions/_shared/cotizarEnvio'   // PAQ-SIMPLE · la MISMA regla de promesa que la base
import { destinoDeDireccion, direccionTerminal, mensajeTerminal, paqAutobus, type DestinoTerminal, type DireccionTerminal } from './terminalAutobus'   // AUTOBÚS SOLO CIUDAD

export type TipoEntrega = 'mostrador' | 'recoge' | 'local' | 'foraneo'
export type Paqueteria = 'chofer' | 'dhl' | 't1' | 'estafeta' | 'etn' | 'tus' | 'tns'   // PAQ-AUTOBÚS · ETN, Unidos de Sinaloa, Norte de Sinaloa   // PAQ-SIMPLE · Estafeta (fecha por regla hasta integrar su API)
export interface OpcionEntrega {
  id: string; tipo: TipoEntrega; paqueteria: Paqueteria | null; flete: number; permitido: boolean; motivo: string | null; disponible: boolean
  salida: string; antes_de_corte: boolean; llega_desde: string; llega_hasta: string; texto: string
}
export interface OpcionesEntrega {
  actor: 'doctor' | 'staff'; subtotal: number; cp: string | null; local: boolean
  corte: { hora: string; zona: string; antes_de_corte: boolean; hoy: string }
  regla: { foraneo_gratis_desde: number; foraneo_flete: number; local_gratis_desde: number }
  recoge: { lugar: string; horario: string }
  sugerida: string | null; opciones: OpcionEntrega[]
}
/** ENT-H · Horario de entrega local elegido (fecha YYYY-MM-DD, inicio HH:MM). El servidor valida, completa `fin` y reserva. */
export interface HorarioElegido { fecha: string; inicio: string }
export interface HorarioEntrega extends HorarioElegido { fin: string; etiqueta?: string }
/** La entrega ya normalizada por el servidor (en la revisión del checkout y en shipping_meta.entrega del pedido). */
export interface EntregaPedido {
  opcion: string; tipo: TipoEntrega; paqueteria?: Paqueteria | null; texto: string; flete: number; flete_regla: number; ajuste_motivo?: string
  local: boolean; cp?: string | null; salida: string; antes_de_corte: boolean; llega_desde: string; llega_hasta: string
  recoge?: { lugar: string; horario: string }
  /** ENT-H · solo la entrega local por chofer: el horario reservado en la agenda. */
  horario?: HorarioEntrega | null
  reprogramado?: { anterior?: HorarioEntrega | null; motivo: string; at: string } | null
  /** PAQ-SIMPLE · la PROMESA de DHL (fecha de la cotización en vivo). No ata a Almacén: el servicio lo elige al hacer la guía.
   *  Los pedidos de antes del 23 nov pueden traer codigo/nombre del servicio que se vendió. */
  servicio?: ServicioPedido | null
  /** SALIDA PROGRAMADA · la salida la agendó el personal (no es la del día). */
  programada?: boolean
  /** LO LLEVA UN ASESOR (7 dic 2026, Alejandra): el chofer está lleno y el asesor lo lleva (a la central o al cliente). Sin horario;
   *  Almacén lo prepara y se lo entrega al asesor como «para recoger». */
  lleva_asesor?: { id: string | null; nombre: string | null; hora?: string | null } | null
}
/** Lo que manda quien pide: la opción, el horario (entrega local) y, SOLO el personal, un flete distinto con su motivo. */
export interface EleccionEntregaServidor { opcion: string; flete?: number; motivo?: string; horario?: HorarioElegido | null; servicio?: ServicioElegido | null; salida_programada?: string | null   // SALIDA PROGRAMADA · AAAA-MM-DD, solo personal
  /** LO LLEVA UN ASESOR · solo personal; quita el horario del chofer. */
  lleva_asesor?: boolean
  /** LO LLEVO YO · CON HORA (7 dic 2026): a qué hora pasa el asesor por el paquete, 'HH:MM' (opcional). */
  lleva_asesor_hora?: string | null
  /** AUTOBÚS SOLO CIUDAD · solo al CAMBIAR la entrega de un pedido (pedido_cambiar_entrega): la terminal nueva. */
  terminal?: DireccionTerminal | null }

// ═══ PAQ-SIMPLE (23 nov 2026, reemplaza ENTREGA-SERVICIO del 2 nov) · al vender solo se elige la PAQUETERÍA (DHL o
// Estafeta). El cliente paga SOLO la regla (gratis desde el mínimo; si no, el costo fijo): ya no hay recargo por servicio.
// DHL promete la llegada MÁS TARDÍA de los servicios permitidos de la cotización en vivo (Almacén elige el servicio
// después); si la cotización falla, el rango de la regla. Estafeta (aún sin API): el rango de la regla.
export interface ServicioCotizado { codigo: string; nombre: string; costo: number; llega_at?: string; llega_fecha: string }
export interface CotizacionEnvio { cotizacion_id: string; expira_at: string; proveedor: 'dhl' | 't1'; servicios: ServicioCotizado[]; promesa?: { codigo: string; llega_fecha: string } | null }
/** Lo que viaja al servidor para la promesa de DHL: la cotización (y el servicio en que se basa la fecha, solo informativo).
 *  La base recalcula la fecha con la cotización guardada; nunca cambia el precio. */
export interface ServicioElegido { cotizacion_id: string; codigo: string; llega_fecha?: string }
/** La promesa que quedó en el pedido (shipping_meta.entrega.servicio). codigo/nombre solo en pedidos de antes. */
export interface ServicioPedido { proveedor: string; llega_fecha: string; llega_at?: string; cotizacion_id?: string; promesa?: string; codigo?: string; nombre?: string; costo_paqueteria?: number; diferencia?: number }
type ResultadoCot = { ok: true; data: CotizacionEnvio } | { ok: false; error: string }
export async function cotizarEnvio(cp: string, piezas: number, destino?: { ciudad?: string | null; estado?: string | null }): Promise<ResultadoCot> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  try {
    const { data, error } = await supabase.functions.invoke('entrega-cotizar', { body: { cp, piezas, ciudad: destino?.ciudad ?? '', estado: destino?.estado ?? '' } })
    if (error) {
      const ctx = (error as { context?: Response }).context
      const b = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) as { message?: string } | null : null
      return { ok: false, error: b?.message ?? 'No se pudo cotizar el envío: se usa la regla de entrega.' }
    }
    const d = data as CotizacionEnvio | null
    return d?.cotizacion_id && Array.isArray(d.servicios) && d.servicios.length ? { ok: true, data: d } : { ok: false, error: 'Sin servicios para ese código postal.' }
  } catch { return { ok: false, error: 'No se pudo cotizar el envío: se usa la regla de entrega.' } }
}
/** El flete que verá el cliente con la elección actual: el ajuste del personal si lo hay; si no, SOLO la regla de la opción
 *  (PAQ-SIMPLE · la paquetería o la cotización no cambian el precio). */
export function fleteDeEleccion(e: EleccionEntregaServidor | null | undefined, ops: OpcionesEntrega | null | undefined): number {
  if (!e) return 0
  if (e.flete != null) return e.flete
  return opcionDe(ops, e.opcion)?.flete ?? 0
}
/** PAQ-SIMPLE · la promesa de DHL de una cotización: la llegada más tardía de los servicios permitidos (misma regla que la base). */
export function promesaCotizacion(c: Pick<CotizacionEnvio, 'servicios'> | null | undefined): { codigo: string; llega_fecha: string } | null {
  return c ? promesaDeServicios(c.servicios ?? []) : null
}
/** Nombre corto de la paquetería para el cliente («DHL», «Estafeta»). */
export const NOMBRE_PAQUETERIA: Record<string, string> = { dhl: 'DHL', estafeta: 'Estafeta', t1: 'T1', chofer: 'Chofer', etn: 'ETN', tus: 'Unidos de Sinaloa', tns: 'Norte de Sinaloa' }
/** «lunes 24 de nov» (PAQ-SIMPLE · la fecha de llegada que ve el cliente). */
export function fechaLlegada(iso: string | null | undefined, hoy?: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  if (hoy && iso.slice(0, 10) === hoy) return 'hoy'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} de ${MESES[m - 1]}`   // DIAS/MESES: abajo, con fechaCorta
}
/** «Llega el lunes 24 de nov» o «Llega entre el lunes 24 de nov y el miércoles 26 de nov». */
export function textoLlegada(desde: string | null | undefined, hasta: string | null | undefined, hoy?: string | null): string {
  const a = fechaLlegada(desde, hoy), b = fechaLlegada(hasta || desde, hoy)
  if (!a) return ''
  if (!b || a === b) return a === 'hoy' ? 'Llega hoy' : `Llega el ${a}`
  return `Llega entre ${a === 'hoy' ? 'hoy' : 'el ' + a} y el ${b}`
}
/** PAQ-SIMPLE · «DHL · llega el lunes 24 de nov» / «Estafeta · llega entre el … y el …» (pedidos foráneos). Null si no aplica. */
export function resumenPaqueteria(e: Pick<EntregaPedido, 'tipo' | 'llega_desde' | 'llega_hasta'> & Partial<Pick<EntregaPedido, 'paqueteria'>> | null | undefined, hoy?: string | null): string | null {
  if (!e || e.tipo !== 'foraneo' || !e.paqueteria || e.paqueteria === 'chofer') return null
  const nombre = NOMBRE_PAQUETERIA[e.paqueteria] ?? e.paqueteria.toUpperCase()
  const f = textoLlegada(e.llega_desde, e.llega_hasta, hoy)   // la base deja aquí la fecha de DHL (o el rango de la regla)
  return f ? `${nombre} · ${f.charAt(0).toLowerCase()}${f.slice(1)}` : nombre
}
/** "jueves 5 nov · antes de las 12:00" (la hora solo si la paquetería la da y no es fin del día). */
export function llegadaServicio(s: Pick<ServicioCotizado, 'llega_fecha' | 'llega_at'>, hoy?: string | null): string {
  const dia = hoy && s.llega_fecha === hoy ? 'hoy' : fechaCorta(s.llega_fecha)
  const h = s.llega_at && /T(\d{2}):(\d{2})/.exec(s.llega_at)
  return h && !(Number(h[1]) >= 18) ? `${dia} · antes de las ${h[1]}:${h[2]}` : dia
}
/** Mensaje claro para los errores del servidor sobre la cotización. */
export function mensajeServicio(msg: string): string | null {
  if (/ENTREGA_COTIZACION_VENCIDA/.test(msg)) return 'La cotización del envío venció; vuelve a cotizar.'
  if (/ENTREGA_COTIZACION_INVALIDA/.test(msg)) return 'La cotización del envío es de otra dirección; vuelve a cotizar.'
  if (/ENTREGA_SERVICIO_INVALIDO/.test(msg)) return 'Ese servicio de paquetería ya no está disponible; elige otro.'   // (pedidos de antes de PAQ-SIMPLE)
  return null
}

/** ENT-H · Lo que el servidor ofrece para elegir horario: días desde la salida del chofer y, por día, cada horario con su estado. */
export interface SlotHorario { inicio: string; fin: string; ocupados: number; cupo: number; disponible: boolean; motivo?: 'OCUPADO' | 'PASADO' | null
  /** VARIOS A LA CENTRAL (7 dic 2026, Toño): ese horario ya lleva un paquete a la central de autobuses; otro envío a la central se suma. */
  central?: boolean }
export interface DiaHorarios { fecha: string; dia_semana: number; slots: SlotHorario[]; disponibles: number }
export interface HorariosDisponibles {
  zona: string; hoy: string; ahora: string; salida: string; antes_de_corte: boolean; corte: string
  cupo: number; intervalo_min: number; margen_min: number; franjas: Array<{ desde: string; hasta: string }>; dias: DiaHorarios[]
}
/** ENT-H · La agenda que ven Dirección, Almacén y Chofer. */
export interface PedidoAgendado {
  order_id: string; folio: string | null; estado_pedido: string | null; pagado: boolean; cliente: string; telefono: string | null
  direccion: { line1?: string; colonia?: string; cp?: string; city?: string; state?: string; refs?: string; phone?: string; tipo?: string; paqueteria?: string; recibe?: string } | null
  /** AUTOBÚS CON HORARIO (4 dic 2026) · opción y paquetería del pedido (etn/tus/tns = el chofer lo lleva a la central). */
  opcion?: string | null; paqueteria?: string | null
  flete: number; total: number | null; envio_estado: string | null; chofer: string | null; reservado_at: string
}
export interface SlotAgenda { inicio: string; fin: string; cupo: number; pedidos: PedidoAgendado[] }
export interface DiaAgenda { fecha: string; dia_semana: number; hoy: boolean; slots: SlotAgenda[]; entregas: number }
export interface AgendaEntregas { desde: string; hasta: string; hoy: string; zona: string; cupo: number; dias: DiaAgenda[] }

export const MOTIVO_ENTREGA: Record<string, string> = {
  SOLO_PERSONAL: 'solo en punto de venta',
  REQUIERE_DIRECCION: 'necesita una dirección de entrega',
  ZONA_FORANEA: 'solo para Culiacán y alrededores: este C.P. es foráneo',
  ZONA_LOCAL: 'en Culiacán la entrega es por chofer',
  MINIMO_LOCAL: 'la entrega local es a partir del mínimo',
  HORARIO_REQUERIDO: 'elige el horario de entrega',
  HORARIO_INVALIDO: 'ese horario de entrega no existe',
  HORARIO_OCUPADO: 'ese horario se acaba de ocupar; elige otro',
  HORARIO_PASADO: 'ese horario ya pasó; elige uno más tarde',
  HORARIO_LEJANO: 'ese horario está demasiado lejos',
  HORARIO_DIA_NO_VALIDO: 'ese día el chofer no entrega',
}
export const ETIQUETA_TIPO: Record<TipoEntrega, string> = { mostrador: 'En mostrador', recoge: 'Recoger en sucursal', local: 'Entrega local', foraneo: 'Envío a domicilio' }

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
/** "lunes 20 oct" a partir de una fecha ISO (YYYY-MM-DD) sin pasar por la zona del navegador. */
export function fechaCorta(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${DIAS[dow]} ${d} ${MESES[m - 1]}`
}
/** Promesa de llegada en una línea: la frase que SIEMPRE ve el cliente. `hoy` (YYYY-MM-DD, hora local del negocio) afina "hoy". */
export type PromesaInput = Pick<EntregaPedido, 'tipo' | 'salida' | 'llega_desde' | 'llega_hasta'> & Partial<Pick<EntregaPedido, 'recoge' | 'horario' | 'servicio'>>
export function promesaDe(e: PromesaInput, hoy?: string | null): string {
  const esHoy = (d: string) => !!hoy && d === hoy
  const dia = (d: string) => (esHoy(d) ? 'hoy' : fechaCorta(d))
  if (e.tipo === 'mostrador') return 'Te lo llevas ahora'
  // ENT-H · entrega local con horario: el día y la ventana de media hora que se reservó.
  const h = e.horario ?? null
  // AUTOBÚS CON HORARIO · el horario es cuando el chofer lo deja en la central; la llegada es la del autobús.
  if (h && h.fecha && h.inicio && esAutobusConChofer(e)) {
    const central = `El chofer lo lleva a la central ${esHoy(h.fecha) ? 'hoy' : 'el ' + fechaCorta(h.fecha)} ${h.fin ? `entre ${h.inicio} y ${h.fin}` : `a las ${h.inicio}`}`
    const d = e.llega_desde, a = e.llega_hasta
    if (!d || !a || d < h.fecha) return central
    return `${central} · llega ${d === a ? 'el ' + fechaCorta(d) : `entre el ${fechaCorta(d)} y el ${fechaCorta(a)}`}`
  }
  if (h && h.fecha && h.inicio) return h.fin ? `Llega ${esHoy(h.fecha) ? 'hoy' : 'el ' + fechaCorta(h.fecha)} entre ${h.inicio} y ${h.fin}` : `Llega ${esHoy(h.fecha) ? 'hoy' : 'el ' + fechaCorta(h.fecha)} a las ${h.inicio}`
  if (e.tipo === 'recoge') {
    const lugar = e.recoge ? ` en ${e.recoge.lugar}` : ''
    return `Listo para recoger ${esHoy(e.llega_desde) ? 'hoy' : 'el ' + fechaCorta(e.llega_desde)}${lugar}`
  }
  const sale = `Sale ${dia(e.salida)}`
  if (e.servicio?.llega_fecha) { const l = llegadaServicio(e.servicio, hoy); return `${sale} · llega ${l.startsWith('hoy') ? '' : 'el '}${l}` }   // ENTREGA-SERVICIO · la fecha exacta del servicio elegido
  if (e.llega_desde === e.llega_hasta) return `${sale} · llega ${esHoy(e.llega_desde) ? 'hoy mismo' : 'el ' + fechaCorta(e.llega_desde)}`
  return `${sale} · llega entre el ${fechaCorta(e.llega_desde)} y el ${fechaCorta(e.llega_hasta)}`
}
/** La entrega que se prometió al crear el pedido (shipping_meta.entrega), si la hay. */
export function entregaDelPedido(shippingMeta: unknown): EntregaPedido | null {
  const m = shippingMeta && typeof shippingMeta === 'object' ? (shippingMeta as { entrega?: EntregaPedido | null }) : null
  return m?.entrega ?? null
}
/** Instante estimado de llegada según la PROMESA (hora del negocio, UTC-7 todo el año): el fin del horario
 *  reservado o, sin horario, el último día prometido a las 18:00. Null si el pedido no trae promesa. */
export function estimadaDe(e: Pick<EntregaPedido, 'llega_hasta'> & Partial<Pick<EntregaPedido, 'horario'>> | null): string | null {
  if (!e) return null
  const h = e.horario ?? null
  const [dia, hora] = h?.fecha && (h.fin || h.inicio) ? [h.fecha, h.fin || h.inicio] : [e.llega_hasta, '18:00']
  if (!dia || !/^\d{4}-\d{2}-\d{2}$/.test(dia.slice(0, 10)) || !/^\d{2}:\d{2}$/.test(hora)) return null
  const t = new Date(`${dia.slice(0, 10)}T${hora}:00-07:00`)
  return Number.isNaN(t.getTime()) ? null : t.toISOString()
}
/** Título de la opción con su paquetería. */
export function tituloOpcion(o: Pick<OpcionEntrega, 'texto'>): string { return o.texto }
/** Flete en texto: "Gratis" o el importe. */
export function fleteTexto(flete: number | null | undefined, money: (n: number) => string): string { return !flete ? 'Gratis' : money(flete) }
/** AUTOBÚS CON HORARIO (4 dic 2026, Roberto) · ETN / Unidos de Sinaloa / Norte de Sinaloa: el chofer local lo lleva a la
 *  central de autobuses de Culiacán, en uno de SUS horarios (mismo cupo y reglas que la entrega local). */
export function esAutobusConChofer(o: { tipo?: string | null; paqueteria?: string | null } | null | undefined): boolean {
  return !!o && o.tipo === 'foraneo' && paqAutobus(o.paqueteria) != null
}
/** ENT-H · ¿Esa opción exige elegir horario? La entrega local por chofer y, desde el 4 dic 2026, las de autobús (el chofer
 *  las lleva a la central). */
export function requiereHorario(o: Pick<OpcionEntrega, 'tipo' | 'paqueteria'> | null | undefined): boolean { return !!o && ((o.tipo === 'local' && o.paqueteria === 'chofer') || esAutobusConChofer(o)) }
/** «Llevar a central · Norte de Sinaloa · Los Mochis» (agenda, ruta del chofer, Almacén). */
export function textoLlevarACentral(paqueteria: string | null | undefined, ciudad?: string | null): string {
  const p = paqAutobus(paqueteria)
  return ['Llevar a central', p ? NOMBRE_PAQUETERIA[p] : 'autobús', (ciudad ?? '').trim() || null].filter(Boolean).join(' · ')
}
/** "jueves 22 oct · 10:30" (5 dic 2026, David: la hora, no el rango) */
export function textoHorario(h: Pick<HorarioEntrega, 'fecha' | 'inicio' | 'fin'> | null | undefined, hoy?: string | null): string {
  if (!h) return ''
  return `${hoy && h.fecha === hoy ? 'hoy' : fechaCorta(h.fecha)} · ${h.inicio}`
}
/** ¿Esa opción necesita dirección de entrega? (recoger y mostrador, no). */
export function requiereDireccion(tipo: TipoEntrega | null | undefined): boolean { return tipo === 'local' || tipo === 'foraneo' }
export function opcionDe(ops: OpcionesEntrega | null | undefined, id: string | null | undefined): OpcionEntrega | null {
  return ops?.opciones.find((o) => o.id === id) ?? null
}

// ═══ ENT-P · PARIDAD: el aviso de envío gratis es UNO para todas las pantallas que venden (checkout del doctor, carrito del
// Catálogo, barra móvil, carrito del chat, entrega del vendedor en Caja y Levantar pedido) y la IA del portal usa el mismo
// cálculo (envioGratisCarrito). Los mínimos salen SIEMPRE de `regla` del servidor (entrega_config): aquí no hay cifras.
export interface Faltante { minimo: number; faltante: number }
const centavos = (n: number) => Math.round(n * 100) / 100
/** Mínimo de envío gratis de ESA modalidad y cuánto falta, con los números del servidor. Null si no aplica. */
export function faltantePara(ops: Pick<OpcionesEntrega, 'regla' | 'subtotal'>, o: Pick<OpcionEntrega, 'tipo'>): Faltante | null {
  const minimo = o.tipo === 'local' ? ops.regla.local_gratis_desde : o.tipo === 'foraneo' ? ops.regla.foraneo_gratis_desde : null
  if (minimo == null || !Number.isFinite(minimo) || minimo <= 0) return null
  return { minimo, faltante: Math.max(0, centavos(minimo - Math.max(0, ops.subtotal))) }
}
/** ¿El personal está eligiendo chofer local por debajo del mínimo? (cortesía: el servidor exige motivo). */
export function localBajoMinimo(ops: Pick<OpcionesEntrega, 'actor' | 'regla' | 'subtotal'> | null | undefined, o: Pick<OpcionEntrega, 'tipo'> | null | undefined): boolean {
  if (!ops || !o || ops.actor !== 'staff' || o.tipo !== 'local') return false
  const f = faltantePara(ops, o); return !!f && f.faltante > 0
}

export interface AvisoEnvioGratis {
  /** Ya no falta nada en la zona que aplica. */
  alcanzado: boolean
  titulo: string
  detalle: string | null
  /** 0..1 hacia el mínimo del título (para la barra de avance). */
  avance: number
  /** Lo que falta en la zona del título (0 si ya se alcanzó). */
  faltante: number
}
/**
 * Aviso de envío gratis con las opciones del SERVIDOR (regla, subtotal y si el CP es local). Con CP conocido habla de su
 * zona; sin CP menciona las dos (resto del país y Culiacán). `quien` cambia la persona: 'doctor' (te faltan) o 'staff'
 * (al cliente le faltan), para que el vendedor pueda ofrecerle completar.
 */
export function avisoEnvioGratis(ops: Pick<OpcionesEntrega, 'regla' | 'subtotal' | 'cp' | 'local'> | null | undefined, money: (n: number) => string, quien: 'doctor' | 'staff' = 'doctor'): AvisoEnvioGratis | null {
  if (!ops) return null
  const s = Math.max(0, ops.subtotal || 0)
  const loc = ops.regla.local_gratis_desde > 0 ? ops.regla.local_gratis_desde : null
  const forn = ops.regla.foraneo_gratis_desde > 0 ? ops.regla.foraneo_gratis_desde : null
  const falta = (m: number) => Math.max(0, centavos(m - s))
  const tf = (n: number) => (quien === 'staff' ? `Al cliente le faltan ${money(n)}` : `Te faltan ${money(n)}`)
  const avance = (m: number) => Math.min(1, m > 0 ? s / m : 1)
  const conCp = !!ops.cp && /^\d{5}$/.test(ops.cp)
  if (conCp && ops.local && loc != null) {
    const f = falta(loc)
    return f > 0
      ? { alcanzado: false, titulo: `${tf(f)} para la entrega gratis con chofer`, detalle: `En Culiacán es gratis desde ${money(loc)} · también se puede recoger sin costo en sucursal`, avance: avance(loc), faltante: f }
      : { alcanzado: true, titulo: quien === 'staff' ? 'La entrega con chofer en Culiacán ya es gratis' : 'Tu entrega con chofer en Culiacán es gratis', detalle: null, avance: 1, faltante: 0 }
  }
  if (conCp && !ops.local && forn != null) {
    const f = falta(forn)
    return f > 0
      ? { alcanzado: false, titulo: `${tf(f)} para el envío gratis`, detalle: `Gratis desde ${money(forn)}${ops.regla.foraneo_flete > 0 ? ` · si no, el envío cuesta ${money(ops.regla.foraneo_flete)}` : ''}`, avance: avance(forn), faltante: f }
      : { alcanzado: true, titulo: quien === 'staff' ? 'El envío ya es gratis' : 'Tu envío es gratis', detalle: null, avance: 1, faltante: 0 }
  }
  // Sin dirección: las dos zonas en una sola línea de detalle.
  if (forn == null && loc == null) return null
  if (forn != null) {
    const f = falta(forn)
    const local = loc == null ? null : falta(loc) > 0 ? `En Culiacán, chofer gratis desde ${money(loc)} (faltan ${money(falta(loc))})` : 'En Culiacán, la entrega con chofer ya es gratis'
    return f > 0
      ? { alcanzado: false, titulo: `${tf(f)} para el envío gratis a todo México`, detalle: local, avance: avance(forn), faltante: f }
      : { alcanzado: true, titulo: quien === 'staff' ? 'El envío ya es gratis a todo México' : 'Tu envío es gratis a todo México', detalle: null, avance: 1, faltante: 0 }
  }
  const f = falta(loc!)
  return f > 0
    ? { alcanzado: false, titulo: `${tf(f)} para la entrega gratis con chofer en Culiacán`, detalle: null, avance: avance(loc!), faltante: f }
    : { alcanzado: true, titulo: 'La entrega con chofer en Culiacán es gratis', detalle: null, avance: 1, faltante: 0 }
}

/** Opciones para el PERSONAL (punto de venta): importe de productos y CP del domicilio elegido. */
export async function opcionesEntrega(actor: 'doctor' | 'staff', subtotal: number, cp: string | null): Promise<{ ok: true; data: OpcionesEntrega } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_opciones', { p_actor: actor, p_subtotal: subtotal, p_cp: cp as string })
  if (error) return { ok: false, error: error.message }
  return { ok: true, data: data as unknown as OpcionesEntrega }
}

/** ENT-H · Horarios de entrega local para elegir (doctor y personal). El servidor decide qué día y qué horas se ofrecen. */
/** `desde` (AAAA-MM-DD): SALIDA PROGRAMADA · los horarios a partir de esa fecha de salida (si no, desde hoy). */
export async function horariosEntregaDisponibles(desde?: string | null): Promise<{ ok: true; data: HorariosDisponibles } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = desde && /^\d{4}-\d{2}-\d{2}$/.test(desde)
    ? await supabase.rpc('entrega_horarios_disponibles', { p_ahora: `${desde}T08:00:00-07:00` } as never)
    : await supabase.rpc('entrega_horarios_disponibles')
  if (error) return { ok: false, error: error.message }
  return { ok: true, data: data as unknown as HorariosDisponibles }
}
/** ENT-H · Agenda de entregas locales (Dirección, Almacén/Empaque, Chofer). Fechas YYYY-MM-DD; sin rango = desde hoy, 7 días. */
export async function agendaEntregasLocales(desde?: string | null, hasta?: string | null): Promise<{ ok: true; data: AgendaEntregas } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_horarios_agenda', { p_desde: desde ?? undefined, p_hasta: hasta ?? undefined })
  if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message) ? 'La agenda de entregas es de Dirección, Almacén y Chofer.' : error.message }
  return { ok: true, data: data as unknown as AgendaEntregas }
}
/** ENT-H · Dirección/Almacén mueven una entrega local a otro horario (con motivo; queda en la bitácora y en el pedido). */
export async function reprogramarHorarioEntrega(orderId: string, horario: HorarioElegido, motivo: string): Promise<{ ok: true; data: { order_id: string; folio: string | null; horario: HorarioEntrega; anterior: HorarioEntrega | null } } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_horario_reprogramar', { p_order: orderId, p_fecha: horario.fecha, p_inicio: horario.inicio, p_motivo: motivo })
  if (error) return { ok: false, error: textoErrorHorario(error.message) }
  return { ok: true, data: data as unknown as { order_id: string; folio: string | null; horario: HorarioEntrega; anterior: HorarioEntrega | null } }
}
/** DOMICILIO EN RUTA (21 dic 2026, Toño · S182512): la clienta cambió el domicilio cuando el chofer ya iba. Solo
 *  entregas LOCALES por chofer aún no entregadas; el código postal tiene que ser de entrega local. */
export async function cambiarDomicilioEnRuta(orderId: string, address: ShippingAddress, motivo: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { error } = await supabase.rpc('entrega_domicilio_en_ruta' as never, { p_order: orderId, p_address: address, p_motivo: motivo } as never)
  if (error) return { ok: false, error: error.message.replace(/^[A-Z_]+:\s*/, '') }
  return { ok: true }
}
/** Mensaje en palabras para los errores del servidor sobre horarios (códigos HORARIO_*, MOTIVO_REQUERIDO…). */
export function textoErrorHorario(msg: string): string {
  const code = Object.keys(MOTIVO_ENTREGA).find((k) => k.startsWith('HORARIO_') && msg.includes(k))
  if (code) return MOTIVO_ENTREGA[code].charAt(0).toUpperCase() + MOTIVO_ENTREGA[code].slice(1) + '.'
  if (/NO_AUTORIZADO/.test(msg)) return 'Solo Dirección o Almacén reprograman una entrega.'
  if (/MOTIVO_REQUERIDO/.test(msg)) return 'Escribe por qué se cambia el horario.'
  if (/PEDIDO_CERRADO/.test(msg)) return 'Ese pedido ya está cerrado y no se reprograma.'
  if (/HORARIO_NO_APLICA/.test(msg)) return 'Solo las entregas por chofer (locales o a la central de autobuses) llevan horario.'
  return msg
}

// ── ENT-CFG · la regla de entrega, editable por Dirección (Configuración). El servidor valida y audita (entrega_config_guardar). ──
export interface EntregaConfig {
  corte: string; foraneo_gratis_desde: number; foraneo_costo: number; local_gratis_desde: number; local_costo: number
  cp_local_desde: string; cp_local_hasta: string; dias_paqueteria: number[]; dias_chofer: number[]; dias_entrega_foranea: number[]
  /** ENT-CPX · CP fuera del rango que también son locales (p. ej. 80308 Aguaruto). */
  cp_local_extra?: string[]
  dhl_transito_min: number; dhl_transito_max: number; t1_activo: boolean; t1_transito_min: number; t1_transito_max: number
  /** PAQ-SIMPLE · Estafeta: activa y días de tránsito (fecha por regla hasta integrar su API). */
  estafeta_activo: boolean; estafeta_transito_min: number; estafeta_transito_max: number
  /** PAQ-AUTOBÚS · ETN / Unidos de Sinaloa / Norte de Sinaloa: activas y días de tránsito (comunes). */
  etn_activo?: boolean; tus_activo?: boolean; tns_activo?: boolean; autobus_transito_min?: number; autobus_transito_max?: number
  local_mismo_dia: boolean; recoge_lugar: string; recoge_horario: string; updated_at?: string
  /** ENT-H · bloques de entrega local, intervalo, cupo por horario, margen del mismo día y días hacia adelante. */
  horario_franjas: Array<{ desde: string; hasta: string }>; horario_intervalo_min: number; horario_cupo: number; horario_margen_min: number; horario_dias_adelante: number
}
type ResultadoCfg<T> = { ok: true; data: T } | { ok: false; error: string }
export async function verConfigEntrega(): Promise<ResultadoCfg<EntregaConfig>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_config_ver')
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'No se pudo leer la regla de entrega.' }
  return { ok: true, data: data as unknown as EntregaConfig }
}
export async function guardarConfigEntrega(d: Partial<EntregaConfig>): Promise<ResultadoCfg<EntregaConfig>> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_config_guardar', { p: d as never })
  if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message) ? 'Solo Dirección cambia la regla de entrega.' : /ck_entcfg_cp_rango/.test(error.message) ? 'El C.P. "hasta" debe ser mayor o igual que el "desde".' : /ck_entcfg_franjas/.test(error.message) ? 'Revisa los bloques de entrega: horas HH:MM y cada bloque debe terminar después de empezar.' : /ck_entcfg_(cupo|intervalo|margen|dias_adelante)/.test(error.message) ? 'Revisa los horarios de entrega: cupo 1–20, intervalo 10–120 min, margen 0–480 min, 1–30 días.' : /check constraint|invalid input/.test(error.message) ? 'Revisa los valores: montos de 0 en adelante, C.P. de 5 dígitos, tránsito de 0 a 30 días.' : error.message }
  return { ok: true, data: data as unknown as EntregaConfig }
}

// ═══ SALIDA PROGRAMADA (2 nov 2026) · el personal agenda o mueve la salida de un pedido ya hecho (antes de empacarlo).
export async function programarSalida(orderId: string, fecha: string, horario: HorarioElegido | null, motivo: string): Promise<{ ok: true; entrega: EntregaPedido } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('entrega_salida_programar' as never, { p_order: orderId, p_salida: fecha, p_horario: horario, p_motivo: motivo } as never)
  if (error) return { ok: false, error: mensajeSalida(error.message) }
  return { ok: true, entrega: (data as unknown as { entrega: EntregaPedido }).entrega }
}
export function mensajeSalida(msg: string): string {
  const quitar = (m: string) => m.replace(/^[A-Z_]+:\s*/, '')
  if (/MOTIVO_REQUERIDO|SALIDA_DIA_NO_VALIDO|SALIDA_ANTES_DE_TIEMPO|SALIDA_LEJANA|PEDIDO_EN_CAMINO|HORARIO_|SALIDA_NO_APLICA/.test(msg)) return quitar(msg)
  if (/NO_AUTORIZADO/.test(msg)) return 'Ese pedido es de otro vendedor.'
  return msg
}
/** ¿El pedido está agendado para salir después de mañana? Entonces Almacén aún no lo prepara (le aparece un día antes). */
export function esperaSalida(e: Pick<EntregaPedido, 'salida'> & Partial<Pick<EntregaPedido, 'programada'>> | null | undefined, manana: string): boolean {
  return !!e?.programada && !!e.salida && e.salida > manana
}

// ═══ ENTREGA EN VENTAS (24 nov 2026, dueño: "en Ventas no vienen las especificaciones de cada venta: local, foráneo,
// domicilio…"). Una etiqueta corta por pedido para la tabla/filtro/Excel y la promesa para el detalle. Sale de
// shipping_meta.entrega (lo que fijó el servidor al vender); los pedidos viejos sin ella caen al `method` o a la caja.
export type TipoEntregaVenta = TipoEntrega | 'sin_dato'
export const TIPO_ENTREGA_TEXTO: Record<TipoEntregaVenta, string> = {
  mostrador: 'Mostrador', recoge: 'Recoge en sucursal', local: 'Local (domicilio)', foraneo: 'Foráneo (paquetería)', sin_dato: 'Sin dato',
}
export interface EntregaVenta { tipo: TipoEntregaVenta; corto: string; promesa: string | null; extras: number }
export function entregaDeVenta(o: { shipping_meta?: unknown; external_ref?: string | null }, hoy?: string | null): EntregaVenta {
  const m = (o.shipping_meta && typeof o.shipping_meta === 'object' ? o.shipping_meta : {}) as { method?: string; channel?: string; entrega?: (EntregaPedido & { extras?: unknown[] }) | null }
  const e = m.entrega ?? null
  if (e?.tipo) {
    const extras = Array.isArray(e.extras) ? e.extras.length : 0
    const paq = e.paqueteria ? (NOMBRE_PAQUETERIA[e.paqueteria] ?? e.paqueteria.toUpperCase()) : null
    const base = e.tipo === 'local' ? `Local · ${paq && e.paqueteria !== 'chofer' ? paq : 'chofer'}`
      : e.tipo === 'foraneo' ? `Foráneo · ${paq ?? 'paquetería'}`
      : TIPO_ENTREGA_TEXTO[e.tipo]
    const corto = extras > 0 ? `${base} +${extras} ${extras === 1 ? 'envío' : 'envíos'}` : base
    let promesa: string | null = null
    try { promesa = e.salida || e.horario ? promesaDe(e, hoy) : null } catch { promesa = null }
    return { tipo: e.tipo, corto, promesa, extras }
  }
  if (m.method === 'recoge') return { tipo: 'recoge', corto: TIPO_ENTREGA_TEXTO.recoge, promesa: null, extras: 0 }
  if (m.method === 'chofer') return { tipo: 'local', corto: 'Local · chofer', promesa: null, extras: 0 }
  if (m.channel === 'pos' || (o.external_ref ?? '').startsWith('POS-')) return { tipo: 'mostrador', corto: TIPO_ENTREGA_TEXTO.mostrador, promesa: null, extras: 0 }
  return { tipo: 'sin_dato', corto: TIPO_ENTREGA_TEXTO.sin_dato, promesa: null, extras: 0 }
}

// ENTREGA PREFERIDA POR CLIENTE (26 nov 2026, dueño): la opción que se preselecciona al levantarle un pedido.
type RpcPref = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
export async function leerEntregaPreferida(customerId: string): Promise<string | null> {
  if (!hasSupabase) return null
  const { data, error } = await (supabase.rpc as unknown as RpcPref)('cliente_entrega_preferida', { p_customer: customerId })
  return error || typeof data !== 'string' ? null : data
}
export async function guardarEntregaPreferida(customerId: string, opcion: string | null): Promise<{ ok: boolean; error?: string }> {
  if (!hasSupabase) return { ok: true }
  const { error } = await (supabase.rpc as unknown as RpcPref)('cliente_entrega_preferida_guardar', { p_customer: customerId, p_opcion: opcion })
  return error ? { ok: false, error: 'No se pudo guardar la preferencia de entrega del cliente.' } : { ok: true }
}
// AUTOBÚS SOLO CIUDAD (4 dic 2026) · la preferida puede traer la TERMINAL (ciudad, quién recoge, teléfono): la próxima vez
// queda todo elegido sin teclear. Si el servidor aún no tiene la función nueva, se cae a la de solo opción.
export interface EntregaPreferida { opcion: string | null; destino: DestinoTerminal | null }
const rpcPref: RpcPref = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>
export async function leerEntregaPreferidaDetalle(customerId: string, rpc: RpcPref = rpcPref): Promise<EntregaPreferida> {
  if (!hasSupabase) return { opcion: null, destino: null }
  const { data, error } = await rpc('cliente_entrega_preferida_detalle', { p_customer: customerId })
  if (error) return { opcion: await leerEntregaPreferida(customerId), destino: null }
  const d = (data ?? {}) as { opcion?: string | null; destino?: unknown }
  return { opcion: typeof d.opcion === 'string' ? d.opcion : null, destino: destinoDeDireccion(d.destino) }
}
export async function guardarEntregaPreferidaDetalle(customerId: string, opcion: string | null, destino: DestinoTerminal | null, rpc: RpcPref = rpcPref): Promise<{ ok: boolean; error?: string }> {
  if (!hasSupabase) return { ok: true }
  const paq = paqAutobus(opcion)
  const { error } = await rpc('cliente_entrega_preferida_guardar_destino', { p_customer: customerId, p_opcion: opcion, p_destino: paq && destino ? direccionTerminal(destino, paq) : null })
  if (!error) return { ok: true }
  return { ok: false, error: mensajeTerminal(error.message) ?? 'No se pudo guardar la preferencia de entrega del cliente.' }
}

// ═══ HORA DE SALIDA (26 nov 2026, dueño: «los pedidos deberían mostrar a qué hora salen»). Almacén veía el DÍA de salida
// en «Por enviar» e Inicio, pero no la hora, y en «Preparar» ni eso. La hora sale de lo que ya se le prometió al cliente:
// la entrega local trae su horario reservado (sale ANTES de que empiece) y la paquetería sale antes de la hora de corte
// de la regla de entrega. Recoger en sucursal no tiene hora. Nada se inventa.
export const CORTE_POR_DEFECTO = '15:30'
/** 8 dic 2026 · Estafeta recibe hasta las 5:00 p.m. (DHL y las demás siguen con el corte de la regla, 3:30 p.m.). */
export const CORTE_ESTAFETA = '17:00'
/** «11:00» → «11:00 a.m.», «15:30» → «3:30 p.m.». */
export function hora12(hhmm: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? ''); if (!m) return ''
  const h = Number(m[1]); const pm = h >= 12
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${pm ? 'p.m.' : 'a.m.'}`
}
export interface SalidaPedido { etiqueta: string; hora: string | null; cuando: 'atrasado' | 'hoy' | 'despues'; orden: string }
export function salidaDePedido(e: Pick<EntregaPedido, 'tipo' | 'salida'> & Partial<Pick<EntregaPedido, 'horario' | 'paqueteria'>> | null | undefined, hoy: string, corte: string = CORTE_POR_DEFECTO): SalidaPedido | null {
  if (!e || !e.salida || e.tipo === 'mostrador') return null
  const h = e.horario ?? null
  const dia = (h?.fecha || e.salida).slice(0, 10)
  const hora = e.tipo === 'local' || (h && esAutobusConChofer(e)) ? (h?.inicio ?? null) : e.tipo === 'foraneo' ? ((e.paqueteria ?? '').toLowerCase() === 'estafeta' ? CORTE_ESTAFETA : corte) : null   // AUTOBÚS CON HORARIO · sale con el chofer
  const cuando: SalidaPedido['cuando'] = dia < hoy ? 'atrasado' : dia === hoy ? 'hoy' : 'despues'
  const ddmm = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`
  const conHora = hora ? ` antes de las ${hora12(hora)}` : ''
  const verbo = e.tipo === 'recoge' ? ['Debieron recogerlo el', 'Lo recogen hoy', 'Lo recogen el'] : ['Debió salir el', 'Sale hoy', 'Sale el']
  const etiqueta = cuando === 'atrasado' ? `${verbo[0]} ${ddmm}${conHora}` : cuando === 'hoy' ? `${verbo[1]}${conHora}` : `${verbo[2]} ${ddmm}${conHora}`
  return { etiqueta, hora, cuando, orden: `${dia}T${hora ?? '23:59'}` }
}

/** PREPARAR POR GRUPO (4 dic 2026, Alberto: «que se organicen por grupo, DHL, Estafeta y Local, con su fecha»). */
export function medioDePreparar(e: { tipo?: string | null; paqueteria?: string | null; texto?: string | null } | null | undefined): { rango: number; nombre: string } {
  if (!e) return { rango: 9, nombre: 'Sin forma de entrega' }
  if (e.tipo === 'local') return { rango: 2, nombre: 'Local (chofer)' }
  if (e.tipo === 'recoge' || e.tipo === 'mostrador') return { rango: 3, nombre: 'Recoge en sucursal' }
  const p = (e.paqueteria ?? '').toLowerCase(), t = (e.texto ?? '').toLowerCase()
  if (p === 'dhl' || (p === 't1' && !t.includes('estafeta'))) return { rango: 0, nombre: 'DHL' }
  if (p === 'estafeta' || (p === 't1' && t.includes('estafeta'))) return { rango: 1, nombre: 'Estafeta' }
  return { rango: 4, nombre: p && NOMBRE_PAQUETERIA[p as Paqueteria] ? NOMBRE_PAQUETERIA[p as Paqueteria] : 'Otra paquetería' }
}
/** «DHL · Sale hoy», «Local (chofer) · Sale el 05/12», «Estafeta · Atrasados (debió salir el 03/12)». */
export function grupoDePreparar(e: Parameters<typeof salidaDePedido>[0] & { texto?: string | null }, hoy: string): { orden: string; titulo: string } {
  const m = medioDePreparar(e)
  const dia = (e?.horario?.fecha || e?.salida || '').slice(0, 10)
  // 15 dic 2026 (David: «que se entienda bien la fecha»): con el día de la semana en palabras, no «09/12».
  const cuando = !dia ? 'sin fecha' : dia < hoy ? `atrasados · debían salir el ${fechaCorta(dia)} (${haceDias(dia, hoy)})` : dia === hoy ? `salen hoy, ${fechaCorta(dia)}` : dia === sumarDias(hoy, 1) ? `salen mañana, ${fechaCorta(dia)}` : `salen el ${fechaCorta(dia)}`
  return { orden: `${m.rango}|${dia || '9999'}`, titulo: `${m.nombre} · ${cuando}` }
}
/** «hace 1 día», «hace 6 días» (fechas ISO). */
export function haceDias(dia: string, hoy: string): string {
  const n = Math.round((Date.parse(hoy.slice(0, 10) + 'T00:00:00Z') - Date.parse(dia.slice(0, 10) + 'T00:00:00Z')) / 86400000)
  return n <= 1 ? 'hace 1 día' : `hace ${n} días`
}

/** FECHAS DEL PEDIDO (15 dic 2026, David: «todo aplastado y con la misma jerarquía»). En vez de una frase larga, tres
 *  datos con su nombre arriba: cuándo SALE (lo que le importa a Almacén, en grande), cómo se va y cuándo LLEGA al
 *  cliente. El estado (atrasado / hoy / mañana) va aparte, en color. */
export interface FechasPedido {
  estado: { texto: string; tono: 'dang' | 'warn' | 'neu' } | null
  sale: { etiqueta: string; dia: string; hora: string | null } | null
  medio: string | null
  llega: string | null
}
export function fechasDelPedido(e: EntregaPedido | null | undefined, hoy: string, corte: string = CORTE_POR_DEFECTO): FechasPedido | null {
  if (!e) return null
  const s = salidaDePedido(e, hoy, corte)
  const recoge = e.tipo === 'recoge' || e.tipo === 'mostrador'
  const medio = e.tipo === 'mostrador' ? 'En mostrador' : e.tipo === 'recoge' ? (e.texto || 'Recoge en sucursal') : e.tipo === 'local' ? 'Chofer (entrega local)'
    : e.horario && esAutobusConChofer(e) ? `Chofer a la central ${e.paqueteria ? NOMBRE_PAQUETERIA[e.paqueteria] ?? '' : ''}`.trim()
    : e.paqueteria ? (NOMBRE_PAQUETERIA[e.paqueteria] ?? e.paqueteria.toUpperCase()) : (e.texto ?? null)
  if (!s) return { estado: null, sale: null, medio, llega: e.tipo === 'mostrador' ? null : promesaDe(e, hoy) }
  const dia = (e.horario?.fecha || e.salida).slice(0, 10)
  const diaTxt = s.cuando === 'hoy' ? `Hoy, ${fechaCorta(dia)}` : dia === sumarDias(hoy, 1) ? `Mañana, ${fechaCorta(dia)}` : fechaCorta(dia).replace(/^./, (c) => c.toUpperCase())
  const estado = s.cuando === 'atrasado' ? { texto: `Atrasado · ${haceDias(dia, hoy)}`, tono: 'dang' as const }
    : s.cuando === 'hoy' ? { texto: recoge ? 'Lo recogen hoy' : 'Sale hoy', tono: 'warn' as const }
    : dia === sumarDias(hoy, 1) ? { texto: recoge ? 'Lo recogen mañana' : 'Sale mañana', tono: 'neu' as const } : null
  // Llega: solo la parte de la llegada (la salida ya va en su propio dato).
  let llega: string | null = recoge ? promesaDe(e, hoy) : null
  if (!recoge) {
    if (e.servicio?.llega_fecha) llega = llegadaServicio(e.servicio, hoy)
    else if (e.tipo === 'local' && e.horario?.fecha) llega = `${e.horario.fecha === hoy ? 'hoy' : fechaCorta(e.horario.fecha)}${e.horario.inicio ? (e.horario.fin ? `, ${hora12(e.horario.inicio)} a ${hora12(e.horario.fin)}` : `, ${hora12(e.horario.inicio)}`) : ''}`
    else if (e.llega_desde && e.llega_hasta) llega = e.llega_desde === e.llega_hasta ? (e.llega_desde === hoy ? 'hoy mismo' : fechaCorta(e.llega_desde)) : `entre el ${fechaCorta(e.llega_desde)} y el ${fechaCorta(e.llega_hasta)}`
    if (llega) llega = llega.replace(/^./, (c) => c.toUpperCase())
  }
  const verbo = recoge ? (s.cuando === 'atrasado' ? 'Debían recogerlo' : 'Lo recogen') : s.cuando === 'atrasado' ? 'Debió salir' : 'Sale'
  return { estado, sale: { etiqueta: verbo, dia: diaTxt, hora: s.hora ? `antes de las ${hora12(s.hora)}` : null }, medio, llega }
}

/** FILA DEL DÍA (27 nov 2026, «sistema sencillo por rol») · el Inicio de Almacén agrupa los pedidos por cuándo salen y
 *  con quién: «Sale hoy antes de las 3:30 p.m. · DHL», «Sale hoy antes de las 4:00 p.m. · chofer», «Lo recogen hoy». */
export interface GrupoSalida { titulo: string; cuando: SalidaPedido['cuando'] | 'sin' }
export function grupoDeSalida(e: Parameters<typeof salidaDePedido>[0], hoy: string, corte: string = CORTE_POR_DEFECTO): GrupoSalida {
  const s = salidaDePedido(e, hoy, corte)
  if (!e || !s) return { titulo: e?.tipo === 'mostrador' ? 'Entrega en mostrador' : 'Sin fecha de salida', cuando: 'sin' }
  const medio = e.tipo === 'recoge' ? null : e.tipo === 'local' ? 'chofer' : e.horario && esAutobusConChofer(e) ? `chofer a la central ${NOMBRE_PAQUETERIA[e.paqueteria!] ?? ''}`.trim() : e.paqueteria ? (NOMBRE_PAQUETERIA[e.paqueteria] ?? e.paqueteria.toUpperCase()) : 'paquetería'
  return { titulo: medio ? `${s.etiqueta} · ${medio}` : s.etiqueta, cuando: s.cuando }
}
/** Agrupa una lista YA ordenada por salida en tramos consecutivos con el mismo título. */
export function agruparPorSalida<T>(lista: T[], grupoDe: (x: T) => GrupoSalida): Array<GrupoSalida & { items: T[] }> {
  const out: Array<GrupoSalida & { items: T[] }> = []
  for (const x of lista) {
    const g = grupoDe(x)
    const ult = out[out.length - 1]
    if (ult && ult.titulo === g.titulo) ult.items.push(x)
    else out.push({ ...g, items: [x] })
  }
  return out
}

/** FILA POR DÍA Y POR CÓMO SALE (8 dic 2026, David: «ta muy confuso… son locales y salen separados»). Antes cada hora del
 *  chofer era su propio grupo. Ahora: un grupo por día y medio — «Hoy · Chofer» (locales y los que el chofer lleva a la
 *  central, cada pedido con su hora), «Hoy · DHL (antes de las 3:30 p.m.)», «Mañana · Estafeta», «Lo recogen hoy»… */
const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
export function diaCorto(dia: string, hoy: string): string {
  if (dia === hoy) return 'Hoy'
  const [y, m, d] = dia.split('-').map(Number)
  const f = new Date(Date.UTC(y, m - 1, d))
  const manana = sumarDias(hoy, 1)
  if (dia === manana) return 'Mañana'
  return `${DIAS_CORTOS[f.getUTCDay()]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}`
}
export interface GrupoDia extends GrupoSalida { orden: string }
export function grupoDelDia(e: (NonNullable<Parameters<typeof salidaDePedido>[0]> & { lleva_asesor?: unknown }) | null | undefined, hoy: string, corte: string = CORTE_POR_DEFECTO): GrupoDia {
  const s = salidaDePedido(e, hoy, corte)
  if (!e || !s) return { titulo: e?.tipo === 'mostrador' ? 'Entrega en mostrador' : 'Sin fecha de salida', cuando: 'sin', orden: '9|' }
  if (s.cuando === 'atrasado') return { titulo: 'Ya pasó su fecha de salida', cuando: 'atrasado', orden: '0|' }
  const dia = s.orden.slice(0, 10), cuando = diaCorto(dia, hoy)
  const chofer = e.tipo === 'local' || !!e.lleva_asesor || (!!e.horario && esAutobusConChofer(e))
  if (e.tipo === 'recoge') return { titulo: `Lo recogen · ${cuando.toLowerCase()}`, cuando: s.cuando, orden: `1|${dia}|5` }
  if (chofer) return { titulo: `${cuando} · Chofer`, cuando: s.cuando, orden: `1|${dia}|4` }
  const p = (e.paqueteria ?? '').toLowerCase()
  const nombre = p ? (NOMBRE_PAQUETERIA[p as Paqueteria] ?? p.toUpperCase()) : 'Paquetería'
  const rango = p === 'dhl' ? 1 : p === 'estafeta' ? 2 : 3   // mismo orden que Preparar: DHL, Estafeta, otras, chofer, recogen
  return { titulo: `${cuando} · ${nombre}${s.hora ? ` (antes de las ${hora12(s.hora)})` : ''}`, cuando: s.cuando, orden: `1|${dia}|${rango}|${nombre}` }
}
/** Hora que se ve en cada pedido del chofer: «11:00 a.m.» o «10:30 a.m. · central ETN». */
export function horaDelRenglon(e: (NonNullable<Parameters<typeof salidaDePedido>[0]> & { lleva_asesor?: unknown }) | null | undefined, hoy: string): string | null {
  const s = salidaDePedido(e, hoy)
  if (!e || !s || !s.hora || e.tipo === 'foraneo' && !(e.horario && esAutobusConChofer(e))) return null
  const central = e.horario && esAutobusConChofer(e) ? ` · central ${NOMBRE_PAQUETERIA[e.paqueteria!] ?? ''}`.trimEnd() : ''
  return `${hora12(s.hora)}${central}`
}
/** Agrupa (sin importar si vienen salteados) y ordena los grupos; dentro de cada grupo respeta el orden que traían. */
export function agruparPorDia<T>(lista: T[], grupoDe: (x: T) => GrupoDia): Array<GrupoSalida & { items: T[] }> {
  const m = new Map<string, GrupoDia & { items: T[] }>()
  for (const x of lista) { const g = grupoDe(x); const ya = m.get(g.titulo); if (ya) ya.items.push(x); else m.set(g.titulo, { ...g, items: [x] }) }
  return [...m.values()].sort((a, b) => (a.orden < b.orden ? -1 : a.orden > b.orden ? 1 : 0)).map(({ orden: _o, ...g }) => g)
}
