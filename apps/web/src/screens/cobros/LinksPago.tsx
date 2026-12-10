// LINKS DE PAGO (2 nov 2026) · lo que los clientes pidieron para pagar con tarjeta. El vendedor saca el link en la app de
// BanBajío por el monto exacto y lo pega aquí: el sistema se lo manda al cliente (WhatsApp vinculado, correo y su pedido).
// Dirección y Facturación lo marcan pagado al ver el cobro en el banco (queda en el libro como cobro con tarjeta).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FormaDePago } from '../../app/FormaDePago'
import { BotonMandarSinPago } from '../../app/MandarSinPago'
import { TIPOS_TARJETA, cobrarVenta, faltaEnCobro, resultadoCobro, textoTipoTarjeta, type CobroElegido, type TipoTarjeta } from '../../data/ops/cobro'
import { hoyNegocio } from '../../data/periodo'
import { reloadOrders } from '../../data/store/ordersStore'
import { Check, CreditCard, Send, X } from 'lucide-react'
import { linksPago as clientePorDefecto, dominioDe, esBanBajio, type ClienteLinksPago, type LinkPago } from '../../data/ops/linksPago'
import { useRoleOpcional } from '../../auth/RoleContext'
import { money, moneyExacto } from '../../lib/format'
import { capitalizarNombre } from '../../lib/nombres'
import { Vacio } from '../../app/EmptyState'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { pedidosPorConfirmar, loCobraChofer } from '../../data/ops/porConfirmar'
import { descuentoDelPedido } from '../../data/ops/descuentos'   // DESCUENTOS (8 dic 2026)   // POR CONFIRMAR (dueño, 26 nov)
import { fmtDate } from '../../lib/format'

const ETIQUETA: Record<LinkPago['estado'], string> = { solicitado: 'Por enviar', enviado: 'Enviado · esperando pago', pagado: 'Pagado', cancelado: 'Cancelado' }
const VIA: Record<LinkPago['via'], string> = { portal: 'lo pidió en el portal', whatsapp: 'lo pidió por WhatsApp', personal: 'lo pidió su vendedor' }

export function LinksPago({ cliente = clientePorDefecto }: { cliente?: ClienteLinksPago }) {
  const rol = useRoleOpcional()
  // COBRO-U (23 nov 2026, dueño): Ventas también cobra (sus ventas y su cartera; el servidor lo acota).
  const cobra = rol?.role === 'admin' || rol?.role === 'pos'
  const [lista, setLista] = useState<LinkPago[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const cargar = useCallback(async () => { const r = await cliente.lista(); if (r.ok) { setLista(r.data ?? []); setError(null) } else setError(r.error) }, [cliente])
  useEffect(() => { void cargar() }, [cargar])
  const activos = (lista ?? []).filter((l) => l.estado === 'solicitado' || l.estado === 'enviado')
  const cerrados = (lista ?? []).filter((l) => l.estado === 'pagado' || l.estado === 'cancelado')
  // AUDITORÍA VENTAS (19 nov 2026) · la vendedora pide el link por su cliente (antes solo lo podía pedir el doctor desde su
  // portal, y casi ningún cliente tiene portal). Pedidos vivos sin pagar que aún no tienen un link activo.
  const { data: pedidos } = useAllOrders()
  // VARIOS LINKS (28 nov 2026): un pedido con link abierto sigue aquí (se le puede mandar otro por otro monto).
  // SOLO LO SUYO (4 dic 2026): la vendedora ve por cobrar sus ventas y los pedidos con liga de su cartera; Dirección, todo.
  const yo = (rol?.user?.email ?? '').trim().toLowerCase()
  const esMio = (o: { id: string; shipping_meta?: unknown }) => rol?.role !== 'pos'
    || (!!yo && String(((o.shipping_meta ?? {}) as { seller?: string }).seller ?? '').trim().toLowerCase() === yo)
    || activos.some((l) => l.order_id === o.id && l.es_mio)
  const porCobrar = pedidos.filter((o) => o.status !== 'cancelled' && o.status !== 'draft' && o.payment_status !== 'paid' && o.payment_status !== 'refunded'
    && (o.total ?? 0) > 0 && esMio(o))
  const linksAbiertos = (id: string) => activos.filter((l) => l.order_id === id)   // COBRO-U · también las ventas de Caja a crédito
  // POR CONFIRMAR (dueño, 26 nov 2026): primero lo que espera el pago para pasar a Almacén; luego lo que ya salió sin pagar.
  const { byOrder: dinero } = useOrderMoney()
  const idsPorConfirmar = new Set(pedidosPorConfirmar(porCobrar, dinero).map((o) => o.id))
  const porConfirmar = porCobrar.filter((o) => idsPorConfirmar.has(o.id))
  const yaSalieron = porCobrar.filter((o) => !idsPorConfirmar.has(o.id))
  // ABONOS (28 nov 2026): cuánto ha pagado y cuánto falta, a la vista.
  const abonoDe = (id: string) => { const d = dinero[id]; const c = Number(d?.cobrado_neto ?? 0); const ls = linksAbiertos(id); return (c > 0.009 ? ` · abonado ${moneyExacto(c)} · falta ${moneyExacto(Number(d?.saldo ?? 0))}` : '') + (ls.length ? ` · ${ls.length} link${ls.length === 1 ? '' : 's'} abierto${ls.length === 1 ? '' : 's'} por ${money(ls.reduce((t, l) => t + Number(l.monto), 0))}` : '') }
  const clienteDe = (o: { shipping_meta?: unknown }) => capitalizarNombre(((o.shipping_meta as { customer?: { name?: string } } | null)?.customer?.name) ?? '') || 'Cliente'
  const [pidiendo, setPidiendo] = useState<string | null>(null)
  const [cobrando, setCobrando] = useState<{ id: string; external_ref: string | null; total: number | null; shipping_meta?: unknown } | null>(null)
  // MANDAR LINK EN UN PASO (28 nov 2026, dueño: «el link se lo mandan directamente los vendedores; tienen acceso al banco;
  // no tienen que pedirlo a Dirección»). Antes era «Pedir link» y después pegarlo: ahora se pega y se manda de una vez.
  const [mandandoA, setMandandoA] = useState<string | null>(null)
  const [urlNueva, setUrlNueva] = useState('')
  const [montoNuevo, setMontoNuevo] = useState('')
  const mandar = async (id: string, folio: string) => {
    const u = urlNueva.trim()
    if (!dominioDe(u)) { setError('El link debe empezar con https://'); return }
    setPidiendo(id); setError(null)
    const falta = Number(dinero[id]?.saldo ?? 0)
    const monto = montoNuevo.trim() === '' ? falta : Number(montoNuevo)
    const r = await cliente.nuevo(id, monto)
    const linkId = r.ok ? (r.data as { id?: string } | null)?.id : null
    const env = r.ok && linkId ? await cliente.enviar(linkId, u) : null
    setPidiendo(null)
    if (!r.ok) { setError(r.error ?? 'No se pudo registrar el link.'); return }
    if (!env || !env.ok) { setError(env?.error ?? 'El link quedó registrado pero no se pudo mandar; mándalo desde la lista de abajo.'); void cargar(); return }
    setMandandoA(null); setUrlNueva(''); setMontoNuevo('')
    setAviso(`Listo: el link de ${folio} se le mandó al cliente por WhatsApp y correo, y queda en su pedido.`)
    void cargar()
  }
  const botonLink = (o: { id: string; external_ref: string | null }) => mandandoA === o.id ? (
    <span className="lp-mandar" data-testid="link-mandar-form">
      <input className="input lp-monto" inputMode="decimal" placeholder={`$ ${Number(dinero[o.id]?.saldo ?? 0).toLocaleString('es-MX')} (lo que falta)`} value={montoNuevo} onChange={(e) => setMontoNuevo(e.target.value.replace(/[^\d.]/g, ''))} data-testid="link-mandar-monto" title="Monto del link: vacío = todo lo que falta" />
      <input className="input" autoFocus placeholder="Pega el link de BanBajío (https://…)" value={urlNueva} onChange={(e) => setUrlNueva(e.target.value)} data-testid="link-mandar-url" />
      <button type="button" className="btn sm" disabled={pidiendo === o.id || !dominioDe(urlNueva.trim())} onClick={() => void mandar(o.id, o.external_ref ?? 'el pedido')} data-testid="link-mandar-enviar"><Send size={14} /> {pidiendo === o.id ? 'Mandando…' : 'Mandar'}</button>
      <button type="button" className="btn ghost sm" onClick={() => { setMandandoA(null); setUrlNueva('') }}>Cancelar</button>
      {urlNueva && dominioDe(urlNueva.trim()) && !esBanBajio(dominioDe(urlNueva.trim())) && <small style={{ color: 'var(--warn)' }}>Ojo: no parece de BanBajío: revisa que sea el correcto.</small>}
    </span>
  ) : <button type="button" className="btn ghost sm" onClick={() => { setMandandoA(o.id); setUrlNueva(''); setMontoNuevo(''); setAviso(null) }} data-testid="link-pedir"><CreditCard size={14} aria-hidden /> {linksAbiertos(o.id).length ? 'Mandar otro link' : 'Mandar link'}</button>
  const hecho = async (p: Promise<{ ok: boolean; error?: string }>, ok: string) => { const r = await p; if (r.ok) setAviso(ok); else setError(r.error ?? 'No se pudo.'); void cargar() }

  return (
    <div className="card sgs" data-testid="links-pago">
      {cobrando && <CobrarPedido pedido={cobrando} onClose={() => setCobrando(null)} onHecho={(t) => { setCobrando(null); setAviso(t); void cargar() }} />}
      <div className="sgs-h"><h2>Cobrar y confirmar pedidos</h2><span>{activos.length ? `${activos.length} por atender` : ''}</span></div>
      <p className="sgs-sub">Pedidos sin pagar: cóbralos con cualquier forma de pago (efectivo, tarjeta, transferencia, link, al recibir o crédito). Con link: sácalo en la app de BanBajío por el <b>monto exacto</b>, toca <b>Mandar link</b> y pégalo. Se lo mandamos por su WhatsApp, por correo y queda en su pedido.{cobra ? ' Al ver el cobro en el banco, márcalo pagado.' : ' Dirección lo marca pagado al ver el cobro en el banco.'}</p>
      {error && <div className="pce-error" role="alert">{error}</div>}
      {aviso && <div className="sysnote" role="status" style={{ background: 'var(--ok-bg)', color: 'var(--green-deep)' }}>{aviso}</div>}
      {porConfirmar.length > 0 && (
        <section className="sgs-grupo" data-testid="por-confirmar"><h3>Por confirmar · falta el pago <small>({porConfirmar.length})</small></h3>
          <p className="sgs-sub" style={{ marginTop: 0 }}>No pasan a Almacén hasta que se confirme el pago. Cuando el cliente pague, toca <b>Confirmar pago</b>. Si lo paga al recibir o es de confianza, toca <b>Mandar a Almacén sin pago</b>.</p>
          <ul>{porConfirmar.map((o) => (
            <li key={o.id} className="sgs-item" data-testid="pedido-por-confirmar">
              <div className="sgs-tx"><b>{o.external_ref ?? 'Pedido'} · {clienteDe(o)}</b><span>{money(o.total ?? 0)} · {fmtDate(o.created_at)}{abonoDe(o.id)}</span></div>
              {cobra && <BotonMandarSinPago o={o} onHecho={(t) => { setAviso(t); void cargar() }} />}
              {descuentoDelPedido(o.shipping_meta)?.estado === 'pendiente'
                ? <span className="pill p-warn" data-testid="pedido-descuento-pendiente">Descuento por aprobar</span>
                : cobra && <button type="button" className="btn sm" onClick={() => setCobrando(o)} data-testid="pedido-cobrar"><Check size={14} aria-hidden /> Confirmar pago</button>}
              {botonLink(o)}
            </li>))}</ul>
        </section>
      )}
      {yaSalieron.length > 0 && (
        <section className="sgs-grupo" data-testid="links-pedir"><h3>Ya en Almacén o entregados · falta cobrar <small>({yaSalieron.length})</small></h3>
          <ul>{yaSalieron.map((o) => (
            <li key={o.id} className="sgs-item">
              <div className="sgs-tx"><b>{o.external_ref ?? 'Pedido'} · {clienteDe(o)}</b><span>{money(o.total ?? 0)}{abonoDe(o.id)}</span></div>
              {loCobraChofer(o)
                ? <><span className="pill p-neu" data-testid="pedido-lo-cobra-chofer">Paga al recibir · lo cobra el chofer</span>
                  {/* 8 dic · Roberto «¿cómo cambio el método de pago?»: si el cliente pagó ANTES por otro medio, Ventas lo registra aquí y el chofer ya no cobra. */}
                  {cobra && <button type="button" className="btn ghost sm" onClick={() => setCobrando(o)} data-testid="pedido-pago-otro-medio">Ya pagó de otra forma</button>}</>
                : <>{cobra && <button type="button" className="btn sm" onClick={() => setCobrando(o)} data-testid="pedido-cobrar">Confirmar pago</button>}
              {botonLink(o)}</>}
            </li>))}</ul>
        </section>
      )}
      {lista && activos.length === 0 && <Vacio plano icono="receipt" titulo="No hay links pendientes." pista="Si un cliente pide link desde su portal, te llega un aviso y aparece aquí." />}
      {activos.length > 0 && <ul>{activos.map((l) => <Fila key={l.id} l={l} cobra={cobra} cliente={cliente} hecho={hecho} />)}</ul>}
      {cerrados.length > 0 && (
        <section className="sgs-grupo"><h3>Últimos 30 días <small>({cerrados.length})</small></h3>
          <ul>{cerrados.map((l) => (
            <li key={l.id} className="sgs-item" data-testid="link-cerrado">
              <div className="sgs-tx"><b>{capitalizarNombre(l.cliente ?? 'Cliente')} · {l.folio}</b><span>{money(l.monto)} · {ETIQUETA[l.estado]}{l.tipo_tarjeta ? ` · ${textoTipoTarjeta(l.tipo_tarjeta)}` : ''}{l.referencia ? ` · ${l.referencia}` : ''}</span></div>
            </li>))}</ul>
        </section>
      )}
    </div>
  )
}

function Fila({ l, cobra, cliente, hecho }: { l: LinkPago; cobra: boolean; cliente: ClienteLinksPago; hecho: (p: Promise<{ ok: boolean; error?: string }>, ok: string) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [ref, setRef] = useState('')
  const [fechaPago, setFechaPago] = useState(hoyNegocio())   // 2 dic 2026: el día en que pagó el cliente
  // CRÉDITO O DÉBITO (4 dic 2026, Claudia): viene el que se eligió al levantar el pedido; quien lo ve en el banco lo confirma.
  const [tarjeta, setTarjeta] = useState<TipoTarjeta | null>(l.tipo_tarjeta ?? null)
  const dom = dominioDe(url)
  return (
    <li className="sgs-item" data-testid="link-pago" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="sgs-tx">
        <b><CreditCard size={14} /> {capitalizarNombre(l.cliente ?? 'Cliente')} · pedido {l.folio} · {money(l.monto)}</b>
        <span><span className={`pill ${l.estado === 'solicitado' ? 'p-warn' : 'p-neu'}`}>{ETIQUETA[l.estado]}</span> {VIA[l.via]}{!l.es_mio && l.vendedor ? ` · cartera de ${l.vendedor}` : ''}{l.tipo_tarjeta ? <> · <b data-testid="link-tipo-tarjeta">{textoTipoTarjeta(l.tipo_tarjeta)}</b></> : ''}</span>
        {l.estado === 'enviado' && l.url_guardada && <small>Enviado: {dominioDe(l.url_guardada)}{l.banbajio === false && !/clip\.mx/i.test(l.url_guardada) ? ' · ojo: no parece de BanBajío ni de Clip' : ''}</small>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: '1 1 260px' }} placeholder={l.estado === 'enviado' ? 'Pegar otro link (lo reemplaza)' : 'Pega aquí el link de BanBajío o Clip (https://…)'} value={url} onChange={(e) => setUrl(e.target.value)} data-testid="link-url" />
        <button type="button" className="btn sm" disabled={!dom} onClick={() => void hecho(cliente.enviar(l.id, url.trim()), 'Listo: le mandamos el link al cliente.')} data-testid="link-enviar"><Send size={14} /> Enviar al cliente</button>
        <button type="button" className="btn ghost sm" onClick={() => void hecho(cliente.cancelar(l.id, null), 'Solicitud cancelada.')} data-testid="link-cancelar"><X size={14} /> Cancelar</button>
      </div>
      {url && (dom ? <small data-testid="link-dominio">Se enviará un link de <b>{dom}</b>{esBanBajio(dom) ? ' (BanBajío)' : /clip\.mx$/i.test(dom) ? ' (Clip)' : ' · ojo: no parece de BanBajío ni de Clip: revisa que sea el correcto'}</small>
                   : <small style={{ color: 'var(--danger)' }}>El link debe empezar con https://</small>)}
      {cobra && l.estado === 'enviado' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input" style={{ flex: '1 1 200px' }} placeholder="Autorización o referencia del banco (opcional)" value={ref} onChange={(e) => setRef(e.target.value)} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, color: 'var(--ink-3)' }}>Pagó el
            <input className="input" type="date" value={fechaPago} max={hoyNegocio()} onChange={(e) => setFechaPago(e.target.value || hoyNegocio())} data-testid="link-fecha" style={{ width: 150 }} />
          </label>
          <span className="seg" role="group" aria-label="Tipo de tarjeta" title="¿Con qué tarjeta pagó? (crédito o débito, como se ve en el banco)">
            {TIPOS_TARJETA.map(([k, t]) => (
              <button key={k} type="button" className={tarjeta === k ? 'active' : undefined} aria-pressed={tarjeta === k} onClick={() => setTarjeta(k)} data-testid={`link-tipo-${k}`}>{t}</button>
            ))}
          </span>
          <button type="button" className="btn sm" disabled={!tarjeta} title={tarjeta ? undefined : 'Elige si la tarjeta fue de crédito o de débito'}
            onClick={() => void hecho(cliente.pagado(l.id, ref.trim() || null, fechaPago !== hoyNegocio() ? fechaPago : null, tarjeta), 'Pago registrado.')} data-testid="link-pagado"><Check size={14} /> Ya pagó (lo vi en el banco)</button>
        </div>
      )}
    </li>
  )
}

// COBRO-U · cobrar un pedido que ya existe con la MISMA «Forma de pago» de todos los puntos de venta.
// UNA SOLA PALABRA (27 nov 2026): el botón de la lista decía «Confirmar venta», la ventana «Cobrar» y su botón
// «Registrar». Ahora las tres dicen «Confirmar pago». Exportada: el Inicio de Ventas la abre sin pasar por el menú.
export function CobrarPedido({ pedido, onClose, onHecho }: { pedido: { id: string; external_ref: string | null; total: number | null; shipping_meta?: unknown }; onClose: () => void; onHecho: (texto: string) => void }) {
  const [cobro, setCobro] = useState<CobroElegido | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // VARIOS PAGOS (2 dic 2026, Claudia): tras un abono la ventana sigue abierta para registrar el siguiente pago
  // (otra cuenta, otra fecha) contra lo que falta.
  const [registrados, setRegistrados] = useState<string[]>([])
  const opId = useRef(globalThis.crypto?.randomUUID?.() ?? '00000000-0000-4000-8000-' + Date.now().toString(16).padStart(12, '0').slice(-12))
  // ABONOS (28 nov 2026): se cobra contra lo que FALTA (saldo del libro), no contra el total del pedido.
  const { byOrder: dineroCobro } = useOrderMoney()
  const saldoLibro = dineroCobro[pedido.id]?.saldo
  const total = Number(saldoLibro != null && saldoLibro > 0 ? saldoLibro : pedido.total ?? 0)
  const tipoEntrega = (pedido.shipping_meta as { entrega?: { tipo?: string } } | null)?.entrega?.tipo ?? null
  const falta = faltaEnCobro(cobro, total, 'pedido', tipoEntrega, hoyNegocio())
  const folio = pedido.external_ref ?? 'el pedido'
  const cobrar = async () => {
    if (!cobro || falta || enviando) return
    setEnviando(true); setError(null)
    const r = await cobrarVenta(pedido.id, cobro, opId.current)
    setEnviando(false)
    if (!r.ok) { setError(r.error); return }
    reloadOrders()
    const res = resultadoCobro(cobro, cobro.vence, total)
    const esAbono = (cobro.forma === 'efectivo' || cobro.forma === 'tarjeta' || cobro.forma === 'transferencia') && cobro.monto != null && cobro.monto + 0.009 < total
    if (esAbono) {
      setRegistrados((x) => [...x, `${money(cobro.monto ?? 0)}${cobro.fecha ? ` del ${cobro.fecha.split('-').reverse().join('/')}` : ''}`])
      setCobro(null)
      opId.current = globalThis.crypto?.randomUUID?.() ?? opId.current + '1'
      return
    }
    onHecho(`${folio}: ${registrados.length ? `pagos registrados (${[...registrados, money(cobro.monto ?? total)].join(' + ')}); ` : ''}${res.texto}`)
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="cobrar-pedido">
        <div className="mhead"><h3>Confirmar pago de {folio} · {Number(pedido.total ?? 0) > total + 0.009 ? `falta ${moneyExacto(total)} de ${moneyExacto(Number(pedido.total ?? 0))}` : moneyExacto(total)}</h3></div>
        <div className="mbody">
          {registrados.length > 0 && (
            <div className="sysnote" style={{ marginBottom: 10, fontSize: 12.5 }} data-testid="cobrar-registrados">
              Ya registraste {registrados.length === 1 ? 'un pago' : `${registrados.length} pagos`}: {registrados.join(' + ')}. Si hubo otro depósito, regístralo abajo; si no, cierra la ventana.
            </div>
          )}
          <FormaDePago total={total} modo="pedido" tipoEntrega={tipoEntrega} value={cobro}
            onChange={(c) => { setCobro(c); if (c?.forma !== cobro?.forma) opId.current = globalThis.crypto?.randomUUID?.() ?? opId.current }} testId="cobrar-forma" />
          {error && <div className="pce-error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        </div>
        <div className="mfoot" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', padding: 14 }}>
          {/* Un botón apagado dice qué falta. */}
          {!cobro && <span style={{ marginRight: 'auto', alignSelf: 'center', fontSize: 12.5, color: 'var(--ink-3)' }} data-testid="cobrar-falta">Elige cómo pagó el cliente.</span>}
          <button type="button" className="btn ghost" onClick={registrados.length ? () => onHecho(`${folio}: pagos registrados (${registrados.join(' + ')}); falta ${moneyExacto(total)}.`) : onClose}>{registrados.length ? 'Listo' : 'Cancelar'}</button>
          <button type="button" className="btn" disabled={!cobro || !!falta || enviando} onClick={() => void cobrar()} data-testid="cobrar-confirmar">{enviando ? 'Registrando…' : 'Confirmar pago'}</button>
        </div>
      </div>
    </div>
  )
}
