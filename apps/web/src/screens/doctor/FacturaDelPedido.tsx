// FACTURA EN CADA PEDIDO (16 dic 2026, David · fase 2 del portal del doctor): en qué va su factura y qué puede hacer.
//   lista → PDF · XML · «Reenviármela» (al correo de facturación guardado)
//   en proceso → se está timbrando
//   solicitada → pagado: «Generar mi factura»; sin pagar: se genera sola al confirmarse el pago
//   con error → «Corregir y generar» (el SAT no aceptó los datos)
//   disponible → «Facturar» hasta el último día del mes de la compra
//   fuera de mes / en global → ya no se puede a su nombre
//
// EL DOCTOR SE FACTURA ÉL MISMO (16 dic 2026, David: «no nomás pedir factura, se tiene que poder autofacturar»): «Facturar»
// abre una ventana DENTRO del portal con sus datos fiscales guardados; elige a nombre de quién va y la factura se timbra
// en ese momento (misma Edge `autofactura` del QR del recibo, con la llave que pide su sesión). Ya no sale a otra página
// ni vuelve a escribir sus datos.
import React, { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '../../lib/supabase'
import { Icon } from '../../app/icons'
import { downloadCfdi, type CfdiFormat } from '../../data/ops/cfdiDownload'
import { generarFactura, llaveDeMiPedido, pedirFactura, verFactura, type TarjetaFactura, type VistaFactura } from '../../data/ops/autofactura'
import { cliente360, type PerfilFiscal } from '../../data/ops/customer360'
import { PerfilesFiscalesEditor } from '../../app/Cliente360Editores'
import { estadoAutofactura, diaNegocio, faltaEnReceptor, fechaLimite, fechaLarga, limpiarReceptor } from '../../../../../supabase/functions/_shared/autofactura'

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

// Una sola lectura por pantalla (cache de módulo). Tras un cambio (el doctor generó su factura) se vuelve a leer y las
// tarjetas abiertas se enteran.
let cache: Promise<Record<string, FacturaPedidoInfo>> | null = null
const oyentes = new Set<() => void>()
export function recargarFacturasPedidos(): void { cache = null; oyentes.forEach((f) => f()) }
async function leer(): Promise<Record<string, FacturaPedidoInfo>> {
  if (!hasSupabase) return {}
  const { data, error } = await supabase.rpc('mis_facturas_por_pedido' as never)
  if (error) return {}
  return Object.fromEntries(((data ?? []) as FacturaPedidoInfo[]).map((f) => [f.order_id, f]))
}
export function useFacturasPedidos(): Record<string, FacturaPedidoInfo> {
  const [m, setM] = useState<Record<string, FacturaPedidoInfo>>({})
  useEffect(() => {
    let vivo = true
    const cargar = () => { (cache ??= leer()).then((r) => { if (vivo) setM(r) }, () => {}) }
    cargar(); oyentes.add(cargar)
    return () => { vivo = false; oyentes.delete(cargar) }
  }, [])
  return m
}

type Reenviar = (orderId: string, docId?: string) => Promise<{ ok: boolean; texto: string }>
const reenviarPorDefecto: Reenviar = async (orderId, docId) => {
  const { data, error } = await supabase.functions.invoke('cfdi-send', { body: { order_id: orderId, ...(docId ? { doc_id: docId } : {}) } })
  if (!error) return { ok: true, texto: `Listo: te la enviamos a ${(data as { email?: string } | null)?.email ?? 'tu correo de facturación'}.` }
  try { const b = await (error as { context?: { json?: () => Promise<{ message?: string; error?: string }> } }).context?.json?.(); return { ok: false, texto: b?.message ?? b?.error ?? 'No se pudo enviar.' } } catch { return { ok: false, texto: 'No se pudo enviar.' } }
}

const caja: React.CSSProperties = { marginTop: 10, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }

/** Lo que el SAT contestó al rechazar los datos, junto al consejo de qué revisar. */
const textoRechazo = (v: VistaFactura): string => v.mensaje + (v.motivo ? ` Respuesta del SAT: ${v.motivo}` : '')

interface ClienteFiscal { perfilesFiscales: (customerId: string | null) => Promise<{ ok: true; data: { perfiles: PerfilFiscal[] } } | { ok: false; error: string }> }
export interface DepsFacturar {
  llave?: typeof llaveDeMiPedido; ver?: typeof verFactura; pedir?: typeof pedirFactura; generar?: typeof generarFactura
  cliente?: ClienteFiscal; descargar?: (orderId: string, f: CfdiFormat, docId?: string) => Promise<boolean>
}

/**
 * VENTANA «FACTURAR» del portal: el doctor elige a nombre de quién va (sus datos fiscales guardados; puede agregar o
 * corregir ahí mismo) y la factura se timbra en ese momento. Si el pedido aún no está pagado, queda pedida y se genera
 * sola al confirmarse el pago. Si se pagó con tarjeta y no se sabe el tipo, pregunta crédito o débito.
 */
export function VentanaFacturar({ orderId, folio, onClose, onCambio, llave = llaveDeMiPedido, ver = verFactura, pedir = pedirFactura, generar = generarFactura, cliente = cliente360 as unknown as ClienteFiscal, descargar = downloadCfdi }: {
  orderId: string; folio?: string | null; onClose: () => void; onCambio?: (v: VistaFactura) => void
} & DepsFacturar) {
  const [acceso, setAcceso] = useState<{ pedido: string; llave: string } | null>(null)
  const [v, setV] = useState<VistaFactura | null>(null)
  const [falla, setFalla] = useState<string | null>(null)        // no se pudo abrir
  const [perfiles, setPerfiles] = useState<PerfilFiscal[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [cambiando, setCambiando] = useState(false)               // ya pedida, pero quiere otros datos
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargarPerfiles = async () => {
    const r = await cliente.perfilesFiscales(null)
    const ps = r.ok ? r.data.perfiles : []
    setPerfiles(ps)
    setSel((x) => (x && ps.some((p) => p.id === x) ? x : ps.find((p) => p.es_predeterminado)?.id ?? ps[0]?.id ?? null))
  }
  useEffect(() => {
    let vivo = true
    void (async () => {
      const a = await llave(orderId)
      if (!vivo) return
      if (!a) { setFalla('No pudimos abrir la factura de este pedido. Revisa tu conexión e intenta de nuevo.'); return }
      setAcceso(a)
      const r = await ver(a.pedido, a.llave)
      if (!vivo) return
      if (!r.ok) { setFalla(r.mensaje); return }
      setV(r.data)
      await cargarPerfiles()
    })()
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId])

  const aplicar = (nueva: VistaFactura) => {
    setV(nueva); setCambiando(false)
    setError(nueva.timbrado === 'fallido' ? textoRechazo(nueva) : null)
    onCambio?.(nueva)
  }
  const correr = async (k: string, fn: () => Promise<void>) => { if (ocupado) return; setOcupado(k); setError(null); try { await fn() } finally { setOcupado(null) } }
  const facturar = () => correr('facturar', async () => {
    const p = perfiles?.find((x) => x.id === sel)
    if (!acceso || !p) { setError('Elige o agrega los datos fiscales para tu factura.'); return }
    const receptor = limpiarReceptor({ rfc: p.rfc, razon_social: p.razon_social, regimen: p.regimen, cp: p.cp, uso_cfdi: p.uso_cfdi, email_facturacion: p.email_facturacion })
    const falta = faltaEnReceptor(receptor)
    if (falta) { setError(`A esos datos fiscales les falta algo: ${falta} Corrígelos con «Editar».`); return }
    const r = await pedir(acceso.pedido, acceso.llave, receptor)
    if (!r.ok) { setError(r.mensaje); return }
    aplicar(r.data)
  })
  const generarAhora = (tarjeta?: TarjetaFactura) => correr(tarjeta ?? 'generar', async () => {
    if (!acceso) return
    const r = tarjeta ? await generar(acceso.pedido, acceso.llave, tarjeta) : await generar(acceso.pedido, acceso.llave)
    if (!r.ok) { setError(r.mensaje); return }
    aplicar(r.data)
  })

  const auto = !!v?.auto
  const pideTarjeta = v?.timbrado === 'requiere_tarjeta'
  const conDatos = !!v && (v.estado === 'disponible' || (v.estado === 'solicitada' && cambiando))
  const puedeGenerar = !!v && v.estado === 'solicitada' && !cambiando && auto && v.pagado && !pideTarjeta && v.timbrado !== 'equipo' && v.timbrado !== 'limite'
  const aviso: React.CSSProperties = { padding: '12px 14px', borderRadius: 12, background: 'var(--ok-bg)', fontSize: 14, lineHeight: 1.5, display: 'grid', gap: 6 }
  return (
    <div className="overlay" onClick={ocupado ? undefined : onClose} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }} data-testid="ventana-facturar" role="dialog" aria-label="Facturar pedido">
        <div className="mhead">
          <div><h3>Facturar pedido</h3><div className="ms">{folio ?? v?.folio ?? ''}</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={!!ocupado} aria-label="Cerrar"><Icon name="x" /></button>
        </div>
        <div className="mbody">
          {falla && <div className="ms" style={{ color: 'var(--danger)' }} role="alert" data-testid="vf-falla">{falla}</div>}
          {!falla && !v && <div className="ms" role="status">Abriendo tu factura…</div>}

          {v && v.estado === 'facturada' && (
            <div style={aviso} role="status" data-testid="vf-lista">
              <b>{v.timbrado === 'timbrado' ? '¡Listo! ' : ''}Factura {v.factura?.folio ?? ''} lista</b>
              <span>{v.timbrado === 'timbrado' ? v.mensaje : 'Tu factura ya está emitida. Descárgala aquí.'}</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <button type="button" className="btn sm" disabled={!!ocupado} onClick={() => void correr('pdf', async () => { await descargar(orderId, 'pdf') })} data-testid="vf-pdf">{ocupado === 'pdf' ? 'Bajando…' : 'Descargar PDF'}</button>
                <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('xml', async () => { await descargar(orderId, 'xml') })} data-testid="vf-xml">{ocupado === 'xml' ? 'Bajando…' : 'Descargar XML'}</button>
              </div>
            </div>
          )}

          {v && v.estado === 'solicitada' && !cambiando && (
            <div style={aviso} role="status" data-testid="vf-pedida">
              <b>Tu factura ya está pedida</b>
              {v.receptor && <span>A nombre de <b>{v.receptor.razon_social}</b> · RFC {v.receptor.rfc}</span>}
              {pideTarjeta
                ? <span data-testid="vf-tarjeta">Tu pedido se pagó con tarjeta. Para generar tu factura, dinos si fue de crédito o de débito.</span>
                : v.timbrado === 'equipo' || v.timbrado === 'limite' || v.timbrado === 'incierto' || v.timbrado === 'ocupado' ? <span>{v.mensaje}</span>
                : !v.pagado ? <span>Se genera sola en cuanto se confirme tu pago y te llega a tu correo.</span>
                : auto ? <span>Tu pedido ya está pagado: genérala ahora.</span>
                : <span>La estamos timbrando y te llega a tu correo.</span>}
              {pideTarjeta && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn sm" disabled={!!ocupado} onClick={() => void generarAhora('credito')} data-testid="vf-credito">{ocupado === 'credito' ? 'Generando…' : 'Crédito'}</button>
                  <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void generarAhora('debito')} data-testid="vf-debito">{ocupado === 'debito' ? 'Generando…' : 'Débito'}</button>
                </div>
              )}
              {puedeGenerar && <div><button type="button" className="btn" disabled={!!ocupado} onClick={() => void generarAhora()} data-testid="vf-generar">{ocupado === 'generar' ? 'Generando tu factura…' : 'Generar mi factura'}</button></div>}
              <div><button type="button" className="t-lado-liga" disabled={!!ocupado} onClick={() => { setCambiando(true); setError(null) }} data-testid="vf-cambiar">Facturar con otros datos</button></div>
            </div>
          )}

          {conDatos && (
            <div data-testid="vf-datos">
              <div className="ms" style={{ marginBottom: 10 }}>
                {v.pagado
                  ? <>Elige a nombre de quién va. {auto ? 'Tu factura se genera en este momento' : 'La dejamos pedida'} y te llega a tu correo. Puedes facturar este pedido hasta el <b>{fechaLarga(v.limite)}</b>.</>
                  : <>Tu pedido todavía no tiene el pago confirmado. Elige a nombre de quién va y tu factura se genera sola en cuanto se confirme (hasta el <b>{fechaLarga(v.limite)}</b>).</>}
              </div>
              {perfiles === null ? <div className="ms" role="status">Cargando tus datos fiscales…</div> : (
                <PerfilesFiscalesEditor customerId={null} perfiles={perfiles} editable cliente={cliente as never} onCambio={cargarPerfiles} seleccion={{ valor: sel, onElegir: setSel }} />
              )}
            </div>
          )}

          {v && !conDatos && v.estado !== 'facturada' && v.estado !== 'solicitada' && <div className="ms" role="status" data-testid="vf-estado">{v.mensaje}</div>}
          {error && <div className="ms" style={{ color: 'var(--danger)', marginTop: 12 }} role="alert" data-testid="vf-error">{error}</div>}

          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={!!ocupado}>{v?.estado === 'facturada' ? 'Cerrar' : 'Ahora no'}</button>
            {conDatos && <button className="btn" type="button" onClick={() => void facturar()} disabled={!!ocupado || !sel || perfiles === null} data-testid="vf-facturar">{ocupado === 'facturar' ? (auto && v.pagado ? 'Generando tu factura…' : 'Guardando…') : auto && v.pagado ? 'Generar mi factura' : 'Dejarla pedida'}</button>}
          </div>
        </div>
      </div>
    </div>
  )
}

export function FacturaDelPedido({ info, pagado = true, folioPedido, descargar = downloadCfdi, reenviar = reenviarPorDefecto, hoy, deps }: {
  info: FacturaPedidoInfo | undefined
  /** ¿El pedido ya está pagado? Solo cambia lo que se le explica: quien decide si se timbra es el servidor. */
  pagado?: boolean; folioPedido?: string | null
  descargar?: (orderId: string, f: CfdiFormat, docId?: string) => Promise<boolean>
  reenviar?: Reenviar; hoy?: string; deps?: DepsFacturar
}) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [ventana, setVentana] = useState(false)
  // Lo que acaba de pasar en la ventana manda sobre lo leído al abrir la pantalla (que se vuelve a leer en segundo plano).
  const [reciente, setReciente] = useState<VistaFactura | null>(null)
  if (!info) return null
  const leido = estadoFacturaPedido(info, hoy)
  const estado: EstadoFacturaPedido = reciente?.estado === 'facturada' ? 'lista' : reciente?.estado === 'solicitada' ? 'solicitada' : reciente?.estado === 'en_proceso' ? 'en_proceso'
    : reciente?.timbrado === 'fallido' ? 'con_error' : leido
  if (estado === 'cancelada') return null
  const folio = info.folio ?? reciente?.factura?.folio ?? ''
  const docParte = info.es_parte && info.doc_id ? info.doc_id : undefined
  const correr = async (k: string, fn: () => Promise<unknown>) => { if (ocupado) return; setOcupado(k); try { await fn() } finally { setOcupado(null) } }
  const laVentana = ventana && (
    <VentanaFacturar orderId={info.order_id} folio={folioPedido} onClose={() => setVentana(false)} descargar={descargar} {...deps}
      onCambio={(v) => { setReciente(v); recargarFacturasPedidos() }} />
  )

  // La ventana vive SIEMPRE en el mismo lugar del árbol: si la tarjeta cambia de estado (acaba de timbrarse), la ventana
  // sigue abierta con su resultado en vez de volver a cargarse.
  const bloque = (): React.ReactElement => {
    if (estado === 'lista') return (
      <div style={caja} data-testid="factura-pedido" data-estado={estado}>
        <Icon name="receipt" style={{ width: 15, height: 15 }} />
        <span style={{ flex: 1 }}>Factura <b className="mono">{folio}</b> lista</span>
        <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('pdf', () => descargar(info.order_id, 'pdf', docParte))} data-testid="factura-pdf">{ocupado === 'pdf' ? 'Bajando…' : 'PDF'}</button>
        <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('xml', () => descargar(info.order_id, 'xml', docParte))} data-testid="factura-xml">{ocupado === 'xml' ? 'Bajando…' : 'XML'}</button>
        <button type="button" className="btn ghost sm" disabled={!!ocupado} onClick={() => void correr('mail', async () => setMsg(await reenviar(info.order_id, docParte)))} data-testid="factura-reenviar">{ocupado === 'mail' ? 'Enviando…' : 'Reenviármela'}</button>
        {msg && <span style={{ flexBasis: '100%', fontSize: 12, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }} role="status">{msg.texto}</span>}
      </div>
    )
    if (estado === 'en_proceso') return (
      <div style={caja} data-testid="factura-pedido" data-estado={estado}>
        <Icon name="clock" style={{ width: 15, height: 15 }} />
        <span>Tu factura se está emitiendo: te llega a tu correo y aparecerá aquí.</span>
      </div>
    )
    if (estado === 'solicitada') return (
      <div style={caja} data-testid="factura-pedido" data-estado={estado}>
        <Icon name="clock" style={{ width: 15, height: 15 }} />
        <span style={{ flex: 1 }}>{pagado ? 'Tu factura está pedida y tu pedido ya está pagado.' : 'Factura pedida: se genera sola en cuanto se confirme tu pago y te llega a tu correo.'}</span>
        <button type="button" className={pagado ? 'btn sm' : 'btn ghost sm'} onClick={() => setVentana(true)} data-testid="factura-generar">{pagado ? 'Generar mi factura' : 'Ver o cambiar datos'}</button>
      </div>
    )
    if (estado === 'con_error') return (
      <div style={{ ...caja, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="factura-pedido" data-estado={estado}>
        <span style={{ flex: 1 }}>El SAT no aceptó los datos fiscales de tu factura. Revisa RFC, razón social, régimen y código postal (deben ser iguales a tu constancia del SAT).</span>
        <button type="button" className="btn sm" onClick={() => setVentana(true)} data-testid="factura-corregir">Corregir y generar</button>
      </div>
    )
    if (estado === 'disponible') return (
      <div style={caja} data-testid="factura-pedido" data-estado={estado}>
        <span style={{ flex: 1, color: 'var(--ink-3)' }}>
          {pagado
            ? <>¿Necesitas factura? Genérala tú mismo aquí hasta el <b>{fechaLarga(fechaLimite(info.venta))}</b>.</>
            : <>¿Necesitas factura? Déjala lista aquí: se genera sola al confirmarse tu pago (hasta el <b>{fechaLarga(fechaLimite(info.venta))}</b>).</>}
        </span>
        <button type="button" className="btn sm" onClick={() => setVentana(true)} data-testid="factura-pedir">Facturar</button>
      </div>
    )
    return (
      <div style={{ ...caja, color: 'var(--ink-3)' }} data-testid="factura-pedido" data-estado={estado}>
        <span>El plazo para facturar esta compra a tu nombre terminó: entró en la factura global del mes.</span>
      </div>
    )
  }
  return <>{bloque()}{laVentana}</>
}
