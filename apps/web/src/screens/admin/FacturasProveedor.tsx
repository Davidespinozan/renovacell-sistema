// HISTORIAL DE FACTURAS DE PROVEEDORES (2 dic 2026, Alberto: «que el sistema me muestre el historial de las facturas
// entrantes»). Una fila por factura: proveedor, folio, fecha, total, cuánto llegó y cuánto se ha pagado, con el archivo.
import React, { useEffect, useMemo, useState } from 'react'
import { FileText } from 'lucide-react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { subirArchivoCompra, leerXmlCfdi, leerPdfFactura } from '../../data/ops/compraFactura'
import { pedirTexto, avisar } from '../../app/dialogos'
import { fmtDate, money } from '../../lib/format'
import { enMoneda, type Moneda } from '../../data/ops/pagosProveedor'

export interface FacturaProveedor {
  id: string; proveedor: string | null; rfc: string | null; folio: string | null; uuid: string | null; fecha: string | null
  /** 18 dic 2026 · Claudia: moneda de la factura y su valor en pesos (lo pagado, o el costo registrado). */
  moneda?: Moneda; total_mxn?: number | null
  subtotal: number | null; total: number | null; origen: string | null; archivo: string | null; notas: string | null
  /** 8 dic 2026 · Claudia (proveedor internacional): aduana, pedimento y lo que haga falta, además de la factura. */
  documentos?: Array<{ path: string; nombre: string; at?: string }>
  creada: string; registro: string | null
  productos: Array<{ producto: string; pedido: number; llego: number; estado: string }>
  recepcion: 'recibida' | 'parcial' | 'por_recibir' | 'sin_renglones'; pagado: number
}
type Cargar = () => Promise<{ data: FacturaProveedor[] | null; error: string | null }>
const cargarPorDefecto: Cargar = async () => {
  if (!hasSupabase) return { data: [], error: null }
  const { data, error } = await supabase.rpc('compras_historial' as never)
  return { data: (data ?? []) as unknown as FacturaProveedor[], error: error ? 'No se pudieron cargar las facturas.' : null }
}
const abrirPorDefecto = async (path: string): Promise<string | null> => {
  const { data } = await supabase.storage.from('compras').createSignedUrl(path, 600)
  return data?.signedUrl ?? null
}
/** Sube un documento más a una compra y lo anota (Dirección / Facturación). */
export type AgregarDoc = (compraId: string, file: File, nombre: string) => Promise<{ ok: true; documentos: Array<{ path: string; nombre: string }> } | { ok: false; error: string }>
const agregarPorDefecto: AgregarDoc = async (compraId, file, nombre) => {
  const up = await subirArchivoCompra(file)
  if (!up.ok) return up
  const { data, error } = await supabase.rpc('compra_agregar_documento' as never, { p_compra: compraId, p_path: up.path, p_nombre: nombre } as never)
  if (error) return { ok: false, error: /NO_AUTORIZADO/.test(error.message ?? '') ? 'Solo Dirección o Facturación agregan documentos.' : 'No se pudo guardar el documento.' }
  return { ok: true, documentos: (data ?? []) as unknown as Array<{ path: string; nombre: string }> }
}
/** SUBIR LA FACTURA DESPUÉS (14 dic 2026, Claudia): la compra se registró sin factura y ahora llegó el XML o PDF. */
export type AdjuntarFactura = (compraId: string, file: File) => Promise<{ ok: true; mensaje: string } | { ok: false; error: string }>
const adjuntarPorDefecto: AdjuntarFactura = async (compraId, file) => {
  const esXml = /\.xml$/i.test(file.name) || /xml/.test(file.type)
  const esPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
  if (!esXml && !esPdf) return { ok: false, error: 'Sube el XML o el PDF de la factura.' }
  let leida: { folio: string | null; uuid: string | null; fecha: string | null; subtotal: number | null; total: number | null; rfc: string | null } | null = null
  if (esXml) { leida = leerXmlCfdi(await file.text()); if (!leida) return { ok: false, error: 'Ese XML no parece una factura (CFDI).' } }
  const up = await subirArchivoCompra(file)
  if (!up.ok) return up
  if (esPdf) { const r = await leerPdfFactura(up.path); leida = r.ok ? r.factura : { folio: null, uuid: null, fecha: null, subtotal: null, total: null, rfc: null } }
  const { data, error } = await supabase.rpc('compra_adjuntar_factura' as never, { p_compra: compraId, p_path: up.path, p_origen: esXml ? 'xml' : 'pdf', p_factura: leida } as never)
  if (error) { const m = error.message ?? ''; const i = m.indexOf(':'); return { ok: false, error: /^[A-Z_]+:/.test(m) && i > 0 ? m.slice(i + 1).trim() : 'No se pudo guardar la factura.' } }
  const d = (data ?? {}) as { folio?: string | null; diferencia?: number | null; subtotal?: number | null; registrado?: number | null }
  const dif = Number(d.diferencia ?? 0)
  return { ok: true, mensaje: `Factura ${d.folio ?? ''} guardada en la compra.` + (d.subtotal != null && Math.abs(dif) > 1 ? ` Ojo: el subtotal de la factura (${money(Number(d.subtotal))}) no cuadra con lo que se registró (${money(Number(d.registrado ?? 0))}); revisa los costos.` : d.subtotal == null ? ' No se pudieron leer los importes del PDF; revísalo.' : ' Los importes cuadran con lo registrado.') }
}
const RECEPCION: Record<FacturaProveedor['recepcion'], { t: string; c: string }> = {
  recibida: { t: 'Llegó completa', c: 'p-ok' }, parcial: { t: 'Llegó una parte', c: 'p-warn' },
  por_recibir: { t: 'Por recibir', c: 'p-neu' }, sin_renglones: { t: 'Sin productos', c: 'p-neu' },
}
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function pagoDe(f: Pick<FacturaProveedor, 'total' | 'pagado' | 'total_mxn'>): { t: string; c: string } {
  const total = Number(f.total_mxn ?? f.total ?? 0), pagado = Number(f.pagado ?? 0)
  if (total > 0 && pagado + 0.009 >= total) return { t: 'Pagada', c: 'p-ok' }
  if (pagado > 0) return { t: `Pagado ${money(pagado)}`, c: 'p-warn' }
  return { t: 'Por pagar', c: 'p-dang' }
}

export function FacturasProveedor({ cargar = cargarPorDefecto, abrir = abrirPorDefecto, agregar = agregarPorDefecto, adjuntar = adjuntarPorDefecto }: { cargar?: Cargar; abrir?: (path: string) => Promise<string | null>; agregar?: AgregarDoc; adjuntar?: AdjuntarFactura }) {
  const [lista, setLista] = useState<FacturaProveedor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [abierta, setAbierta] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void cargar().then((r) => { if (!vivo) return; setLista(r.data ?? []); setError(r.error) })
    return () => { vivo = false }
  }, [cargar])
  const visibles = useMemo(() => {
    const q = sinAcentos(busca.trim())
    const l = lista ?? []
    return q ? l.filter((f) => sinAcentos(`${f.proveedor ?? ''} ${f.rfc ?? ''} ${f.folio ?? ''} ${f.productos.map((p) => p.producto).join(' ')}`).includes(q)) : l
  }, [lista, busca])
  const [subiendo, setSubiendo] = useState<string | null>(null)
  const agregarDoc = async (f: FacturaProveedor, file: File | undefined) => {
    if (!file) return
    const nombre = await pedirTexto('¿Qué documento es? (por ejemplo: Pedimento, Aduana, Guía)', '')
    if (!nombre || !nombre.trim()) return
    setSubiendo(f.id)
    const r = await agregar(f.id, file, nombre.trim())
    setSubiendo(null)
    if (!r.ok) { void avisar(r.error); return }
    setLista((l) => (l ?? []).map((x) => (x.id === f.id ? { ...x, documentos: r.documentos } : x)))
  }
  const subirFactura = async (f: FacturaProveedor, file: File | undefined) => {
    if (!file) return
    setSubiendo(f.id)
    const r = await adjuntar(f.id, file)
    setSubiendo(null)
    void avisar(r.ok ? r.mensaje : r.error)
    if (r.ok) { const n = await cargar(); setLista(n.data ?? []) }
  }
  const ver = async (path: string) => {
    const url = await abrir(path)
    if (url) window.open(url, '_blank', 'noopener')
    else setError('No se pudo abrir el archivo de la factura.')
  }
  return (
    <div className="card" style={{ padding: 0 }} data-testid="facturas-proveedor">
      <div style={{ padding: '16px 16px 8px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div className="eyebrow" style={{ margin: 0 }}><FileText size={13} /> Facturas de proveedores · {lista?.length ?? 0}</div>
        <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar proveedor, folio o producto…" aria-label="Buscar factura"
          data-testid="facturas-proveedor-buscar"
          style={{ marginLeft: 'auto', minWidth: 0, flex: '0 1 280px', padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13 }} />
      </div>
      <div style={{ padding: '0 16px 10px', fontSize: 12.5, color: 'var(--ink-3)' }}>
        Cada factura que entró de un proveedor, de la más nueva a la más vieja: qué llegó a Almacén y cuánto se le ha pagado. Toca una para ver sus productos y sus documentos (ahí agregas pedimento, aduana, etc.).
      </div>
      {error && <div className="pce-error" role="alert" style={{ margin: '0 16px 10px' }}>{error}</div>}
      {lista === null && !error && <div style={{ padding: '0 16px 16px', color: 'var(--ink-3)' }}>Cargando…</div>}
      {lista !== null && visibles.length === 0 && <div style={{ padding: '0 16px 16px', color: 'var(--ink-3)' }} data-testid="facturas-proveedor-vacio">{busca ? 'Ninguna factura coincide con la búsqueda.' : 'Todavía no hay facturas de proveedores.'}</div>}
      <div className="tbl-scroll">
        <table className="tbl-cards">
          {visibles.length > 0 && <thead><tr><th>Fecha</th><th>Proveedor</th><th>Folio</th><th>Total</th><th>Llegada</th><th>Pago</th><th></th></tr></thead>}
          <tbody>
            {visibles.map((f) => {
              const rec = RECEPCION[f.recepcion] ?? RECEPCION.sin_renglones
              const pago = pagoDe(f)
              const abierto = abierta === f.id
              return (
                <React.Fragment key={f.id}>
                  <tr className="clickrow" tabIndex={0} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() } }} onClick={() => setAbierta(abierto ? null : f.id)} aria-expanded={abierto} data-testid="factura-proveedor-fila">
                    <td data-label="Fecha">{f.fecha ? fmtDate(f.fecha) : fmtDate(f.creada)}</td>
                    <td data-label="Proveedor" data-rol="titulo"><b>{f.proveedor ?? 'Proveedor'}</b>{f.rfc && <small style={{ display: 'block', color: 'var(--ink-3)' }}>{f.rfc}</small>}</td>
                    <td data-label="Folio" className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{f.folio ?? (f.uuid || f.archivo ? '—' : <span className="pill p-warn" style={{ fontSize: 10.5 }} data-testid="factura-proveedor-sin">Sin factura</span>)}</td>
                    <td data-label="Total" data-rol="valor" className="mono">{f.total == null ? '—' : f.moneda && f.moneda !== 'MXN' ? <>{enMoneda(Number(f.total), f.moneda)}<small style={{ display: 'block', color: 'var(--ink-3)' }}>{money(Number(f.total_mxn ?? 0))} en pesos</small></> : money(Number(f.total))}</td>
                    <td data-label="Llegada"><span className={`pill ${rec.c}`} style={{ fontSize: 10.5 }}>{rec.t}</span></td>
                    <td data-label="Pago"><span className={`pill ${pago.c}`} style={{ fontSize: 10.5 }}>{pago.t}</span></td>
                    <td data-label="">
                      {f.archivo && <button type="button" className="btn ghost sm" onClick={(e) => { e.stopPropagation(); void ver(f.archivo as string) }} data-testid="factura-proveedor-ver"><FileText size={13} /> Ver factura</button>}
                      {(f.documentos?.length ?? 0) > 0 && <small style={{ display: 'block', color: 'var(--ink-3)', marginTop: 2 }}>+{f.documentos!.length} {f.documentos!.length === 1 ? 'documento' : 'documentos'}</small>}
                    </td>
                  </tr>
                  {abierto && (
                    <tr data-testid="factura-proveedor-detalle">
                      <td colSpan={7} style={{ background: 'var(--cp-surface-2, transparent)' }}>
                        <div style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                          {f.productos.map((p, i) => (
                            <div key={i} style={{ display: 'flex', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                              <span>{p.producto}</span>
                              <span className="mono" style={{ color: p.llego >= p.pedido ? 'var(--green-deep)' : 'var(--ink-3)' }}>llegaron {p.llego} de {p.pedido}</span>
                            </div>
                          ))}
                          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>
                            {f.subtotal != null && <>Subtotal {enMoneda(Number(f.subtotal), f.moneda)} · </>}Total {enMoneda(Number(f.total ?? 0), f.moneda)}{f.registro ? ` · registró ${f.registro}` : ''}{f.uuid ? ` · folio fiscal ${f.uuid}` : ''}
                          </div>
                          {f.notas && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{f.notas}</div>}
                          {!f.uuid && !f.archivo && (
                            <div className="sysnote" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }} data-testid="factura-proveedor-falta">
                              <span style={{ flex: 1, minWidth: 200 }}>Esta compra se registró sin factura. Cuando te llegue, súbela aquí: se guardan el folio y los importes, y te avisa si no cuadran con lo registrado. Los productos no cambian.</span>
                              <label className="btn sm" style={{ cursor: 'pointer' }} data-testid="factura-proveedor-subir">
                                {subiendo === f.id ? 'Subiendo…' : 'Subir la factura (XML o PDF)'}
                                <input type="file" accept=".pdf,.xml,application/pdf,text/xml" hidden disabled={subiendo === f.id}
                                  onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void subirFactura(f, file) }} />
                              </label>
                            </div>
                          )}
                          {/* DOCUMENTOS (8 dic 2026, Claudia): factura + aduana, pedimento… los que hagan falta */}
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }} data-testid="factura-proveedor-docs">
                            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Documentos:</span>
                            {f.archivo && <button type="button" className="btn ghost sm" onClick={() => void ver(f.archivo as string)}><FileText size={13} /> Factura</button>}
                            {(f.documentos ?? []).map((d, i) => (
                              <button key={i} type="button" className="btn ghost sm" onClick={() => void ver(d.path)} data-testid="factura-proveedor-doc"><FileText size={13} /> {d.nombre}</button>
                            ))}
                            <label className="btn sm" style={{ cursor: 'pointer' }} data-testid="factura-proveedor-agregar">
                              {subiendo === f.id ? 'Subiendo…' : '+ Agregar documento'}
                              <input type="file" accept=".pdf,.xml,image/png,image/jpeg" hidden disabled={subiendo === f.id}
                                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void agregarDoc(f, file) }} />
                            </label>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
