// FACTURAS DE COMISIÓN (30 nov 2026). Los vendedores le facturan su comisión a Renovacell (servicio). Aquí:
//  · SubirFacturaComision — ventana para subir el XML (se lee solo: importes y retenciones) y/o el PDF.
//  · FacturasComisionDireccion — en Metas y comisiones: por vendedor, la comisión calculada vs su factura; pagar o rechazar.
//  · MiFacturaComision — en «Mis comisiones» del vendedor (15 dic 2026; antes en su Inicio): su factura del mes pasado y de este mes.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { X, Upload, Check, FileText } from 'lucide-react'
import { money2 } from '../lib/format'
import { pedirTexto } from './dialogos'
import { useBankAccounts } from '../data/hooks/useBankAccounts'
import { hoyNegocio, mesNegocio, primerDiaMes, sumarMeses } from '../data/periodo'
import {
  abrirArchivoComision, avisosFactura, leerXmlComision, listarFacturasComision, nombreMes, pagarFacturaComision, rechazarFacturaComision,
  subirArchivoComision, subirFacturaComision, type DatosFacturaComision, type FacturaComision,
} from '../data/ops/facturaComision'

export function useFacturasComision() {
  const [lista, setLista] = useState<FacturaComision[] | null>(null)
  const recargar = useCallback(async () => { setLista(await listarFacturasComision()) }, [])
  useEffect(() => { void recargar() }, [recargar])
  return { lista, recargar }
}

/** La vigente (por revisar o pagada) del vendedor en ese mes; si no hay, la última rechazada (para ver el motivo). */
export function facturaDelMes(lista: FacturaComision[], vendedorId: string, mes: string): FacturaComision | null {
  const del = lista.filter((f) => f.vendedor_id === vendedorId && f.mes.slice(0, 7) === mes.slice(0, 7))
  return del.find((f) => f.estado !== 'rechazada') ?? del[0] ?? null
}

const ESTADO: Record<FacturaComision['estado'], { t: string; c: string }> = {
  recibida: { t: 'Por revisar', c: 'var(--warn, #b45309)' },
  pagada: { t: 'Pagada', c: 'var(--green-deep)' },
  rechazada: { t: 'Rechazada', c: 'var(--danger)' },
}

function Archivos({ f }: { f: FacturaComision }) {
  const abrir = async (p: string) => { const r = await abrirArchivoComision(p); if (r.ok) window.open(r.data, '_blank', 'noopener') }
  return <>
    {f.xml_path && <button type="button" className="rc-link" onClick={() => void abrir(f.xml_path!)}>XML</button>}
    {f.pdf_path && <> {f.xml_path ? '· ' : ''}<button type="button" className="rc-link" onClick={() => void abrir(f.pdf_path!)}>PDF</button></>}
  </>
}

function Desglose({ d }: { d: Pick<DatosFacturaComision, 'subtotal' | 'iva' | 'ret_isr' | 'ret_iva' | 'total'> }) {
  return (
    <div style={{ fontSize: 12.5, display: 'grid', gridTemplateColumns: 'auto auto', gap: '2px 14px', justifyContent: 'start' }} className="mono">
      <span>Comisión (subtotal)</span><b>{money2(d.subtotal)}</b>
      {d.iva > 0 && <><span>+ IVA</span><span>{money2(d.iva)}</span></>}
      {d.ret_isr > 0 && <><span>− Retención ISR</span><span>{money2(d.ret_isr)}</span></>}
      {d.ret_iva > 0 && <><span>− Retención IVA</span><span>{money2(d.ret_iva)}</span></>}
      <span>Se le paga</span><b>{money2(d.total)}</b>
    </div>
  )
}

export function SubirFacturaComision({ vendedorId, nombre, mes, comision, onListo, onClose }: {
  vendedorId: string; nombre: string; mes: string; comision: number | null; onListo: () => void; onClose: () => void
}) {
  const [xml, setXml] = useState<File | null>(null)
  const [pdf, setPdf] = useState<File | null>(null)
  const [datos, setDatos] = useState<DatosFacturaComision | null>(null)
  const [manual, setManual] = useState({ subtotal: '', total: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const elegirXml = async (f: File | undefined) => {
    setError(null); setXml(f ?? null); setDatos(null)
    if (!f) return
    const d = leerXmlComision(await f.text())
    if (!d) { setError('Ese archivo no parece un XML de factura (CFDI).'); setXml(null); return }
    setDatos(d)
  }
  const avisos = datos ? avisosFactura(datos, comision) : []
  const nSub = Number(manual.subtotal), nTot = Number(manual.total)
  const listo = !!datos || (!!pdf && nSub > 0 && nTot > 0)

  const guardar = async () => {
    if (!listo || busy) return
    setBusy(true); setError(null)
    let xml_path: string | null = null, pdf_path: string | null = null
    if (xml) { const r = await subirArchivoComision(xml); if (!r.ok) { setError(r.error); setBusy(false); return } xml_path = r.data }
    if (pdf) { const r = await subirArchivoComision(pdf); if (!r.ok) { setError(r.error); setBusy(false); return } pdf_path = r.data }
    const base = datos ?? { subtotal: nSub, iva: 0, ret_isr: 0, ret_iva: 0, total: nTot }
    const r = await subirFacturaComision(vendedorId, mes, { ...base, xml_path, pdf_path }, comision)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onListo(); onClose()
  }

  const fld: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13.5, marginTop: 4 }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="fc-subir">
        <div className="mhead">
          <div><h3>Factura de comisión</h3><div className="ms">{nombre} · {nombreMes(mes)}{comision != null ? <> · comisión calculada <b>{money2(comision)}</b></> : null}</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>La factura se hace <b>a nombre de Renovacell</b> por el servicio de la comisión. Sube el <b>XML</b> (el sistema lee los importes y las retenciones) y, si quieres, el <b>PDF</b>.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <label className="btn ghost sm" style={{ cursor: 'pointer' }}><Upload size={14} /> {xml ? xml.name : 'Elegir XML'}
              <input type="file" accept=".xml,text/xml,application/xml" style={{ display: 'none' }} onChange={(e) => void elegirXml(e.target.files?.[0])} data-testid="fc-xml" /></label>
            <label className="btn ghost sm" style={{ cursor: 'pointer' }}><FileText size={14} /> {pdf ? pdf.name : 'Elegir PDF'}
              <input type="file" accept=".pdf,application/pdf" style={{ display: 'none' }} onChange={(e) => setPdf(e.target.files?.[0] ?? null)} data-testid="fc-pdf" /></label>
          </div>
          {datos && (
            <div style={{ marginTop: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }} data-testid="fc-leida">
              <div style={{ fontSize: 12.5, marginBottom: 6 }}>De <b>{datos.nombre_emisor ?? datos.rfc_emisor ?? '—'}</b> ({datos.rfc_emisor ?? 'sin RFC'}) para <b>{datos.nombre_receptor ?? '—'}</b> ({datos.rfc_receptor ?? '—'}){datos.folio ? ` · folio ${datos.folio}` : ''}</div>
              <Desglose d={datos} />
              {avisos.length > 0 && <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--warn, #b45309)' }} data-testid="fc-avisos">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
            </div>
          )}
          {!datos && pdf && (
            <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ fontSize: 12 }}>Comisión (subtotal)<input style={fld} type="number" min={0} value={manual.subtotal} onChange={(e) => setManual({ ...manual, subtotal: e.target.value })} data-testid="fc-subtotal" /></label>
              <label style={{ fontSize: 12 }}>Total que se le paga<input style={fld} type="number" min={0} value={manual.total} onChange={(e) => setManual({ ...manual, total: e.target.value })} data-testid="fc-total" /></label>
              <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--ink-3)' }}>Sin XML no se leen las retenciones: mejor súbelo también.</div>
            </div>
          )}
          {error && <div role="alert" className="sysnote" style={{ marginTop: 12, color: 'var(--danger)' }}>{error}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!listo || busy} style={!listo || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => void guardar()} data-testid="fc-guardar">
              <Check size={15} /> {busy ? 'Subiendo…' : 'Registrar factura'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function PagarFactura({ f, onListo, onCancelar }: { f: FacturaComision; onListo: () => void; onCancelar: () => void }) {
  const { data: todas } = useBankAccounts()
  const cuentas = useMemo(() => todas.filter((c) => c.active), [todas])
  const [fecha, setFecha] = useState(hoyNegocio())
  const [forma, setForma] = useState<'transferencia' | 'efectivo' | 'tarjeta'>('transferencia')
  const [cuenta, setCuenta] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!cuenta && cuentas.length) setCuenta((cuentas.find((c) => c.is_default) ?? cuentas[0]).id) }, [cuentas, cuenta])
  const pagar = async () => {
    setBusy(true); setError(null)
    const r = await pagarFacturaComision(f.id, fecha, forma, forma === 'efectivo' ? null : cuenta || null)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onListo()
  }
  const sel: React.CSSProperties = { padding: '7px 9px', border: '1px solid var(--line)', borderRadius: 10, fontFamily: 'inherit', fontSize: 13 }
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }} data-testid="fc-pagar-form">
      <input type="date" style={sel} value={fecha} onChange={(e) => setFecha(e.target.value)} />
      <select style={sel} value={forma} onChange={(e) => setForma(e.target.value as typeof forma)}>
        <option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option>
      </select>
      {forma !== 'efectivo' && <select style={sel} value={cuenta} onChange={(e) => setCuenta(e.target.value)} data-testid="fc-cuenta">
        {cuentas.map((c) => <option key={c.id} value={c.id}>{c.bank_name}{c.account_number ? ` ·${c.account_number.slice(-4)}` : ''}</option>)}
      </select>}
      <button className="btn sm" type="button" disabled={busy} onClick={() => void pagar()} data-testid="fc-pagar-ok"><Check size={14} /> {busy ? 'Guardando…' : `Pagar ${money2(f.total)}`}</button>
      <button className="btn ghost sm" type="button" onClick={onCancelar}>Cancelar</button>
      {error && <span role="alert" style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</span>}
    </div>
  )
}

export function FacturasComisionDireccion({ mes, filas }: { mes: string; filas: Array<{ id: string; nombre: string; comision: number }> }) {
  const { lista, recargar } = useFacturasComision()
  const [subir, setSubir] = useState<{ id: string; nombre: string; comision: number } | null>(null)
  const [pagando, setPagando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (lista === null) return null
  const rechazar = async (f: FacturaComision) => {
    const m = await pedirTexto('¿Qué tiene que corregir en su factura? (se le muestra al vendedor)')
    if (!m) return
    const r = await rechazarFacturaComision(f.id, m)
    if (!r.ok) setError(r.error); else void recargar()
  }
  return (
    <div className="card" data-testid="fc-direccion">
      <div className="eyebrow" style={{ margin: 0 }}>Facturas de comisión · {nombreMes(mes)}</div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '4px 0 10px' }}>Cada vendedor le factura su comisión a Renovacell. Revisa que el subtotal coincida con lo calculado y págala: queda como gasto «Comisiones».</div>
      {error && <div role="alert" className="sysnote" style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}
      <div style={{ display: 'grid', gap: 8 }}>
        {filas.map((v) => {
          const f = facturaDelMes(lista, v.id, mes)
          const dif = f && f.estado !== 'rechazada' ? f.subtotal - v.comision : 0
          return (
            <div key={v.id} style={{ padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12 }} data-testid={`fc-fila-${v.id}`}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <b style={{ flex: '1 1 160px', minWidth: 0 }}>{v.nombre}</b>
                <span style={{ fontSize: 12.5 }}>Calculada <b className="mono">{money2(v.comision)}</b></span>
                {f ? <span style={{ fontSize: 12.5, color: ESTADO[f.estado].c, fontWeight: 700 }}>{ESTADO[f.estado].t}{f.estado === 'pagada' && f.pagada_el ? ` el ${f.pagada_el.split('-').reverse().join('/')}` : ''}</span>
                  : <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Sin factura</span>}
              </div>
              {f && f.estado !== 'rechazada' && (
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 6, alignItems: 'flex-start' }}>
                  <Desglose d={f} />
                  <div style={{ fontSize: 12 }}>
                    {Math.abs(dif) > 1 && <div style={{ color: 'var(--warn, #b45309)' }} data-testid="fc-diferencia">Factura {dif > 0 ? 'mayor' : 'menor'} por {money2(Math.abs(dif))}</div>}
                    <div style={{ color: 'var(--ink-3)' }}>{f.rfc_emisor ?? ''}{f.folio ? ` · folio ${f.folio}` : ''} · <Archivos f={f} /></div>
                  </div>
                </div>
              )}
              {f?.estado === 'rechazada' && f.motivo_rechazo && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>Motivo: {f.motivo_rechazo}</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                {(!f || f.estado === 'rechazada') && <button className="btn ghost sm" type="button" onClick={() => setSubir(v)} data-testid={`fc-subir-${v.id}`}><Upload size={14} /> Subir su factura</button>}
                {f?.estado === 'recibida' && pagando !== f.id && <>
                  <button className="btn sm" type="button" onClick={() => setPagando(f.id)} data-testid={`fc-pagar-${v.id}`}>Pagar</button>
                  <button className="btn ghost sm" type="button" onClick={() => void rechazar(f)}>Rechazar</button>
                </>}
              </div>
              {f && pagando === f.id && <PagarFactura f={f} onCancelar={() => setPagando(null)} onListo={() => { setPagando(null); void recargar() }} />}
            </div>
          )
        })}
        {filas.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Sin vendedores con comisión este mes.</div>}
      </div>
      {subir && <SubirFacturaComision vendedorId={subir.id} nombre={subir.nombre} mes={mes} comision={subir.comision} onListo={() => void recargar()} onClose={() => setSubir(null)} />}
    </div>
  )
}

/** Inicio del vendedor: su factura del mes pasado (lo normal) o de este mes. */
export function MiFacturaComision({ vendedorId, nombre, siempre = false }: { vendedorId: string; nombre: string; siempre?: boolean }) {
  const { lista, recargar } = useFacturasComision()
  const hoy = hoyNegocio()
  const esteMes = primerDiaMes(mesNegocio(new Date()))
  const pasado = primerDiaMes(sumarMeses(mesNegocio(new Date()), -1))
  const [mes, setMes] = useState(pasado)
  const [subir, setSubir] = useState(false)
  if (lista === null) return null
  const f = facturaDelMes(lista, vendedorId, mes)
  // Inicio = trabajo de hoy: con la del mes pasado ya pagada, después del día 10 no estorba.
  const delPasado = facturaDelMes(lista, vendedorId, pasado)
  if (!siempre && mes === pasado && delPasado?.estado === 'pagada' && Number(hoy.slice(8, 10)) > 10) return null
  return (
    <div className="card" data-testid="fc-mia">
      {/* 15 dic 2026 (David): el título y el texto a la izquierda; el mes y «Subir mi factura» juntos a la derecha, en la misma fila. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          <div className="eyebrow" style={{ margin: 0 }}>Factura de tu comisión</div>
          <div style={{ fontSize: 13, marginTop: 4 }}>
            {!f && <>Aún no subes tu factura de {nombreMes(mes)}. Hazla a nombre de Renovacell por tu comisión y sube el XML.</>}
            {f && <><b style={{ color: ESTADO[f.estado].c }}>{ESTADO[f.estado].t}</b> · {money2(f.total)}{f.estado === 'pagada' && f.pagada_el ? ` · pagada el ${f.pagada_el.split('-').reverse().join('/')}` : ''}{f.estado === 'recibida' ? ' · Dirección la revisa y te paga.' : ''}</>}
            {f?.estado === 'rechazada' && f.motivo_rechazo && <div style={{ color: 'var(--danger)', marginTop: 4 }}>Corrige: {f.motivo_rechazo}</div>}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes de la factura" style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 9, fontFamily: 'inherit', fontSize: 13 }}>
            <option value={pasado}>{nombreMes(pasado)}</option><option value={esteMes}>{nombreMes(esteMes)}</option>
          </select>
          {(!f || f.estado === 'rechazada') && <button className="btn sm" type="button" onClick={() => setSubir(true)} data-testid="fc-mia-subir"><Upload size={14} /> Subir mi factura</button>}
        </div>
      </div>
      {subir && <SubirFacturaComision vendedorId={vendedorId} nombre={nombre} mes={mes} comision={null} onListo={() => void recargar()} onClose={() => setSubir(false)} />}
    </div>
  )
}
