// UX-2 · RECIBIR MERCANCÍA contra una compra a proveedor / producción interna. Es el ÚNICO lugar
// donde la compra se vuelve inventario: el comando W1 `recibir_lote` ('orden') da de alta el lote
// (código + caducidad + cantidad real), el movimiento de entrada y el acumulado de la orden en UNA
// transacción. Parcial y acumulado; nunca supera lo pendiente; el op_id estable evita duplicar al
// reintentar. Excedente y cierre incompleto: solo Dirección, con motivo. Lo usan Almacén (pantalla
// "Recibir mercancía") y Dirección ("Compras a proveedores") sin duplicar código.
import React, { useState } from 'react'
import { PackageCheck, X } from 'lucide-react'
import { useLots } from '../../data/hooks/useLots'
import { useOpId } from '../../data/hooks/useOpId'
import { hasSupabase } from '../../lib/supabase'
import { cerrarOrdenCompra, pendingQty, isOpen, markReceivedLocal, type PurchaseOrder } from '../../data/store/comprasStore'
import { useProducts } from '../../data/hooks/useProducts'
import { aInterno, aVista, cantidadVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'

export const STATUS_LABEL: Record<PurchaseOrder['status'], string> = { pendiente: 'Pendiente de recibir', parcial: 'Recibida parcial', recibida: 'Recibida completa', cerrada_incompleta: 'Cerrada incompleta' }
export const STATUS_PILL: Record<PurchaseOrder['status'], string> = { pendiente: 'p-warn', parcial: 'p-blue', recibida: 'p-ok', cerrada_incompleta: 'p-neu' }
export const TIPO_LABEL: Record<PurchaseOrder['kind'], string> = { compra: 'Compra a proveedor', produccion: 'Producción interna' }

const fld: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', marginTop: 6 }
const lbl: React.CSSProperties = { display: 'block', fontSize: 11.5, fontWeight: 700, letterSpacing: '.03em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

export function RecibirMercanciaModal({ po, isAdmin, onClose, onDone }: {
  po: PurchaseOrder
  isAdmin: boolean
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const { recibirLote } = useLots()
  // CAJAS-MEDIOS: en media caja se ve y escribe en cajas (acepta ½); se manda y valida en internas.
  const { data: products } = useProducts()
  const prod = products.find((p) => p.id === po.product_id)
  const mc = esMediaCaja(prod)
  const u = (x: number) => (mc ? cantidadVista(prod, x) : `${x} u`)
  const pend = pendingQty(po)
  const abierta = isOpen(po)
  const [mode, setMode] = useState<'recibir' | 'excedente' | 'cerrar'>(abierta ? 'recibir' : 'excedente')
  // VARIOS LOTES (7 dic 2026, Alberto: «no me deja recibir más de un lote en un producto»): un renglón por lote; cada
  // renglón lleva su propio op_id (reintentar no duplica) y se registra por separado.
  type Renglon = { key: string; lotCode: string; expiry: string; qty: string; opId: string }
  const nuevoId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)
  const [rows, setRows] = useState<Renglon[]>(() => [{ key: nuevoId(), lotCode: '', expiry: '', qty: String(abierta ? aVista(prod, pend) : 1), opId: '' }])
  const setRow = (i: number, patch: Partial<Renglon>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const lotCode = rows[0]?.lotCode ?? ''; const expiry = rows[0]?.expiry ?? ''
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { opId } = useOpId()   // una intención = un op_id (reintentar NO duplica)
  const nDe = (q: string) => (mc ? aInterno(prod, Number(q) || 0) : Math.max(0, parseInt(q, 10) || 0))
  const activos = mode === 'recibir' ? rows : rows.slice(0, 1)
  const n = activos.reduce((a, x) => a + nDe(x.qty), 0)
  const needsReason = mode !== 'recibir'
  const valid = mode === 'cerrar'
    ? reason.trim().length >= 3
    : activos.every((x) => x.lotCode.trim() !== '' && !!x.expiry && nDe(x.qty) > 0) && (mode !== 'recibir' || n <= pend) && (!needsReason || reason.trim().length >= 3)
  const agregarLote = () => setRows((rs) => [...rs, { key: nuevoId(), lotCode: '', expiry: '', qty: String(aVista(prod, Math.max(0, pend - n))), opId: '' }])

  const submit = async () => {
    if (!valid || busy) return
    setBusy(true); setErr(null)
    if (mode === 'cerrar') {
      const r = await cerrarOrdenCompra(opId, po.id, reason)
      setBusy(false)
      if (!r.ok) { setErr(r.error ?? 'No se pudo cerrar la orden.'); return }
      onDone(`Orden cerrada incompleta (faltaron ${u(pend)}). Si se necesitan, genera una compra nueva.`)
      return
    }
    let r: Awaited<ReturnType<typeof recibirLote>> | null = null
    const lista = activos.map((x, i) => ({ ...x, opId: x.opId || (i === 0 && activos.length === 1 ? opId : nuevoId()) }))
    setRows((rs) => rs.map((x) => ({ ...x, opId: lista.find((y) => y.key === x.key)?.opId ?? x.opId })))
    for (const x of lista) {
      const q = nDe(x.qty)
      r = await recibirLote({
        product_id: po.product_id, lot_code: x.lotCode.trim(), expiry_date: x.expiry, quantity: q, location: null,
        unit_cost: po.unit_cost, replenishment_id: po.id, kind: mode === 'excedente' ? 'excedente' : 'orden',
        reason: mode === 'excedente' ? reason : undefined, evidence: evidence.trim() || null, op_id: x.opId,
      })
      if (!r.ok) {
        setBusy(false)
        const hechos = lista.slice(0, lista.indexOf(x)).map((y) => y.key)
        if (hechos.length) setRows((rs) => rs.filter((y) => !hechos.includes(y.key)))   // los que ya entraron no se repiten
        setErr(`${hechos.length ? `Entraron ${hechos.length} lote${hechos.length === 1 ? '' : 's'}; el lote ${x.lotCode.trim()} no: ` : ''}${r.error ?? 'No se pudo recibir la mercancía.'}`)
        return
      }
      if (!hasSupabase && mode === 'recibir') markReceivedLocal(po.id, q)
    }
    setBusy(false)
    if (!r) return
    onDone(mode === 'excedente'
      ? 'Excedente registrado como entrada separada (no suma a la compra).'
      : r.replenishment_status === 'parcial' ? `Recepción parcial registrada. Pendiente de recibir: ${u(r.pending_qty ?? pend - n)}.` : 'Mercancía recibida. Compra completa: ya está en inventario.')
  }

  return (
    <div className="overlay" onClick={() => { if (!(lotCode.trim() || expiry || reason.trim() || evidence.trim())) onClose() }}>   {/* 1 dic: con captura, un clic fuera no la cierra */}
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="recibir-modal">
        <div className="mhead">
          <div>
            <h3>{mode === 'cerrar' ? 'Cerrar compra incompleta' : mode === 'excedente' ? 'Registrar excedente' : 'Recibir mercancía'}</h3>
            <div className="ms">{po.product_name} · {TIPO_LABEL[po.kind]}{po.supplier ? ` · ${po.supplier}` : ''} · recibido {mc ? `${numeroVista(prod, po.received_qty ?? 0)}/${u(po.qty)}` : `${po.received_qty ?? 0}/${po.qty} u`}{abierta ? ` · pendiente ${u(pend)}` : ''}</div>
          </div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          {/* 28 nov 2026 · si llegó otro producto, no se recibe como el equivocado: Dirección corrige la compra primero. */}
          {mode === 'recibir' && <div className="sysnote" style={{ marginBottom: 10, fontSize: 12.5 }} data-testid="recibir-otro-producto"><span>¿Llegó <b>otro producto</b> del que dice aquí? No lo recibas todavía: avisa a Dirección para que use «Corregir producto» en Compras y luego lo recibes con el correcto.</span></div>}
          {isAdmin && hasSupabase && (
            <div className="seg" style={{ marginBottom: 12 }}>
              {abierta && <button type="button" className={mode === 'recibir' ? 'active' : undefined} onClick={() => setMode('recibir')}>Recibir</button>}
              <button type="button" className={mode === 'excedente' ? 'active' : undefined} onClick={() => setMode('excedente')}>Excedente</button>
              {abierta && <button type="button" className={mode === 'cerrar' ? 'active' : undefined} onClick={() => setMode('cerrar')}>Cerrar incompleta</button>}
            </div>
          )}
          {mode !== 'cerrar' && (
            <>
              {activos.map((x, i) => (
                <div key={x.key} data-testid={`recibir-lote-${i}`} style={activos.length > 1 ? { padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12, marginTop: i ? 10 : 0 } : undefined}>
                  {activos.length > 1 && <div style={{ display: 'flex', alignItems: 'center', fontSize: 12.5, fontWeight: 700 }}>Lote {i + 1}{<button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setRows((rs) => rs.filter((y) => y.key !== x.key))} data-testid={`recibir-quitar-${i}`}>Quitar</button>}</div>}
                  <label style={{ ...lbl, marginTop: activos.length > 1 ? 6 : 0 }}>Código de lote</label>
                  <input style={fld} value={x.lotCode} onChange={(e) => setRow(i, { lotCode: e.target.value })} placeholder="p. ej. LT-2026-014" autoFocus={i === activos.length - 1} aria-label="Código de lote" />
                  <label style={lbl}>Caducidad (obligatoria)</label>
                  <input type="date" style={fld} value={x.expiry} onChange={(e) => setRow(i, { expiry: e.target.value })} aria-label="Caducidad" />
                  <label style={lbl}>{mode === 'excedente' ? 'Cantidad excedente' : `Cantidad de este lote${mc ? ' (cajas)' : ''}`}</label>
                  <input type="number" min={mc ? 0.5 : 1} step={mc ? 0.5 : 1} max={mode === 'recibir' ? aVista(prod, pend) : undefined} style={fld} value={x.qty} onChange={(e) => setRow(i, { qty: e.target.value })} aria-label="Cantidad recibida" />
                </div>
              ))}
              {mode === 'recibir' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="btn ghost sm" onClick={agregarLote} data-testid="recibir-agregar-lote">+ Agregar otro lote</button>
                  <span style={{ fontSize: 12.5, color: n > pend ? 'var(--danger)' : 'var(--ink-3)' }} data-testid="recibir-suma">Llegaron {u(n)} de {u(pend)} pendientes{n > pend ? ' · supera lo pendiente; el excedente lo registra Dirección aparte' : ''}.</span>
                </div>
              )}
              {mode === 'recibir' && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }}>{mc ? 'Costo por caja' : 'Costo unitario'}: el de la compra (<b className="mono">${precioVista(prod, po.unit_cost).toLocaleString('es-MX')}</b>); se hereda al lote.</div>}
            </>
          )}
          {needsReason && (
            <>
              <label style={lbl}>Motivo (obligatorio)</label>
              <input style={fld} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'cerrar' ? 'p. ej. el proveedor no surtirá el resto' : 'p. ej. el proveedor mandó 3 de más'} />
            </>
          )}
          {mode === 'excedente' && (
            <>
              <label style={lbl}>Evidencia (opcional)</label>
              <input style={fld} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Remisión / factura / nota" />
            </>
          )}
          <div className="sysnote" style={{ marginTop: 14 }}>
            <span>{mode === 'cerrar' ? 'La compra queda cerrada y NO se reabre; el faltante se pide con una compra nueva.'
              : 'Al confirmar, el lote entra al inventario con su movimiento de entrada (o se suma al mismo lote si código y caducidad coinciden). La compra queda parcial o completa según lo recibido.'}</span>
          </div>
          {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!valid || busy} style={!valid || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={submit} data-testid="recibir-confirmar">
              <PackageCheck size={15} /> {busy ? 'Registrando…' : err ? 'Reintentar' : mode === 'cerrar' ? 'Cerrar compra' : mode === 'excedente' ? 'Registrar excedente' : 'Confirmar recepción'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
