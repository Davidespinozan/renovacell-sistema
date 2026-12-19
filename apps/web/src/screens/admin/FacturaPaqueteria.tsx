// FACTURAS DE PAQUETERÍA (16 dic 2026, Claudia: «que yo pueda subir las facturas de las paqueterías y registrar ese pago»).
// Se elige el archivo, el sistema llena folio, fecha, total e IVA, y se dice si ya se pagó y con qué.
import React, { useEffect, useRef, useState } from 'react'
import { FileText, Upload, X } from 'lucide-react'
import { Hoja } from '../../app/Hoja'
import { money2, fmtDate } from '../../lib/format'
import { hoyNegocio } from '../../data/periodo'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import { subirArchivoCompra, leerPdfFactura } from '../../data/ops/compraFactura'
import { PAQUETERIAS_GASTO, paqueteriaDe, leerXmlGasto, registrarFacturaGasto, pagarGasto, abrirArchivoGasto, type ArchivoGasto } from '../../data/ops/gastosPorSeparado'
import type { Gasto } from '../../data/store/gastosStore'

const soloNumero = (s: string) => s.replace(/[^\d.]/g, '')
type Forma = 'transferencia' | 'tarjeta' | 'efectivo'

/** Con qué, de qué cuenta y cuándo se pagó. Lo comparten el alta y «Registrar pago». */
function DatosPago({ forma, setForma, cuenta, setCuenta, fecha, setFecha }: { forma: Forma; setForma: (f: Forma) => void; cuenta: string; setCuenta: (c: string) => void; fecha: string; setFecha: (f: string) => void }) {
  const { data: bancos, tarjetas } = useBankAccounts()
  const opciones = (forma === 'tarjeta' ? [...tarjetas, ...bancos] : bancos).filter((c) => c.active)
  return (
    <>
      <div className="ce-2">
        <label>¿Con qué se pagó?<select value={forma} onChange={(e) => { setForma(e.target.value as Forma); setCuenta('') }} data-testid="fp-forma"><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="efectivo">Efectivo (caja)</option></select></label>
        <label>Fecha de pago<input type="date" value={fecha} max={hoyNegocio()} onChange={(e) => setFecha(e.target.value)} /></label>
      </div>
      {forma !== 'efectivo' && <label>{forma === 'tarjeta' ? '¿Con cuál tarjeta o cuenta?' : '¿De qué cuenta salió?'}<select value={cuenta} onChange={(e) => setCuenta(e.target.value)} data-testid="fp-cuenta"><option value="">Elige una</option>{opciones.map((c) => <option key={c.id} value={c.id}>{c.bank_name}{(c.clabe ?? c.account_number) ? ` ·${(c.clabe ?? c.account_number ?? '').slice(-4)}` : ''}</option>)}</select></label>}
    </>
  )
}

function Archivos({ lista, quitar }: { lista: ArchivoGasto[]; quitar: (path: string) => void }) {
  if (!lista.length) return null
  return <ul className="fp-archivos">{lista.map((a) => <li key={a.path}><FileText size={15} aria-hidden /><span>{a.nombre}</span><button type="button" onClick={() => quitar(a.path)} aria-label={`Quitar ${a.nombre}`}><X size={14} /></button></li>)}</ul>
}

function BotonArchivo({ texto, accept, ocupado, onArchivo, testid }: { texto: string; accept: string; ocupado: boolean; onArchivo: (f: File[]) => void; testid: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return <>
    <button type="button" className="btn ghost" disabled={ocupado} onClick={() => ref.current?.click()}><Upload size={15} aria-hidden style={{ verticalAlign: '-2px', marginRight: 6 }} />{ocupado ? 'Leyendo el archivo…' : texto}</button>
    <input ref={ref} type="file" multiple accept={accept} hidden data-testid={testid} onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) onArchivo(f) }} />
  </>
}

export function FacturaPaqueteria({ onCerrar, onListo }: { onCerrar: () => void; onListo: (texto: string) => void }) {
  const [id] = useState(() => crypto.randomUUID())   // repetir el guardado no duplica el gasto
  const [quien, setQuien] = useState('')
  const [otra, setOtra] = useState('')
  const [folio, setFolio] = useState('')
  const [fecha, setFecha] = useState(hoyNegocio())
  const [total, setTotal] = useState('')
  const [iva, setIva] = useState('')
  const [uuid, setUuid] = useState<string | null>(null)
  const [concepto, setConcepto] = useState('')
  const [archivos, setArchivos] = useState<ArchivoGasto[]>([])
  const [pagada, setPagada] = useState(true)
  const [forma, setForma] = useState<Forma>('transferencia')
  const [cuenta, setCuenta] = useState('')
  const [pagadoEl, setPagadoEl] = useState(hoyNegocio())
  const [leyendo, setLeyendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const deXml = useRef(false)   // lo que dice el XML es exacto: el PDF ya no lo cambia

  const poner = (f: { proveedor: string; folio: string | null; uuid: string | null; fecha: string | null; total: number | null }, ivaLeido: number | null) => {
    const p = paqueteriaDe(f.proveedor)
    if (p) setQuien(p); else if (f.proveedor) { setQuien('otra'); setOtra(f.proveedor.slice(0, 80)) }
    if (f.folio) setFolio(f.folio)
    if (f.fecha) setFecha(f.fecha)
    if (f.total) setTotal(String(f.total))
    setIva(ivaLeido != null ? String(ivaLeido) : ''); setUuid(f.uuid)
  }
  const subir = async (files: File[], esComprobante: boolean) => {
    setLeyendo(true); setError(null); setAviso(null)
    try {
      // El XML va primero: sus datos son los exactos.
      for (const file of [...files].sort((a, b) => Number(/\.xml$/i.test(b.name)) - Number(/\.xml$/i.test(a.name)))) {
        const esXml = /\.xml$/i.test(file.name); const esPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
        if (file.size > 10 * 1024 * 1024) { setError(`«${file.name}» pesa más de 10 MB.`); continue }
        let leida = null
        if (esXml && !esComprobante) {
          const r = leerXmlGasto(await file.text())
          if (!r.ok) { setError(r.error); continue }
          leida = r.leida
        }
        const up = await subirArchivoCompra(file)
        if (!up.ok) { setError(up.error); continue }
        setArchivos((a) => [...a, { path: up.path, nombre: esComprobante ? 'Comprobante de pago' : esXml ? 'Factura (XML)' : 'Factura (PDF)' }])
        if (leida) { deXml.current = true; poner(leida.factura, leida.iva); setAviso('Datos tomados del XML. Revísalos.') }
        else if (!esComprobante && esPdf && !deXml.current) {
          const r = await leerPdfFactura(up.path)
          if (r.ok) { poner(r.factura, null); setAviso('Datos leídos del PDF. Revísalos, sobre todo el total, y escribe el IVA si lo necesitas.') }
          else setAviso('El PDF quedó guardado, pero no se pudo leer. Escribe los datos a mano.')
        }
      }
    } catch { setError('No se pudo leer el archivo. Vuelve a elegirlo.') } finally { setLeyendo(false) }
  }
  const nombre = quien === 'otra' ? otra.trim() : quien
  const monto = Number(total)
  const falta = !nombre ? 'Elige de quién es la factura' : !(monto > 0) ? 'Escribe el total' : !fecha ? 'Pon la fecha de la factura' : pagada && forma !== 'efectivo' && !cuenta ? 'Elige de qué cuenta se pagó' : null
  const guardar = async () => {
    setGuardando(true); setError(null)
    const e = await registrarFacturaGasto(id, { pagado_a: nombre, concepto: concepto.trim() || undefined, monto, iva: iva === '' ? null : Number(iva), fecha, folio: folio.trim(), uuid, por_pagar: !pagada,
      pagado_con: pagada ? forma : null, cuenta_id: pagada && forma !== 'efectivo' ? cuenta : null, pagado_el: pagada ? pagadoEl : null, archivos })
    setGuardando(false)
    if (e) { setError(e); return }
    onListo(`Factura de ${nombre} por ${money2(monto)} registrada${pagada ? '.' : ', queda por pagar.'}`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Factura de paquetería" testid="factura-paqueteria"
      pie={<button type="button" className="btn btn-primary" style={{ width: '100%' }} disabled={!!falta || guardando || leyendo} onClick={() => void guardar()} data-testid="fp-guardar">{guardando ? 'Guardando…' : falta ?? (pagada ? `Guardar como pagada · ${money2(monto)}` : `Guardar por pagar · ${money2(monto)}`)}</button>}>
      <div className="ce-form">
        <div className="fp-subir"><BotonArchivo texto="Subir factura (XML y PDF)" accept=".xml,.pdf,application/pdf,text/xml" ocupado={leyendo} onArchivo={(f) => void subir(f, false)} testid="fp-archivo" /><small className="ce-ayuda">Con el XML se llenan solos el folio, la fecha, el total y el IVA.</small></div>
        <Archivos lista={archivos} quitar={(p) => setArchivos((a) => a.filter((x) => x.path !== p))} />
        {aviso && <div className="pc-msg ok" role="status">{aviso}</div>}
        <div className="fchips ce-tipos" role="group" aria-label="¿De quién es la factura?">{[...PAQUETERIAS_GASTO, 'otra'].map((x) => <button key={x} type="button" className={'fchip' + (quien === x ? ' on' : '')} aria-pressed={quien === x} onClick={() => setQuien(x)}>{x === 'otra' ? 'Otra' : x}</button>)}</div>
        {quien === 'otra' && <label>¿Cuál?<input value={otra} maxLength={80} onChange={(e) => setOtra(e.target.value)} placeholder="Nombre de la empresa" /></label>}
        <div className="ce-2"><label>Total de la factura<input inputMode="decimal" value={total} onChange={(e) => setTotal(soloNumero(e.target.value))} placeholder="0.00" data-testid="fp-total" /></label>
          <label>IVA (opcional)<input inputMode="decimal" value={iva} onChange={(e) => setIva(soloNumero(e.target.value))} placeholder="0.00" data-testid="fp-iva" /></label></div>
        <div className="ce-2"><label>Folio<input value={folio} maxLength={80} onChange={(e) => setFolio(e.target.value)} placeholder="p. ej. A-1234" data-testid="fp-folio" /></label>
          <label>Fecha de la factura<input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label></div>
        <label>Nota (opcional)<input value={concepto} maxLength={200} onChange={(e) => setConcepto(e.target.value)} placeholder="p. ej. guías de la primera quincena" /></label>
        <div className="fchips ce-tipos" role="group" aria-label="¿Ya se pagó?">{([[true, 'Ya se pagó'], [false, 'Todavía no se paga']] as const).map(([v, t]) => <button key={t} type="button" className={'fchip' + (pagada === v ? ' on' : '')} aria-pressed={pagada === v} onClick={() => setPagada(v)}>{t}</button>)}</div>
        {pagada ? <><DatosPago {...{ forma, setForma, cuenta, setCuenta }} fecha={pagadoEl} setFecha={setPagadoEl} />
          <div><BotonArchivo texto="Agregar comprobante de pago" accept=".pdf,image/jpeg,image/png" ocupado={leyendo} onArchivo={(f) => void subir(f, true)} testid="fp-comprobante" /></div></>
          : <small className="ce-ayuda">Queda en «Por pagar». Cuando la pagues, entra ahí y usa «Registrar pago».</small>}
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

export function PagarGasto({ g, onCerrar, onListo }: { g: Gasto; onCerrar: () => void; onListo: (t: string) => void }) {
  const [forma, setForma] = useState<Forma>('transferencia')
  const [cuenta, setCuenta] = useState('')
  const [fecha, setFecha] = useState(hoyNegocio())
  const [archivos, setArchivos] = useState<ArchivoGasto[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const falta = forma !== 'efectivo' && !cuenta ? 'Elige de qué cuenta se pagó' : null
  const subir = async (files: File[]) => {
    setOcupado(true); setError(null)
    try { for (const f of files) { const up = await subirArchivoCompra(f); if (up.ok) setArchivos((a) => [...a, { path: up.path, nombre: 'Comprobante de pago' }]); else setError(up.error) } }
    catch { setError('No se pudo subir el archivo. Vuelve a elegirlo.') } finally { setOcupado(false) }
  }
  const guardar = async () => {
    setOcupado(true); setError(null)
    const e = await pagarGasto(g.id, { fecha, con: forma, cuenta: forma === 'efectivo' ? null : cuenta, archivos })
    setOcupado(false)
    if (e) { setError(e); return }
    onListo(`Pago de ${g.pagado_a ?? g.concepto} por ${money2(g.monto)} registrado.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrar pago" testid="pagar-gasto"
      pie={<button type="button" className="btn btn-primary" style={{ width: '100%' }} disabled={!!falta || ocupado} onClick={() => void guardar()} data-testid="pg-guardar">{ocupado ? 'Espera…' : falta ?? `Registrar pago · ${money2(g.monto)}`}</button>}>
      <div className="ce-form">
        <div><b>{g.pagado_a ?? g.concepto}</b><div className="ce-ayuda">{g.factura ? `Factura ${g.factura} · ` : ''}{fmtDate(g.fecha)} · {money2(g.monto)}</div></div>
        <DatosPago {...{ forma, setForma, cuenta, setCuenta, fecha, setFecha }} />
        <div><BotonArchivo texto="Agregar comprobante de pago" accept=".pdf,image/jpeg,image/png" ocupado={ocupado} onArchivo={(f) => void subir(f)} testid="pg-comprobante" /></div>
        <Archivos lista={archivos} quitar={(p) => setArchivos((a) => a.filter((x) => x.path !== p))} />
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

/** Archivos de un gasto: se abren con un enlace que dura 10 minutos. La ventana se abre antes de pedirlo (Safari). */
export function ArchivosGasto({ lista }: { lista: ArchivoGasto[] }) {
  const [error, setError] = useState(false)
  const vivo = useRef(true); useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  if (!lista.length) return null
  const abrir = async (path: string) => {
    setError(false)
    const w = window.open('', '_blank'); const url = await abrirArchivoGasto(path).catch(() => null)
    if (url && w) { w.opener = null; w.location.href = url } else { w?.close(); if (vivo.current) setError(true) }
  }
  return <div className="fp-ver">{lista.map((a) => <button key={a.path} type="button" className="lnk" onClick={() => void abrir(a.path)}>{a.nombre}</button>)}{error && <small style={{ color: 'var(--danger)' }}>No se pudo abrir.</small>}</div>
}
