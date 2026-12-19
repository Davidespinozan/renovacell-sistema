// FACTURAR EN PARTES (28 nov 2026). Una venta en varias facturas: una por cada tarjeta/pago (POR MONTO) o repartiendo los
// productos (POR PRODUCTOS); cada una con su forma de pago y, si hace falta, otro RFC. Juntas suman exactamente la venta.
// Cada parte se timbra, descarga, envía y cancela por separado; una parte cancelada se vuelve a facturar sola.
import React, { useEffect, useMemo, useState } from 'react'
import { Ban, Download, Mail, Plus, RefreshCw, Scissors, Trash2 } from 'lucide-react'
import { money } from '../../lib/format'
import { avisar, confirmar } from '../../app/dialogos'
import { FiscalFields } from '../../app/FiscalFields'
import { hasSupabase, supabase } from '../../lib/supabase'
import { isFiscalProfileComplete, normalizeFiscalProfile, type FiscalProfile } from '../../data/ops/fiscal'
import {
  dividirPorMonto, dividirPorProductos, FORMAS_PAGO, nombreForma, parteFija, porFacturar, solicitarPartes,
  type ParteFiscal, type PlanParte, type RenglonVenta,
} from '../../data/ops/facturaPartes'
import { TimbrarCFDI } from './TimbrarCFDI'
import { CorregirFactura } from './CorregirFactura'   // CORREGIR Y VOLVER A TIMBRAR una parte (4 dic 2026)
import { explicarFallo } from '../../data/ops/facturaCorregir'
import { downloadCfdi } from '../../data/ops/cfdiDownload'
import { sendCfdi, emailValido } from '../../data/ops/cfdiSend'
import { cancelCfdi, refreshCancelStatus, type MotivoCancel } from '../../data/ops/cfdiCancel'

interface Borrador { monto: string; forma: string; otroRfc: boolean; receiver: FiscalProfile }
const ESTADO: Record<string, [string, string]> = {
  pendiente: ['Por timbrar', 'p-warn'], en_proceso: ['Timbrando…', 'p-warn'], incierto: ['Por conciliar', 'p-dang'],
  timbrado: ['Timbrada', 'p-ok'], cancelado: ['Cancelada', 'p-neu'], fallido: ['No se timbró', 'p-dang'],
}
const inp: React.CSSProperties = { padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 12, backgroundColor: 'var(--cp-surface)', minWidth: 0 }

export function FacturarEnPartes({ orderId, renglones, envio, receptorPedido, partes, pagado, onCambio }: {
  orderId: string; renglones: RenglonVenta[]; envio: number; receptorPedido: FiscalProfile; partes: ParteFiscal[]; pagado: boolean; onCambio: () => void
}) {
  const resto = useMemo(() => porFacturar(renglones, envio, partes), [renglones, envio, partes])
  // CORREGIR (4 dic 2026): la parte que falló y todavía se puede corregir se ve (el servidor ya oculta las reemplazadas).
  const visibles = partes.filter((p) => p.status !== 'fallido' || p.corregible)
  const [abierto, setAbierto] = useState(false)
  const nombre = (id: string) => renglones.find((r) => r.product_id === id)?.nombre ?? 'Producto'

  return (
    <div style={{ marginTop: 16, borderTop: '1px solid var(--line)', paddingTop: 14 }} data-testid="fact-partes">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Scissors size={15} /> Facturas en partes</b>
        {resto.total > 0.004 && pagado && !abierto && (
          <button className="btn ghost sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => setAbierto(true)} data-testid="fact-partes-abrir">
            {visibles.length ? `Facturar lo que falta (${money(resto.total)})` : 'Dividir en varias facturas'}
          </button>
        )}
      </div>
      {!visibles.length && !abierto && (
        <div className="ms" style={{ marginTop: 4, color: 'var(--ink-3)' }}>
          Para cuando pagan con dos tarjetas (una factura por tarjeta) o piden facturas a nombres distintos. Juntas suman exactamente la venta.
        </div>
      )}
      {!pagado && !visibles.length && <div className="ms" style={{ marginTop: 4, color: 'var(--ink-3)' }}>Se puede dividir cuando el pedido esté pagado.</div>}

      {visibles.map((p) => <TarjetaParte key={p.doc_id} orderId={orderId} parte={p} nombre={nombre} onCambio={onCambio} />)}

      {abierto && (
        <Divisor orderId={orderId} resto={resto} receptorPedido={receptorPedido} nombre={nombre} hayFijas={partes.some(parteFija)}
          onCancelar={() => setAbierto(false)} onListo={() => { setAbierto(false); onCambio() }} />
      )}
    </div>
  )
}

function Divisor({ orderId, resto, receptorPedido, nombre, hayFijas, onCancelar, onListo }: {
  orderId: string; resto: { renglones: RenglonVenta[]; envio: number; total: number }; receptorPedido: FiscalProfile; nombre: (id: string) => string
  hayFijas: boolean; onCancelar: () => void; onListo: () => void
}) {
  const [modo, setModo] = useState<'monto' | 'productos'>('monto')
  const nuevo = (monto = ''): Borrador => ({ monto, forma: '04', otroRfc: false, receiver: receptorPedido })
  const [bs, setBs] = useState<Borrador[]>(() => (hayFijas ? [nuevo(resto.total.toFixed(2))] : [nuevo(), nuevo()]))
  const [asig, setAsig] = useState<number[]>(() => resto.renglones.map((_, i) => Math.min(i, 1)))
  const [envioEn, setEnvioEn] = useState(0)
  const [enviando, setEnviando] = useState(false)
  const [pagos, setPagos] = useState<number[]>([])
  useEffect(() => {
    if (!hasSupabase || hayFijas) return
    let vivo = true
    void supabase.from('payment_entries').select('amount, direction, refund_id').eq('order_id', orderId).order('created_at').then(({ data }) => {
      if (!vivo || !Array.isArray(data)) return
      setPagos((data as Array<{ amount: number; direction: string; refund_id: string | null }>).filter((e) => e.direction === 'in' && !e.refund_id).map((e) => Number(e.amount)))
    })
    return () => { vivo = false }
  }, [orderId, hayFijas])

  const set = (i: number, patch: Partial<Borrador>) => setBs((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const plan: PlanParte[] | { error: string } = modo === 'monto'
    ? (bs.length === 1 ? (Math.abs(Number(bs[0].monto) - resto.total) < 0.005 ? [{ lineas: resto.renglones.map((r) => ({ product_id: r.product_id, qty: r.qty, importe: r.importe })), envio: resto.envio, total: resto.total }] : { error: `La factura debe ser por ${money(resto.total)}.` })
      : dividirPorMonto(resto.renglones, resto.envio, bs.map((b) => Number(b.monto) || 0)))
    : dividirPorProductos(resto.renglones, resto.envio, asig.map((a) => Math.min(a, bs.length - 1)), Math.min(envioEn, bs.length - 1), bs.length)
  const sinMontos = modo === 'monto' && bs.length > 1 && bs.some((b) => !(Number(b.monto) > 0))
  const repartido = bs.reduce((t, b) => t + (Number(b.monto) || 0), 0)
  const error = sinMontos ? `Escribe el monto de cada factura · por repartir ${money(Math.max(0, resto.total - repartido))}.`
    : 'error' in plan ? plan.error : bs.find((b) => b.otroRfc && !isFiscalProfileComplete(b.receiver)) ? 'Completa los datos fiscales del otro RFC.'
    : bs.some((b) => !b.otroRfc) && !isFiscalProfileComplete(receptorPedido) ? 'Completa arriba los datos fiscales del pedido (o captura otro RFC en cada factura).' : null

  const registrar = async () => {
    if (error || 'error' in plan || enviando) return
    if (!(await confirmar(`¿Registrar ${plan.length} factura${plan.length === 1 ? '' : 's'} por ${money(resto.total)}? Después se timbra cada una.`))) return
    setEnviando(true)
    try {
      const r = await solicitarPartes(orderId, plan.map((p, i) => ({ ...p, forma_pago: bs[i].forma, receiver: bs[i].otroRfc ? bs[i].receiver : null })))
      if (!r.ok) { void avisar(r.error ?? 'No se pudo registrar.'); return }
      onListo()
    } finally { setEnviando(false) }
  }

  return (
    <div style={{ marginTop: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 14 }} data-testid="fact-partes-divisor">
      <div className="ms" style={{ marginBottom: 8 }}>Por facturar: <b>{money(resto.total)}</b>{hayFijas ? ' (lo que no está en una factura timbrada)' : ''}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <button type="button" className={modo === 'monto' ? 'btn sm' : 'btn ghost sm'} onClick={() => setModo('monto')}>Por monto (una por cada pago)</button>
        <button type="button" className={modo === 'productos' ? 'btn sm' : 'btn ghost sm'} onClick={() => setModo('productos')}>Por productos</button>
        {modo === 'monto' && pagos.length >= 2 && (
          <button type="button" className="btn ghost sm" onClick={() => setBs(pagos.map((m, i) => ({ ...(bs[i] ?? nuevo()), monto: m.toFixed(2) })))} data-testid="fact-partes-pagos">
            Usar los {pagos.length} pagos registrados
          </button>
        )}
      </div>

      {modo === 'productos' && (
        <div style={{ marginBottom: 10 }}>
          {resto.renglones.map((r, i) => (
            <div key={r.product_id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 160 }}>{r.nombre} · {money(r.importe)}</span>
              <select style={inp} value={Math.min(asig[i] ?? 0, bs.length - 1)} onChange={(e) => setAsig((a) => a.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                {bs.map((_, j) => <option key={j} value={j}>Factura {j + 1}</option>)}
              </select>
            </div>
          ))}
          {resto.envio > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 160 }}>Envío · {money(resto.envio)}</span>
              <select style={inp} value={Math.min(envioEn, bs.length - 1)} onChange={(e) => setEnvioEn(Number(e.target.value))}>
                {bs.map((_, j) => <option key={j} value={j}>Factura {j + 1}</option>)}
              </select>
            </div>
          )}
        </div>
      )}

      {bs.map((b, i) => {
        const pl = 'error' in plan ? null : plan[i]
        return (
          <div key={i} style={{ padding: '10px 0', borderTop: '1px dashed var(--line)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <b style={{ minWidth: 76 }}>Factura {i + 1}</b>
              {modo === 'monto'
                ? <input style={{ ...inp, width: 130 }} inputMode="decimal" placeholder="Monto" value={b.monto} onChange={(e) => set(i, { monto: e.target.value.replace(/[^0-9.]/g, '') })} aria-label={`Monto de la factura ${i + 1}`} />
                : <span className="ms">{pl ? money(pl.total) : '—'}</span>}
              <select style={inp} value={b.forma} onChange={(e) => set(i, { forma: e.target.value })} aria-label={`Forma de pago de la factura ${i + 1}`}>
                {/* Se divide solo lo pagado → de contado (PUE): «99 · Por definir» no aplica (4 dic 2026). */}
                {FORMAS_PAGO.filter(([k]) => k !== '99').map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
              <label className="ms" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={b.otroRfc} onChange={(e) => set(i, { otroRfc: e.target.checked, receiver: e.target.checked ? normalizeFiscalProfile({}) : receptorPedido })} /> Otro RFC
              </label>
              {bs.length > (hayFijas ? 1 : 2) && (
                <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} aria-label="Quitar factura" onClick={() => setBs((xs) => xs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
              )}
            </div>
            {b.otroRfc && <div style={{ marginTop: 8 }}><FiscalFields value={b.receiver} onChange={(v) => set(i, { receiver: v })} /></div>}
            {pl && (
              <div className="ms" style={{ marginTop: 6, color: 'var(--ink-3)' }}>
                {pl.lineas.map((l) => `${nombre(l.product_id)} × ${Number.isInteger(l.qty) ? l.qty : l.qty.toFixed(2)} (${money(l.importe)})`).join(' · ')}
                {pl.envio > 0 ? `${pl.lineas.length ? ' · ' : ''}Envío (${money(pl.envio)})` : ''}
              </div>
            )}
          </div>
        )
      })}
      {bs.length < 10 && (
        <button type="button" className="btn ghost sm" onClick={() => setBs((xs) => [...xs, nuevo()])}><Plus size={14} /> Agregar factura</button>
      )}
      {modo === 'monto' && <div className="ms" style={{ marginTop: 8, color: 'var(--ink-3)' }}>Si un producto queda entre dos facturas, se reparte con cantidad proporcional (p. ej. 1.5 cajas en una y 0.5 en la otra).</div>}
      {error && <div className="ms" style={{ marginTop: 8, color: sinMontos ? 'var(--ink-3)' : 'var(--warn)' }} data-testid="fact-partes-error">{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" className="btn ghost" onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn" disabled={!!error || enviando} onClick={registrar} data-testid="fact-partes-registrar">
          {enviando ? 'Registrando…' : `Registrar ${'error' in plan ? '' : plan.length + ' '}facturas`}
        </button>
      </div>
    </div>
  )
}

function TarjetaParte({ orderId, parte: p, nombre, onCambio }: { orderId: string; parte: ParteFiscal; nombre: (id: string) => string; onCambio: () => void }) {
  const [est, pill] = p.cancel?.status === 'pendiente' ? ['Cancelación pendiente', 'p-warn'] : ESTADO[p.status] ?? [p.status, 'p-neu']
  const [bajando, setBajando] = useState<'xml' | 'pdf' | null>(null)
  const [correo, setCorreo] = useState(p.receiver?.email_facturacion ?? '')
  const [enviando, setEnviando] = useState(false)
  const [cancelando, setCancelando] = useState(false)
  const [motivo, setMotivo] = useState<MotivoCancel>('02')
  const vigente = p.status === 'timbrado' && (!p.cancel?.status || p.cancel.status === 'rechazada')
  const [corrigiendo, setCorrigiendo] = useState(false)
  const [corregida, setCorregida] = useState(0)   // refresca la vista previa de timbrado tras corregir en su lugar
  const fallo = p.status === 'fallido' ? explicarFallo(p.error_code, p.error) : null
  const bajar = async (f: 'xml' | 'pdf') => { if (bajando) return; setBajando(f); try { await downloadCfdi(orderId, f, p.doc_id) } finally { setBajando(null) } }
  const cancelar = async () => {
    if (!(await confirmar(`¿Cancelar ante el SAT la factura ${p.n} por ${money(p.total)} (motivo ${motivo})? Después se puede volver a facturar esa parte.`))) return
    setCancelando(true)
    try { const s = await cancelCfdi(orderId, motivo, p.doc_id); if (s) onCambio() } finally { setCancelando(false) }
  }
  return (
    <div style={{ marginTop: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 14 }} data-testid={`fact-parte-${p.n}`}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Factura {p.n}</b><span>{money(p.total)}</span><span className="ms">{nombreForma(p.forma_pago)}</span>
        <span className="ms" style={{ color: 'var(--ink-3)' }}>{p.receiver?.rfc}{p.receiver?.razon_social ? ` · ${p.receiver.razon_social}` : ''}</span>
        <span className={'pill ' + pill} style={{ marginLeft: 'auto' }}>{est}</span>
      </div>
      <div className="ms" style={{ marginTop: 4, color: 'var(--ink-3)' }}>
        {(p.lineas ?? []).map((l) => `${nombre(l.product_id)} × ${Number.isInteger(Number(l.qty)) ? l.qty : Number(l.qty).toFixed(2)}`).join(' · ')}{Number(p.envio) > 0 ? ' · Envío' : ''}
        {p.uuid ? <> · UUID <span className="mono">{p.uuid}</span></> : null}
      </div>
      {p.status === 'fallido' && fallo && (
        <div className="ms" style={{ marginTop: 6, color: 'var(--warn)' }} data-testid={`fact-parte-${p.n}-fallo`}>
          <b>No se timbró: {fallo.titulo}</b> {fallo.queHacer}
        </div>
      )}
      {p.status === 'pendiente' && <div style={{ marginTop: 8 }}><TimbrarCFDI key={`${p.doc_id}:${corregida}`} docId={p.doc_id} modo="timbrar" onCambio={onCambio} /></div>}
      {/* CORREGIR Y VOLVER A TIMBRAR (4 dic 2026): datos fiscales y forma de pago de ESTA parte, si no se ha timbrado. */}
      {(p.status === 'pendiente' || (p.status === 'fallido' && p.corregible)) && (
        <div style={{ marginTop: 8 }}>
          <button className={p.status === 'fallido' ? 'btn sm' : 'btn ghost sm'} type="button" onClick={() => setCorrigiendo(true)} data-testid={`fact-parte-${p.n}-corregir`}>
            <RefreshCw size={14} /> {p.status === 'fallido' ? 'Corregir y volver a timbrar' : 'Corregir datos de la factura'}
          </button>
        </div>
      )}
      {corrigiendo && (
        <CorregirFactura docId={p.doc_id} onCerrar={() => setCorrigiendo(false)}
          onListo={() => { setCorrigiendo(false); setCorregida((n) => n + 1); onCambio() }} />
      )}
      {(p.status === 'en_proceso' || p.status === 'incierto') && <div style={{ marginTop: 8 }}><TimbrarCFDI docId={p.doc_id} modo="conciliar" onCambio={onCambio} /></div>}
      {p.descargable && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <button className="btn ghost sm" type="button" disabled={bajando !== null} onClick={() => bajar('xml')}><Download size={14} /> {bajando === 'xml' ? 'Descargando…' : 'XML'}</button>
          <button className="btn ghost sm" type="button" disabled={bajando !== null} onClick={() => bajar('pdf')}><Download size={14} /> {bajando === 'pdf' ? 'Descargando…' : 'PDF'}</button>
        </div>
      )}
      {vigente && p.descargable && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input style={{ ...inp, flex: 1, minWidth: 180 }} type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="correo@cliente.mx" aria-label={`Correo para la factura ${p.n}`} />
          <button className="btn ghost sm" type="button" disabled={enviando || !emailValido(correo)} onClick={async () => { setEnviando(true); try { if (await sendCfdi(orderId, correo, p.doc_id)) void avisar('Factura enviada.') } finally { setEnviando(false) } }}>
            <Mail size={14} /> {enviando ? 'Enviando…' : 'Enviar'}
          </button>
          <select style={inp} value={motivo} onChange={(e) => setMotivo(e.target.value as MotivoCancel)} aria-label="Motivo de cancelación">
            <option value="02">02 · Con errores sin relación</option><option value="03">03 · No se llevó a cabo</option><option value="04">04 · Estaba en una factura global</option>
          </select>
          <button className="btn ghost sm" type="button" disabled={cancelando} onClick={cancelar}><Ban size={14} /> {cancelando ? 'Cancelando…' : 'Cancelar'}</button>
        </div>
      )}
      {p.cancel?.status === 'pendiente' && (
        <button className="btn ghost sm" type="button" style={{ marginTop: 8 }} onClick={async () => { if (await refreshCancelStatus(orderId, p.doc_id)) onCambio() }}>Actualizar estatus de la cancelación</button>
      )}
      {p.status === 'cancelado' && <div className="ms" style={{ marginTop: 6, color: 'var(--ink-3)' }}>Cancelada ante el SAT. Lo que facturaba se puede volver a facturar con «Facturar lo que falta».</div>}
    </div>
  )
}
