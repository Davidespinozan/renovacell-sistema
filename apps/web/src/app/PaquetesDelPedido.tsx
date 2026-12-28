// PAQUETES DEL PEDIDO (14 dic 2026, Alejandra y Alberto: «no sale muy claro cuántas piezas van en cada paquete, a qué
// nombre, etc.»). Un pedido con envíos extra se arma en varios paquetes: aquí cada uno en su tarjeta con a nombre de
// quién va, teléfono, domicilio completo, paquetería y las piezas exactas que lleva. Lo ven Ventas y Almacén igual.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { hasSupabase, supabase } from '../lib/supabase'
import { reloadOrders } from '../data/store/ordersStore'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { useProducts } from '../data/hooks/useProducts'
import { clienteDePedido } from '../data/mock/profiles'
import { entregaDelPedido, NOMBRE_PAQUETERIA } from '../data/ops/entrega'
import { envioDePaquete, extrasDe, lugarDe, nombrePaqueteriaExtra, subirGuiaCliente, urlGuiaCliente, type EnvioExtra } from '../data/ops/enviosExtra'
import { formatAddress, orderAddress } from '../data/ops/shippingAddress'
import { capitalizarNombre } from '../lib/nombres'
import { SucursalDhlPicker } from './SucursalDhl'   // OCURRE DHL (28 dic 2026)
import type { SucursalDhl } from '../data/shipping/provider'
import { detectarOcurre, marcaSucursal } from '../../../../supabase/functions/_shared/quienRecibe'
import { cantidadVista } from '../lib/cajas'
import { useShipments } from '../data/hooks/useShipments'
import type { Shipment } from '../data/types'

interface Paquete { n: number; extra?: EnvioExtra; address: Record<string, string | undefined> | null; recibeGuardado: string; paqueteria: string; lugar: string; domicilio: string; refs: string | null; nombre: string; tel: string | null; lineas: Array<{ product_id: string; qty: number; nombre?: string | null }> }

/** El paquete principal (n = 1) con su domicilio y quién recibe. 16 dic 2026 (Roberto: «edité la dirección de entrega
 *  pero no me deja cambiarla»): también lo usa «Cambiar quién recibe o domicilio» en pedidos de un solo paquete. */
export function paquetePrincipal(o: OrderWithItems): Paquete {
  const e = entregaDelPedido(o.shipping_meta)
  const dir = orderAddress(o.shipping_meta, null)
  const cliente = capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name || 'Cliente'
  const paqPrincipal = (e?.paqueteria && NOMBRE_PAQUETERIA[e.paqueteria]) || e?.texto || 'Paquetería'
  return { n: 1, address: (dir as Record<string, string | undefined> | null) ?? null, recibeGuardado: (dir?.contact ?? '').trim(), paqueteria: paqPrincipal, lugar: dir ? [dir.city, dir.state].filter(Boolean).join(', ') : '', domicilio: dir ? formatAddress(dir) : '', refs: dir?.refs ?? null,
    nombre: capitalizarNombre(dir?.contact ?? '') || cliente, tel: dir?.phone ?? null,
    lineas: (o.items ?? []).filter((it) => it.product_id && Number(it.qty) > 0).map((it) => ({ product_id: it.product_id as string, qty: Number(it.qty) })) }
}

export function paquetesDelPedido(o: OrderWithItems): Paquete[] {
  const extras = extrasDe(o)
  if (!extras.length) return []
  const e = entregaDelPedido(o.shipping_meta)
  const cliente = capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name || 'Cliente'
  const resto = new Map<string, number>()
  for (const it of o.items ?? []) if (it.product_id) resto.set(it.product_id, (resto.get(it.product_id) ?? 0) + Number(it.qty))
  for (const x of extras) for (const l of x.lineas) resto.set(l.product_id, (resto.get(l.product_id) ?? 0) - Number(l.qty))
  const paqPrincipal = (e?.paqueteria && NOMBRE_PAQUETERIA[e.paqueteria]) || e?.texto || 'Paquetería'
  return [
    { ...paquetePrincipal(o), lineas: [...resto.entries()].filter(([, q]) => q > 0).map(([product_id, qty]) => ({ product_id, qty })) },
    ...extras.map((x, i) => ({ n: i + 2, extra: x, address: x.address as unknown as Record<string, string | undefined>, recibeGuardado: (x.contacto ?? '').trim(), paqueteria: (nombrePaqueteriaExtra(x.paqueteria) ?? paqPrincipal) + (x.guia_cliente ? ' · guía del cliente' : ''), lugar: lugarDe(x.address), domicilio: formatAddress(x.address),
      refs: x.address.refs ?? null, nombre: capitalizarNombre(x.contacto ?? '') || cliente, tel: x.address.phone ?? null, lineas: x.lineas.filter((l) => l.qty > 0) })),
  ]
}

export function PaquetesDelPedido({ o, cambiar = cambiarPaquete, accion }: { o: OrderWithItems; cambiar?: CambiarPaqueteFn; /** Almacén: la guía de cada paquete (n = 1, 2…) */ accion?: (n: number) => React.ReactNode }) {
  const { data: products } = useProducts()
  const [editar, setEditar] = useState<Paquete | null>(null)
  const { data: shipments } = useShipments()
  const [hecho, setHecho] = useState<string | null>(null)
  const editable = !['cancelled', 'draft', 'delivered', 'fulfilled'].includes(String(o.status))
  const paquetes = paquetesDelPedido(o)
  if (!paquetes.length) return null
  const producto = (id: string) => products.find((p) => p.id === id)
  return (
    <div className="paq-pedido" data-testid="paquetes-pedido">
      <div className="paq-pedido-tit">Este pedido va en {paquetes.length} paquetes · se arma y se manda uno por domicilio</div>
      <div className="paq-pedido-lista">
        {paquetes.map((p) => (
          <div key={p.n} className="paq-card" data-testid={`paquete-${p.n}`}>
            <div className="paq-card-cab"><b>Paquete {p.n} de {paquetes.length}</b><span>{p.paqueteria}{p.lugar ? ` · ${p.lugar}` : ''}</span></div>
            <div className="paq-card-a">A nombre de <b>{p.nombre}</b>{p.tel ? ` · Tel. ${p.tel}` : ''}</div>
            <div className="paq-card-dir">{p.domicilio || 'Sin domicilio'}{p.refs ? ` · Ref.: ${p.refs}` : ''}</div>
            <div className="paq-card-lleva">Lleva:</div>
            <ul className="paq-card-prods">
              {p.lineas.map((l) => <li key={l.product_id}><b className="mono">{cantidadVista(producto(l.product_id), l.qty)}</b> {producto(l.product_id)?.name ?? l.nombre ?? 'Producto'}</li>)}
              {p.lineas.length === 0 && <li>Nada (revisar con Ventas)</li>}
            </ul>
            {!accion && <GuiaDelPaquete envio={envioDePaquete(shipments, o.id, p.n - 1)} />}
            {p.extra?.guia_cliente && <GuiaDelCliente o={o} extra={p.extra} puedeSubir={editable} />}
            {accion && <div className="paq-card-guia" data-testid={`paquete-guia-${p.n}`}>{accion(p.n)}</div>}
            {editable && (p.n > 1 || o.status !== 'shipped') && (
              <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setEditar(p)} data-testid={`paquete-cambiar-${p.n}`}>
                <Icon name="usercheck" style={{ width: 13, height: 13 }} /> Cambiar quién recibe o domicilio
              </button>
            )}
          </div>
        ))}
      </div>
      {hecho && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="paquete-cambiado"><span>{hecho}</span></div>}
      {editar && createPortal(<ModalCambiarPaquete o={o} p={editar} total={paquetes.length} cambiar={cambiar} onClose={() => setEditar(null)}
        onHecho={(t) => { setEditar(null); setHecho(t); reloadOrders() }} />, document.body)}
    </div>
  )
}

export type CambiarPaqueteFn = (orderId: string, paquete: number, recibe: string, telefono: string | null, address: Record<string, string> | null, motivo: string) => Promise<{ ok: true } | { ok: false; error: string }>
export const cambiarPaquete: CambiarPaqueteFn = async (orderId, paquete, recibe, telefono, address, motivo) => {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { error } = await supabase.rpc('pedido_cambiar_paquete' as never, { p_order: orderId, p_paquete: paquete, p_recibe: recibe, p_telefono: telefono, p_address: address, p_motivo: motivo } as never)
  if (error) { const m = error.message ?? ''; const i = m.indexOf(':'); return { ok: false, error: /^[A-Z_]+:/.test(m) && i > 0 ? m.slice(i + 1).trim() : 'No se pudo guardar. Intenta de nuevo.' } }
  return { ok: true }
}

const OCURRE = 'OCURRE DHL · recoge en sucursal'
const MOTIVOS = ['Lo pidió el cliente', 'Corrección de captura']
const chip = (on: boolean): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 999, border: '1px solid ' + (on ? 'var(--green-deep, #0f5132)' : 'var(--line)'), background: on ? 'var(--ok-bg, #e8f3ec)' : 'var(--cp-surface, #fff)', color: on ? 'var(--green-deep, #0f5132)' : 'var(--ink-2)', fontWeight: on ? 700 : 500, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' })
const CAMPOS: Array<[string, string, string]> = [['line1', 'Calle y número', 'Ej. Av. Tecnológico 1770 (sucursal DHL)'], ['colonia', 'Colonia', ''], ['cp', 'Código postal', '5 dígitos'], ['city', 'Ciudad o municipio', ''], ['state', 'Estado', ''], ['refs', 'Referencias', '']]

/** OTRA PERSONA QUE RECIBE (16 dic 2026, Toño: «le picamos pero no está habilitado para agregar otros contactos y
 *  teléfonos»). Antes el botón solo pegaba « y/o » al nombre y parecía que no hacía nada. Ahora abre su propio nombre y
 *  teléfono; al guardar se juntan: «Ana y/o Luis» y «tel1 / tel2». */
export type Otra = { nombre: string; tel: string }
export const juntarRecibe = (recibe: string, otra: Otra | null): string => [recibe.trim(), otra?.nombre.trim()].filter(Boolean).join(' y/o ')
export const juntarTel = (tel: string, otra: Otra | null): string => [tel.trim(), otra?.tel.trim()].filter(Boolean).join(' / ')
export function OtraPersona({ value, onChange, prefijo }: { value: Otra | null; onChange: (v: Otra | null) => void; prefijo: string }) {
  if (!value) return <div style={{ marginTop: 8 }}><button type="button" style={chip(false)} onClick={() => onChange({ nombre: '', tel: '' })} data-testid={`${prefijo}-otra`}>+ Agregar otra persona que puede recibir</button></div>
  return (
    <div style={{ marginTop: 10, padding: 10, border: '1px solid var(--line)', borderRadius: 12 }} data-testid={`${prefijo}-otra-campos`}>
      <label className="mod-lbl" htmlFor={`${prefijo}-otra-nombre`} style={{ marginTop: 0 }}>Otra persona que puede recibir</label>
      <input id={`${prefijo}-otra-nombre`} className="mod-input" autoFocus value={value.nombre} maxLength={100} onChange={(e) => onChange({ ...value, nombre: e.target.value })} placeholder="Nombre como en su identificación" data-testid={`${prefijo}-otra-nombre`} />
      <label className="mod-lbl" htmlFor={`${prefijo}-otra-tel`}>Su teléfono (opcional)</label>
      <input id={`${prefijo}-otra-tel`} className="mod-input" value={value.tel} maxLength={20} inputMode="tel" onChange={(e) => onChange({ ...value, tel: e.target.value })} data-testid={`${prefijo}-otra-tel`} />
      <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => onChange(null)}>Quitar</button>
    </div>
  )
}

export function ModalCambiarPaquete({ o, p, total, cambiar = cambiarPaquete, onClose, onHecho }: { o: OrderWithItems; p: Paquete; total: number; cambiar?: CambiarPaqueteFn; onClose: () => void; onHecho: (t: string) => void }) {
  const [recibe, setRecibe] = useState(p.recibeGuardado || p.nombre)
  const [tel, setTel] = useState(p.tel ?? '')
  const [otra, setOtra] = useState<Otra | null>(null)
  const recibeFinal = juntarRecibe(recibe, otra); const telFinal = juntarTel(tel, otra)
  const base = { line1: p.address?.line1 ?? '', colonia: p.address?.colonia ?? '', cp: p.address?.cp ?? '', city: p.address?.city ?? '', state: p.address?.state ?? '', refs: p.address?.refs ?? '' }
  const [dir, setDir] = useState<Record<string, string>>(base)
  const [conDomicilio, setConDomicilio] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // OCURRE DHL (28 dic 2026, Alberto) · antes la casilla solo escribía «OCURRE DHL · recoge en sucursal» y la dirección de
  // la sucursal se tecleaba. Ahora la sucursal se elige de la lista REAL de DHL y llena la dirección sola con su ID.
  const ocurre = detectarOcurre(dir).es || dir.refs.startsWith(OCURRE)
  const [buscaSuc, setBuscaSuc] = useState(false)
  const [sucursal, setSucursal] = useState<SucursalDhl | null>(null)
  const marcarOcurre = () => { setConDomicilio(true); setBuscaSuc(true) }
  const elegirSucursal = (s: SucursalDhl | null) => {
    setSucursal(s)
    if (s) setDir((d) => ({ ...d, line1: s.line1, colonia: s.colonia ?? '', cp: s.cp, city: s.city, state: s.state, refs: marcaSucursal(s) }))
  }
  const cambioDir = conDomicilio && Object.keys(base).some((k) => (dir[k] ?? '').trim() !== (base[k as keyof typeof base] ?? '').trim())
  const cambio = recibeFinal !== (p.recibeGuardado || p.nombre) || telFinal !== (p.tel ?? '').trim() || cambioDir
  const dirOk = !cambioDir || (dir.line1.trim().length >= 3 && /^\d{5}$/.test(dir.cp.trim()))
  const listo = recibe.trim().length >= 3 && motivo.trim().length >= 5 && cambio && dirOk && telFinal.length <= 40
  const guardar = async () => {
    if (!listo || busy) return
    setBusy(true); setErr('')
    const address = cambioDir ? Object.fromEntries(Object.entries(dir).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) : null
    const r = await cambiar(o.id, p.n - 1, recibeFinal, telFinal || null, address, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(`${o.external_ref ?? 'Pedido'}${total > 1 ? ` · paquete ${p.n}` : ''}: ahora recibe ${recibeFinal}${cambioDir ? ' en el domicilio nuevo' : ''}. Almacén lo ve en el pedido.`)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }} data-testid="cambiar-paquete">
        <div className="mhead">
          <div><h3>{total > 1 ? `Paquete ${p.n} de ${total}` : 'Cambiar quién recibe o domicilio'}</h3><div className="ms">{o.external_ref ?? ''} · {p.paqueteria}{p.lugar ? ` · ${p.lugar}` : ''}</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy} aria-label="Cerrar"><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <div className="sysnote" style={{ display: 'block', fontSize: 13 }}>
            Hoy va a nombre de <b>{p.nombre}</b>{p.tel ? ` · ${p.tel}` : ''}
            <div style={{ color: 'var(--ink-3)', fontSize: 12, marginTop: 2 }}>{p.domicilio}{p.refs ? ` · Ref.: ${p.refs}` : ''}</div>
          </div>
          <label className="mod-lbl" htmlFor="cp-recibe">Quién recibe este paquete</label>
          <input id="cp-recibe" className="mod-input" value={recibe} maxLength={200} onChange={(e) => setRecibe(e.target.value)} data-testid="cp-recibe" />
          <label className="mod-lbl" htmlFor="cp-tel">Teléfono de quien recibe</label>
          <input id="cp-tel" className="mod-input" value={tel} maxLength={40} inputMode="tel" onChange={(e) => setTel(e.target.value)} data-testid="cp-tel" />
          <OtraPersona value={otra} onChange={setOtra} prefijo="cp" />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 14 }}>
            <button type="button" style={chip(ocurre)} onClick={marcarOcurre} data-testid="cp-ocurre">Es Ocurre DHL (lo recoge en sucursal)</button>
            <button type="button" style={chip(conDomicilio)} onClick={() => setConDomicilio((v) => !v)} data-testid="cp-domicilio">Cambiar el domicilio</button>
          </div>
          {buscaSuc && (
            <div style={{ marginTop: 10 }} data-testid="cp-ocurre-suc">
              <div className="ms" style={{ marginBottom: 8 }}>Elige la <b>sucursal DHL</b> donde lo van a recoger. La dirección se llena sola; quien recoge lleva su identificación.</div>
              <SucursalDhlPicker cp={p.address?.cp ?? dir.cp} city={p.address?.city ?? dir.city} state={p.address?.state ?? dir.state} value={sucursal} onChange={elegirSucursal} testId="cp-suc" />
            </div>
          )}
          {conDomicilio && (
            <div data-testid="cp-dir">
              {ocurre && !sucursal && !buscaSuc && <div className="ms" style={{ marginTop: 8 }}>Pon la dirección de la <b>sucursal DHL</b> donde lo va a recoger. Quien recibe debe llevar identificación.</div>}
              {CAMPOS.map(([k, l, ph]) => (
                <React.Fragment key={k}>
                  <label className="mod-lbl" htmlFor={`cp-${k}`}>{l}</label>
                  <input id={`cp-${k}`} className="mod-input" value={dir[k] ?? ''} placeholder={ph} maxLength={200} inputMode={k === 'cp' ? 'numeric' : undefined}
                    onChange={(e) => setDir((d) => ({ ...d, [k]: e.target.value }))} data-testid={`cp-${k}`} />
                </React.Fragment>
              ))}
            </div>
          )}
          <label className="mod-lbl" htmlFor="cp-motivo">¿Por qué se cambia?</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {MOTIVOS.map((m) => <button key={m} type="button" style={chip(motivo === m)} onClick={() => setMotivo(m)}>{m}</button>)}
          </div>
          <input id="cp-motivo" className="mod-input" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="O escríbelo aquí" data-testid="cp-motivo" />
          {!dirOk && <div className="ms" style={{ color: 'var(--warn)', marginTop: 8 }}>El domicilio necesita calle y código postal de 5 dígitos.</div>}
          {err && <div className="ms" style={{ color: 'var(--danger)', marginTop: 10 }} data-testid="cp-error">{err}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn" type="button" onClick={guardar} disabled={!listo || busy} data-testid="cp-guardar">{busy ? 'Guardando…' : 'Guardar cambio'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** GUÍA DEL CLIENTE (14 dic 2026, Roberto): en la tarjeta del paquete, subir el PDF que mandó el cliente o verlo. */
function GuiaDelCliente({ o, extra, puedeSubir, subir = subirGuiaCliente }: { o: OrderWithItems; extra: EnvioExtra; puedeSubir: boolean; subir?: typeof subirGuiaCliente }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [subida, setSubida] = useState<boolean>(!!extra.guia_cliente_pdf)
  const elegir = async (f: File | null | undefined) => {
    if (!f) return
    setBusy(true); setMsg(null)
    const r = await subir(o.id, extra.paquete, f)
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, t: r.error }); return }
    setSubida(true); setMsg({ ok: true, t: 'Listo: Almacén ya tiene la guía del cliente.' }); reloadOrders()
  }
  const ver = async () => { if (!extra.guia_cliente_pdf) return; const u = await urlGuiaCliente(extra.guia_cliente_pdf); if (u) window.open(u, '_blank') }
  return (
    <div className="paq-card-guia" data-testid={`paquete-guia-cliente-${extra.paquete + 1}`}>
      {subida
        ? <><span className="pill p-ok">Guía del cliente subida</span>{extra.guia_cliente_pdf && <button type="button" className="btn ghost sm" onClick={() => void ver()}>Ver PDF</button>}</>
        : <span className="pill p-warn">Falta la guía del cliente</span>}
      {puedeSubir && (
        <label className="btn ghost sm" style={{ cursor: busy ? 'wait' : 'pointer' }}>
          <Icon name="download" style={{ width: 13, height: 13 }} /> {busy ? 'Subiendo…' : subida ? 'Cambiar PDF' : 'Subir la guía del cliente (PDF)'}
          <input type="file" accept="application/pdf" hidden disabled={busy} onChange={(e) => { void elegir(e.target.files?.[0]); e.target.value = '' }} data-testid={`paquete-subir-guia-${extra.paquete + 1}`} />
        </label>
      )}
      {msg && <span style={{ width: '100%', color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }} role={msg.ok ? 'status' : 'alert'}>{msg.t}</span>}
    </div>
  )
}

// GUÍA DE CADA PAQUETE (14 dic 2026, Alberto: «cada guía se rastrea por aparte y debe mostrarse»). Ventas veía una sola
// guía en el seguimiento del pedido; ahora cada tarjeta trae la suya, su estado y el enlace de rastreo.
const ESTADO_ENVIO: Record<string, string> = { por_despachar: 'Lista, falta que salga', guia_generada: 'Guía hecha, falta que salga', despachado: 'Salió del almacén', in_transit: 'En camino', out_for_delivery: 'En reparto', delivered: 'Entregado', incidencia: 'Con incidencia' }
export function rastreoDe(e: Pick<Shipment, 'carrier' | 'tracking_number'>): string | null {
  const g = (e.tracking_number ?? '').trim(); const c = (e.carrier ?? '').toLowerCase()
  if (!g) return null
  if (c.includes('dhl')) return `https://www.dhl.com/mx-es/home/rastreo.html?tracking-id=${encodeURIComponent(g)}&submit=1`
  if (c.includes('estafeta')) return `https://cs.estafeta.com/es/Tracking/searchByGet?wayBill=${encodeURIComponent(g)}&wayBillType=1&isShipmentDetail=False`
  return null
}
function GuiaDelPaquete({ envio }: { envio?: Shipment }) {
  if (!envio?.tracking_number) return <div className="paq-card-guia" style={{ color: 'var(--ink-3)' }}>Guía: todavía no se hace.</div>
  const url = rastreoDe(envio)
  return (
    <div className="paq-card-guia" data-testid="paquete-guia-envio">
      <span>Guía {envio.carrier ?? ''} <b className="mono">{envio.tracking_number}</b></span>
      <span className={'pill ' + (envio.status === 'delivered' ? 'p-ok' : 'p-blue')}>{ESTADO_ENVIO[envio.status ?? ''] ?? envio.status}</span>
      {url && <a className="btn ghost sm" href={url} target="_blank" rel="noreferrer">Rastrear</a>}
    </div>
  )
}
