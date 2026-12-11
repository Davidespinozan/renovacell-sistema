// CONSTRUCCIÓN DEL COMPROBANTE (2 nov 2026) — puro, sin red ni Deno, probado con vitest.
// Toma lo que regresa `cfdi_preparar` (renglones con su configuración fiscal VALIDADA, envío, cobros, receptor
// congelado) y arma los conceptos de Facturama. Reglas que no se negocian:
//   · El precio comercial es FINAL: el IVA se obtiene DESDE el precio, nunca encima. Σ(total de conceptos) = total del
//     pedido al centavo; si no cuadra, no se timbra.
//   · Nada se inventa: sin configuración validada, sin forma de pago clara o con un caso no soportado (exento, objeto 03,
//     público en general), se rechaza con el motivo y NO se consume folio (esto corre antes del reclamo).
import { construirCFDI, type IdentidadCFDI } from './pac.ts'

export interface LineaFiscal {
  product_id: string; sku: string | null; nombre: string; qty: number; unit_price: number
  clave_prod_serv: string | null; clave_unidad: string | null; objeto_imp: string | null
  tratamiento_iva: string | null; iva_tasa: number | null; descripcion_fiscal: string | null; validado: boolean
  /** Unidad comercial del producto (products.unit), p. ej. «Media caja/10 viales». La pone la Edge; ver `cantidadFiscal`. */
  unidad_venta?: string | null
  /** FACTURAR EN PARTES: importe exacto de la línea en esta parte (la cantidad puede ser fraccionaria). */
  importe?: number | null
  /** DESCUENTOS (8 dic 2026): precio normal por unidad cuando el renglón lleva descuento (null = sin descuento). */
  precio_lista?: number | null
}
export interface ConceptoFiscal { clave_prod_serv: string | null; clave_unidad: string | null; objeto_imp: string | null; tratamiento_iva: string | null; iva_tasa: number | null; descripcion_fiscal: string | null; validado: boolean }
export interface Preparado {
  doc_id: string; status: string
  receiver: { rfc: string; razon_social: string; regimen: string; cp: string; uso_cfdi: string; email_facturacion: string }
  order: { id: string; folio: string | null; status: string; payment_status: string; total: number; shipping_cost: number; currency: string }
  lineas: LineaFiscal[]; envio: ConceptoFiscal | null; cobros: Cobro[]
  emisor: { rfc: string; razon_social: string; regimen_fiscal: string; cp: string }
  faltantes: string[]; listo: boolean
  /** FACTURAR EN PARTES (28 nov 2026): la porción del pedido que factura este documento; trae su forma de pago. */
  parte?: { n: number; total: number; envio: number; forma_pago: string | null } | null
  /** CORREGIR Y VOLVER A TIMBRAR (4 dic 2026): forma/método que Facturación fijó al corregir (null = de los cobros). */
  forma_pago?: string | null; metodo_pago?: string | null
}
/** Cobro neto del pedido por método; `tarjeta` = crédito/débito si se anotó al cobrar (evidence_ref «tarjeta=…»). */
export interface Cobro { method: string; amount: number; tarjeta?: 'credito' | 'debito' | null }
export interface ItemFacturama {
  ProductCode: string; IdentificationNumber?: string; Description: string; Unit: string; UnitCode: string
  UnitPrice: number; Quantity: number; Subtotal: number; TaxObject: string
  /** DESCUENTOS: importe del descuento antes de impuestos (Subtotal − Descuento = base del IVA). */
  Discount?: number
  Taxes?: Array<{ Total: number; Name: 'IVA'; Base: number; Rate: number; IsRetention: false }>; Total: number
}
export type Armado = { ok: true; items: ItemFacturama[]; subtotal: number; iva: number; total: number; formaPago: string } | { ok: false; faltantes: string[] }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const r6 = (n: number) => Math.round((n + Number.EPSILON) * 1e6) / 1e6
const UNIDAD: Record<string, string> = { H87: 'Pieza', E48: 'Unidad de servicio', XBX: 'Caja', XUN: 'Unidad', XKT: 'Kit', ACT: 'Actividad', MLT: 'Mililitro', LTR: 'Litro', GRM: 'Gramo', KGM: 'Kilogramo', XVI: 'Frasco', XAM: 'Ampolleta', XPK: 'Paquete', SET: 'Conjunto' }

/** Base sin IVA desde el precio final. Primero a 2 decimales si cuadra exacto; si no (≈14 % de los importes, p. ej.
 *  $1.20), a 6 decimales, que el SAT admite en el importe y el impuesto del concepto: base + IVA = total a 1e-6. */
export function baseDesdeTotal(total: number, tasa: number): { base: number; iva: number } | null {
  if (!(total > 0) || !(tasa > 0)) return null
  const ideal = r2(total / (1 + tasa))
  for (const d of [0, -0.01, 0.01]) {
    const base = r2(ideal + d); const iva = r2(base * tasa)
    if (base > 0 && r2(base + iva) === r2(total)) return { base, iva }
  }
  const base = r6(total / (1 + tasa)); const iva = r6(base * tasa)
  return Math.abs(base + iva - total) <= 1e-6 ? { base, iva } : null
}

/** CAJAS CON MEDIOS (27 nov 2026, contador: «este producto se vende en caja o media caja», unidad SAT = Caja).
 *  Los ultrafiltrados se guardan por MEDIA caja (2 internas = 1 caja). Si su unidad SAT es Caja (XBX), la factura
 *  lleva CAJAS: 2 internas → 1, 1 interna → 0.5. El importe de la línea no cambia; el precio unitario sale por caja.
 *  Para cualquier otro producto o cualquier otra unidad SAT la cantidad queda igual. */
export function cantidadFiscal(qty: number, claveUnidad: string | null | undefined, unidadVenta: string | null | undefined): number {
  return claveUnidad === 'XBX' && /^media caja/i.test(unidadVenta ?? '') ? qty / 2 : qty
}

/** Renglón regalado: precio $0 (o importe $0). No se factura. */
export function esSinCosto(l: { qty: number | string; unit_price: number | string | null; importe?: number | string | null }): boolean {
  const imp = l.importe != null ? Number(l.importe) : Number(l.qty) * Number(l.unit_price ?? 0)
  return Number(l.qty) > 0 && Math.abs(imp) < 0.005
}

/** Un concepto de Facturama desde un total final y su configuración fiscal validada. Con `totalLista` (precio normal
 *  × cantidad, mayor que el total) el concepto lleva el precio normal y el DESCUENTO aparte, como pide el SAT:
 *  Importe = precio normal sin IVA, Descuento = Importe − base cobrada, IVA sobre la base cobrada. El total no cambia. */
export function concepto(nombre: string, sku: string | null, qty: number, totalLinea: number, f: ConceptoFiscal, totalLista?: number | null): { ok: true; item: ItemFacturama; base: number; iva: number } | { ok: false; error: string } {
  const c = conceptoSinDescuento(nombre, sku, qty, totalLinea, f)
  if (!c.ok || totalLista == null || !(r2(totalLista) > r2(totalLinea) + 0.005)) return c
  const l = conceptoSinDescuento(nombre, sku, qty, r2(totalLista), f)
  if (!l.ok) return c
  const descuento = r6(l.item.Subtotal - c.item.Subtotal)
  if (!(descuento > 0)) return c
  return { ok: true, base: c.base, iva: c.iva, item: { ...c.item, UnitPrice: l.item.UnitPrice, Subtotal: l.item.Subtotal, Discount: descuento } }
}

function conceptoSinDescuento(nombre: string, sku: string | null, qty: number, totalLinea: number, f: ConceptoFiscal): { ok: true; item: ItemFacturama; base: number; iva: number } | { ok: false; error: string } {
  if (!f.validado || !f.clave_prod_serv || !f.clave_unidad || !f.objeto_imp || !f.tratamiento_iva || !f.descripcion_fiscal) return { ok: false, error: `${nombre}: su configuración fiscal no está validada.` }
  if (!(qty > 0) || !(totalLinea > 0)) return { ok: false, error: `${nombre}: cantidad o importe inválido.` }
  const T = r2(totalLinea)
  const comun = { ProductCode: f.clave_prod_serv, ...(sku ? { IdentificationNumber: sku.slice(0, 100) } : {}), Description: f.descripcion_fiscal.slice(0, 1000), Unit: UNIDAD[f.clave_unidad] ?? 'NO APLICA', UnitCode: f.clave_unidad, Quantity: qty }
  if (f.objeto_imp === '01' && f.tratamiento_iva === 'no_objeto') {
    return { ok: true, base: T, iva: 0, item: { ...comun, UnitPrice: r6(T / qty), Subtotal: T, TaxObject: '01', Total: T } }
  }
  if (f.objeto_imp !== '02') return { ok: false, error: `${nombre}: objeto de impuesto ${f.objeto_imp} aún no soportado (usa 01 o 02).` }
  if (f.tratamiento_iva === 'tasa_cero') {
    return { ok: true, base: T, iva: 0, item: { ...comun, UnitPrice: r6(T / qty), Subtotal: T, TaxObject: '02', Taxes: [{ Total: 0, Name: 'IVA', Base: T, Rate: 0, IsRetention: false }], Total: T } }
  }
  if (f.tratamiento_iva === 'gravado') {
    const tasa = Number(f.iva_tasa)
    if (!(tasa > 0 && tasa < 1)) return { ok: false, error: `${nombre}: tasa de IVA inválida.` }
    const b = baseDesdeTotal(T, tasa)
    if (!b) return { ok: false, error: `${nombre}: no se pudo desglosar el IVA del precio final al centavo.` }
    return { ok: true, base: b.base, iva: b.iva, item: { ...comun, UnitPrice: r6(b.base / qty), Subtotal: b.base, TaxObject: '02', Taxes: [{ Total: b.iva, Name: 'IVA', Base: b.base, Rate: tasa, IsRetention: false }], Total: r6(b.base + b.iva) } }
  }
  return { ok: false, error: `${nombre}: IVA ${f.tratamiento_iva} aún no soportado para timbrar (lo confirmamos con el contador y el ambiente de pruebas).` }
}

// Forma de pago del SAT por el método con el que se cobró. Tarjeta: crédito (04) o débito (28) lo dice quien timbra.
const FORMA: Record<string, string> = { efectivo: '01', cheque: '02', transferencia: '03', otro: '99' }
export const FORMAS_VALIDAS = ['01', '02', '03', '04', '28', '99'] as const
export function formaDePago(cobros: Cobro[], elegida?: string | null): { ok: true; forma: string } | { ok: false; error: string; requiere?: 'tarjeta' } {
  if (elegida && (FORMAS_VALIDAS as readonly string[]).includes(elegida)) return { ok: true, forma: elegida }
  const dominante = [...cobros].sort((a, b) => b.amount - a.amount)[0]
  if (!dominante) return { ok: false, error: 'El pedido no tiene cobros registrados.' }
  // Si al cobrar se anotó el tipo de tarjeta (terminal/Clip), ya no se pregunta.
  if (dominante.method === 'tarjeta' && dominante.tarjeta === 'credito') return { ok: true, forma: '04' }
  if (dominante.method === 'tarjeta' && dominante.tarjeta === 'debito') return { ok: true, forma: '28' }
  if (dominante.method === 'tarjeta' || dominante.method === 'stripe') return { ok: false, error: 'Se cobró con tarjeta: indica si fue de crédito (04) o débito (28).', requiere: 'tarjeta' }
  const f = FORMA[dominante.method]
  return f ? { ok: true, forma: f } : { ok: false, error: `Método de cobro "${dominante.method}" sin forma de pago del SAT.` }
}

/** Una factura de contado (PUE) no sale con forma 99 (cobro «Otro», o elegida así). */
export const FORMA_99_EN_PUE = 'La forma de pago quedó en «99 · Por definir», pero el pedido ya está pagado y la factura va de contado (PUE): usa «Corregir y volver a timbrar» y elige cómo pagó el cliente (efectivo, transferencia, tarjeta de crédito o débito, cheque).'

const GENERICO = /^X[AE]XX010101000$/
/** Todos los conceptos del pedido (productos + envío) y la forma de pago, o la lista de lo que falta. */
export function armarConceptos(p: Preparado, formaElegida?: string | null): Armado {
  const falta: string[] = [...(p.faltantes ?? [])]
  // PÚBLICO EN GENERAL INDIVIDUAL (10 dic 2026): una venta sola a público en general = global de periodicidad diaria con
  // un concepto por venta (01010101 · ACT), igual que la global del mes. El receptor y la InformacionGlobal los pone comprobante().
  if (esPublicoGeneral(p.receiver)) return armarPublicoGeneral(p, formaElegida)
  if (GENERICO.test(p.receiver?.rfc ?? '')) falta.push('Factura a extranjero (XEXX010101000) aún no soportada: captura el RFC del cliente.')
  const items: ItemFacturama[] = []; let base = 0; let iva = 0
  // SIN COSTO (7 dic 2026, conectores RapidFill): un renglón en $0 es un regalo; el SAT no acepta conceptos en $0, así que no
  // va en la factura (sí va en el pedido y se empaca). Antes se les ponía $0.01 y dejaba centavos en el total.
  for (const l of p.lineas.filter((x) => !esSinCosto(x))) {
    const c = concepto(l.nombre, l.sku, cantidadFiscal(Number(l.qty), l.clave_unidad, l.unidad_venta), l.importe != null ? Number(l.importe) : Number(l.qty) * Number(l.unit_price), l,
      l.importe == null && l.precio_lista != null ? Number(l.qty) * Number(l.precio_lista) : null)
    if (c.ok) { items.push(c.item); base += c.base; iva += c.iva } else falta.push(c.error)
  }
  if (Number(p.order.shipping_cost) > 0) {
    if (!p.envio) falta.push('Envío: configura y valida su clave SAT en Revisión fiscal.')
    else { const c = concepto('Envío', null, 1, Number(p.order.shipping_cost), p.envio); if (c.ok) { items.push(c.item); base += c.base; iva += c.iva } else falta.push(c.error) }
  }
  if (items.length === 0) falta.push('No hay nada que facturar: todo el pedido es sin costo.')
  const fp = formaDePago(p.cobros, formaElegida || p.forma_pago || p.parte?.forma_pago)
  if (!fp.ok) falta.push(fp.error)
  // PUE/PPD (4 dic 2026): solo se timbra lo PAGADO, y se timbra de contado (PUE) con la forma REAL. «99 · Por definir» es
  // para lo que aún no se cobra (PPD), así que una factura PUE con 99 no sale: primero se corrige la forma de pago.
  else if (fp.forma === '99') falta.push(FORMA_99_EN_PUE)
  const total = r2(items.reduce((s, i) => s + i.Total, 0))
  // Con importes a 6 decimales, el redondeo del comprobante puede mover a lo más 1 centavo; más que eso, no se timbra.
  if (!falta.length && Math.abs(total - r2(Number(p.order.total))) > 0.01) falta.push(`Los conceptos suman ${total.toFixed(2)} y el pedido ${Number(p.order.total).toFixed(2)}: no se timbra.`)
  if (falta.length) return { ok: false, faltantes: [...new Set(falta)] }
  return { ok: true, items, subtotal: r2(base), iva: r2(iva), total, formaPago: (fp as { forma: string }).forma }
}

export const RFC_PUBLICO_GENERAL = 'XAXX010101000'
export const esPublicoGeneral = (r?: { rfc?: string | null } | null): boolean => (r?.rfc ?? '').trim().toUpperCase() === RFC_PUBLICO_GENERAL

function armarPublicoGeneral(p: Preparado, formaElegida?: string | null): Armado {
  if (p.parte) return { ok: false, faltantes: ['Una factura en partes no puede ir a público en general: factura el pedido completo.'] }
  const fp = formaDePago(p.cobros, formaElegida || p.forma_pago)
  if (!fp.ok) return { ok: false, faltantes: [...(p.faltantes ?? []), fp.error] }
  if (fp.forma === '99') return { ok: false, faltantes: [...(p.faltantes ?? []), FORMA_99_EN_PUE] }
  const g = armarGlobal({ anio: 0, mes: 0, periodo_fin: '', emisor: p.emisor, envio: p.envio, faltantes: p.faltantes ?? [],
    pedidos: [{ order_id: p.order.id, folio: p.order.folio, total: Number(p.order.total), shipping_cost: Number(p.order.shipping_cost), lineas: p.lineas, cobros: [] }] }, fp.forma)
  if (!g.ok) return { ok: false, faltantes: g.faltantes.filter((f) => f !== 'El pedido no tiene cobros registrados.') }
  return { ok: true, items: g.items, subtotal: g.subtotal, iva: g.iva, total: g.total, formaPago: fp.forma }
}

/** Sobre completo para POST /3/cfdis con la identidad congelada (serie, folio y Date del reclamo). */
export function comprobante(id: { serie: string; folio: string; provider_date_sent: string; order_number: string }, p: Preparado, a: Extract<Armado, { ok: true }>): Record<string, unknown> {
  if (esPublicoGeneral(p.receiver)) {
    const identPG: IdentidadCFDI = {
      serie: id.serie, folio: id.folio, providerDateSent: id.provider_date_sent, orderNumber: id.order_number, expeditionPlace: p.emisor.cp, currency: p.order.currency || 'MXN',
      receiver: { ...RECEPTOR_PUBLICO_GENERAL, TaxZipCode: p.emisor.cp },
    }
    return { NameId: '1', ...construirCFDI(identPG, a.items), PaymentForm: a.formaPago, PaymentMethod: 'PUE', Exportation: '01',
      GlobalInformation: { Periodicity: '01', Months: id.provider_date_sent.slice(5, 7), Year: Number(id.provider_date_sent.slice(0, 4)) } }
  }
  const ident: IdentidadCFDI = {
    serie: id.serie, folio: id.folio, providerDateSent: id.provider_date_sent, orderNumber: id.order_number, expeditionPlace: p.emisor.cp, currency: p.order.currency || 'MXN',
    receiver: { Rfc: p.receiver.rfc, Name: p.receiver.razon_social, CfdiUse: p.receiver.uso_cfdi, FiscalRegime: p.receiver.regimen, TaxZipCode: p.receiver.cp },
  }
  return { NameId: '1', ...construirCFDI(ident, a.items), PaymentForm: a.formaPago, PaymentMethod: 'PUE', Exportation: '01' }
}

// ============================================================================
// FACTURA GLOBAL MENSUAL A PÚBLICO EN GENERAL (26 nov 2026). Mismas reglas que la factura del pedido (IVA desde el precio
// final, configuración fiscal VALIDADA), pero un CONCEPTO POR VENTA (por tasa de IVA si la venta mezcla tasas), como pide
// el SAT para la global: ClaveProdServ 01010101, ClaveUnidad ACT, cantidad 1, NoIdentificacion = folio de la venta.
// ============================================================================
export interface PedidoGlobal { order_id: string; folio: string | null; total: number; shipping_cost: number; lineas: LineaFiscal[]; cobros: Array<{ method: string; amount: number }> }
export interface PreparadoGlobal {
  anio: number; mes: number; periodo_fin: string
  emisor: Preparado['emisor']; envio: ConceptoFiscal | null; pedidos: PedidoGlobal[]; faltantes: string[]
}
export type ArmadoGlobal = { ok: true; items: ItemFacturama[]; subtotal: number; iva: number; total: number; formaPago: string; pedidos: string[] } | { ok: false; faltantes: string[]; pedidos: number }

/** SELECCIÓN DE LA GLOBAL (10 dic 2026, David: «ellos deben decidir cuáles meten a la factura global y seleccionarlas»).
 *  Deja en `prep` solo las ventas marcadas. Una venta marcada que ya no es elegible (se facturó, se canceló) se rechaza:
 *  no se timbra otra cosa distinta de lo que se vio. Sin marcas, no hay nada que timbrar. */
export function seleccionarGlobal(p: PreparadoGlobal, ids: string[]): { ok: true; prep: PreparadoGlobal } | { ok: false; mensaje: string } {
  const pedir = Array.from(new Set(ids))
  if (!pedir.length) return { ok: true, prep: { ...p, pedidos: [], faltantes: [...(p.faltantes ?? []), 'Marca las ventas que entran a la factura global.'] } }
  const porId = new Map(p.pedidos.map((o) => [o.order_id, o]))
  const fuera = pedir.filter((id) => !porId.has(id))
  if (fuera.length) return { ok: false, mensaje: `${fuera.length} venta(s) marcada(s) ya no se pueden meter a la global (se facturaron, se cancelaron o ya están en otra). Vuelve a revisar la lista.` }
  return { ok: true, prep: { ...p, pedidos: pedir.map((id) => porId.get(id)!) } }
}

export const RECEPTOR_PUBLICO_GENERAL = { Rfc: 'XAXX010101000', Name: 'PUBLICO EN GENERAL', CfdiUse: 'S01', FiscalRegime: '616' }

export function armarGlobal(p: PreparadoGlobal, formaElegida?: string | null): ArmadoGlobal {
  const falta: string[] = [...(p.faltantes ?? [])]
  if (!p.pedidos.length && !falta.some((f) => f.startsWith('Marca las ventas'))) falta.push('No hay ventas pagadas sin facturar en ese mes.')
  const items: ItemFacturama[] = []; let base = 0; let iva = 0
  for (const o of p.pedidos) {
    const grupos = new Map<string, { objeto: string; rate: number | null; base: number; iva: number }>()
    const sumar = (it: ItemFacturama, b: number, v: number) => {
      const rate = it.Taxes?.[0]?.Rate ?? null
      const k = `${it.TaxObject}|${rate ?? '-'}`
      const g = grupos.get(k) ?? { objeto: it.TaxObject, rate, base: 0, iva: 0 }
      g.base += b; g.iva += v; grupos.set(k, g)
    }
    let okPedido = true
    for (const l of o.lineas.filter((x) => !esSinCosto(x))) {
      const c = concepto(l.nombre, l.sku, Number(l.qty), Number(l.qty) * Number(l.unit_price), l)
      if (c.ok) sumar(c.item, c.base, c.iva); else { falta.push(c.error); okPedido = false }
    }
    if (Number(o.shipping_cost) > 0) {
      if (!p.envio) { falta.push('Envío: configura y valida su clave SAT en Revisión fiscal.'); okPedido = false }
      else { const c = concepto('Envío', null, 1, Number(o.shipping_cost), p.envio); if (c.ok) sumar(c.item, c.base, c.iva); else { falta.push(c.error); okPedido = false } }
    }
    if (!okPedido) continue
    let totPedido = 0
    for (const g of grupos.values()) {
      // 11 dic 2026 (S206741, Facturama: «Base por Rate debe ser igual al Total»): sumar bases e IVAs ya redondeados
      // por renglón deja el IVA del concepto un centavo fuera de Base × Tasa. El concepto se desglosa desde SU total,
      // igual que un renglón normal (baseDesdeTotal: al centavo si cuadra; si no, a 6 decimales).
      let b = r2(g.base); let v = r2(g.iva)
      if (g.objeto === '02' && (g.rate ?? 0) > 0) {
        const d = baseDesdeTotal(r2(g.base + g.iva), g.rate as number)
        if (!d) { falta.push(`Venta ${o.folio ?? o.order_id}: no se pudo desglosar el IVA al centavo.`); continue }
        b = d.base; v = d.iva
      }
      items.push({ ProductCode: '01010101', IdentificationNumber: (o.folio ?? o.order_id).slice(0, 100), Description: 'Venta', Unit: 'Actividad', UnitCode: 'ACT',
        UnitPrice: b, Quantity: 1, Subtotal: b, TaxObject: g.objeto,
        ...(g.objeto === '02' ? { Taxes: [{ Total: v, Name: 'IVA' as const, Base: b, Rate: g.rate ?? 0, IsRetention: false as const }] } : {}), Total: r6(b + v) })
      base += b; iva += v; totPedido += b + v
    }
    if (Math.abs(r2(totPedido) - r2(Number(o.total))) > 0.01) falta.push(`Venta ${o.folio ?? o.order_id}: los conceptos suman ${r2(totPedido).toFixed(2)} y la venta ${Number(o.total).toFixed(2)}.`)
  }
  const fp = formaDePago(p.pedidos.flatMap((o) => o.cobros).reduce<Array<{ method: string; amount: number }>>((acc, c) => {
    const x = acc.find((a) => a.method === c.method); if (x) x.amount += Number(c.amount); else acc.push({ method: c.method, amount: Number(c.amount) }); return acc
  }, []), formaElegida)
  if (!fp.ok && p.pedidos.length) falta.push(fp.error)
  if (falta.length) return { ok: false, faltantes: [...new Set(falta)], pedidos: p.pedidos.length }
  return { ok: true, items, subtotal: r2(base), iva: r2(iva), total: r2(items.reduce((s, i) => s + i.Total, 0)), formaPago: (fp as { forma: string }).forma, pedidos: p.pedidos.map((o) => o.order_id) }
}

/** Sobre de la global con su identidad congelada y la InformacionGlobal (mensual). */
export function comprobanteGlobal(id: { serie: string; folio: string; provider_date_sent: string; order_number: string }, p: PreparadoGlobal, a: Extract<ArmadoGlobal, { ok: true }>): Record<string, unknown> {
  const ident: IdentidadCFDI = {
    serie: id.serie, folio: id.folio, providerDateSent: id.provider_date_sent, orderNumber: id.order_number, expeditionPlace: p.emisor.cp, currency: 'MXN',
    receiver: { ...RECEPTOR_PUBLICO_GENERAL, TaxZipCode: p.emisor.cp },
  }
  return { NameId: '1', ...construirCFDI(ident, a.items), PaymentForm: a.formaPago, PaymentMethod: 'PUE', Exportation: '01',
    GlobalInformation: { Periodicity: '04', Months: String(p.mes).padStart(2, '0'), Year: p.anio } }
}
