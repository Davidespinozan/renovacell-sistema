// COTIZACIONES · el vendedor arma la cotización de su cliente (mismo buscador y mismos precios previstos que "Levantar
// pedido") y la manda por la conversación o por correo. El servidor pone y congela los precios; vigente 7 días.
import { CampoCantidad } from '../../app/CampoCantidad'
import { useRoleOpcional } from '../../auth/RoleContext'
import React, { useMemo, useState } from 'react'
import { borrarBorrador, leerBorrador, useGuardarBorrador } from '../../data/store/borradores'
import { X, Plus, Minus, Search, Send, Mail } from 'lucide-react'
import { money } from '../../lib/format'
import { esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'   // CAJAS-MEDIOS
import { useProducts, isActiveProduct } from '../../data/hooks/useProducts'
import { useReglasPrecio } from '../../data/hooks/useReglasPrecio'
import { cantidadesVolumen, effectiveUnitPrice, etiquetaNivel, volumePromoLabel } from '../../data/ops/volumePricing'
import { useInfoMayoreo } from '../../data/hooks/useInfoMayoreo'
import { AvisoAhorroVolumen } from '../../app/AvisoAhorroVolumen'
import { cotizaciones as clientePorDefecto, textoCotizacion, type ClienteCotizaciones, type Cotizacion } from '../../data/ops/cotizaciones'
import type { ClienteChat } from '../../data/ops/chat'
import { whatsappCon } from '../../data/ops/busqueda'
import { capitalizarNombre, primerNombre } from '../../lib/nombres'
import { BotonCotizacionPDF, useArmarPdfCotizacion } from '../../app/CotizacionPDF'

export function NuevaCotizacion({ customer, conversationId, chat, onClose, onCreada, cliente = clientePorDefecto, acoplado = false, oculto = false, initialCart, reemplaza }: {
  /** EDITAR COTIZACIÓN (5 dic 2026, Roberto): se arma con lo de esa cotización; al guardar sale una nueva (precios del día,
   *  7 días más) y la anterior se cancela para que no quede la versión vieja. */
  reemplaza?: { id: string; folio: string }
  initialCart?: Record<string, number>   // COTIZAR DESDE PUNTO DE VENTA (28 nov 2026): arranca con lo que ya se armó en la caja
  acoplado?: boolean; oculto?: boolean   // PANTALLA DIVIDIDA · ver NuevoPedido
  customer: { id: string; name: string; email?: string | null; phone?: string | null }
  conversationId?: string | null
  chat?: ClienteChat                 // para mandarla por la misma conversación (WhatsApp)
  onClose: () => void
  onCreada?: (c: Cotizacion) => void
  cliente?: ClienteCotizaciones
}) {
  const { data: products } = useProducts()
  const volRules = useReglasPrecio()
  const vendibles = useMemo(() => products.filter((p) => p.price != null && isActiveProduct(p) && p.sellable !== false), [products])
  const [buscar, setBuscar] = useState('')
  // BORRADOR · lo armado para este cliente se guarda mientras se escribe y se recupera al volver a abrir.
  const quien = useRoleOpcional()?.user?.email ?? 'yo'
  const claveBorrador = `cotizacion:${quien}:${customer.id}${reemplaza ? `:edita:${reemplaza.id}` : ''}`   // por persona del equipo y cliente (y cotización que se edita)
  const [inicial] = useState(() => (reemplaza ? leerBorrador<{ cart: Record<string, number>; notas: string }>(claveBorrador) : null)
    ?? (initialCart && Object.values(initialCart).some((q) => q > 0) ? { cart: initialCart, notas: '' } : leerBorrador<{ cart: Record<string, number>; notas: string }>(claveBorrador)))
  const [cart, setCart] = useState<Record<string, number>>(() => inicial?.cart ?? {})
  const infoMayoreo = useInfoMayoreo()   // MAYOREO-50 · 50 cajas del pedido
  // MAYOREO-REGLAS · piezas que cuentan para el volumen con TODO el pedido (juntar 10 / uno en mayoreo → todo a mayoreo).
  const vq = useMemo(() => cantidadesVolumen(Object.entries(cart).map(([product_id, qty]) => ({ product_id, qty })), volRules, infoMayoreo), [cart, volRules, infoMayoreo])
  const [notas, setNotas] = useState(() => inicial?.notas ?? '')
  const [hecha, setHecha] = useState<Cotizacion | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const visibles = useMemo(() => {
    const s = buscar.trim().toLowerCase()
    return (s ? vendibles.filter((p) => cart[p.id] || `${p.name} ${p.category ?? ''} ${p.sku ?? ''}`.toLowerCase().includes(s)) : vendibles).slice(0, 80)
  }, [vendibles, buscar, cart])
  const lineas = Object.entries(cart).filter(([, q]) => q > 0)
  useGuardarBorrador(hecha ? null : claveBorrador, { cart, notas }, lineas.length === 0 && !notas.trim())
  const recuperado = (!initialCart || !!reemplaza) && inicial?.cart !== initialCart && !!inicial && (Object.values(inicial.cart ?? {}).some((q) => q > 0) || !!inicial.notas?.trim())
  const [avisoBorrador, setAvisoBorrador] = useState(recuperado)
  const empezarDeNuevo = () => { setCart({}); setNotas(''); borrarBorrador(claveBorrador); setAvisoBorrador(false) }
  const eff = (id: string, q: number) => { const p = vendibles.find((x) => x.id === id); return p ? effectiveUnitPrice(p.price, volRules, p.id, q, vq[p.id]) ?? p.price ?? 0 : 0 }
  const total = lineas.reduce((s, [id, q]) => s + eff(id, q) * q, 0)
  const poner = (id: string, texto: string) => { const n = Math.floor(Number(texto)); if (Number.isFinite(n)) setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(999, n)) })) }
  const cambiar = (id: string, d: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(999, (c[id] ?? 0) + d)) }))

  const crear = async () => {
    setOcupado(true); setMsg(null)
    const r = await cliente.crear(customer.id, lineas.map(([product_id, qty]) => ({ product_id, qty })), notas, conversationId)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    // La versión anterior deja de contar (si no se pudo cancelar, se avisa: la nueva ya quedó).
    if (reemplaza) {
      const c = await cliente.cancelar(reemplaza.id)
      setMsg(c.ok ? { ok: true, texto: `Quedó como ${r.data.folio}. La ${reemplaza.folio} se canceló para que no quede la versión vieja.` }
        : { ok: false, texto: `La nueva quedó como ${r.data.folio}, pero no se pudo cancelar la ${reemplaza.folio}: cancélala con «No se cerró».` })
    }
    setHecha(r.data); borrarBorrador(claveBorrador); onCreada?.(r.data)
  }
  const armarPdf = useArmarPdfCotizacion()
  const porChat = async () => {
    if (!hecha || !chat || !conversationId) return
    setOcupado(true); setMsg(null)
    const e = await chat.enviar(conversationId, textoCotizacion(hecha, primerNombre(capitalizarNombre(customer.name)) || undefined))
    if (!e.ok) { setOcupado(false); setMsg({ ok: false, texto: `No se pudo mandar por el chat: ${e.error.mensaje}` }); return }
    await cliente.enviar(hecha.id, 'chat')
    // 15 dic 2026 (David): además del texto, el PDF membretado como archivo en la misma conversación.
    let pdf: { ok: boolean; error?: { mensaje: string } }
    try { pdf = await chat.archivo(conversationId, await armarPdf(hecha, customer.name), 'application/pdf') }
    catch { pdf = { ok: false, error: { mensaje: 'no se pudo armar el PDF' } } }
    setOcupado(false)
    setMsg(pdf.ok ? { ok: true, texto: 'Se la mandaste por este chat, con su PDF.' }
      : { ok: false, texto: `Se mandó el texto, pero el PDF no: ${pdf.error?.mensaje ?? 'intenta de nuevo'}. Puedes descargarlo y arrastrarlo al chat.` })
  }
  // COTIZAR DESDE INICIO (28 nov 2026) · fuera del chat, se manda por WhatsApp con el texto listo.
  const porWhatsApp = () => {
    if (!hecha) return
    window.open(whatsappCon(customer.phone ?? null, textoCotizacion(hecha, primerNombre(capitalizarNombre(customer.name)) || undefined)), '_blank', 'noopener')
    void cliente.enviar(hecha.id, 'chat')
    setMsg({ ok: true, texto: 'Se abrió WhatsApp con la cotización lista. Queda en «Cotizaciones por cerrar» de tu Inicio.' })
  }
  const porCorreo = async () => {
    if (!hecha) return
    setOcupado(true); setMsg(null)
    const r = await cliente.enviar(hecha.id, 'correo')
    setOcupado(false)
    setMsg(r.ok ? { ok: true, texto: `Se la mandamos por correo${r.data.para ? ` a ${r.data.para}` : ''}.` } : { ok: false, texto: r.mensaje })
  }

  return (
    <div className={'overlay' + (acoplado ? ' overlay--acoplado' : '')} onClick={acoplado ? undefined : onClose} hidden={oculto}>
      <div className="modal cot-modal" onClick={(e) => e.stopPropagation()} data-testid="nueva-cotizacion">
        <div className="mhead">
          <div><h3>{hecha ? `Cotización ${hecha.folio}` : reemplaza ? `Editar cotización ${reemplaza.folio}` : 'Nueva cotización'}</h3><div className="ms">Para {capitalizarNombre(customer.name)} · vigente 7 días</div></div>
          <button className="mclose" type="button" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody">
          {!hecha ? (
            <>
              {avisoBorrador && (
                <div className="borrador-aviso" role="status" data-testid="borrador-recuperado">
                  <span>Recuperamos tu borrador de esta cotización.</span>
                  <button type="button" className="rc-link" onClick={empezarDeNuevo}>Empezar de nuevo</button>
                </div>
              )}
              <span className="searchbox op-search"><Search size={15} aria-hidden /><input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar producto, categoría o SKU" aria-label="Buscar producto" data-testid="cot-buscar" /></span>
              <ul className="cot-lista">
                {visibles.map((p) => {
                  const q = cart[p.id] ?? 0
                  const promo = etiquetaNivel(p.price, volRules, p.id, q, vq[p.id]) ?? volumePromoLabel(p.price, volRules, p.id)
                  return (
                    <li key={p.id} className={'cot-prod' + (q ? ' on' : '')}>
                      <span className="cot-prod-tx"><b>{p.name}</b><small>{money(precioVista(p, q ? eff(p.id, q) : p.price ?? 0))}{esMediaCaja(p) ? ' por caja' : ''}{promo ? ` · ${promo}` : ''}</small></span>
                      <span className="cot-qty">
                        {q > 0 && <button type="button" className="rc-mini" onClick={() => cambiar(p.id, -1)} aria-label={`Quitar ${p.name}`}><Minus size={14} /></button>}
                        {/* CANTIDAD ESCRITA (7 dic 2026, Roberto: en cotizaciones solo se podía con clics). Medias cajas siguen con +/−. */}
                        {q > 0 && (esMediaCaja(p) ? <span className="mono">{numeroVista(p, q)}</span>
                          : <CampoCantidad qty={q} etiqueta={`Cantidad de ${p.name}`} testid="cot-cantidad" onPoner={(t) => poner(p.id, t)} />)}{/* CAJAS-MEDIOS */}
                        <button type="button" className="rc-mini" onClick={() => cambiar(p.id, 1)} aria-label={`Agregar ${p.name}`}><Plus size={14} /></button>
                      </span>
                    </li>
                  )
                })}
              </ul>
              <textarea className="pc-campo" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Nota para el cliente (opcional): entrega, condiciones…" aria-label="Nota" maxLength={500} />
              <AvisoAhorroVolumen voz="vendedor" lineas={lineas.map(([id, q]) => ({ product_id: id, qty: q, base: vendibles.find((x) => x.id === id)?.price ?? null }))} reglas={volRules}
                nombreDe={(id) => vendibles.find((x) => x.id === id)?.name ?? 'este producto'} onAgregar={(id, n) => cambiar(id, n)} />
              <div className="cot-pie barra-accion">
                <span>{lineas.length} {lineas.length === 1 ? 'producto' : 'productos'} · <b className="mono">{money(total)}</b> <small>(el servidor confirma los precios)</small></span>
                <button type="button" className="btn" disabled={ocupado || lineas.length === 0} onClick={() => void crear()} data-testid="cot-crear">{reemplaza ? 'Guardar cambios' : 'Crear cotización'}</button>
              </div>
            </>
          ) : (
            <>
              <ul className="cot-resumen">
                {hecha.lineas.map((l) => <li key={l.product_id}><span>{numeroVista(products.find((x) => x.id === l.product_id), l.qty)} × {l.nombre}</span>{/* CAJAS-MEDIOS */}<b className="mono">{money(l.subtotal)}</b></li>)}
                <li className="tot"><span>Total</span><b className="mono">{money(hecha.total)}</b></li>
              </ul>
              <div className="cot-envio">
                {chat && conversationId ? <button type="button" className="btn" disabled={ocupado} onClick={() => void porChat()} data-testid="cot-chat"><Send size={15} /> Mandar por este chat (con PDF)</button>
                  : <button type="button" className="btn" disabled={ocupado} onClick={porWhatsApp} data-testid="cot-whatsapp"><Send size={15} /> Mandar por WhatsApp</button>}
                <button type="button" className="btn ghost" disabled={ocupado} onClick={() => void porCorreo()} data-testid="cot-correo"><Mail size={15} /> Mandar por correo</button>
                <BotonCotizacionPDF cot={hecha} cliente={customer.name} className="btn ghost" etiqueta="Descargar PDF" />
              </div>
            </>
          )}
          {msg && <div className={'pc-msg' + (msg.ok ? ' ok' : '')} role={msg.ok ? 'status' : 'alert'} data-testid="cot-msg">{msg.texto}</div>}
        </div>
      </div>
    </div>
  )
}
