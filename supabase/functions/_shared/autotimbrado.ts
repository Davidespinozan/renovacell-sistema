// AUTOFACTURA · EL CLIENTE SE TIMBRA SU FACTURA (16 dic 2026, dueño: «no nomás pedir factura, se tiene que poder
// autofacturar»).
//
// Es el MISMO camino seguro con el que timbra el personal (Edge `cfdi`), con las mismas piezas (`cfdi_preparar`,
// `armarConceptos`, `reclamar_cfdi`, `timbrarEnPAC`, `registrar_resultado_cfdi`):
//   · Se arma TODO el comprobante antes de reclamar folio: si falta algo, no se consume folio ni se sale a Facturama.
//   · El reclamo es atómico en la base: dos intentos a la vez no producen dos facturas.
//   · Lo que no demuestra «no hubo efecto» queda `incierto` y NO se reintenta: lo concilia el equipo.
// Aquí no hay sesión del personal: quien llega ya probó que la compra es suya (la llave de su recibo, o su sesión del
// portal que pidió esa llave) y la base acepta al servidor en estas órdenes.
//
// Lo que no se pueda timbrar solo (falta el pago, falta una clave del SAT, tarjeta sin tipo, Facturama sin configurar,
// factura en partes) deja la factura PEDIDA, igual que antes de este cambio: el equipo la termina. Nunca queda peor.
//
// Sin dependencias de Deno: recibe la base y la red ya construidas para poder probarse.
import { armarConceptos, comprobante, type Preparado } from './cfdiConceptos.ts'
import { sanitiza, timbrarEnPAC, type DepsPAC } from './pac.ts'

export type Tarjeta = 'credito' | 'debito'
export const esTarjeta = (v: unknown): v is Tarjeta => v === 'credito' || v === 'debito'

export type Auto =
  | { clase: 'timbrado'; serie: string; folio: string; uuid: string | null; correo: boolean }
  | { clase: 'fallido'; motivo: string }          // Facturama la rechazó (casi siempre, datos fiscales que no coinciden con el SAT)
  | { clase: 'incierto' }                          // no se sabe si se timbró: la concilia el equipo, no se reintenta
  | { clase: 'espera_pago' }                       // queda pedida; se timbra al registrarse el pago
  | { clase: 'requiere_tarjeta' }                  // se cobró con tarjeta y no se sabe si fue crédito o débito
  | { clase: 'equipo'; faltantes: string[] }       // queda pedida; la termina el equipo
  | { clase: 'ocupado' }                           // ya no está pendiente (otro intento en curso o ya timbrada)
  | { clase: 'limite' }                            // demasiados intentos para esa compra

type Respuesta = { data: unknown; error: { message?: string } | null }
export interface DepsAuto {
  /** Órdenes de la base, con la llave del servidor. */
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Respuesta>
  /** Unidad comercial de cada producto (p. ej. «Media caja/10 viales»): con ella la factura lleva cajas y no medias. Si no se puede leer, lanza. */
  unidades: (ids: string[]) => Promise<Map<string, string | null>>
  /** Facturama ya resuelto; null = sin configurar (entonces nunca se sale al PAC). */
  pac: DepsPAC | null
  entorno: string | null
  /** Límite de intentos: se pregunta JUSTO antes de reclamar folio (lo barato no gasta intentos). */
  permitir?: () => Promise<boolean>
  uuid?: () => string
  ahora?: () => string
}

const TARJETA_SIN_TIPO = 'crédito (04) o débito (28)'
const soloFaltaTarjeta = (f: string[]): boolean => f.length === 1 && f[0].includes(TARJETA_SIN_TIPO)
const YA_NO_PENDIENTE = /CFDI_EN_PROCESO|CFDI_YA_TIMBRADO|CFDI_INCIERTO|FISCAL_ESTADO_NO_RECLAMABLE/

/** Timbra UNA solicitud pendiente si todo está completo. Nunca lanza: cada salida dice en qué quedó. */
export async function autotimbrar(d: DepsAuto, doc: string, tarjeta?: Tarjeta | null): Promise<Auto> {
  const op = d.uuid ?? (() => crypto.randomUUID())
  const ahora = d.ahora ?? (() => new Date().toISOString())

  const { data, error } = await d.rpc('cfdi_preparar', { p_doc: doc })
  if (error || !data) return { clase: 'equipo', faltantes: ['No se pudo leer la solicitud de factura.'] }
  const prep = data as Preparado
  if (prep.status !== 'pendiente') return { clase: 'ocupado' }
  if (prep.parte) return { clase: 'equipo', faltantes: ['Es una factura en partes: la emite el equipo.'] }
  if (prep.order?.payment_status !== 'paid') return { clase: 'espera_pago' }

  const ids = [...new Set((prep.lineas ?? []).map((l) => l.product_id).filter(Boolean))]
  if (ids.length) {
    let unidad: Map<string, string | null>
    try { unidad = await d.unidades(ids) } catch { return { clase: 'equipo', faltantes: ['No se pudieron leer los productos del pedido.'] } }
    prep.lineas = prep.lineas.map((l) => ({ ...l, unidad_venta: unidad.get(l.product_id) ?? null }))
  }

  // La forma de pago sale de los cobros. El cliente SOLO dice crédito o débito, y solo si eso es lo único que falta.
  let a = armarConceptos(prep, null)
  if (!a.ok && tarjeta && soloFaltaTarjeta(a.faltantes)) a = armarConceptos(prep, tarjeta === 'credito' ? '04' : '28')
  if (!a.ok) return soloFaltaTarjeta(a.faltantes) ? { clase: 'requiere_tarjeta' } : { clase: 'equipo', faltantes: a.faltantes }
  if (!d.pac || !d.entorno) return { clase: 'equipo', faltantes: ['Facturama no está configurado.'] }
  if (d.permitir && !(await d.permitir())) return { clase: 'limite' }

  const { data: id, error: eRec } = await d.rpc('reclamar_cfdi', { p_op_id: op(), p_doc_id: doc, p_provider_env: d.entorno, p_claim_id: op() })
  if (eRec || !id) {
    return YA_NO_PENDIENTE.test(eRec?.message ?? '') ? { clase: 'ocupado' } : { clase: 'equipo', faltantes: [sanitiza(eRec?.message ?? 'No se pudo reservar el folio.')] }
  }
  const r = id as { serie: string; folio: string; provider_date_sent: string; order_number: string; claim_id: string }
  const res = await timbrarEnPAC(d.pac, comprobante(r, prep, a))
  const { error: eReg } = await d.rpc('registrar_resultado_cfdi', { p_op_id: op(), p_doc_id: doc, p_claim_id: r.claim_id, p_resultado: res.clase,
    p_uuid: res.uuid ?? null, p_provider_ref: res.providerRef ?? null, p_stamped_at: res.clase === 'timbrado' ? ahora() : null,
    p_error_code: res.clase === 'timbrado' ? null : (res.code ?? 'desconocido'), p_error_message: res.clase === 'timbrado' ? null : sanitiza(res.message ?? '') })
  // Facturama respondió pero no se pudo guardar: queda en proceso y el equipo la concilia por serie y folio.
  if (eReg) return { clase: 'incierto' }
  if (res.clase === 'fallido') return { clase: 'fallido', motivo: sanitiza(res.message ?? '') }
  if (res.clase !== 'timbrado') return { clase: 'incierto' }

  // La factura ya existe. El correo y el rastro nunca tumban el resultado.
  let correo = false
  const destinos = String(prep.receiver?.email_facturacion ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /@/.test(x)).slice(0, 3)
  if (res.providerRef && destinos.length) {
    try {
      let todos = true
      for (const dest of destinos) {
        const qs = new URLSearchParams({ CfdiType: 'issued', CfdiId: String(res.providerRef), Email: dest })
        const m = await d.pac.fetch(`${d.pac.base}/Cfdi?${qs.toString()}`, { method: 'POST', headers: { Authorization: d.pac.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
        todos = todos && m.ok && ((await m.json().catch(() => ({}))) as { success?: boolean }).success === true
      }
      correo = todos
    } catch { /* el envío se puede repetir desde «Reenviármela» o desde Facturación */ }
  }
  try {
    const recurso = prep.order?.folio ?? prep.order?.id ?? doc
    await d.rpc('log_audit', { p_action: 'CFDI timbrado por el cliente', p_resource: recurso,
      p_detail: JSON.stringify({ serie: r.serie, folio: r.folio, uuid: res.uuid ?? null, at: ahora(), origen: 'autofactura' }), p_actor_name: 'Autofactura del cliente' })
    if (destinos.length) {
      await d.rpc('log_audit', { p_action: correo ? 'CFDI enviado' : 'CFDI envío fallido', p_resource: recurso,
        p_detail: JSON.stringify({ to: prep.receiver.email_facturacion, at: ahora(), result: correo ? 'ok' : 'error', origen: 'autofactura' }), p_actor_name: 'Autofactura del cliente' })
    }
  } catch { /* sin rastro: no cambia lo que pasó */ }
  return { clase: 'timbrado', serie: r.serie, folio: r.folio, uuid: res.uuid ?? null, correo }
}

/** Lo que se le dice al cliente según en qué quedó. Nunca el texto interno de la base. */
export function mensajeAuto(a: Auto): string {
  switch (a.clase) {
    case 'timbrado': return a.correo ? 'Tu factura quedó lista y te la enviamos a tu correo. También puedes descargarla aquí.' : 'Tu factura quedó lista. Descárgala aquí.'
    case 'fallido': return 'El SAT no aceptó esos datos fiscales. Revisa que el RFC, el nombre o razón social, el régimen y el código postal sean iguales a los de tu constancia de situación fiscal.'
    case 'incierto': return 'Tu factura se está emitiendo. En cuanto quede lista te llega a tu correo y aparece aquí.'
    case 'espera_pago': return 'Recibimos tus datos. Tu factura se genera sola en cuanto se registre el pago de tu compra y te llega a tu correo.'
    case 'requiere_tarjeta': return 'Tu compra se pagó con tarjeta. Dinos si fue de crédito o de débito para generar tu factura.'
    case 'equipo': return 'Recibimos tus datos. Esta factura la termina de emitir nuestro equipo y te llega a tu correo.'
    case 'ocupado': return 'Tu factura ya se está emitiendo. Vuelve a abrir esta página en un momento.'
    case 'limite': return 'Ya se intentó varias veces generar esta factura hoy. Tus datos quedaron guardados: nuestro equipo la revisa y te llega a tu correo.'
  }
}

export interface ResumenBarrido { revisadas: number; timbradas: number; rechazadas: number; en_espera: number; detenido: boolean }
/**
 * BARRIDO: las facturas que el CLIENTE dejó pedidas (QR, portal o al comprar) y cuyo pedido ya quedó pagado se timbran
 * solas. Cada solicitud sale a Facturama a lo más UNA vez: si la rechazan queda `fallido` (el cliente corrige y vuelve a
 * generarla) y si queda en duda, `incierto` (la concilia el equipo). Lo que espera algo (tipo de tarjeta, una clave del
 * SAT) se revisa sin salir a Facturama. A la primera duda se detiene: si Facturama anda mal, no se insiste.
 */
export async function barrer(d: DepsAuto, docs: string[], maxTimbres = 5): Promise<ResumenBarrido> {
  const r: ResumenBarrido = { revisadas: 0, timbradas: 0, rechazadas: 0, en_espera: 0, detenido: false }
  for (const doc of docs) {
    if (r.timbradas + r.rechazadas >= maxTimbres) break
    r.revisadas++
    const a = await autotimbrar(d, doc, null)
    if (a.clase === 'timbrado') r.timbradas++
    else if (a.clase === 'fallido') r.rechazadas++
    else if (a.clase === 'incierto') { r.detenido = true; break }
    else r.en_espera++
  }
  return r
}
