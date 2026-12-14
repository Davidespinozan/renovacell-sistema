// CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia: «cuando las facturas se solicitan y no se timbró por alguna razón, no
// permite editar para corregir y que se pueda solicitar el timbrado de nuevo»).
// Una solicitud de factura que NO se timbró (pendiente o rechazada) se corrige aquí: datos fiscales y forma/método de pago.
// El servidor (corregir_solicitud_cfdi) vuelve a validar todo y nunca toca una factura timbrada, en proceso o por conciliar.
// Después se timbra por el camino de siempre («Timbrar factura», Edge `cfdi`).
//
// REGLA PUE/PPD (la que ya sigue el sistema: solo se timbra lo cobrado, «CFDI de contado al recibir el pago»):
//   · Pedido PAGADO   → PUE (una sola exhibición) con la forma REAL del cobro: efectivo 01, cheque 02, transferencia 03,
//                       tarjeta de crédito 04, tarjeta de débito 28. «99 · Por definir» no aplica.
//   · Pedido SIN PAGAR → «99 · Por definir» / PPD, solo informativo: la forma se fija al cobrar y el timbrado espera el pago.
import { hasSupabase, supabase } from '../../lib/supabase'
import { isAmbiguous, newOpId, AMBIGUO_MSG } from './w1Command'
import { normalizeFiscalProfile, type FiscalProfile } from './fiscal'

export interface CobroFiscal { method: string; amount: number; tarjeta?: 'credito' | 'debito' | null }
export interface SolicitudParaCorregir {
  doc_id: string; order_id: string; status: string; en_partes: boolean
  /** FACTURA EN PARTES: número, total, envío y forma de la parte (su forma vive en parte.forma_pago). */
  parte?: { n: number; total: number; envio: number; forma_pago: string | null } | null
  receiver: Partial<FiscalProfile> | null; forma_pago: string | null; metodo_pago: string | null
  error_code: string | null; error_message: string | null
  pedido: { folio: string | null; pagado: boolean; payment_status: string; total: number; status: string }
  cobros: CobroFiscal[]
}

/** Formas para un pedido pagado (99 no va: es para lo que no se ha cobrado). */
export const FORMAS_PAGADO: Array<[string, string]> = [
  ['01', 'Efectivo'], ['03', 'Transferencia'], ['04', 'Tarjeta de crédito'], ['28', 'Tarjeta de débito'], ['02', 'Cheque'],
]
const NOMBRE_FORMA: Record<string, string> = { ...Object.fromEntries(FORMAS_PAGADO), '99': 'Por definir' }
export const nombreFormaPago = (c: string | null | undefined): string => (c ? `${c} · ${NOMBRE_FORMA[c] ?? 'Desconocida'}` : '—')
export const nombreMetodoPago = (m: string | null | undefined): string =>
  m === 'PUE' ? 'PUE · Pago en una sola exhibición' : m === 'PPD' ? 'PPD · Pago en parcialidades o diferido' : '—'

/** Solo se corrige lo que NO salió al SAT. */
export const sePuedeCorregir = (status: string | null | undefined): boolean => status === 'pendiente' || status === 'fallido'

/** Forma de pago que dicen los COBROS registrados (el mayor manda, igual que al timbrar). `null` = hay que elegirla. */
export function formaDesdeCobros(cobros: CobroFiscal[]): { forma: string | null; motivo: string } {
  const netos = cobros.filter((c) => Number(c.amount) > 0)
  const d = [...netos].sort((a, b) => Number(b.amount) - Number(a.amount))[0]
  if (!d) return { forma: null, motivo: 'No hay cobros registrados en el pedido.' }
  const varios = netos.length > 1 ? ' (el cobro mayor)' : ''
  switch (d.method) {
    case 'efectivo': return { forma: '01', motivo: `Se cobró en efectivo${varios}.` }
    case 'cheque': return { forma: '02', motivo: `Se cobró con cheque${varios}.` }
    case 'transferencia': return { forma: '03', motivo: `Se cobró por transferencia${varios}.` }
    case 'tarjeta':
      if (d.tarjeta === 'credito') return { forma: '04', motivo: `Se cobró con tarjeta de crédito${varios}.` }
      if (d.tarjeta === 'debito') return { forma: '28', motivo: `Se cobró con tarjeta de débito${varios}.` }
      return { forma: null, motivo: `Se cobró con tarjeta${varios}, pero no se anotó si fue de crédito o débito: elígelo.` }
    case 'stripe': return { forma: null, motivo: `Se cobró en línea con tarjeta${varios}: elige si fue de crédito o débito.` }
    default: return { forma: null, motivo: `El cobro se registró como «${d.method}»${varios}, que no dice la forma de pago: elige cómo pagó el cliente.` }
  }
}

/** Formas que dicen los cobros registrados (todas, no solo la mayor: una factura en partes suele ser de un solo cobro). */
export function formasDeCobros(cobros: CobroFiscal[]): string[] {
  return [...new Set(cobros.filter((c) => Number(c.amount) > 0).map((c) => formaDesdeCobros([c]).forma).filter((f): f is string => !!f))]
}

/** Aviso cuando lo elegido no coincide con lo que dice ningún cobro. Se puede continuar: la factura dice cómo pagó REALMENTE
 *  el cliente; si el cobro se registró mal, lo correcto es además corregir el cobro. `null` = no hay nada que avisar. */
export function avisoFormaDistinta(forma: string, cobros: CobroFiscal[]): string | null {
  const reg = formasDeCobros(cobros)
  if (!forma || forma === '99' || !reg.length || reg.includes(forma)) return null
  return `Elegiste ${nombreFormaPago(forma)}, pero el cobro registrado dice ${reg.map(nombreFormaPago).join(' / ')}. La factura debe decir cómo pagó realmente el cliente: si el cobro se registró mal (p. ej. como tarjeta y fue transferencia), avisa para que se corrija el cobro. Puedes continuar.`
}

/** Lo que la ventana propone de entrada: la forma ya guardada (si es válida para el estado del pedido) o la de los cobros. */
export function pagoSugerido(s: Pick<SolicitudParaCorregir, 'forma_pago' | 'cobros'> & { pagado: boolean }): { forma: string; metodo: 'PUE' | 'PPD'; motivo: string; bloqueado: boolean } {
  if (!s.pagado) return { forma: '99', metodo: 'PPD', bloqueado: true, motivo: 'El pedido todavía no está pagado: la forma de pago queda «Por definir» y se fija cuando se cobre. La factura se timbra al quedar pagado.' }
  if (s.forma_pago && FORMAS_PAGADO.some(([k]) => k === s.forma_pago)) return { forma: s.forma_pago, metodo: 'PUE', bloqueado: false, motivo: 'Es la forma que se guardó en la última corrección.' }
  const d = formaDesdeCobros(s.cobros)
  return { forma: d.forma ?? '', metodo: 'PUE', bloqueado: false, motivo: d.motivo }
}

/** Valida lo capturado antes de mandarlo (el servidor lo vuelve a validar). `null` = todo bien. */
export function errorPago(pagado: boolean, forma: string): string | null {
  if (!pagado) return null
  if (!forma) return 'Elige cómo pagó el cliente.'
  if (forma === '99') return '«99 · Por definir» es solo para lo que no se ha cobrado; este pedido ya está pagado.'
  if (!FORMAS_PAGADO.some(([k]) => k === forma)) return 'Forma de pago no reconocida.'
  return null
}

export type CampoFallo = 'rfc' | 'razon_social' | 'regimen' | 'cp' | 'uso_cfdi' | 'forma_pago' | 'metodo_pago' | 'productos' | 'configuracion' | null
export interface ExplicacionFallo { titulo: string; queHacer: string; campo: CampoFallo; detalle: string | null }

/** Por qué no se timbró, en palabras de todos los días, y qué corregir. Lee el mensaje del SAT/Facturama. */
export function explicarFallo(code: string | null | undefined, message: string | null | undefined): ExplicacionFallo {
  const m = (message ?? '').trim(); const detalle = m || null
  const t = m.toLowerCase()
  const de = (titulo: string, queHacer: string, campo: CampoFallo): ExplicacionFallo => ({ titulo, queHacer, campo, detalle })
  if (code === 'configuracion') return de('Facturama no aceptó las credenciales de la empresa.', 'No es un error de los datos del cliente: avisa a Dirección para que revise la conexión con Facturama. Después vuelve a timbrar.', 'configuracion')
  // 14 dic 2026 (Claudia: «no encuentro el error»): Facturama sin folios. No es de los datos del cliente.
  if (/folios? suficientes|sin folios|no cuentas con folios|timbres? suficientes/.test(t)) return de('Se acabaron los timbres (folios) en Facturama.', 'No es un error de los datos del cliente: avisa a Dirección para que compre más folios en Facturama. En cuanto los compre, vuelve a timbrar sin cambiar nada.', 'configuracion')
  if (code === 'descartada') return de('Esta solicitud se descartó (se reemplazó por otra).', 'Revisa la solicitud más reciente del pedido.', null)
  if (/domiciliofiscalreceptor|taxzipcode|c[oó]digo postal/.test(t)) return de('El código postal fiscal no coincide con el que el SAT tiene para ese RFC.', 'Corrige el CP con el de la Constancia de Situación Fiscal del cliente.', 'cp')
  // El uso de CFDI va antes que el régimen: su mensaje del SAT menciona los dos.
  if (/usocfdi|cfdiuse|uso del? cfdi/.test(t)) return de('El uso de CFDI no se permite para ese régimen fiscal.', 'Cambia el uso de CFDI (G03 «Gastos en general» es el más común; si el cliente no la deducirá, S01 «Sin efectos fiscales»).', 'uso_cfdi')
  if (/regimenfiscalreceptor|fiscalregime|r[eé]gimen/.test(t)) return de('El régimen fiscal no corresponde al RFC del cliente.', 'Corrige el régimen con el de su Constancia de Situación Fiscal (p. ej. 612 actividad empresarial, 605 sueldos, 626 RESICO, 601 persona moral).', 'regimen')
  if (/formapago|paymentform|forma de pago/.test(t)) return de('La forma de pago no es válida para esta factura.', 'Elige cómo pagó el cliente (efectivo, transferencia, tarjeta de crédito o débito). «99 · Por definir» solo va cuando no se ha cobrado.', 'forma_pago')
  if (/metodopago|paymentmethod|m[eé]todo de pago/.test(t)) return de('El método de pago no es válido para esta factura.', 'Si el pedido ya está pagado va PUE (una sola exhibición).', 'metodo_pago')
  if (/nombre|razon social|razón social|\bname\b/.test(t)) return de('El nombre o razón social no coincide con el que el SAT tiene para ese RFC.', 'Escríbelo EXACTO como aparece en la Constancia de Situación Fiscal: mayúsculas, sin abreviar y sin «S.A. de C.V.» si ahí no aparece.', 'razon_social')
  if (/\brfc\b|lista de rfc|no inscrito|no se encuentra/.test(t)) return de('El SAT no reconoce el RFC del cliente (no existe o no está activo).', 'Revisa el RFC letra por letra contra su Constancia de Situación Fiscal.', 'rfc')
  if (/clave|prodserv|unidad|producto|objetoimp|impuesto/.test(t)) return de('Un producto tiene su configuración fiscal incompleta o incorrecta.', 'Revísalo en «Revisión fiscal» (clave SAT, unidad, IVA). Los datos del cliente no hay que cambiarlos.', 'productos')
  return de('Facturama rechazó la factura.', 'Revisa los datos fiscales del cliente (RFC, razón social, régimen, CP y uso de CFDI) contra su Constancia de Situación Fiscal y la forma de pago; corrige y vuelve a timbrar.', null)
}

const limpiar = (msg: string): string => (msg ?? '').replace(/^[A-Z_]+:\s*/, '').trim()

export async function leerSolicitudParaCorregir(docId: string): Promise<SolicitudParaCorregir | null> {
  if (!hasSupabase) return null
  const { data, error } = await supabase.rpc('solicitud_cfdi_para_corregir' as never, { p_doc: docId } as never)
  if (error || !data) return null
  const s = data as unknown as SolicitudParaCorregir
  return { ...s, cobros: (s.cobros ?? []).map((c) => ({ ...c, amount: Number(c.amount) })), pedido: { ...s.pedido, total: Number(s.pedido?.total ?? 0) },
    parte: s.parte ? { ...s.parte, total: Number(s.parte.total), envio: Number(s.parte.envio ?? 0) } : null }
}

export async function corregirSolicitud(p: { docId: string; receiver: FiscalProfile; forma: string | null; metodo: 'PUE' | 'PPD' | null; motivo?: string; opId?: string }):
  Promise<{ ok: true; docId: string } | { ok: false; error: string; ambiguous?: boolean }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor: no se guardó la corrección.' }
  const { data, error } = await supabase.rpc('corregir_solicitud_cfdi' as never, {
    p_op_id: p.opId ?? newOpId(), p_doc_id: p.docId, p_receiver: normalizeFiscalProfile(p.receiver),
    p_forma_pago: p.forma, p_metodo_pago: p.metodo, p_motivo: p.motivo?.trim() || null,
  } as never)
  if (error) {
    if (isAmbiguous(error)) return { ok: false, error: AMBIGUO_MSG, ambiguous: true }
    return { ok: false, error: limpiar(error.message) || 'No se pudo guardar la corrección.' }
  }
  return { ok: true, docId: String((data as { doc_id?: string } | null)?.doc_id ?? p.docId) }
}
