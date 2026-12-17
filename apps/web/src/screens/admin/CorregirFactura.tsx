// CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia). Para una solicitud de factura que NO se timbró (pendiente o rechazada):
// se dice en palabras simples por qué no salió, se corrigen los datos fiscales y la forma/método de pago, y se guarda con
// su rastro. Después se timbra con el botón de siempre («Timbrar factura»). Nunca aparece para una factura timbrada, en
// proceso o por conciliar (el servidor también lo impide).
import React, { useEffect, useState } from 'react'
import { AlertTriangle, Save, X } from 'lucide-react'
import { FiscalFields } from '../../app/FiscalFields'
import { isFiscalProfileComplete, normalizeFiscalProfile, type FiscalProfile } from '../../data/ops/fiscal'
import { newOpId } from '../../data/ops/w1Command'
import { money } from '../../lib/format'
import {
  avisoFormaDistinta, corregirSolicitud, errorPago, explicarFallo, FORMAS_PAGADO, leerSolicitudParaCorregir, nombreFormaPago, nombreMetodoPago, pagoSugerido,
  sePuedeCorregir, type SolicitudParaCorregir,
} from '../../data/ops/facturaCorregir'

export interface ClienteCorregir {
  leer: typeof leerSolicitudParaCorregir
  corregir: typeof corregirSolicitud
}
const clientePorDefecto: ClienteCorregir = { leer: leerSolicitudParaCorregir, corregir: corregirSolicitud }

const CAMPO_TEXTO: Record<string, string> = { rfc: 'RFC', razon_social: 'razón social', regimen: 'régimen fiscal', cp: 'código postal', uso_cfdi: 'uso de CFDI', forma_pago: 'forma de pago', metodo_pago: 'método de pago' }
const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }
const fld: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }

export function CorregirFactura({ docId, onListo, onCerrar, cliente = clientePorDefecto }: {
  docId: string; onListo: (docId: string) => void; onCerrar: () => void; cliente?: ClienteCorregir
}) {
  const [s, setS] = useState<SolicitudParaCorregir | null | undefined>(undefined)
  const [fiscal, setFiscal] = useState<FiscalProfile>(normalizeFiscalProfile({}))
  const [forma, setForma] = useState('')
  const [motivo, setMotivo] = useState('')
  const [verErrores, setVerErrores] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [opId, setOpId] = useState(newOpId)

  useEffect(() => {
    let vivo = true
    void cliente.leer(docId).then((x) => {
      if (!vivo) return
      setS(x)
      if (x) {
        setFiscal(normalizeFiscalProfile(x.receiver ?? {}))
        setForma(pagoSugerido({ ...x, pagado: x.pedido.pagado }).forma)
      }
    })
    return () => { vivo = false }
  }, [cliente, docId])

  const cerrar = busy ? undefined : onCerrar
  const marco = (body: React.ReactNode) => (
    <div className="overlay" onClick={cerrar} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }} data-testid="corregir-factura">
        <div className="mhead">
          <div>
            <h3>Corregir datos de la factura</h3>
            {s?.pedido?.folio && <div className="ms">{s.pedido.folio}{s.en_partes && s.parte ? ` · Factura ${s.parte.n} de la división · ${money(s.parte.total)}` : ''}</div>}
          </div>
          <button className="mclose" type="button" onClick={cerrar} disabled={busy} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody">{body}</div>
      </div>
    </div>
  )

  if (s === undefined) return marco(<span className="ms">Cargando la solicitud…</span>)
  if (s === null) return marco(<div className="sysnote" data-testid="corregir-sin-datos"><span>No se pudo leer la solicitud. Cierra y vuelve a abrir el pedido.</span></div>)
  if (!sePuedeCorregir(s.status)) return marco(
    <div className="sysnote" data-testid="corregir-no-aplica"><span>Esta factura está {s.status === 'timbrado' ? 'timbrada ante el SAT' : s.status === 'cancelado' ? 'cancelada (usa «Volver a facturar»)' : 'en un estado que no se corrige aquí'}; ya no se modifica.</span></div>)
  // FACTURA EN PARTES: solo de pedidos pagados → siempre PUE con la forma real de ESA parte.
  const parte = s.en_partes ? s.parte ?? null : null
  if (s.en_partes && !s.pedido.pagado) return marco(
    <div className="sysnote" data-testid="corregir-partes-sin-pago"><span>Las facturas en partes son de pedidos pagados y este pedido ya no aparece pagado. Revisa los cobros con Facturación.</span></div>)

  const pagado = s.pedido.pagado
  const aviso = pagado ? avisoFormaDistinta(forma, s.cobros) : null
  const sug = pagoSugerido({ ...s, pagado })
  const fallo = s.status === 'fallido' ? explicarFallo(s.error_code, s.error_message) : null
  const errPago = errorPago(pagado, forma)
  const fiscalOk = isFiscalProfileComplete(fiscal)

  const guardar = async () => {
    if (busy) return
    if (!fiscalOk || errPago) { setVerErrores(true); return }
    setBusy(true); setErr('')
    const r = await cliente.corregir({ docId: s.doc_id, receiver: fiscal, forma: pagado ? forma : null, metodo: pagado ? 'PUE' : null, motivo, opId })
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setOpId(newOpId())
    onListo(r.docId)
  }

  return marco(
    <>
      {fallo ? (
        <div className="sysnote" style={{ display: 'block', background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }} data-testid="corregir-motivo-fallo">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><AlertTriangle size={15} /><b>No se timbró: {fallo.titulo}</b></div>
          <div style={{ marginTop: 4, color: 'var(--ink-2)' }}>{fallo.queHacer}</div>
          {fallo.campo && CAMPO_TEXTO[fallo.campo] && <div style={{ marginTop: 4, color: 'var(--ink-2)' }}>Revisa sobre todo: <b>{CAMPO_TEXTO[fallo.campo]}</b>.</div>}
          {fallo.detalle && <div className="ms" style={{ marginTop: 6, color: 'var(--ink-3)' }}>Lo que respondió el SAT/Facturama: «{fallo.detalle}»</div>}
        </div>
      ) : (
        <div className="sysnote" data-testid="corregir-pendiente"><span>La solicitud todavía no sale al SAT: lo que corrijas aquí es lo que se timbrará.</span></div>
      )}

      <div className="eyebrow" style={{ marginTop: 14 }}>Datos fiscales del cliente</div>
      <FiscalFields value={fiscal} onChange={setFiscal} showErrors={verErrores} />

      <div className="eyebrow" style={{ marginTop: 18 }}>Pago</div>
      {pagado ? (
        <>
          <label style={lbl} htmlFor="corregir-forma">Forma de pago</label>
          <select id="corregir-forma" style={fld} value={forma} onChange={(e) => setForma(e.target.value)} data-testid="corregir-forma">
            <option value="">Elige cómo pagó el cliente…</option>
            {FORMAS_PAGADO.map(([k, t]) => <option key={k} value={k}>{k} · {t}</option>)}
          </select>
          <div className="ms" style={{ marginTop: 4, color: 'var(--ink-3)' }} data-testid="corregir-forma-origen">{parte ? 'Es la forma con la que se registró esta parte; cámbiala si el cliente pagó esta parte de otra forma.' : sug.motivo}</div>
          {aviso && <div className="ms" style={{ marginTop: 4, color: 'var(--warn)' }} data-testid="corregir-forma-difiere">{aviso}</div>}
          {verErrores && errPago && <div className="ms" style={{ marginTop: 4, color: 'var(--danger)' }} data-testid="corregir-forma-error">{errPago}</div>}
          <label style={lbl}>Método de pago</label>
          <div style={{ ...fld, background: 'var(--surface-2, #f6f6f4)' }} data-testid="corregir-metodo">{nombreMetodoPago('PUE')}</div>
          <div className="ms" style={{ marginTop: 4, color: 'var(--ink-3)' }}>El pedido ya está pagado: la factura va de contado (PUE) con la forma real del pago, aunque la venta haya sido a crédito. La forma debe ser como pagó realmente el cliente.</div>
        </>
      ) : (
        <div className="sysnote" style={{ display: 'block', marginTop: 6 }} data-testid="corregir-sin-pagar">
          <div>Forma de pago: <b>{nombreFormaPago('99')}</b> · Método: <b>{nombreMetodoPago('PPD')}</b></div>
          <div className="ms" style={{ marginTop: 4 }}>{sug.motivo}</div>
        </div>
      )}

      <label style={lbl} htmlFor="corregir-motivo">Qué se corrigió <span style={{ opacity: .7, textTransform: 'none' }}>(opcional, queda en el historial)</span></label>
      <input id="corregir-motivo" style={fld} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="p. ej. régimen y forma de pago según su constancia" />

      {verErrores && !fiscalOk && <div className="ms" style={{ marginTop: 8, color: 'var(--danger)' }} data-testid="corregir-fiscal-error">Completa los datos fiscales marcados.</div>}
      {err && <div className="sysnote" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="corregir-error"><span>{err}</span></div>}

      <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button className="btn ghost" type="button" onClick={onCerrar} disabled={busy}>Cancelar</button>
        <button className="btn" type="button" onClick={() => void guardar()} disabled={busy} data-testid="corregir-guardar">
          <Save size={15} /> {busy ? 'Guardando…' : 'Guardar corrección'}
        </button>
      </div>
      <div className="ms" style={{ marginTop: 6, color: 'var(--ink-3)', textAlign: 'right' }}>
        {pagado ? 'Después se timbra con «Timbrar factura».' : 'Se timbra cuando el pedido quede pagado.'}
      </div>
    </>,
  )
}
