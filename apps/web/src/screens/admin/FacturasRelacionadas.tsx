// FACTURAS Y NOTAS DEL PEDIDO (18 dic 2026, Claudia): «cuando se vuelve a facturar ya no se ve la cancelada», «que deje
// poner los 4 motivos y hacer la rectificativa» y «necesito hacer una nota de crédito».
import React, { useState } from 'react'
import { Ban, Download, FileText, RefreshCw, X } from 'lucide-react'
import { FiscalFields } from '../../app/FiscalFields'
import { avisar, confirmar } from '../../app/dialogos'
import { fmtDate, money2 } from '../../lib/format'
import { isFiscalProfileComplete, type FiscalProfile } from '../../data/ops/fiscal'
import { downloadCfdi } from '../../data/ops/cfdiDownload'
import { FORMAS_PAGADO } from '../../data/ops/facturaCorregir'
import { cancelCfdi, type CancelStatus, type MotivoCancel } from '../../data/ops/cfdiCancel'
import { cfdiRelacionados, estadoComprobante, folioDe, MOTIVOS_CANCELACION, type ClienteRelacionados, type ComprobantePedido, type RespuestaRelacionada } from '../../data/ops/cfdiRelacionados'

const fld: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }
const aviso = (r: RespuestaRelacionada): string => r.message || r.faltantes?.join(' ') || 'No se pudo completar.'

function Forma({ valor, onChange, etiqueta }: { valor: string; onChange: (v: string) => void; etiqueta: string }) {
  return (<><label style={lbl}>{etiqueta}</label>
    <select style={fld} value={valor} onChange={(e) => onChange(e.target.value)} aria-label={etiqueta} data-testid="rel-forma">
      <option value="">Elige…</option>{FORMAS_PAGADO.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
    </select></>)
}

export function HistorialFacturas({ orderId, lista, puedeNotas, onCambio, cliente = cfdiRelacionados }: { orderId: string; lista: ComprobantePedido[]; puedeNotas: boolean; onCambio: () => void; cliente?: ClienteRelacionados }) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const hacer = async (id: string, f: () => Promise<RespuestaRelacionada>) => { if (ocupado) return; setOcupado(id); try { const r = await f(); void avisar(aviso(r)); onCambio() } finally { setOcupado(null) } }
  const bajar = async (c: ComprobantePedido, f: 'pdf' | 'xml') => { if (ocupado) return; setOcupado(c.id); try { if (!(await downloadCfdi(orderId, f, c.id))) void avisar('No se pudo descargar. Intenta de nuevo.') } finally { setOcupado(null) } }
  const cancelarNota = async (c: ComprobantePedido) => {
    if (!(await confirmar(`¿Cancelar ante el SAT la nota de crédito ${folioDe(c)} por ${money2(c.total ?? 0)}? La factura queda igual.`))) return
    await hacer(c.id, () => cliente.cancelarNota(c.id, '02'))
  }
  return (
    <section className="vd2-sec" data-testid="fact-historial">
      <h4>Facturas y notas de este pedido</h4>
      <div style={{ display: 'grid', gap: 10 }}>
        {lista.map((c) => {
          const e = estadoComprobante(c); const rel = c.relacionada ? lista.find((x) => x.uuid === c.relacionada) : null
          return (
            <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="fact-historial-fila">
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b className="mono">{folioDe(c)}</b><span className={'pill ' + e.pill}>{e.estado}</span></div>
                <div className="ms" style={{ overflowWrap: 'anywhere', fontSize: 12.5 }}>{e.que} · {money2(c.total ?? 0)} · {fmtDate(c.fecha)}{c.razon_social ? ` · ${c.razon_social}` : ''}</div>
                {(c.concepto || rel) && <div className="ms" style={{ overflowWrap: 'anywhere', fontSize: 12.5 }}>{c.concepto}{c.concepto && rel ? ' · ' : ''}{rel ? `${c.tipo === 'nota_credito' ? 'De la factura' : 'Sustituye a'} ${folioDe(rel)}` : ''}</div>}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {c.descargable && <button type="button" className="btn ghost sm" disabled={ocupado !== null} onClick={() => void bajar(c, 'pdf')}><Download size={14} /> PDF</button>}
                {c.descargable && <button type="button" className="btn ghost sm" disabled={ocupado !== null} onClick={() => void bajar(c, 'xml')}><Download size={14} /> XML</button>}
                {(c.status === 'incierto' || c.status === 'en_proceso') && c.tipo !== 'factura' && <button type="button" className="btn sm" disabled={ocupado !== null} onClick={() => void hacer(c.id, () => cliente.conciliar(c.id))} data-testid="rel-conciliar"><RefreshCw size={14} /> Conciliar</button>}
                {puedeNotas && c.tipo === 'nota_credito' && c.status === 'timbrado' && <button type="button" className="btn ghost sm" disabled={ocupado !== null} onClick={() => void cancelarNota(c)}><Ban size={14} /> Cancelar nota</button>}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Cancelar con los CUATRO motivos del SAT. Con 01 se captura y se timbra primero la factura que reemplaza a esta. */
export function CancelarFactura({ orderId, docId, receptor, formaInicial, nuevaYaTimbrada, onCerrar, onCambio, onEstado, cliente = cfdiRelacionados, cancelar = cancelCfdi }: {
  orderId: string; docId: string | null; receptor: FiscalProfile; formaInicial: string; nuevaYaTimbrada: ComprobantePedido | null
  onCerrar: () => void; onCambio: () => void; onEstado: (s: CancelStatus) => void; cliente?: ClienteRelacionados; cancelar?: (orderId: string, motive: MotivoCancel) => Promise<CancelStatus | null>
}) {
  const [motivo, setMotivo] = useState<MotivoCancel>(nuevaYaTimbrada ? '01' : '02')
  const [fiscal, setFiscal] = useState<FiscalProfile>(receptor)
  const [forma, setForma] = useState(formaInicial)
  const [nueva, setNueva] = useState<string | null>(nuevaYaTimbrada ? folioDe(nuevaYaTimbrada) : null)
  const [paso, setPaso] = useState<'timbrando' | 'cancelando' | null>(null)
  const [verErr, setVerErr] = useState(false)
  const [err, setErr] = useState('')
  const captura = motivo === '01' && !nueva
  const enviar = async () => {
    if (paso) return
    setErr('')
    try {
      let folio = nueva
      if (captura) {
        if (!docId) { setErr('No se encontró la factura. Cierra el pedido y vuelve a abrirlo.'); return }
        if (!isFiscalProfileComplete(fiscal)) { setVerErr(true); setErr('Revisa los datos fiscales.'); return }
        if (!forma) { setErr('Elige la forma de pago de la factura nueva.'); return }
        setPaso('timbrando')
        const r = await cliente.sustituir(docId, fiscal, forma)
        if (r.status !== 'timbrado') { setErr(aviso(r)); if (r.status === 'incierto') onCambio(); return }
        folio = folioDe({ serie: r.serie ?? null, folio: r.folio ?? null }); setNueva(folio); onCambio()
      }
      setPaso('cancelando')
      const s = await cancelar(orderId, motivo)
      if (!s) { setErr(folio ? `La factura nueva ${folio} ya está timbrada, pero no se pudo cancelar la anterior. Vuelve a intentar: ya no se timbra otra.` : 'No se pudo cancelar. Intenta de nuevo en unos minutos.'); return }
      onEstado(s); onCambio()
      void avisar(s === 'cancelada' ? (folio ? `Listo. La factura nueva es ${folio} y la anterior quedó cancelada.` : 'La factura quedó cancelada ante el SAT.')
        : s === 'pendiente' ? `La cancelación quedó solicitada: el cliente tiene que aceptarla en el portal del SAT.${folio ? ` Mientras tanto, la nueva ${folio} ya está timbrada.` : ''}`
        : 'El SAT no la canceló: la factura sigue vigente.')
      onCerrar()
    } finally { setPaso(null) }
  }
  const cerrar = () => { if (!paso) onCerrar() }
  return (
    <div className="overlay" onClick={cerrar} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }} data-testid="cancelar-factura">
        <div className="mhead"><h3>Cancelar factura</h3><button className="mclose" type="button" aria-label="Cerrar" onClick={cerrar}><X size={16} /></button></div>
        <div className="mbody">
          <p className="ms" style={{ marginBottom: 8 }}>Elige el motivo de cancelación del SAT:</p>
          <div style={{ display: 'grid', gap: 10 }}>
            {MOTIVOS_CANCELACION.map((m) => (
              <label key={m.v} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="radio" name="motivoCancel" checked={motivo === m.v} disabled={!!paso || (!!nueva && m.v !== '01')} onChange={() => { setMotivo(m.v); setErr('') }} data-testid={`motivo-${m.v}`} style={{ marginTop: 3, width: 16, height: 16, flex: '0 0 16px' }} />
                <span><b>{m.v} · {m.t}</b><span className="ms" style={{ display: 'block', fontSize: 12.5 }}>{m.ayuda}</span></span>
              </label>
            ))}
          </div>
          {captura && (
            <div style={{ marginTop: 14 }} data-testid="sustituir-datos">
              <div className="sysnote" style={{ display: 'block' }}><b>Datos de la factura nueva</b><div>Corrige lo que estaba mal. Lleva los mismos productos y el mismo total del pedido, y queda ligada a la anterior.</div></div>
              <div style={{ marginTop: 10 }}><FiscalFields value={fiscal} onChange={setFiscal} showErrors={verErr} /></div>
              <Forma valor={forma} onChange={setForma} etiqueta="Forma de pago de la factura nueva" />
            </div>
          )}
          {nueva && <div className="sysnote" style={{ marginTop: 14 }} data-testid="sustituir-lista"><span>La factura nueva <b>{nueva}</b> ya está timbrada. Solo falta cancelar la anterior.</span></div>}
          <div className="sysnote" style={{ marginTop: 14 }}><span>Cancelar la factura no cambia el pedido, el pago ni el inventario.</span></div>
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="cancelar-error"><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 16 }}>
            <button className="btn ghost" type="button" disabled={!!paso} onClick={cerrar}>No cancelar</button>
            <button className="btn" type="button" disabled={!!paso} onClick={() => void enviar()} data-testid="cancelar-confirmar"><Ban size={15} /> {paso === 'timbrando' ? 'Timbrando la nueva…' : paso === 'cancelando' ? 'Cancelando…' : captura ? 'Timbrar la nueva y cancelar esta' : nueva ? 'Cancelar la anterior' : 'Confirmar cancelación'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function NotaCredito({ docId, folio, totalFactura, yaEnNotas, formaInicial, onCerrar, onCambio, cliente = cfdiRelacionados }: {
  docId: string; folio: string; totalFactura: number; yaEnNotas: number; formaInicial: string; onCerrar: () => void; onCambio: () => void; cliente?: ClienteRelacionados
}) {
  const tope = Math.round((totalFactura - yaEnNotas) * 100) / 100
  const [monto, setMonto] = useState('')
  const [concepto, setConcepto] = useState('')
  const [forma, setForma] = useState(formaInicial)
  const [resumen, setResumen] = useState<RespuestaRelacionada['resumen']>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const n = Math.round((Number(monto) || 0) * 100) / 100
  const falta = !(n > 0) ? 'Escribe el importe de la nota.' : n > tope ? `No puede pasar de ${money2(tope)}.` : concepto.trim().length < 5 ? 'Escribe por qué se hace.' : !forma ? 'Elige la forma de pago.' : null
  const cambia = (f: () => void) => { f(); setResumen(null); setErr('') }
  const seguir = async () => {
    if (busy) return
    if (falta) { setErr(falta); return }
    setBusy(true); setErr('')
    try {
      if (!resumen) {
        const r = await cliente.notaPreparar(docId, n, concepto.trim(), forma)
        if (!r.resumen) { setErr(aviso(r)); return }
        setResumen(r.resumen); return
      }
      const r = await cliente.nota(docId, n, concepto.trim(), forma)
      if (r.status === 'timbrado') { onCambio(); void avisar(`${aviso(r)}${r.correo_enviado ? ' Se mandó al correo del cliente.' : ''}`); onCerrar(); return }
      if (r.status === 'incierto') { onCambio(); void avisar(aviso(r)); onCerrar(); return }
      setErr(aviso(r))
    } finally { setBusy(false) }
  }
  return (
    <div className="overlay" onClick={() => { if (!busy) onCerrar() }} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }} data-testid="nota-credito">
        <div className="mhead"><div><h3>Nota de crédito</h3><div className="ms">De la factura {folio} · {money2(totalFactura)}{yaEnNotas > 0 ? ` · ya tiene ${money2(yaEnNotas)} en notas` : ''}</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" disabled={busy} onClick={onCerrar}><X size={16} /></button></div>
        <div className="mbody">
          <div className="sysnote"><span>Baja lo facturado sin cancelar la factura: un descuento que faltó, un cobro de más. No mueve el pago ni el total del pedido.</span></div>
          <label style={lbl}>Importe con IVA</label>
          <input style={fld} inputMode="decimal" value={monto} placeholder="0.00" onChange={(e) => cambia(() => setMonto(e.target.value.replace(/[^0-9.]/g, '')))} aria-label="Importe de la nota" data-testid="nota-monto" />
          <label style={lbl}>Por qué se hace</label>
          <input style={fld} value={concepto} maxLength={300} placeholder="Ej. Descuento que faltó aplicar en la factura" onChange={(e) => cambia(() => setConcepto(e.target.value))} aria-label="Por qué se hace la nota" data-testid="nota-concepto" />
          <div className="ms" style={{ marginTop: 4, fontSize: 12.5 }}>Este texto sale en la nota que recibe el cliente.</div>
          <Forma valor={forma} onChange={(v) => cambia(() => setForma(v))} etiqueta="Cómo se le regresa o se le descuenta" />
          {resumen && <div className="sysnote" style={{ display: 'block', marginTop: 14 }} data-testid="nota-resumen">Subtotal <b className="mono">{money2(resumen.subtotal)}</b> · IVA <b className="mono">{money2(resumen.iva)}</b> · Total <b className="mono">{money2(resumen.total)}</b><div className="ms">Si está bien, timbra. La factura {folio} queda en {money2(Math.round((tope - resumen.total) * 100) / 100)}.</div></div>}
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="nota-error"><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
            <button className="btn ghost" type="button" disabled={busy} onClick={onCerrar}>Cerrar</button>
            <button className="btn" type="button" disabled={busy} onClick={() => void seguir()} data-testid="nota-seguir"><FileText size={15} /> {busy ? 'Un momento…' : resumen ? 'Timbrar nota de crédito' : 'Revisar importes'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
