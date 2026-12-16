// FACTURA EN CADA PEDIDO (16 dic 2026, David · fase 2 del portal del doctor): en qué va su factura y qué puede hacer.
//   lista → PDF · XML · «Reenviármela» (al correo de facturación guardado)
//   solicitada / en proceso → se está timbrando
//   con error → revisar datos fiscales (abre su página de factura para corregirlos)
//   disponible → «Pedir factura» hasta el último día del mes de la compra (misma página del QR de la nota)
//   fuera de mes / en global → ya no se puede a su nombre
import React, { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '../../lib/supabase'
import { Icon } from '../../app/icons'
import { downloadCfdi, type CfdiFormat } from '../../data/ops/cfdiDownload'
import { enlacesFactura } from '../../data/ops/autofactura'
import { estadoAutofactura, diaNegocio, fechaLimite, fechaLarga } from '../../../../../supabase/functions/_shared/autofactura'

export interface FacturaPedidoInfo {
  order_id: string; venta: string; status: string; invoice_requested: boolean
  fiscal_status: string | null; ultimo_fallido: boolean; timbrada: boolean
  folio: string | null; doc_id: string | null; es_parte: boolean; en_global: boolean
}
export type EstadoFacturaPedido = 'lista' | 'solicitada' | 'en_proceso' | 'con_error' | 'disponible' | 'fuera_de_mes' | 'en_global' | 'cancelada'

export function estadoFacturaPedido(f: FacturaPedidoInfo, hoy: string = diaNegocio(new Date())): EstadoFacturaPedido {
  const e = estadoAutofactura({ status_pedido: f.status, venta: f.venta, hoy, fiscal_status: f.fiscal_status, timbrada: f.timbrada, en_global: f.en_global })
  if (e === 'facturada') return 'lista'
  if ((e === 'disponible' || e === 'fuera_de_mes') && f.ultimo_fallido) return 'con_error'
  return e
}

// Una sola lectura por pantalla (cache de módulo; se limpia con recargarFacturasPedidos tras un cambio).
let cache: Promise<Record<string, FacturaPedidoInfo>> | null = null
export function recargarFacturasPedidos(): void { cache = null }
async function leer(): Promise<Record<string, FacturaPedidoInfo>> {
  if (!hasSupabase) return {}
  const { data, error } = await supabase.rpc('mis_facturas_por_pedido' as never)
  if (error) return {}
  return Object.fromEntries(((data ?? []) as FacturaPedidoInfo[]).map((f) => [f.order_id, f]))
}
export function useFacturasPedidos(): Record<string, FacturaPedidoInfo> {
  const [m, setM] = useState<Record<string, FacturaPedidoInfo>>({})
  useEffect(() => { let vivo = true; (cache ??= leer()).then((r) => { if (vivo) setM(r) }, () => {}); return () => { vivo = false } }, [])
  return m
}

type Reenviar = (orderId: string, docId?: string) => Promise<{ ok: boolean; texto: string }>
const reenviarPorDefecto: Reenviar = async (orderId, docId) => {
  const { data, error } = await supabase.functions.invoke('cfdi-send', { body: { order_id: orderId, ...(docId ? { doc_id: docId } : {}) } })
  if (!error) return { ok: true, texto: `Listo: te la enviamos a ${(data as { email?: string } | null)?.email ?? 'tu correo de facturación'}.` }
  try { const b = await (error as { context?: { json?: () => Promise<{ message?: string; error?: string }> } }).context?.json?.(); return { ok: false, texto: b?.message ?? b?.error ?? 'No se pudo enviar.' } } catch { return { ok: false, texto: 'No se pudo enviar.' } }
}
const abrirPagina = async (orderId: string) => {
  const e = (await enlacesFactura([orderId]))[orderId]
  if (e?.url) window.open(e.url, '_blank', 'noopener')
}

const caja: React.CSSProperties = { marginTop: 10, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }

export function FacturaDelPedido({ info, descargar = downloadCfdi, reenviar = reenviarPorDefecto, abrir = abrirPagina, hoy }: {
  info: FacturaPedidoInfo | undefined
  descargar?: (orderId: string, f: CfdiFormat, docId?: string) => Promise<boolean>
  reenviar?: Reenviar; abrir?: (orderId: string) => Promise<void> | void; hoy?: string
}) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  if (!info) return null
  const estado = estadoFacturaPedido(info, hoy)
  if (estado === 'cancelada') return null
  const docParte = info.es_parte && info.doc_id ? info.doc_id : undefined
  const correr = async (k: string, fn: () => Promise<unknown>) => { if (ocupado) return; setOcupado(k); try { await fn() } finally { setOcupado(null) } }

  if (estado === 'lista') return (
    <div style={caja} data-testid="factura-pedido" data-estado={estado}>
      <Icon name="receipt" style={{ width: 15, height: 15 }} />
      <span style={{ flex: 1 }}>Factura <b className="mono">{info.folio ?? ''}</b> lista</span>
      <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('pdf', () => descargar(info.order_id, 'pdf', docParte))} data-testid="factura-pdf">{ocupado === 'pdf' ? 'Bajando…' : 'PDF'}</button>
      <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('xml', () => descargar(info.order_id, 'xml', docParte))} data-testid="factura-xml">{ocupado === 'xml' ? 'Bajando…' : 'XML'}</button>
      <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('mail', async () => setMsg(await reenviar(info.order_id, docParte)))} data-testid="factura-reenviar">{ocupado === 'mail' ? 'Enviando…' : 'Reenviármela'}</button>
      {msg && <span style={{ flexBasis: '100%', fontSize: 12, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }} role="status">{msg.texto}</span>}
    </div>
  )
  if (estado === 'solicitada' || estado === 'en_proceso') return (
    <div style={caja} data-testid="factura-pedido" data-estado={estado}>
      <Icon name="clock" style={{ width: 15, height: 15 }} />
      <span>Factura solicitada: la estamos timbrando y te llega a tu correo. También aparecerá aquí.</span>
    </div>
  )
  if (estado === 'con_error') return (
    <div style={{ ...caja, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="factura-pedido" data-estado={estado}>
      <span style={{ flex: 1 }}>No pudimos timbrar tu factura con los datos fiscales que diste. Revisa RFC, razón social, régimen y código postal (deben ser iguales a tu constancia del SAT).</span>
      <button type="button" className="btn sm" onClick={() => void abrir(info.order_id)} data-testid="factura-corregir">Corregir datos</button>
    </div>
  )
  if (estado === 'disponible') return (
    <div style={caja} data-testid="factura-pedido" data-estado={estado}>
      <span style={{ flex: 1, color: 'var(--ink-3)' }}>¿Necesitas factura? Puedes pedirla hasta el <b>{fechaLarga(fechaLimite(info.venta))}</b>.</span>
      <button type="button" className="btn ghost sm" onClick={() => void abrir(info.order_id)} data-testid="factura-pedir">Pedir factura</button>
    </div>
  )
  return (
    <div style={{ ...caja, color: 'var(--ink-3)' }} data-testid="factura-pedido" data-estado={estado}>
      <span>El plazo para facturar esta compra a tu nombre terminó: entró en la factura global del mes.</span>
    </div>
  )
}
