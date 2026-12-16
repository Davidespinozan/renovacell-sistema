// AUTOFACTURA POR QR (27 nov 2026) · cliente de la Edge `autofactura` y el dibujo del código QR.
//   · El personal pide el ENLACE de una compra para pintarlo en el recibo y en la remisión.
//   · El cliente, sin sesión, abre el enlace, ve su compra y pide su factura con sus datos fiscales.
// La autoridad es del servidor: la regla del mes y la de la factura global viven en la base.
import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { hasSupabase, supabase } from '../../lib/supabase'
import { faltaEnReceptor, limpiarReceptor, type EstadoAutofactura, type Receptor } from '../../../../../supabase/functions/_shared/autofactura'

type Invocar = (fn: string, opts: { body: Record<string, unknown> }) => Promise<{ data: unknown; error: unknown }>
const invocarPorDefecto: Invocar = (fn, opts) => supabase.functions.invoke(fn, opts) as unknown as Promise<{ data: unknown; error: unknown }>

export interface EnlaceFactura { url: string; limite: string }
/** En qué quedó el intento de timbrar (16 dic 2026: el cliente se timbra su factura). Sin esto, solo se consultó. */
export type ResultadoTimbrado = 'timbrado' | 'fallido' | 'incierto' | 'espera_pago' | 'requiere_tarjeta' | 'equipo' | 'ocupado' | 'limite'
export type TarjetaFactura = 'credito' | 'debito'
export interface VistaFactura {
  estado: EstadoAutofactura; mensaje: string; folio: string | null; fecha: string; total: number; limite: string; pagado: boolean
  receptor: { rfc: string; razon_social: string; regimen: string; cp: string; uso_cfdi: string; correo: string | null } | null
  /** ¿Aquí el cliente se la timbra él mismo? (false o ausente = solo queda pedida para el equipo). */
  auto?: boolean
  /** Ya timbrada: su folio (REN-123). */
  factura?: { folio: string | null } | null
  timbrado?: ResultadoTimbrado
  /** Si Facturama la rechazó: lo que contestó (para que el cliente sepa qué dato corregir). */
  motivo?: string
}
export type Res<T> = { ok: true; data: T } | { ok: false; mensaje: string; estado?: string }

async function llamar<T>(body: Record<string, unknown>, invocar: Invocar): Promise<Res<T>> {
  if (!hasSupabase && invocar === invocarPorDefecto) return { ok: false, mensaje: 'Requiere conexión con el servidor.' }
  try {
    const { data, error } = await invocar('autofactura', { body })
    if (error) {
      try {
        const ctx = (error as { context?: Response }).context
        if (ctx) { const b = (await ctx.json()) as { message?: string; estado?: string }; return { ok: false, mensaje: b.message ?? 'No se pudo completar.', estado: b.estado } }
      } catch { /* sin detalle */ }
      return { ok: false, mensaje: 'No hay conexión con el servidor. Intenta de nuevo.' }
    }
    return { ok: true, data: data as T }
  } catch { return { ok: false, mensaje: 'No hay conexión con el servidor. Intenta de nuevo.' } }
}

export const verFactura = (pedido: string, llave: string, invocar: Invocar = invocarPorDefecto) => llamar<VistaFactura>({ accion: 'ver', pedido, llave }, invocar)
export const pedirFactura = (pedido: string, llave: string, receptor: Receptor, invocar: Invocar = invocarPorDefecto) => llamar<VistaFactura>({ accion: 'solicitar', pedido, llave, receptor }, invocar)
/** Timbra la factura que ya estaba pedida (la que esperaba el pago, o la que necesita saber si la tarjeta fue de crédito o débito). */
export const generarFactura = (pedido: string, llave: string, tarjeta?: TarjetaFactura | null, invocar: Invocar = invocarPorDefecto) =>
  llamar<VistaFactura>({ accion: 'timbrar', pedido, llave, ...(tarjeta ? { tarjeta } : {}) }, invocar)

/** Baja la factura ya timbrada (PDF o XML) con la llave del recibo y el RFC de la factura. */
export const descargarFactura = (pedido: string, llave: string, rfc: string, formato: 'pdf' | 'xml', invocar: Invocar = invocarPorDefecto) =>
  llamar<{ filename: string; contentType: string; base64: string }>({ accion: 'descargar', pedido, llave, rfc, formato }, invocar)

/** Entrega al navegador un archivo que llegó en base64 (lo guarda con su nombre). */
export function guardarArchivo(a: { filename: string; contentType: string; base64: string }): void {
  const bin = atob(a.base64); const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const url = URL.createObjectURL(new Blob([bytes], { type: a.contentType || 'application/octet-stream' }))
  try {
    const e = document.createElement('a')
    e.href = url; e.download = a.filename.replace(/[^\w.-]+/g, '_') || 'factura'
    document.body.appendChild(e); e.click(); e.remove()
  } finally { URL.revokeObjectURL(url) }
}

/** Mensaje de WhatsApp para ENTREGAR una factura ya emitida (dueño, 27 nov: «todo lo que enviemos debe poder mandarse
 *  también por WhatsApp»): lleva el enlace del recibo, donde el cliente la descarga en PDF y XML con su RFC. */
export function textoFacturaWhatsApp(folio: string | null | undefined, url: string): string {
  return [`Hola, te compartimos la factura de tu compra${folio ? ` ${folio}` : ''} en *Renovacell*.`, '', 'Descárgala aquí en PDF y XML:', url, '', 'Te pedirá el RFC con el que se facturó.'].join('\n')
}

// Enlaces ya pedidos en esta sesión: el recibo se abre varias veces y la llave de una compra no cambia.
const cache = new Map<string, EnlaceFactura>()
export async function enlacesFactura(ids: string[], invocar: Invocar = invocarPorDefecto): Promise<Record<string, EnlaceFactura>> {
  const faltan = [...new Set(ids)].filter((id) => !cache.has(id))
  if (faltan.length) {
    const r = await llamar<{ enlaces: Record<string, EnlaceFactura> }>({ accion: 'enlaces', pedidos: faltan }, invocar)
    if (r.ok) for (const [id, e] of Object.entries(r.data.enlaces ?? {})) cache.set(id, e)
  }
  return Object.fromEntries(ids.filter((id) => cache.has(id)).map((id) => [id, cache.get(id)!]))
}
export const _olvidarEnlaces = (): void => cache.clear()   // solo pruebas

/** PORTAL DEL DOCTOR: la llave de UNA de sus compras (la pide con su sesión) para facturarla sin salir de su cuenta. */
export async function llaveDeMiPedido(orderId: string, invocar: Invocar = invocarPorDefecto): Promise<{ pedido: string; llave: string } | null> {
  const e = (await enlacesFactura([orderId], invocar))[orderId]
  const m = /#([0-9a-f-]{36})\.([A-Za-z0-9_-]{22})$/i.exec(e?.url ?? '')
  return m ? { pedido: m[1].toLowerCase(), llave: m[2] } : null
}

/** El enlace de UNA compra para pintarlo en su recibo; null mientras llega o si no se pudo (el recibo sale sin QR). */
export function useEnlaceFactura(pedidoId: string | null | undefined, invocar: Invocar = invocarPorDefecto): EnlaceFactura | null {
  const [enlace, setEnlace] = useState<EnlaceFactura | null>(() => (pedidoId ? cache.get(pedidoId) ?? null : null))
  useEffect(() => {
    if (!pedidoId) { setEnlace(null); return }
    let vivo = true
    setEnlace(cache.get(pedidoId) ?? null)
    void enlacesFactura([pedidoId], invocar).then((m) => { if (vivo) setEnlace(m[pedidoId] ?? null) })
    return () => { vivo = false }
  }, [pedidoId, invocar])
  return enlace
}

/** Los módulos oscuros del QR como UN trazo SVG, y cuántos módulos mide por lado. Corrección de errores media. */
export function trazoQR(texto: string): { d: string; lado: number } {
  const qr = qrcode(0, 'M')
  qr.addData(texto)
  qr.make()
  const lado = qr.getModuleCount()
  let d = ''
  for (let f = 0; f < lado; f++) for (let c = 0; c < lado; c++) if (qr.isDark(f, c)) d += `M${c} ${f}h1v1h-1z`
  return { d, lado }
}

/** AL COMPRAR CON FACTURA (portal del doctor, 16 dic 2026): deja la factura PEDIDA a nombre de los datos fiscales elegidos,
 *  para que se genere sola en cuanto se confirme el pago. Mejor esfuerzo y nunca lanza: si no se pudo, el doctor la
 *  genera después desde «Mis pedidos» (el pedido ya existe y eso no cambia). */
export async function dejarFacturaPedida(orderId: string, receptor: Partial<Receptor>, invocar: Invocar = invocarPorDefecto): Promise<boolean> {
  try {
    const limpio = limpiarReceptor(receptor)
    if (faltaEnReceptor(limpio)) return false
    const a = await llaveDeMiPedido(orderId, invocar)
    if (!a) return false
    return (await pedirFactura(a.pedido, a.llave, limpio, invocar)).ok
  } catch { return false }
}
