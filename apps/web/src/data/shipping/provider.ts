// ============================================================================
// Proveedor de ENVÍOS — frontera intercambiable (UI-first, mock).
//
// HOY: un mock que responde EXACTAMENTE con la forma de un agregador real
// (Skydropx / Envia.com): cotiza tarifas de varias paqueterías y genera la guía
// + etiqueta. Las funciones son async (devuelven Promesas) como la API real.
//
// MAÑANA (fase Supabase): se reemplaza el CUERPO de quoteRates/generateLabel por
// un fetch a una Edge Function que llama al agregador con las llaves PROTEGIDAS
// en el servidor (nunca en el navegador). La firma no cambia → la pantalla de
// Empaque queda igual. Eso es lo único que hay que tocar para volverlo real.
// ============================================================================

import { hasSupabase, supabase } from '../../lib/supabase'
import type { LogisticsPackage, ShipperConfig, Receiver } from './model'
import type { SucursalDhl } from '../../../../../supabase/functions/_shared/quienRecibe'

export interface ShipAddress {
  name: string
  street: string
  city: string
  state: string
  zip: string
  phone: string
}

export interface Parcel {
  weightKg: number
  lengthCm: number
  widthCm: number
  heightCm: number
}

export interface RateQuote {
  id: string
  carrier: string   // 'Estafeta' | 'DHL' | ...
  service: string   // 'Terrestre' | 'Día siguiente' | ...
  serviceCode?: string // código de servicio/producto del proveedor (DHL productCode)
  amount: number    // MXN
  currency: string
  etaDays: number
  sinTarifa?: boolean // EST-1 · sin precio de Estafeta: el costo es el de su contrato
  nota?: string       // EST-3 · aviso del servicio (p. ej. Estafeta no garantiza el tiempo a ese destino)
}

export interface LabelResult {
  provider?: string // 'dhl' | 't1' | 'estafeta' | 'mock' | …
  ambiente?: 'test' | 'production' // DHL/T1 · una guía sandbox NO es un envío físico real (y no marca el pedido enviado)
  carrier: string
  service: string
  serviceCode?: string
  tracking: string
  labelUrl: string  // URL FIRMADA de corta vida (mock: blob HTML imprimible)
  amount: number
  etaDays: number
  estimatedDeliveryAt: string // ISO
}

export interface ShipmentRequest {
  origin: ShipAddress
  destination: ShipAddress
  parcel: Parcel
  orderRef: string
}

// Dirección ORIGEN de la empresa (bodega). En producción vendrá de la config de
// la organización (Supabase). El destino sale del perfil del doctor / pedido.
export const ORIGIN: ShipAddress = {
  name: 'Renovacell · Bodega Culiacán',
  street: 'Blvd. Pedro Infante 2900, Desarrollo Urbano Tres Ríos',
  city: 'Culiacán',
  state: 'Sinaloa',
  zip: '80020',
  phone: '667 100 2000',
}

// Hash determinista → para tracking/precios estables del mock (sin Math.random,
// que rompe el render y los snapshots).
function seedFrom(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// COTIZAR: tarifas del paquete. Con backend intenta el agregador REAL (Edge Function
// `shipping`); si no está configurado (501) o falla, cae al mock. La firma no cambia.
export async function quoteRates(req: ShipmentRequest): Promise<RateQuote[]> {
  if (hasSupabase) {
    try {
      const { data, error } = await supabase.functions.invoke('shipping', { body: { action: 'quote', origin: req.origin, destination: req.destination, parcel: req.parcel, orderRef: req.orderRef } })
      if (!error && Array.isArray(data?.rates) && data.rates.length > 0) return data.rates as RateQuote[]
    } catch { /* cae al mock */ }
  }
  return mockQuoteRates(req)
}

// GENERAR GUÍA: con backend intenta el agregador REAL; si no, mock. Firma sin cambios.
export async function generateLabel(rate: RateQuote, req: ShipmentRequest): Promise<LabelResult> {
  if (hasSupabase) {
    try {
      const { data, error } = await supabase.functions.invoke('shipping', { body: { action: 'label', rate, origin: req.origin, destination: req.destination, parcel: req.parcel, orderRef: req.orderRef } })
      if (!error && data?.label?.tracking) return data.label as LabelResult
    } catch { /* cae al mock */ }
  }
  return mockGenerateLabel(rate, req)
}

// ============================================================================
// API NEUTRAL MULTIPROVEEDOR (DHL ahora; T1 después SIN reescribir Packing).
// El "provider" real vive server-side en la Edge Function `shipping`; aquí solo
// es transporte. Si el provider no está configurado (501) → mock (demo sigue).
// ============================================================================
export interface TrackResult { tracking: string; status: string; events: Array<{ at: string; status: string; description: string; location?: string }> }
const NOT_CONFIGURED = Symbol('not_configured')

// COTIZAR (neutral). Devuelve tarifas del provider; si no está configurado → mock.
export type ProveedorPaqueteria = 'dhl' | 't1' | 'estafeta'   // T1 · agregador; EST-1 (1 dic 2026) · Estafeta por API cuando tiene llaves
export const NOMBRE_PROVEEDOR: Record<ProveedorPaqueteria, string> = { dhl: 'DHL directo', t1: 'T1 Envíos', estafeta: 'Estafeta' }
const sinConfigurar = (p?: ProveedorPaqueteria) => (p === 't1' ? 't1_not_configured' : p === 'estafeta' ? 'estafeta_not_configured' : 'shipping_not_configured')

/** EST-1 · ¿Estafeta está conectado por API? Sin backend, sin llaves o con error → no (Almacén registra la guía a mano). */
export async function estadoEstafeta(): Promise<{ api: boolean; ambiente?: 'test' | 'production' }> {
  if (!hasSupabase) return { api: false }
  try {
    const r = await callShipping<{ api?: boolean; ambiente?: 'test' | 'production' }>({ action: 'estafeta_estado' })
    return r !== NOT_CONFIGURED && r?.api === true ? { api: true, ambiente: r.ambiente } : { api: false }
  } catch { return { api: false } }
}
export async function quoteShipment(shipper: ShipperConfig, receiver: Receiver, pkg: LogisticsPackage, orderRef: string, provider: ProveedorPaqueteria = 'dhl', orderId?: string): Promise<RateQuote[]> {
  if (hasSupabase) {
    // order_id: T1 exige declarar el valor de la mercancía y el servidor lo toma del pedido (DHL lo ignora).
    const r = await callShipping<{ rates: RateQuote[] }>({ action: 'rate', provider, shipper, receiver, pkg, orderRef, ...(orderId ? { order_id: orderId } : {}) })
    // FAIL-CLOSED (#18): con backend conectado, "no configurado" NO cae a mock silencioso; es un
    // bloqueo operativo explícito. El mock solo aplica en demo sin backend.
    if (r === NOT_CONFIGURED) throw new Error(sinConfigurar(provider))
    if (Array.isArray(r?.rates) && r.rates.length) return r.rates
    return []
  }
  return mockQuoteRates({ origin: ORIGIN, destination: toShipAddress(receiver), parcel: toParcel(pkg), orderRef })
}

// CREAR GUÍA (neutral, idempotente server-side). Devuelve la etiqueta o cae al mock.
export async function createShipmentReal(args: { order_id: string; orderRef: string; idempotencyKey: string; shipper: ShipperConfig; receiver: Receiver; pkg: LogisticsPackage; rate: RateQuote; provider?: ProveedorPaqueteria; paquete?: number
  /** OCURRE DHL (28 dic 2026) · el ID de la sucursal elegida de la lista real: el servidor lo vuelve a confirmar con DHL. */
  sucursal_dhl?: string }): Promise<{ label: LabelResult; idempotent?: boolean }> {
  if (hasSupabase) {
    const r = await callShipping<{ label: LabelResult; idempotent?: boolean }>({ action: 'create_shipment', provider: args.provider ?? 'dhl', ...args })
    // FAIL-CLOSED (#18): con backend, un proveedor no configurado NO genera guía mock silenciosa.
    if (r === NOT_CONFIGURED) throw new Error(sinConfigurar(args.provider))
    if (r?.label?.tracking) return { label: r.label, idempotent: r.idempotent }
    // Sin tracking y sin error lanzado (no debería pasar): trata como fallo, no como guía.
    throw new Error('shipping_no_label')
  }
  // Fallback demo/mock SOLO sin backend (sin persistir server-side): guía simulada.
  const label = await mockGenerateLabel(args.rate, { origin: ORIGIN, destination: toShipAddress(args.receiver), parcel: toParcel(args.pkg), orderRef: args.orderRef })
  return { label: { ...label, provider: 'mock' } }
}

// OCURRE DHL (28 dic 2026, Alberto) · sucursales REALES de DHL cerca de un C.P. (o una por su ID). Sin backend (demo)
// devuelve sucursales de ejemplo para poder probar la pantalla; con backend, lo que DHL diga (y si falla, el error).
export type { SucursalDhl } from '../../../../../supabase/functions/_shared/quienRecibe'
export async function buscarSucursalesDhl(q: { cp?: string | null; city?: string | null; state?: string | null; id?: string | null }): Promise<SucursalDhl[]> {
  if (!hasSupabase) return sucursalesDemo(q)
  const r = await callShipping<{ sucursales: SucursalDhl[] }>({ action: 'dhl_sucursales', ...q })
  if (r === NOT_CONFIGURED) throw new Error('DHL no está conectado en el servidor: no se pueden confirmar sucursales.')
  return Array.isArray(r?.sucursales) ? r.sucursales : []
}
function sucursalesDemo(q: { cp?: string | null; city?: string | null; id?: string | null }): SucursalDhl[] {
  const cp = /^\d{5}$/.test(String(q.cp ?? '')) ? String(q.cp) : '80000'
  if (cp === '00000') return []
  const ciudad = String(q.city ?? '').trim() || 'Culiacán'
  const todas: SucursalDhl[] = [
    { id: 'CUL001', nombre: `DHL Express ${ciudad} Centro`, line1: 'Av. Álvaro Obregón 1250 Local 3', colonia: 'Centro', cp, city: ciudad, state: 'Sinaloa', horario: 'lun–vie 09:00–19:00 · sáb 09:00–14:00', distancia: '1.2 km' },
    { id: 'CUL004', nombre: `DHL Express ${ciudad} Galerías`, line1: 'Blvd. Pedro Infante 2911 Local 14', colonia: 'Desarrollo Urbano Tres Ríos', cp, city: ciudad, state: 'Sinaloa', horario: 'lun–vie 10:00–18:00', distancia: '3.8 km' },
  ]
  return q.id ? todas.filter((x) => x.id === String(q.id).toUpperCase()) : todas
}

// ETIQUETA DE UNA GUÍA YA GENERADA. La etiqueta vive en un bucket privado; el enlace se firma por 1 h. El servidor
// (acción `get_label`, solo logística) vuelve a firmar el PDF guardado SIN llamar a la paquetería: no recompra ni cobra.
// OJO: no se usa `create_shipment` para esto — esa acción valida destinatario y paquete antes de mirar si ya hay guía.
export async function etiquetaDeGuia(orderId: string): Promise<{ url: string; tracking: string } | null> {
  if (!hasSupabase) return null
  const r = await callShipping<{ label?: LabelResult; idempotent?: boolean }>({ action: 'get_label', order_id: orderId })
  if (r === NOT_CONFIGURED) throw new Error('shipping_not_configured')
  if (!r?.label?.labelUrl) return null
  return { url: r.label.labelUrl, tracking: r.label.tracking }
}

// TRACKING (neutral) por número de guía real.
export async function trackShipment(tracking: string): Promise<TrackResult | null> {
  if (!hasSupabase) return null
  const r = await callShipping<TrackResult>({ action: 'track', tracking })
  return r === NOT_CONFIGURED ? null : r
}

// deno/edge invoke con detección de "no configurado" (501) para el seam.
async function callShipping<T>(body: Record<string, unknown>): Promise<T | typeof NOT_CONFIGURED> {
  try {
    const { data, error } = await supabase.functions.invoke('shipping', { body })
    if (error) {
      // 501 = provider no configurado → seam al mock.
      const msg = (error as { message?: string }).message ?? ''
      if (/501|not_configured/i.test(msg)) return NOT_CONFIGURED
      // El cuerpo del error (message/error del servidor) es lo que el operador debe leer; sin cuerpo, el error tal cual.
      let cuerpo: { error?: string; message?: string } | null = null
      try { cuerpo = await (error as { context?: Response }).context?.clone().json() } catch { cuerpo = null }
      if (cuerpo?.error === 'not_configured') return NOT_CONFIGURED
      if (cuerpo && (cuerpo.message || cuerpo.error)) throw new Error(String(cuerpo.message ?? cuerpo.error))
      throw error
    }
    if (data && typeof data === 'object' && (data as { error?: string }).error === 'not_configured') return NOT_CONFIGURED
    return data as T
  } catch (e) {
    if (/501|not_configured/i.test((e as Error).message)) return NOT_CONFIGURED
    throw e
  }
}

// Adaptadores neutral→legacy (para el mock que aún habla en ShipAddress/Parcel).
function toShipAddress(r: Receiver): ShipAddress {
  return { name: r.name, street: r.address.line1, city: r.address.city ?? '', state: r.address.state ?? '', zip: r.address.cp ?? '', phone: r.address.phone ?? '' }
}
function toParcel(p: LogisticsPackage): Parcel {
  return { weightKg: p.weightKg, lengthCm: p.lengthCm, widthCm: p.widthCm, heightCm: p.heightCm }
}

// --- Mock (fallback / demo sin credencial) --------------------------------------
async function mockQuoteRates(req: ShipmentRequest): Promise<RateQuote[]> {
  await wait(650) // simula latencia de red del agregador
  const w = Math.max(0.5, req.parcel.weightKg)
  const volKg = (req.parcel.lengthCm * req.parcel.widthCm * req.parcel.heightCm) / 5000 // peso volumétrico
  const billable = Math.max(w, volKg)
  const base = 95 + billable * 28
  return [
    { id: 'estafeta-terrestre', carrier: 'Estafeta', service: 'Terrestre', amount: Math.round(base), currency: 'MXN', etaDays: 4 },
    { id: 'estafeta-dia-sig', carrier: 'Estafeta', service: 'Día siguiente', amount: Math.round(base * 1.7), currency: 'MXN', etaDays: 1 },
    { id: 'dhl-express', carrier: 'DHL', service: 'Express', amount: Math.round(base * 1.55), currency: 'MXN', etaDays: 2 },
  ]
}

async function mockGenerateLabel(rate: RateQuote, req: ShipmentRequest): Promise<LabelResult> {
  await wait(900) // simula la generación de guía en el agregador
  const seed = seedFrom(`${req.orderRef}-${rate.id}`)
  const prefix = rate.carrier === 'DHL' ? 'JJD' : 'ESF'
  const tracking = `${prefix}${(seed % 1_000_000_000).toString().padStart(10, '0')}`
  const eta = new Date(Date.now() + rate.etaDays * 86_400_000).toISOString()
  const labelUrl = buildLabelBlob({ rate, req, tracking, eta })
  return {
    carrier: rate.carrier,
    service: rate.service,
    tracking,
    labelUrl,
    amount: rate.amount,
    etaDays: rate.etaDays,
    estimatedDeliveryAt: eta,
  }
}

// Etiqueta imprimible (mock): genera un HTML simple como blob para abrir/imprimir.
// En producción esto será el PDF que devuelve el agregador.
function buildLabelBlob({ rate, req, tracking, eta }: { rate: RateQuote; req: ShipmentRequest; tracking: string; eta: string }): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Guía ${tracking}</title>
<style>body{font-family:Arial,sans-serif;margin:0;padding:24px;color:#111}
.lbl{border:2px solid #111;border-radius:8px;max-width:420px;margin:0 auto}
.hd{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:2px solid #111}
.hd b{font-size:20px}.svc{font-size:12px;font-weight:700;text-transform:uppercase}
.sec{padding:12px 16px;border-bottom:1px dashed #999;font-size:13px;line-height:1.4}
.k{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#666;font-weight:700}
.trk{font-family:monospace;font-size:22px;font-weight:700;text-align:center;padding:14px}
.bars{height:54px;background:repeating-linear-gradient(90deg,#111 0,#111 3px,#fff 3px,#fff 6px);margin:0 16px 14px}
@media print{button{display:none}}</style></head>
<body><div class="lbl">
<div class="hd"><b>${rate.carrier}</b><span class="svc">${rate.service} · ${rate.etaDays} día(s)</span></div>
<div class="sec"><div class="k">Remitente</div>${req.origin.name}<br>${req.origin.street}<br>${req.origin.city}, ${req.origin.state} ${req.origin.zip}</div>
<div class="sec"><div class="k">Destinatario</div><b>${req.destination.name}</b><br>${req.destination.street}<br>${req.destination.city}, ${req.destination.state} ${req.destination.zip}<br>Tel: ${req.destination.phone}</div>
<div class="sec"><div class="k">Pedido</div>${req.orderRef} · ${req.parcel.weightKg} kg · ${req.parcel.lengthCm}×${req.parcel.widthCm}×${req.parcel.heightCm} cm</div>
<div class="trk">${tracking}</div><div class="bars"></div>
<div class="sec" style="text-align:center;border:none"><div class="k">Entrega estimada</div>${new Date(eta).toLocaleDateString('es-MX')}</div>
</div>
<p style="text-align:center;margin-top:16px"><button onclick="window.print()">Imprimir etiqueta</button></p>
<p style="text-align:center;color:#999;font-size:11px">Etiqueta de demostración (mock). En producción será el PDF real de la paquetería.</p>
</body></html>`
  return URL.createObjectURL(new Blob([html], { type: 'text/html' }))
}

// Link público de rastreo de la paquetería (para el doctor / seguimiento).
export function trackingUrl(carrier: string | null, tracking: string | null): string | null {
  if (!tracking) return null
  const c = (carrier ?? '').toLowerCase()
  if (c === 'dhl') return `https://www.dhl.com/mx-es/home/rastreo.html?tracking-id=${tracking}`
  if (c === 'estafeta') return `https://www.estafeta.com/Herramientas/Rastreo?guias=${tracking}`
  if (c === 'fedex') return `https://www.fedex.com/fedextrack/?trknbr=${tracking}`
  if (c === 'ups') return `https://www.ups.com/track?loc=es_MX&tracknum=${tracking}`
  if (c === 'redpack') return `https://www.redpack.com.mx/es/rastreo/?guias=${tracking}`
  if (c === 'paquetexpress') return `https://www.paquetexpress.com.mx/rastreo?guia=${tracking}`
  return null
}
