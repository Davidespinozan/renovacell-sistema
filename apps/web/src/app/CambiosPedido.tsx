// CAMBIO DE PRODUCTO (10 dic 2026, David · caso Rocío S527983). En el detalle de un pedido:
//   · TrazaCambios: la historia completa del cambio (lo que regresó, la decisión, el reenvío y con qué pedido viajó,
//     y los reembolsos anulados) — se ve igual desde el pedido original, el reenvío o el pedido que lo llevó.
//   · BotonCambioProducto: Ventas (su pedido), Almacén (11 dic) o Dirección abren el cambio de un pedido que ya salió.
import { Repeat } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Hoja } from './Hoja'
import { money } from '../lib/format'
import { fechaHora } from '../data/ops/seguimientoVenta'
import { cambios as clienteCambios, cambioPosible, TEXTO_COBRO, TEXTO_REGRESO, type TrazaCambios as Traza } from '../data/ops/cambios'
import { reloadOrders } from '../data/store/ordersStore'
import { useAllOrders, type OrderWithItems } from '../data/hooks/useOrders'
import { useRoleOpcional } from '../auth/RoleContext'
import { entregaDelPedido, esAutobusConChofer, fechaCorta, programarSalida, type HorarioElegido } from '../data/ops/entrega'
import { hoyNegocio, sumarDias } from '../data/periodo'
import { HorarioEntregaPicker } from './HorarioEntregaPicker'
import { ProgramarSalida } from './ProgramarSalida'

type Cliente = ReturnType<typeof clienteCambios>
const porDefecto = clienteCambios()
const oyentes = new Set<() => void>()
const avisarCambios = () => oyentes.forEach((f) => f())
/** Avisa cuando se registra un cambio (para recargar listas). Devuelve la función para dejar de escuchar. */
export function alRegistrarCambio(f: () => void): () => void { oyentes.add(f); return () => { oyentes.delete(f) } }

const ESTADO: Record<string, string> = { pending_payment: 'esperando el pago del envío', paid: 'por preparar', picking: 'preparándose', packed: 'preparado', shipped: 'en camino', delivered: 'entregado', fulfilled: 'entregado', cancelled: 'cancelado' }

export function TrazaCambios({ orderId, cliente = porDefecto }: { orderId: string; cliente?: Cliente }) {
  const [t, setT] = useState<Traza | null>(null)
  const cargar = useCallback(async () => { const r = await cliente.traza(orderId); if (r.ok) setT(r.data) }, [cliente, orderId])
  useEffect(() => { void cargar(); oyentes.add(cargar); return () => { oyentes.delete(cargar) } }, [cargar])
  if (!t || (t.cambios.length === 0 && t.reembolsos_anulados.length === 0)) return null
  return (
    <div data-testid="traza-cambios" style={{ display: 'grid', gap: 8, margin: '6px 0' }}>
      {t.cambios.map((c) => {
        const r = c.reenvio
        const piezas = c.items.map((i) => `${i.qty} × ${i.producto}`).join(' · ')
        const pasos: Array<{ at: string | null; texto: string }> = [
          { at: c.creado, texto: `Cambio de producto del pedido ${c.original.folio ?? ''}${c.por ? ` · registró ${c.por}` : ''}: ${piezas}. ${c.motivo}` },
          ...c.devoluciones.map((d) => ({ at: d.at, texto: `Regresó a Almacén: ${(d.lineas ?? []).map((l) => `${l.qty} × ${l.producto}${l.destino === 'vendible' ? ' (vuelve a venta)' : l.destino === 'merma' ? ' (merma)' : l.inspeccion && l.inspeccion !== 'ok' ? ` (${l.inspeccion})` : ''}`).join(' · ')}${d.notas ? `. ${d.notas}` : ''}` })),
          ...(r ? [{ at: null, texto: `Reenvío ${r.folio ?? ''}: mismas piezas sin costo${c.flete > 0 ? ` · envío ${money(c.flete)}` : ''} · ${TEXTO_COBRO[c.reenvio_cobro]}${c.junto_con ? ` · va en la misma caja que ${c.junto_con.folio}` : ''}` }] : []),
          ...(r?.preparado_at ? [{ at: r.preparado_at, texto: `Reenvío ${r.folio} preparado en Almacén` }] : []),
          ...(r?.salio_at ? [{ at: r.salio_at, texto: `Salió${r.salio_con ? ` junto con ${r.salio_con}` : ''}${r.carrier ? ` · ${r.carrier}` : ''}${r.tracking ? ` · guía ${r.tracking}` : ''}` }] : []),
          ...(r?.entregado_at ? [{ at: r.entregado_at, texto: 'Entregado al cliente' }] : []),
        ]
        return (
          <div key={c.id} className="sysnote" style={{ display: 'block', background: 'var(--cp-surface-2, #f4f6f3)' }} data-testid="cambio-pedido">
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              <Repeat size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />Cambio de producto{r ? ` · reenvío ${r.folio}` : ''}{r?.status ? ` · ${ESTADO[r.status] ?? r.status}` : ''}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 6 }}>No es devolución de dinero ni venta nueva: la venta original sigue igual. {TEXTO_REGRESO[c.regreso_paga]}.</div>
            {pasos.map((p, i) => (
              <div key={i} style={{ fontSize: 12.5, display: 'flex', gap: 8 }} data-testid="cambio-paso">
                <span style={{ color: 'var(--green-deep)' }}>✓</span>
                <span style={{ flex: 1 }}>{p.at ? <b>{fechaHora(p.at)}</b> : null}{p.at ? ' · ' : ''}{p.texto}</span>
              </div>
            ))}
            {c.nota && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>{c.nota}</div>}
            {r && !c.junto_con && ['draft', 'pending_payment', 'paid', 'picking'].includes(r.status ?? '') && <SalidaReenvio reenvioId={r.id} folio={r.folio} />}
          </div>
        )
      })}
      {t.reembolsos_anulados.map((a, i) => (
        <div key={i} className="sysnote" style={{ display: 'block' }} data-testid="reembolso-anulado">
          <b>Reembolso de {money(Number(a.monto))} anulado</b>{a.anulado_at ? ` · ${fechaHora(a.anulado_at)}` : ''}{a.anulado_por ? ` · ${a.anulado_por}` : ''}
          <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>Se había autorizado{a.usuario ? ` por ${a.usuario}` : ''}{a.motivo ? ` («${a.motivo}»)` : ''}; nunca salió el dinero. {a.motivo_anulacion}</div>
        </div>
      ))}
    </div>
  )
}

/** Fecha de salida del reenvío desde la historia del cambio (21 dic 2026, Toño · S755848). */
function SalidaReenvio({ reenvioId, folio }: { reenvioId: string; folio: string | null }) {
  const { data: todos } = useAllOrders()
  const o = (todos ?? []).find((x) => x.id === reenvioId)
  const entrega = o ? entregaDelPedido(o.shipping_meta) : null
  if (!entrega) return null
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6, fontSize: 12.5 }} data-testid="cambio-salida-reenvio">
      <span>{entrega.programada ? `El reenvío sale el ${fechaCorta(entrega.salida)}.` : 'El reenvío sale lo antes posible.'}</span>
      <ProgramarSalida orderId={reenvioId} folio={folio} entrega={entrega} onListo={() => { reloadOrders(); avisarCambios() }} />
    </div>
  )
}

/** Almacén (11 dic 2026): en Preparar pedidos, la historia del cambio a un toque. */
export function VerHistoriaCambio({ orderId, cliente = porDefecto }: { orderId: string; cliente?: Cliente }) {
  const [ver, setVer] = useState(false)
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setVer((v) => !v) }} data-testid="ver-historia-cambio">{ver ? 'Ocultar historia' : 'Ver historia del cambio'}</button>
      {ver && <div style={{ flexBasis: '100%' }} onClick={(e) => e.stopPropagation()}><TrazaCambios orderId={orderId} cliente={cliente} /></div>}
    </>
  )
}

export function BotonCambioProducto({ order, pedidos, cliente = porDefecto, className = 'btn ghost sm', nombreProducto = {}, programar }: {
  order: OrderWithItems; pedidos?: OrderWithItems[]; cliente?: Cliente; className?: string; nombreProducto?: Record<string, string>
  programar?: typeof programarSalida
}) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  if (!cambioPosible(order)) return null
  return (
    <>
      <button type="button" className={className} onClick={() => { setHecho(null); setAbierto(true) }} data-testid="cambio-abrir"><Repeat size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />Cambio de producto</button>
      {hecho && <div className="sysnote" role="status" style={{ background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cambio-hecho"><span>{hecho}</span></div>}
      {abierto && <FormCambio order={order} pedidos={pedidos} cliente={cliente} nombreProducto={nombreProducto} programar={programar} onClose={() => setAbierto(false)}
        onHecho={(t) => { setAbierto(false); setHecho(t); avisarCambios(); reloadOrders() }} />}
    </>
  )
}

function FormCambio({ order, pedidos: dados, cliente, nombreProducto, onClose, onHecho, programar = programarSalida }: {
  order: OrderWithItems; pedidos?: OrderWithItems[]; cliente: Cliente; nombreProducto: Record<string, string>; onClose: () => void; onHecho: (t: string) => void
  programar?: typeof programarSalida
}) {
  const { data: todos } = useAllOrders()
  // 11 dic 2026: Almacén registra el cambio, pero cobrar el envío lo decide Ventas o Dirección (el servidor lo exige).
  const esAlmacen = useRoleOpcional()?.role === 'warehouse'
  const pedidos = dados ?? todos ?? []
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(order.items.map((i) => [i.id, i.qty])))
  const [motivo, setMotivo] = useState('')
  const [regreso, setRegreso] = useState<'cliente' | 'empresa' | 'sin_regreso'>('cliente')
  const [cobro, setCobro] = useState<'gratis' | 'cobrar' | 'cortesia'>('gratis')
  const [flete, setFlete] = useState('')
  const [juntoCon, setJuntoCon] = useState('')
  // CUÁNDO SALE EL REENVÍO (21 dic 2026, Toño · S755848: «la doctora lo ocupa el 4 de enero… que cuando hagamos un cambio
  // podamos indicar cuándo quiere el cliente el paquete de reposición»). Vacío = sale lo antes posible.
  const [salida, setSalida] = useState('')
  const [horario, setHorario] = useState<HorarioElegido | null>(null)
  const entregaOriginal = entregaDelPedido(order.shipping_meta)
  const conChofer = !!entregaOriginal && ((entregaOriginal.tipo === 'local' && entregaOriginal.paqueteria === 'chofer') || esAutobusConChofer(entregaOriginal))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [opId] = useState(() => crypto.randomUUID())
  const clienteId = (order as { customer_id?: string | null }).customer_id ?? null
  const candidatos = useMemo(() => pedidos.filter((p) => p.id !== order.id && clienteId && (p as { customer_id?: string | null }).customer_id === clienteId
    && !['cancelled', 'draft'].includes(p.status ?? '')), [pedidos, order.id, clienteId])
  // «Registrar después»: si el reenvío ya viajó en la caja de otro pedido que ya salió, también se puede elegir.
  const yaSalio = (p: { status?: string | null }) => ['shipped', 'delivered', 'fulfilled'].includes(p.status ?? '')
  const items = order.items.filter((i) => (qty[i.id] ?? 0) > 0).map((i) => ({ order_item_id: i.id, qty: qty[i.id] }))
  const monto = cobro === 'cobrar' ? Number(flete.replace(/[$,\s]/g, '')) : 0
  const conFecha = !!salida && !juntoCon
  const listo = items.length > 0 && motivo.trim().length > 2 && (cobro !== 'cobrar' || (Number.isFinite(monto) && monto > 0)) && (!conFecha || !conChofer || !!horario)

  const guardar = async () => {
    if (!listo || busy) return
    setBusy(true); setErr(null)
    const r = await cliente.crear({ orderId: order.id, items, motivo, regresoPaga: regreso, flete: monto, cortesia: cobro === 'cortesia', juntoCon: juntoCon || null }, opId)
    if (!r.ok) { setBusy(false); setErr(r.error); return }
    let cuando = ''
    if (conFecha && r.data.reenvioId) {
      const p = await programar(r.data.reenvioId, salida, conChofer ? horario : null, 'Cambio de producto: el cliente lo quiere para esa fecha')
      cuando = p.ok ? ` · sale el ${fechaCorta(p.entrega.salida)}` : ` · OJO: no se pudo agendar la salida (${p.error}); agéndala en la historia del cambio`
    }
    setBusy(false)
    const h = candidatos.find((c) => c.id === juntoCon)
    onHecho(`Listo: reenvío ${r.data.folio}${h ? ` · va en la misma caja que ${h.external_ref}` : ''}${r.data.flete > 0 ? ` · envío por cobrar ${money(r.data.flete)}` : ' · sin costo'}${cuando}. Cuando regrese el producto, Almacén lo recibe en Devoluciones.`)
  }

  // 10 dic 2026 · David: «quedó muy compactado». Más aire: cada pregunta en su bloque, campos más altos y ayudas abajo.
  const fld: React.CSSProperties = { padding: '11px 12px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, width: '100%', boxSizing: 'border-box', background: 'var(--cp-surface)' }
  const campo: React.CSSProperties = { display: 'grid', gap: 8 }
  const ayuda: React.CSSProperties = { color: 'var(--ink-3)', fontSize: 12.5, lineHeight: 1.45 }
  return (
    <Hoja abierta onCerrar={onClose} titulo={`Cambio de producto · ${order.external_ref ?? ''}`} testid="cambio-form"
      pie={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn" disabled={!listo || busy} onClick={() => void guardar()} data-testid="cambio-guardar">{busy ? 'Guardando…' : 'Registrar cambio'}</button>
      </>}>
      <div style={{ display: 'grid', gap: 22, fontSize: 14 }}>
        <div style={{ color: 'var(--ink-2)', fontSize: 13, lineHeight: 1.5, background: 'var(--bg-2)', borderRadius: 12, padding: '12px 14px' }}>El cliente regresa producto y le mandamos otro igual. No se devuelve dinero ni se hace venta nueva: se crea el reenvío «{order.external_ref}-C…» con las mismas piezas sin costo.</div>
        <div style={campo}>
          <b>¿Qué piezas se cambian?</b>
          {order.items.map((i) => (
            <div key={i.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12 }}>
              <span style={{ flex: 1 }}>{(i.product_id && nombreProducto[i.product_id]) || 'Producto'} <small style={{ color: 'var(--ink-3)' }}>(vendió {i.qty})</small></span>
              <input type="number" min={0} max={i.qty} value={qty[i.id] ?? 0} aria-label="Piezas que se cambian" data-testid="cambio-qty"
                onChange={(e) => setQty((q) => ({ ...q, [i.id]: Math.max(0, Math.min(i.qty, Math.floor(Number(e.target.value) || 0))) }))} style={{ ...fld, width: 80 }} />
            </div>
          ))}
        </div>
        <label style={campo}><b>¿Por qué?</b>
          <textarea rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: llegó tarde y el cliente pidió producto nuevo" style={fld} data-testid="cambio-motivo" maxLength={500} />
        </label>
        <label style={campo}><b>Guía de regreso</b>
          <select value={regreso} onChange={(e) => setRegreso(e.target.value as typeof regreso)} style={fld} data-testid="cambio-regreso">
            <option value="cliente">La paga el cliente</option>
            <option value="empresa">La pagamos nosotros</option>
            <option value="sin_regreso">El producto no regresa</option>
          </select>
        </label>
        <label style={campo}><b>Envío del producto nuevo</b>
          <select value={cobro} onChange={(e) => setCobro(e.target.value as typeof cobro)} style={fld} data-testid="cambio-cobro">
            <option value="gratis">Sin costo (aplica envío gratis)</option>
            {!esAlmacen && <option value="cobrar">Se le cobra el envío</option>}
            <option value="cortesia">Cortesía (no se le cobra)</option>
          </select>
          {esAlmacen && <small style={ayuda}>Si hay que cobrarle el envío, pídeselo a la vendedora o a Dirección.</small>}
        </label>
        {cobro === 'cobrar' && (
          <label style={campo}><b>¿Cuánto se le cobra de envío?</b>
            <input inputMode="decimal" value={flete} onChange={(e) => setFlete(e.target.value)} placeholder="$" style={fld} data-testid="cambio-flete" />
            <small style={ayuda}>El reenvío no sale de Almacén hasta que se cobre (como cualquier pedido).</small>
          </label>
        )}
        <label style={campo}><b>¿Va en la caja de otro pedido?</b>
          <select value={juntoCon} onChange={(e) => setJuntoCon(e.target.value)} style={fld} data-testid="cambio-junto">
            <option value="">No, sale solo</option>
            {candidatos.map((c) => <option key={c.id} value={c.id}>{c.external_ref} · {money(Number(c.total ?? 0))}{yaSalio(c) ? ' (ya salió)' : ''}</option>)}
          </select>
          {candidatos.length === 0 && <small style={ayuda}>Este cliente no tiene otro pedido vigente.</small>}
        </label>
        {!juntoCon && (
          <div style={campo} data-testid="cambio-cuando">
            <b>¿Cuándo sale el producto nuevo?</b>
            <input type="date" value={salida} min={hoyNegocio()} max={sumarDias(hoyNegocio(), 90)} onChange={(e) => { setSalida(e.target.value); setHorario(null) }} style={fld} aria-label="Fecha de salida del reenvío" data-testid="cambio-salida" />
            {salida && conChofer && <HorarioEntregaPicker value={horario} onChange={setHorario} compacto desde={salida} central={!!entregaOriginal && esAutobusConChofer(entregaOriginal)} />}
            <small style={ayuda}>{salida ? `Almacén lo prepara un día antes y sale el ${fechaCorta(salida)}. Si el cliente lo quiere para cierto día, ponle la salida unos días antes (la paquetería tarda).` : 'Déjalo vacío para que salga lo antes posible.'}</small>
            {salida && <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => { setSalida(''); setHorario(null) }}>Que salga lo antes posible</button>}
          </div>
        )}
        {err && <div className="pce-error" role="alert">{err}</div>}
      </div>
    </Hoja>
  )
}
