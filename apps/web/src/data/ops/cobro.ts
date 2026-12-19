// COBRO-U (23 nov 2026) · UNA sola forma de cobrar en TODOS los puntos de venta (dueño: "TODOS LOS PUNTOS DE VENTA
// ABSOLUTAMENTE TODOS DEBEN TENER LA POSIBILIDAD DE ELEGIR TODAS LAS FORMAS POSIBLES"; "VENTAS TAMBIÉN DEBE TENER LA
// FACULTAD DE COBRAR"). Caja, Levantar pedido, Enviar o recoger, eventos, chat y la lista de pedidos por cobrar usan
// estas mismas formas; el servidor (cobrar_venta / crear_pedido_con_entrega_y_cobro / vender_pos) las valida.
import { supabase } from '../../lib/supabase'
import { hoyNegocio, sumarDias } from '../periodo'

export type FormaPago = 'efectivo' | 'tarjeta' | 'transferencia' | 'por_cobrar' | 'link' | 'al_recibir' | 'credito'
export type TipoTarjeta = 'credito' | 'debito'
/** Crédito o débito (forma 04/28 del SAT): con terminal o Clip (2 dic 2026) y también con link de pago, ya pagado o para
 *  después (4 dic 2026, Claudia: «cuando se hace el pedido y se indica pagar con liga, que indique tarjeta de crédito o débito»). */
export const pideTipoTarjeta = (c: Pick<CobroElegido, 'forma' | 'canal'> | null | undefined): boolean =>
  (c?.forma === 'tarjeta' && !!c.canal) || c?.forma === 'link'
export const TIPOS_TARJETA: Array<[TipoTarjeta, string]> = [['credito', 'Crédito'], ['debito', 'Débito']]
export const textoTipoTarjeta = (t: string | null | undefined): string | null => t === 'credito' ? 'tarjeta de crédito' : t === 'debito' ? 'tarjeta de débito' : null
export type CanalCobro = 'caja' | 'clip' | 'terminal' | 'link' | 'link_clip' | 'transferencia'
export interface CobroElegido {
  forma: FormaPago
  /** ABONO (28 nov 2026): cuánto pagó ahora (efectivo, tarjeta o transferencia). Vacío = todo lo que falta. */
  monto?: number | null
  /** A DÓNDE CAYÓ (28 nov 2026): cuenta de la empresa (company_bank_accounts) y por qué medio. */
  cuenta?: string | null
  canal?: CanalCobro | null
  /** FECHA DEL PAGO (2 dic 2026, Claudia): cuándo pagó el cliente (YYYY-MM-DD). Vacío = hoy. */
  fecha?: string | null
  /** Terminal, Clip o link: ¿la tarjeta fue (o será) de crédito o de débito? (2 y 4 dic 2026, Claudia; forma 04/28 del SAT). */
  tipoTarjeta?: TipoTarjeta | null
  /** Link de pago para después: de BanBajío o de Clip (2 dic 2026). */
  linkDe?: 'banbajio' | 'clip' | null
  /** Efectivo: con cuánto paga el cliente (para el cambio). */
  recibido?: number | null
  /** Transferencia (obligatoria) o tarjeta (voucher, opcional). */
  referencia?: string | null
  /** Crédito: fecha límite de pago (YYYY-MM-DD). */
  vence?: string | null
  motivo?: string | null
  /** Paga al recibir: cómo DIJO que va a pagar en la puerta (lo ve el chofer). Es solo una pista: el chofer registra lo
   *  que el cliente le dé de verdad. POR DEFINIR (19 dic 2026, Roberto): «por_definir» cuando aún no se sabe. */
  con?: ConAlRecibir | null
  /** «Paga más tarde» de un cliente de confianza: pasa a Almacén sin esperar el pago (28 nov 2026, dueño). */
  confianza?: boolean
}
/** CONFIANZA (28 nov 2026, dueño: «que ellos decidan si pasarla a Almacén aunque no haya pagado, porque confían en
 *  ciertas personas»). Va por el MISMO camino del crédito (el servidor libera el pedido, queda a nombre de quien vendió
 *  y Dirección recibe el aviso), con 7 días para pagar; aparece en «Por cobrar» como cualquier pendiente. */
export const DIAS_CONFIANZA = 7
export const MOTIVO_CONFIANZA = 'Cliente de confianza: sale a Almacén sin esperar el pago'
/** Dónde se cobra: en mostrador el producto sale en el momento (solo con pago o crédito); en pedido, todas las formas. */
export type ModoCobro = 'mostrador' | 'pedido'
/** POR DEFINIR (19 dic 2026, Roberto vía David): «el cliente dice que paga con efectivo, transferencia, tarjeta… y al final
 *  cambia», o paga parte y parte ($3,500 en efectivo y $100 por transferencia). Lo que se anota aquí es solo para que el
 *  chofer sepa qué esperar; si no se sabe, «Por definir». El chofer cobra como le paguen y registra cada parte. */
export type ConAlRecibir = 'efectivo' | 'tarjeta' | 'transferencia' | 'por_definir'

// AL-RECIBIR (23 nov 2026): «Tarjeta (terminal)» se leía como «pagará con terminal al recibir» y se registraba como YA
// pagado. Ahora las formas van en dos grupos que no se confunden: lo que YA pagó y lo que paga DESPUÉS.
export type GrupoForma = 'ya' | 'despues'
export const FORMAS: Array<{ id: FormaPago; texto: string; ayuda: string; grupo: GrupoForma }> = [
  { id: 'efectivo', texto: 'Efectivo', ayuda: 'Ya te lo dio', grupo: 'ya' },
  { id: 'tarjeta', texto: 'Tarjeta', ayuda: 'Ya la pasaste en la terminal', grupo: 'ya' },
  { id: 'transferencia', texto: 'Transferencia', ayuda: 'Ya llegó (referencia opcional)', grupo: 'ya' },
  // POR-COBRAR (26 nov 2026, dueño): vender ahora y cobrar durante el día o cuando pague, sin crédito.
  { id: 'por_cobrar', texto: 'Paga más tarde', ayuda: 'Queda por confirmar: pasa a Almacén cuando confirmes el pago. No es crédito', grupo: 'despues' },
  { id: 'al_recibir', texto: 'Paga al recibir', ayuda: 'Al chofer o al recoger: efectivo, terminal, transferencia o por definir', grupo: 'despues' },
  { id: 'link', texto: 'Link de pago', ayuda: 'Le mandas un link de BanBajío', grupo: 'despues' },
  { id: 'credito', texto: 'Crédito', ayuda: 'Paga después, con fecha límite', grupo: 'despues' },
]
export const CON_AL_RECIBIR: Array<{ id: ConAlRecibir; texto: string }> = [
  { id: 'efectivo', texto: 'Efectivo' }, { id: 'tarjeta', texto: 'Terminal' }, { id: 'transferencia', texto: 'Transferencia' },
  { id: 'por_definir', texto: 'Por definir' },
]
/** « en efectivo», « con terminal», « por transferencia»; vacío si es por definir o no se dijo. */
export const textoConAlRecibir = (con: string | null | undefined): string =>
  con === 'tarjeta' ? ' con terminal' : con === 'efectivo' ? ' en efectivo' : con === 'transferencia' ? ' por transferencia' : ''

export const MAX_DIAS_CREDITO = 180

// REF-PAGO (24 nov 2026) · se escribía la cuenta que recibió el dinero ("9474", "cuenta 9474", "Transferencia a 7447",
// "SCOTIABANK RENATO") en vez de la referencia del comprobante. El libro no acepta la misma referencia dos veces, así que
// el segundo cobro del día a esa cuenta tumbaba el pedido completo. La clave de rastreo / referencia del comprobante
// siempre trae al menos 6 números; la terminación de una cuenta, no.
export const MIN_DIGITOS_REFERENCIA = 6
export const REFERENCIA_NO_COMPROBANTE = 'Escribe la clave de rastreo o la referencia que viene en el comprobante de la transferencia (al menos 6 números). No pongas la cuenta que recibió (por ejemplo 9474), el banco ni el nombre del cliente.'
export function referenciaPareceComprobante(ref: string | null | undefined): boolean {
  const r = (ref ?? '').trim()
  if (/^(cuenta|cta\.?|transferencia|transf\.?)\b/i.test(r)) return false
  return (r.match(/\d/g)?.length ?? 0) >= MIN_DIGITOS_REFERENCIA
}

/** ¿Esta forma se puede usar aquí? Devuelve el porqué si no. */
export function formaNoDisponible(forma: FormaPago, modo: ModoCobro, tipoEntrega?: string | null): string | null {
  if (modo === 'mostrador' && (forma === 'link' || forma === 'al_recibir')) return 'En mostrador el producto sale con pago o crédito; para cobrar después usa «Enviar o recoger».'
  if (modo === 'pedido' && forma === 'al_recibir' && tipoEntrega && tipoEntrega !== 'local' && tipoEntrega !== 'recoge' && tipoEntrega !== 'mostrador') return 'La paquetería no cobra al entregar: elige otra forma.'
  return null
}

/** Qué falta para poder cobrar con esta forma; null si está completa. */
export function faltaEnCobro(c: CobroElegido | null, total: number, modo: ModoCobro, tipoEntrega?: string | null, hoy?: string): string | null {
  if (!c) return 'Elige cómo paga el cliente.'
  const no = formaNoDisponible(c.forma, modo, tipoEntrega)
  if (no) return no
  const pagaAhora = c.forma === 'efectivo' || c.forma === 'tarjeta' || c.forma === 'transferencia'
  if (pagaAhora && c.monto != null && !(c.monto > 0)) return 'Escribe cuánto pagó.'
  if (pagaAhora && c.monto != null && c.monto > total + 0.009) return 'El monto es mayor a lo que debe.'
  if (c.forma === 'efectivo' && c.recibido != null && c.recibido < (c.monto ?? total)) return 'El efectivo recibido no alcanza.'
  if (c.forma === 'tarjeta' && !c.canal) return '¿Con qué se cobró? Terminal, Clip o link de pago.'
  if (pideTipoTarjeta(c) && !c.tipoTarjeta) return c.forma === 'link' ? '¿Va a pagar el link con tarjeta de crédito o de débito?' : '¿La tarjeta fue de crédito o de débito?'
  if (pagaAhora && c.fecha && hoy && c.fecha > hoy) return 'La fecha del pago no puede ser futura.'
  // REF-OPCIONAL (26 nov 2026, dueño: «solo nos retrasa»): la referencia de la transferencia ya no detiene la venta.
  if (c.forma === 'al_recibir' && !c.con) return '¿Cómo va a pagar al recibir? Efectivo, terminal, transferencia o «Por definir» si aún no sabe.'
  if (c.forma === 'credito') {
    if (!c.vence) return 'Elige la fecha límite de pago del crédito.'
    if (hoy && c.vence < hoy) return 'La fecha límite no puede ser anterior a hoy.'
    if (hoy && c.vence > sumarDiasISO(hoy, MAX_DIAS_CREDITO)) return `El crédito es de máximo ${MAX_DIAS_CREDITO} días.`
  }
  return null
}

/** Lo que el servidor espera (sin llaves vacías). */
export function cobroParaServidor(c: CobroElegido): Record<string, unknown> {
  if (c.forma === 'por_cobrar' && c.confianza) return { forma: 'credito', vence: sumarDias(hoyNegocio(), DIAS_CONFIANZA), motivo: MOTIVO_CONFIANZA }
  const o: Record<string, unknown> = { forma: c.forma }
  if (c.forma === 'efectivo' && c.recibido != null) o.recibido = c.recibido
  if ((c.forma === 'transferencia' || c.forma === 'tarjeta') && c.referencia?.trim()) o.referencia = c.referencia.trim()
  if ((c.forma === 'efectivo' || c.forma === 'tarjeta' || c.forma === 'transferencia') && c.monto != null && c.monto > 0) o.monto = Math.round(c.monto * 100) / 100
  if ((c.forma === 'tarjeta' || c.forma === 'transferencia') && c.cuenta) o.cuenta = c.cuenta
  if ((c.forma === 'efectivo' || c.forma === 'tarjeta' || c.forma === 'transferencia') && c.fecha) o.fecha = c.fecha
  if (c.forma === 'link' && c.linkDe) o.link_de = c.linkDe
  if (c.forma === 'efectivo') o.canal = 'caja'
  else if (c.forma === 'transferencia') o.canal = 'transferencia'
  else if (c.forma === 'tarjeta' && c.canal) o.canal = c.canal
  if (pideTipoTarjeta(c) && c.tipoTarjeta) o.tipo_tarjeta = c.tipoTarjeta
  if (c.forma === 'credito') { o.vence = c.vence; if (c.motivo?.trim()) o.motivo = c.motivo.trim() }
  if (c.forma === 'al_recibir' && c.con) o.con = c.con
  return o
}

/** Frase para el aviso de "Pedido creado" según cómo quedó el cobro. */
export function resultadoCobro(c: CobroElegido, vence?: string | null, total?: number | null): { pagado: boolean; texto: string } {
  // ABONO: pagó una parte; el pedido espera el resto para pasar a Almacén (salvo crédito o cliente de confianza).
  if ((c.forma === 'efectivo' || c.forma === 'tarjeta' || c.forma === 'transferencia') && c.monto != null && total != null && c.monto + 0.009 < total)
    return { pagado: false, texto: `abonó ${'$' + c.monto.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}; faltan ${'$' + (total - c.monto).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Pasa a Almacén cuando quede pagado completo.` }
  switch (c.forma) {
    case 'efectivo': case 'tarjeta': case 'transferencia':
      return { pagado: true, texto: 'quedó pagado y pasa a Almacén para prepararse.' }
    case 'credito':
      return { pagado: false, texto: `quedó a crédito${vence ? ` (paga a más tardar el ${fechaCorta(vence)})` : ''} y pasa a Almacén para prepararse. Dirección recibió el aviso.` }
    case 'al_recibir': {
      if (c.con === 'por_definir') return { pagado: false, texto: 'pasa a Almacén y se cobra al entregarlo (o al recogerlo en sucursal) como el cliente decida: efectivo, terminal o transferencia, o parte y parte.' }
      return { pagado: false, texto: `pasa a Almacén y se cobra${textoConAlRecibir(c.con)} al entregarlo (o al recogerlo en sucursal).` }
    }
    case 'por_cobrar':
      if (c.confianza) return { pagado: false, texto: `pasa a Almacén aunque todavía no paga (cliente de confianza). El pago queda pendiente en «Cobrar pedidos»: tiene ${DIAS_CONFIANZA} días. Dirección recibió el aviso.` }
      return { pagado: false, texto: 'quedó POR CONFIRMAR: cuando pague, tócalo en «Cobrar pedidos» → Confirmar venta, y en ese momento pasa a Almacén.' }
    case 'link':
      return { pagado: false, texto: `quedó por cobrar con link de pago${c.tipoTarjeta ? ` (${textoTipoTarjeta(c.tipoTarjeta)})` : ''}: ` + 'sácalo en la app de BanBajío y pégalo en «Cobrar pedidos». Pasa a Almacén cuando se pague.' }
  }
}

const MENSAJES: Array<[RegExp, string]> = [
  [/REFERENCIA_REQUERIDA/, 'Escribe la referencia o clave de rastreo de la transferencia.'],
  [/VENCIMIENTO_REQUERIDO/, 'Elige la fecha límite de pago del crédito.'],
  [/VENCIMIENTO_PASADO/, 'La fecha límite no puede ser anterior a hoy.'],
  [/VENCIMIENTO_LEJANO/, `El crédito es de máximo ${MAX_DIAS_CREDITO} días.`],
  [/AL_RECIBIR_SOLO_LOCAL/, 'Pagar al recibir es para entrega con chofer o para recoger en sucursal.'],
  [/EFECTIVO_INSUFICIENTE/, 'El efectivo recibido no alcanza.'],
  [/MONTO_MAYOR/, 'El monto es mayor a lo que debe el pedido.'],
  [/YA_PAGADO|SIN_SALDO/, 'Ese pedido ya está pagado.'],
  [/CREDITO_YA_AUTORIZADO/, 'Ese pedido ya quedó como «paga al recibir» o a crédito: ya pasó a Almacén y no hace falta confirmarlo. El pago se registra cuando lo cobren. Recarga la página si aún lo ves aquí.'],
  [/PEDIDO_CANCELADO/, 'Ese pedido está cancelado.'],
  [/FORMA_PAGO_REQUERIDA/, 'Elige cómo paga el cliente.'],
  [/NO_AUTORIZADO|insufficient/i, 'No puedes cobrar este pedido: no es venta tuya ni cliente de tu cartera.'],
]
export const mensajeCobro = (m?: string | null): string | null => {
  // REF-DUP · «ya está en el cobro de S220936 · RENATO VERA OSUNA»: se dice en qué venta, para corregir sin adivinar.
  const dup = /REFERENCIA_DUPLICADA:\s*(.+)$/.exec(m ?? '')
  if (dup) return `Esa referencia de pago ${dup[1].trim()}, así que no se guardó nada. Escribe la clave de rastreo o la referencia del comprobante de ESTE pago.`
  return MENSAJES.find(([r]) => r.test(m ?? ''))?.[1] ?? null
}

/** Cobrar un pedido que ya existe (lista de pedidos por cobrar). Idempotente por opId. */
export async function cobrarVenta(orderId: string, c: CobroElegido, opId: string): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc('cobrar_venta' as never, { p_op_id: opId, p_order: orderId, p_cobro: cobroParaServidor(c) } as never)
  if (error) return { ok: false, error: mensajeCobro(error.message) ?? 'No se pudo registrar el cobro. Intenta de nuevo.' }
  return { ok: true, data: (data ?? {}) as Record<string, unknown> }
}

/** Días del negocio (hora de Culiacán), con el helper único de fechas. */
export const sumarDiasISO = (dia: string, dias: number): string => sumarDias(dia, dias)
function fechaCorta(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}
