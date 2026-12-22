// ALMACÉN · Devoluciones y reingresos (W1 · D-02 / D-03).
//  1) Reingresos por confirmar: pedidos EMPACADOS que Dirección canceló. El inventario no
//     reaparece hasta que Almacén confirma el reacomodo físico (una sola vez, a los lotes
//     que realmente salieron). Lo dañado o caducado queda para que Dirección lo disponga.
//  2) Recibir devolución: producto que regresó de un pedido ENVIADO/ENTREGADO. Se inspecciona
//     y se registra; NO vuelve a stock hasta que Dirección decide VENDIBLE o MERMA. El tope
//     por lote es lo que realmente salió en el pedido (lo impone el servidor).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { PageHead } from '../../app/PageHead'
import { hasSupabase } from '../../lib/supabase'
import { useStockReturns } from '../../data/hooks/useStockReturns'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { useOpId } from '../../data/hooks/useOpId'
import {
  pendingReingresos, pendingDisposicion, returnableForOrder, recibirDevolucion, recibirDevolucionDeCambio, confirmarReingreso,
  type StockReturn, type Returnable,
} from '../../data/store/stockReturnsStore'
import { Vacio, Cargando } from '../../app/EmptyState'
import { aInterno, aVista, cantidadVista, esMediaCaja } from '../../lib/cajas'
import { TrazaCambios, BotonCambioProducto, alRegistrarCambio } from '../../app/CambiosPedido'
import { Seccion } from '../home/primitives'
import { cambios as clienteCambios, cambiosPorRecibir, piezasDelCambioPorLote, PAQUETERIAS_REGRESO, type CambioRegistrado } from '../../data/ops/cambios'
import { fmtDate, money } from '../../lib/format'

const fld: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', backgroundColor: 'var(--cp-surface)' }
const errBox: React.CSSProperties = { background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 10 }

function useNames() {
  const { data: products } = useProducts()
  const { data: lots } = useLots()
  const { data: orders } = useAllOrders()
  return useMemo(() => {
    const prod = new Map(products.map((p) => [p.id, p.name]))
    const lot = new Map(lots.map((l) => [l.id, l]))
    const ord = new Map(orders.map((o) => [o.id, o]))
    // CAJAS-MEDIOS: producto completo para leer/escribir media caja en cajas con medios.
    const full = new Map(products.map((p) => [p.id, p]))
    const cant = (productId: string | null | undefined, n: number, otros = '') => cantidadVista(full.get(productId ?? ''), n, otros)
    return { prod, lot, ord, orders, full, cant }
  }, [products, lots, orders])
}

export function Devoluciones() {
  const { data: returns, loading } = useStockReturns()
  const names = useNames()
  const reingresos = pendingReingresos(returns)
  const porDisponer = pendingDisposicion(returns)
  const [pedir, setPedir] = useState<{ folio: string; n: number } | null>(null)
  const [cambiosLista, setCambiosLista] = useState<{ cambios: CambioRegistrado[]; recibidos: string[] }>({ cambios: [], recibidos: [] })
  const cargarCambios = useCallback(async () => { const r = await clienteCambios().conRegreso(); if (r.ok) setCambiosLista(r.data) }, [])
  // Se recarga al registrar un cambio y cada vez que cambia la lista de devoluciones (una recibida ya no está pendiente).
  useEffect(() => { void cargarCambios(); return alRegistrarCambio(() => { void cargarCambios() }) }, [cargarCambios, returns])
  const porRecibir = cambiosPorRecibir(cambiosLista.cambios, cambiosLista.recibidos)

  return (
    <div className="grid" style={{ gap: 16 }}>
      <PageHead title="Devoluciones y reingresos">
        Aquí se registra el producto que <b>regresa físicamente</b> al almacén. Nada vuelve al inventario vendible
        sin revisarlo: los reingresos de cancelaciones se confirman aquí y a las devoluciones se les decide destino (vendible o merma).
        Si al cliente se le manda <b>otro igual</b>, registra aquí mismo el <b>cambio de producto</b> y elige con qué pedido viaja.
      </PageHead>
      {!hasSupabase && <div className="sysnote"><span>Disponible con el sistema conectado.</span></div>}

      <div className="card">
        <div className="eyebrow">Reingresos por confirmar · pedidos empacados cancelados</div>
        {loading ? <Cargando plano />
          : reingresos.length === 0 ? <div className="op-vacio"><Vacio plano icono="check" titulo="No hay reingresos pendientes" /></div>
          : reingresos.map((r) => <ReingresoCard key={r.id} ret={r} names={names} />)}
      </div>

      <CambiosPorRecibir pendientes={porRecibir} names={names} onRecibir={(folio) => setPedir((p) => ({ folio, n: (p?.n ?? 0) + 1 }))} onGuia={() => void cargarCambios()} />

      <RecibirDevolucion names={names} pedir={pedir} cambiosPendientes={porRecibir} />

      <div className="card">
        <div className="eyebrow">Por decidir destino</div>
        {/* 8 dic · Claudia «no lo deja poner nada»: aquí solo se ve; la decisión se toma en otra pantalla. */}
        {porDisponer.length > 0 && <p style={{ margin: '4px 0 8px', fontSize: 12.5, color: 'var(--ink-3)' }}>Aquí solo se ve. Si vuelve a venta o es merma se decide en <b>Inventario → «Destino de devoluciones»</b> (Almacén) o en Control de inventario (Dirección); la merma la autoriza Dirección.</p>}
        {porDisponer.length === 0 ? <div className="op-vacio"><Vacio plano icono="check" titulo="Nada pendiente" /></div> : (
          <table className="tbl-cards">
            <thead><tr><th>Pedido</th><th>Producto</th><th>Lote</th><th>Cant.</th><th>Inspección</th></tr></thead>
            <tbody>
              {porDisponer.map(({ ret, line }) => (
                <tr key={line.id}>
                  <td data-label="Pedido">{names.ord.get(ret.order_id)?.external_ref ?? ret.order_id.slice(0, 8)}</td>
                  <td data-label="Producto">{names.prod.get(line.product_id) ?? 'Producto'}</td>
                  <td data-label="Lote" className="mono">{names.lot.get(line.lot_id)?.lot_code ?? '—'}</td>
                  <td data-label="Cant." className="mono">{names.cant(line.product_id, line.qty)}</td>
                  <td data-label="Inspección">{line.inspection}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function ReingresoCard({ ret, names }: { ret: StockReturn; names: ReturnType<typeof useNames> }) {
  const pend = ret.lines.filter((l) => l.inspection === null)
  const [estado, setEstado] = useState<Record<string, 'ok' | 'dañado'>>(() => Object.fromEntries(pend.map((l) => [l.id, 'ok'])))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { opId } = useOpId()
  const folio = names.ord.get(ret.order_id)?.external_ref ?? ret.order_id.slice(0, 8)

  const confirmar = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    const r = await confirmarReingreso(opId, ret.id, pend.map((l) => ({ line_id: l.id, estado: estado[l.id] ?? 'ok' })))
    setBusy(false)
    if (!r.ok) setErr(r.error)
  }

  return (
    <div style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{folio} <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-3)' }}>· {ret.notes ?? 'cancelado'}</span></div>
      {pend.map((l) => {
        const lot = names.lot.get(l.lot_id)
        return (
          <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '5px 0', flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 160 }}>{names.prod.get(l.product_id) ?? 'Producto'} · <span className="mono">{lot?.lot_code ?? '—'}</span> · <b>{names.cant(l.product_id, l.qty, 'u')}</b></span>
            <div className="seg">
              <button type="button" className={estado[l.id] === 'ok' ? 'active' : undefined} onClick={() => setEstado((e) => ({ ...e, [l.id]: 'ok' }))}>Reacomodado OK</button>
              <button type="button" className={estado[l.id] === 'dañado' ? 'active' : undefined} onClick={() => setEstado((e) => ({ ...e, [l.id]: 'dañado' }))}>Dañado</button>
            </div>
          </div>
        )
      })}
      {err && <div className="sysnote" role="alert" style={errBox}><span>{err}</span></div>}
      <div style={{ textAlign: 'right', marginTop: 8 }}>
        <button className="btn sm" type="button" disabled={busy} onClick={confirmar}>
          <Icon name="check" /> {busy ? 'Confirmando…' : err ? 'Reintentar' : 'Confirmar reacomodo'}
        </button>
      </div>
    </div>
  )
}

// 11 dic 2026 · Alberto: «no me salió nada para devolver el producto». Los cambios de producto registrados (por
// Ventas, Dirección o Almacén) cuyo producto todavía no se recibe aparecen aquí con un botón que abre la recepción.
function CambiosPorRecibir({ pendientes, names, onRecibir, onGuia }: { pendientes: CambioRegistrado[]; names: ReturnType<typeof useNames>; onRecibir: (folio: string) => void; onGuia?: () => void }) {
  if (pendientes.length === 0) return null
  return (
    <div className="card" data-testid="cambios-por-recibir">
      <div className="eyebrow">Cambios de producto · producto por recibir</div>
      <p style={{ margin: '4px 0 8px', fontSize: 12.5, color: 'var(--ink-3)' }}>Al cliente se le manda otro igual. Anota la <b>guía de regreso</b> cuando la tengas y, cuando llegue lo que regresa, recíbelo aquí.</p>
      {pendientes.map((c) => {
        const folio = names.ord.get(c.order_id)?.external_ref ?? c.order_id.slice(0, 8)
        return (
          <div key={c.id} style={{ display: 'grid', gap: 8, padding: '10px 0', borderTop: '1px solid var(--line)' }} data-testid={`cambio-pendiente-${c.id}`}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 200 }}><b>{folio}</b> · {(c.items ?? []).map((i) => `${i.qty} × ${i.producto}`).join(' · ')}
                <small style={{ display: 'block', color: 'var(--ink-3)' }}>Registrado el {fmtDate(c.created_at)} · {c.motivo} · {c.regreso_paga === 'empresa' ? 'la guía de regreso la pagamos nosotros' : 'la guía de regreso la paga el cliente'}</small></span>
              <button type="button" className="btn ghost sm" onClick={() => onRecibir(folio)} data-testid="cambio-recibir">Recibir</button>
            </div>
            <GuiaRegreso cambio={c} onListo={onGuia} />
          </div>
        )
      })}
    </div>
  )
}

const clienteCambiosFijo2 = clienteCambios()
/** GUÍA DE REGRESO (21 dic 2026, Toño · S755848: «a Alberto no le apareció para ingresar la guía de retorno»). */
export function GuiaRegreso({ cambio, onListo, cliente = clienteCambiosFijo2 }: { cambio: CambioRegistrado; onListo?: () => void; cliente?: ReturnType<typeof clienteCambios> }) {
  const [editar, setEditar] = useState(!cambio.regreso_guia)
  const [paq, setPaq] = useState(cambio.regreso_paqueteria ?? '')
  const [guia, setGuia] = useState(cambio.regreso_guia ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hecho, setHecho] = useState<{ paqueteria: string; guia: string } | null>(cambio.regreso_guia ? { paqueteria: cambio.regreso_paqueteria ?? '', guia: cambio.regreso_guia } : null)
  const listo = !!paq && guia.replace(/\s+/g, '').length >= 4 && !busy
  const guardar = async () => {
    if (!listo) return
    setBusy(true); setErr(null)
    const r = await cliente.guiaRegreso(cambio.id, paq, guia)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho(r.data); setEditar(false); onListo?.()
  }
  if (!editar && hecho) {
    return (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }} data-testid="guia-regreso-lista">
        <span>Guía de regreso: <b>{hecho.paqueteria}</b> · <span className="mono">{hecho.guia}</span></span>
        <button type="button" className="btn ghost sm" onClick={() => setEditar(true)}>Corregir</button>
      </div>
    )
  }
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="guia-regreso-form">
      <span style={{ fontSize: 13, fontWeight: 600 }}>Guía de regreso</span>
      <select value={paq} onChange={(e) => setPaq(e.target.value)} style={{ ...fld, width: 'auto' }} aria-label="Paquetería de la guía de regreso" data-testid="guia-regreso-paq">
        <option value="">Paquetería…</option>
        {PAQUETERIAS_REGRESO.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      <input value={guia} onChange={(e) => setGuia(e.target.value)} placeholder="Número de guía" style={{ ...fld, width: 'min(100%, 220px)' }} aria-label="Número de guía de regreso" data-testid="guia-regreso-num" />
      <button type="button" className="btn sm" disabled={!listo} onClick={() => void guardar()} data-testid="guia-regreso-guardar">{busy ? 'Guardando…' : 'Guardar guía'}</button>
      {hecho && <button type="button" className="btn ghost sm" onClick={() => setEditar(false)}>Cancelar</button>}
      {err && <div role="alert" style={{ flexBasis: '100%', color: 'var(--danger)', fontSize: 12.5 }}>{err}</div>}
    </div>
  )
}

function RecibirDevolucion({ names, pedir, cambiosPendientes = [] }: { names: ReturnType<typeof useNames>; pedir?: { folio: string; n: number } | null; cambiosPendientes?: CambioRegistrado[] }) {
  const [cambio, setCambio] = useState<CambioRegistrado | null>(null)
  const [folio, setFolio] = useState('')
  const [order, setOrder] = useState<OrderWithItems | null>(null)
  const [rows, setRows] = useState<Returnable[] | null>(null)
  const [qty, setQty] = useState<Record<string, number>>({})
  const [insp, setInsp] = useState<Record<string, 'ok' | 'dañado'>>({})
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { opId, renew } = useOpId()

  const [ultimo, setUltimo] = useState<OrderWithItems | null>(null)
  const buscar = async (texto: string = folio) => {
    setErr(null); setDone(null); setRows(null); setUltimo(null); setCambio(null)
    const f = texto.trim().toLowerCase()
    const o = names.orders.find((x) => (x.external_ref ?? '').toLowerCase() === f)
    if (!o) { setErr('No se encontró un pedido con ese folio.'); return }
    if (!['shipped', 'delivered', 'fulfilled'].includes(o.status ?? '')) {
      setErr(o.status === 'packed' ? 'Ese pedido no ha salido: si se cancela, el reingreso se confirma arriba.' : 'Ese pedido no admite devolución (no ha salido o está cancelado).')
      return
    }
    if (order?.id !== o.id) renew() // otro pedido = intención nueva
    setOrder(o)
    const rs = await returnableForOrder(o.id)
    setRows(rs); setInsp(Object.fromEntries(rs.map((r) => [r.lot_id, 'ok'])))
    // Si el pedido tiene un cambio de producto por recibir, la devolución es de ese cambio: se llenan sus piezas.
    const c = cambiosPendientes.find((x) => x.order_id === o.id) ?? null
    setCambio(c)
    setQty(c ? piezasDelCambioPorLote(c.items, rs.map((r) => ({ lot_id: r.lot_id, product_id: names.lot.get(r.lot_id)?.product_id, disponible: r.disponible }))) : {})
  }
  // «Recibir» desde la lista de cambios: llena el folio y busca.
  useEffect(() => { if (pedir) { setFolio(pedir.folio); void buscar(pedir.folio) } }, [pedir?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const nombres = useMemo(() => Object.fromEntries(names.prod), [names.prod])

  const lines = (rows ?? []).filter((r) => (qty[r.lot_id] ?? 0) > 0)
    .map((r) => ({ lot_id: r.lot_id, qty: qty[r.lot_id], inspection: insp[r.lot_id] ?? 'ok' as const }))
  const valid = !!order && lines.length > 0 && lines.every((l) => l.qty <= ((rows ?? []).find((r) => r.lot_id === l.lot_id)?.disponible ?? 0))

  const registrar = async () => {
    if (!valid || busy || !order) return
    setBusy(true); setErr(null)
    const r = cambio ? await recibirDevolucionDeCambio(opId, cambio.id, lines, notes.trim() || null) : await recibirDevolucion(opId, order.id, lines, notes.trim() || null)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    renew()
    // 16 dic 2026: si el pedido no estaba pagado ni facturado, el servidor le quitó al cliente lo que regresó.
    const aj = (r.data as { ajuste?: { ajustado?: boolean; quitado?: number; total?: number } | null }).ajuste
    const dinero = aj?.ajustado ? ` Al pedido se le quitó ${money(Number(aj.quitado ?? 0))}; ahora el total es ${money(Number(aj.total ?? 0))}.` : ''
    setDone(`Devolución de ${order.external_ref} registrada${cambio ? ' y ligada a su cambio de producto' : ''}.${dinero} Decide en «Destino de devoluciones» si regresa a venta o va a merma.`)
    setUltimo(order); setOrder(null); setCambio(null); setRows(null); setFolio(''); setNotes('')
  }

  return (
    <div className="card">
      <div className="eyebrow">Recibir devolución · pedido enviado o entregado</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input style={fld} value={folio} onChange={(e) => setFolio(e.target.value)} placeholder="Folio del pedido (p. ej. S123456 o POS-…)" onKeyDown={(e) => { if (e.key === 'Enter') void buscar() }} />
        <button className="btn ghost sm" type="button" onClick={() => void buscar()} disabled={!folio.trim()}>Buscar</button>
      </div>
      {done && <div className="sysnote" style={{ marginTop: 10 }}><Icon name="check" /><span>{done}</span></div>}
      {(order ?? ultimo) && (
        <div style={{ marginTop: 10, display: 'grid', gap: 6 }} data-testid="devol-cambio">
          <TrazaCambios orderId={(order ?? ultimo)!.id} />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>¿Al cliente se le manda otro igual?</span>
            <BotonCambioProducto order={(order ?? ultimo)!} nombreProducto={nombres} />
          </div>
        </div>
      )}
      {order && rows && cambio && (
        <div className="sysnote" style={{ marginTop: 10, display: 'block' }} data-testid="devol-de-cambio">
          <b>Es lo que regresa del cambio de producto</b> registrado el {fmtDate(cambio.created_at)}: {(cambio.items ?? []).map((i) => `${i.qty} × ${i.producto}`).join(' · ')}. Ya se llenaron las piezas; revisa que coincida con lo que llegó.
          <div style={{ marginTop: 4 }}><button type="button" className="btn ghost sm" onClick={() => { setCambio(null); setQty({}) }} data-testid="devol-no-es-cambio">No es lo del cambio, es otra devolución</button></div>
        </div>
      )}
      {order && rows && (
        <div style={{ marginTop: 12 }}>
          {rows.length === 0 ? <div style={{ color: 'var(--ink-3)' }}>No hay salidas registradas para ese pedido.</div> : (
            <table className="tbl-cards">
              <thead><tr><th>Producto / lote</th><th>Salió</th><th>Ya devuelto</th><th>Regresa</th><th>Estado</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const lot = names.lot.get(r.lot_id)
                  const p = names.full.get(lot?.product_id ?? '')
                  return (
                    <tr key={r.lot_id}>
                      <td data-label="Producto / lote">{names.prod.get(lot?.product_id ?? '') ?? 'Producto'} · <span className="mono">{lot?.lot_code ?? '—'}</span></td>
                      <td data-label="Salió" className="mono">{cantidadVista(p, r.salido)}</td>
                      <td data-label="Ya devuelto" className="mono">{cantidadVista(p, r.devuelto)}</td>
                      <td data-label="Regresa">
                        {/* CAJAS-MEDIOS: se escribe en cajas (acepta ½); el estado y el tope quedan en internas */}
                        <input type="number" min={0} step={esMediaCaja(p) ? 0.5 : 1} max={aVista(p, r.disponible)} disabled={r.disponible === 0} style={{ ...fld, maxWidth: 90 }}
                          value={aVista(p, qty[r.lot_id] ?? 0)} onChange={(e) => setQty((q) => ({ ...q, [r.lot_id]: Math.max(0, Math.min(r.disponible, esMediaCaja(p) ? aInterno(p, Number(e.target.value) || 0) : Math.floor(Number(e.target.value) || 0))) }))} />
                      </td>
                      <td data-label="Estado">
                        <select style={{ ...fld, maxWidth: 130 }} value={insp[r.lot_id] ?? 'ok'} onChange={(e) => setInsp((s) => ({ ...s, [r.lot_id]: e.target.value as 'ok' | 'dañado' }))}>
                          <option value="ok">Buen estado</option>
                          <option value="dañado">Dañado</option>
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <input style={{ ...fld, marginTop: 10 }} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notas (opcional): motivo, quién lo trajo…" />
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>Si el lote ya caducó, el sistema lo clasifica como caducado (solo puede ir a merma). Registrar una devolución no genera reembolso.</div>
        </div>
      )}
      {err && <div className="sysnote" role="alert" style={errBox}><span>{err}</span></div>}
      {order && (
        <div style={{ textAlign: 'right', marginTop: 10 }}>
          <button className="btn sm" type="button" disabled={!valid || busy} onClick={registrar} style={!valid || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
            {busy ? 'Registrando…' : err ? 'Reintentar' : 'Registrar devolución'}
          </button>
        </div>
      )}
    </div>
  )
}

/** REGISTRAR DEVOLUCIÓN DESDE LA VENTA (16 dic 2026, Toño: «no me da la opción de devolución»). Dirección y Almacén la
 *  abren desde la ventana del pedido ya enviado o entregado; es el mismo registro de «Devoluciones», con el folio puesto. */
export function BotonRegistrarDevolucion({ order, role }: { order: Pick<OrderWithItems, 'status' | 'external_ref'>; role: string | null | undefined }) {
  const [abierto, setAbierto] = useState(false)
  if (!['admin', 'warehouse'].includes(role ?? '') || !['shipped', 'delivered', 'fulfilled'].includes(order.status ?? '') || !order.external_ref) return null
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={() => setAbierto(true)} data-testid="registrar-devolucion-abrir"><Icon name="box" style={{ width: 13, height: 13 }} /> Registrar devolución</button>
      {abierto && <VentanaDevolucion folio={order.external_ref} onClose={() => setAbierto(false)} />}
    </>
  )
}
function VentanaDevolucion({ folio, onClose }: { folio: string; onClose: () => void }) {
  const names = useNames()
  const listo = names.orders.some((o) => o.external_ref === folio)
  return (
    <div className="overlay" onClick={onClose} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620 }} data-testid="registrar-devolucion">
        <div className="mhead">
          <div><h3>Registrar devolución · {folio}</h3><div className="ms">Lo que regresó el cliente. Si el pedido no está pagado ni facturado, se le quita del total.</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">{listo ? <RecibirDevolucion names={names} pedir={{ folio, n: 1 }} /> : <Cargando />}</div>
      </div>
    </div>
  )
}

/** En «Hoy» de Almacén (21 dic 2026, Toño · S755848: «a Alberto no le apareció»): los cambios cuyo producto va a
 *  regresar, con su guía de regreso o «falta la guía», y el botón para ir a Devoluciones. */
const clienteCambiosFijo = clienteCambios()
export function CambiosQueRegresan({ onAbrir, cliente = clienteCambiosFijo }: { onAbrir: () => void; cliente?: ReturnType<typeof clienteCambios> }) {
  const { data: orders } = useAllOrders()
  const [lista, setLista] = useState<CambioRegistrado[] | null>(null)
  const cargar = useCallback(async () => { const r = await cliente.conRegreso(); if (r.ok) setLista(cambiosPorRecibir(r.data.cambios, r.data.recibidos)) }, [cliente])
  useEffect(() => { void cargar(); return alRegistrarCambio(() => { void cargar() }) }, [cargar])
  if (!lista || lista.length === 0) return null
  const folio = (id: string) => orders.find((o) => o.id === id)?.external_ref ?? id.slice(0, 8)
  return (
    <Seccion titulo="Cambios: producto que regresa" nivel={lista.some((c) => !c.regreso_guia) ? 'atencion' : 'info'} conteo={lista.length} id="cambios-regresan" accion={{ label: 'Ir a Devoluciones', onClick: onAbrir }}>
      <div className="tasklist" data-testid="hoy-cambios-regresan">
        {lista.slice(0, 5).map((c) => (
          <button key={c.id} type="button" className="taskrow hoy-renglon" onClick={onAbrir} data-testid={`hoy-cambio-${c.id}`}>
            <span className="taskrow-tx">
              <span className="taskrow-t"><b className="mono">{folio(c.order_id)}</b> · {(c.items ?? []).map((i) => `${i.qty} × ${i.producto}`).join(' · ')}</span>
              <span className="taskrow-d">{c.regreso_guia ? `Guía de regreso ${c.regreso_paqueteria ?? ''} ${c.regreso_guia}` : 'Falta anotar la guía de regreso'}</span>
            </span>
            <span className={'pill ' + (c.regreso_guia ? 'p-blue' : 'p-warn')}>{c.regreso_guia ? 'Viene en camino' : 'Falta guía'}</span>
          </button>
        ))}
        {lista.length > 5 && <button type="button" className="taskrow hoy-renglon" onClick={onAbrir}><span className="taskrow-d">Ver los {lista.length - 5} restantes en Devoluciones</span></button>}
      </div>
    </Seccion>
  )
}
