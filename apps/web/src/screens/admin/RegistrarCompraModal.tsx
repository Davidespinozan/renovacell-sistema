// COMPRA CON FACTURA (26 nov 2026, dueño): registrar lo que se le compró a un proveedor, con todos sus renglones, desde
// el XML del CFDI (exacto), desde el PDF (lo lee la IA y se revisa) o a mano. La factura NO es obligatoria. Cada renglón
// queda «por recibir» para Almacén; el producto elegido para cada renglón se recuerda para la siguiente factura.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { borrarBorrador, leerBorrador, useGuardarBorrador } from '../../data/store/borradores'
import { aInterno, esMediaCaja, factor } from '../../lib/cajas'
import { FileUp, Plus, Trash2, X } from 'lucide-react'
import { money2 } from '../../lib/format'
import { newOpId } from '../../data/ops/w1Command'
import { cargarTasasIva } from '../../data/ops/fiscalCatalogo'   // 21 dic · IVA según el producto (Claudia)
import { crearCompra, leerEquivalencias, leerPdfFactura, leerXmlCfdi, subirArchivoCompra, sugerirProducto, type CabeceraCompra, type FacturaLeida } from '../../data/ops/compraFactura'
import type { ProductSafe } from '../../data/types'

// 28 nov 2026 (Claudia, Dirección): (1) buscar el producto escribiendo («placenta») en vez de una lista larga; (2) lo
// capturado se guarda en este equipo mientras se escribe y se recupera si la ventana se cierra; (3) un renglón de la
// factura (p. ej. «90 hidrolizados» de varios tipos) se reparte en varios productos con «Repartir».
interface Fila { key: string; product_id: string; qty: string; unit_cost: string; descripcion: string; clave: string | null; facturaQty?: number | null; grupo?: string | null }
const filaVacia = (): Fila => ({ key: crypto.randomUUID(), product_id: '', qty: '', unit_cost: '', descripcion: '', clave: null })
const BORRADOR_BASE = 'compra-proveedor'
const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
/** Productos que contienen TODAS las palabras escritas (sin acentos), en nombre o clave. */
export function buscarProductos(catalogo: ProductSafe[], q: string, max = 8): ProductSafe[] {
  const palabras = norm(q).split(/\s+/).filter(Boolean)
  if (!palabras.length) return []
  return catalogo.filter((p) => { const t = norm(`${p.name} ${p.sku ?? ''}`); return palabras.every((w) => t.includes(w)) }).slice(0, max)
}

/** Buscador de producto: escribe parte del nombre y elige de la lista. */
export function BuscarProducto({ catalogo, value, onChange, estilo }: { catalogo: ProductSafe[]; value: string; onChange: (id: string) => void; estilo: React.CSSProperties }) {
  const elegido = catalogo.find((p) => p.id === value)
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState(false)
  const [i, setI] = useState(0)
  const caja = useRef<HTMLInputElement | null>(null)
  const res = useMemo(() => buscarProductos(catalogo, q), [catalogo, q])
  const elegir = (id: string) => { onChange(id); setQ(''); setAbierto(false) }
  return (
    <div style={{ position: 'relative' }}>
      <input ref={caja} style={{ ...estilo, borderColor: value ? 'var(--line)' : 'var(--warn)' }} placeholder="Escribe para buscar: placenta, hidrolizado…"
        value={abierto ? q : elegido ? `${elegido.name}${elegido.sku ? ` · ${elegido.sku}` : ''}` : q}
        onFocus={() => { setAbierto(true); setQ('') }} onBlur={() => setTimeout(() => setAbierto(false), 150)}
        onChange={(e) => { setQ(e.target.value); setI(0); setAbierto(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, res.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)) }
          else if (e.key === 'Enter' && res[i]) { e.preventDefault(); elegir(res[i].id); caja.current?.blur() }
        }}
        aria-label="Buscar producto" data-testid="compra-producto" />
      {abierto && q.trim() && (
        <div role="listbox" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', marginTop: 2, background: 'var(--cp-surface)', border: '1px solid var(--line)', borderRadius: 9, boxShadow: '0 6px 20px rgba(0,0,0,.12)', maxHeight: 260, overflowY: 'auto' }} data-testid="compra-producto-lista">
          {res.length === 0 ? <div style={{ padding: '8px 10px', fontSize: 12.5, color: 'var(--ink-3)' }}>Ningún producto con «{q.trim()}».</div>
            : res.map((p, k) => (
              <button key={p.id} type="button" role="option" aria-selected={k === i} onMouseDown={(e) => { e.preventDefault(); elegir(p.id) }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', fontSize: 13, border: 0, background: k === i ? 'var(--ok-bg)' : 'transparent', color: 'var(--ink)', cursor: 'pointer', fontFamily: 'inherit' }}
                data-testid="compra-producto-opcion">{p.name}{p.sku ? <span style={{ color: 'var(--ink-3)' }}> · {p.sku}</span> : null}</button>
            ))}
        </div>
      )}
    </div>
  )
}

// UNA SOLA PUERTA (28 nov 2026, dueño: «no captura los mismos datos Registrar compra que Comprar a proveedor»): el botón
// «Comprar» de cada producto abre ESTA ventana con el producto ya puesto (`inicial`); producción interna sigue aparte.
// CAJAS-MEDIOS: en productos de media caja la cantidad se escribe en cajas (acepta ½) y el costo por caja.
export function RegistrarCompraModal({ productos, onClose, onHecho, inicial, onProduccion, contexto }: {
  productos: ProductSafe[]; onClose: () => void; onHecho: (texto: string) => void
  inicial?: { product_id: string; qty: string; unit_cost: string }
  contexto?: React.ReactNode   // existencia, en camino y niveles del producto (desde «Comprar»)
  onProduccion?: () => void
}) {
  const BORRADOR = inicial ? `${BORRADOR_BASE}:${inicial.product_id}` : BORRADOR_BASE
  const [previo] = useState(() => leerBorrador<{ cab: CabeceraCompra; filas: Fila[] }>(BORRADOR) ?? (inicial ? { cab: null as unknown as CabeceraCompra, filas: [{ ...filaVacia(), ...inicial }] } : null))
  const [cab, setCab] = useState<CabeceraCompra>(previo?.cab || { proveedor: '', proveedor_rfc: null, factura_folio: null, factura_uuid: null, factura_fecha: null, origen: 'manual', archivo_path: null })
  const [filas, setFilas] = useState<Fila[]>(previo?.filas?.length ? previo.filas : [filaVacia()])
  const [recuperado, setRecuperado] = useState(!!previo?.cab)
  const vacio = !cab.proveedor.trim() && !cab.archivo_path && filas.every((f) => !f.product_id && !f.qty && !f.unit_cost)
  useGuardarBorrador(BORRADOR, { cab, filas }, vacio)
  const empezarDeCero = () => { borrarBorrador(BORRADOR); setRecuperado(false); setCab({ proveedor: '', proveedor_rfc: null, factura_folio: null, factura_uuid: null, factura_fecha: null, origen: 'manual', archivo_path: null }); setFilas([filaVacia()]); setAviso(null) }
  // Repartir un renglón de la factura en otro producto (mismo costo y descripción; la cantidad se reparte a mano).
  const repartir = (f: Fila) => setFilas((xs) => {
    const g = f.grupo ?? f.key
    const i = xs.findIndex((x) => x.key === f.key)
    const nueva: Fila = { key: crypto.randomUUID(), product_id: '', qty: '', unit_cost: f.unit_cost, descripcion: f.descripcion, clave: f.clave, facturaQty: f.facturaQty ?? null, grupo: g }
    const ys = xs.map((x) => (x.key === f.key ? { ...x, grupo: g } : x))
    return [...ys.slice(0, i + 1), nueva, ...ys.slice(i + 1)]
  })
  const repartido = (g: string) => filas.filter((x) => x.grupo === g).reduce((s, x) => s + (Number(x.qty) || 0), 0)
  const [equiv, setEquiv] = useState<Array<{ proveedor_rfc: string; clave: string; product_id: string }>>([])
  const [leyendo, setLeyendo] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [op] = useState(() => newOpId())
  useEffect(() => { void leerEquivalencias().then(setEquiv) }, [])

  const catalogo = useMemo(() => productos.filter((p) => p.active !== false).sort((a, b) => a.name.localeCompare(b.name)), [productos])
  const total = filas.reduce((s, f) => s + (Number(f.qty) || 0) * (Number(f.unit_cost) || 0), 0)
  const listo = cab.proveedor.trim().length >= 2 && filas.length > 0 && filas.every((f) => f.product_id && Number(f.qty) > 0 && Number(f.unit_cost) > 0)
  // POR QUÉ NO DEJA (28 dic 2026, David, viendo el botón apagado: «¿aquí no se puede registrar compra sin factura?»).
  // Sí se puede sin factura —nunca fue obligatoria—, lo que le faltaba era el proveedor; pero el botón apagado no decía
  // nada y cualquiera supone que el sistema le está pidiendo la factura. Ahora la pantalla dice qué falta.
  const falta: string[] = []
  if (cab.proveedor.trim().length < 2) falta.push('el nombre del proveedor')
  if (!filas.length || filas.some((f) => !f.product_id)) falta.push('elegir el producto')
  if (filas.some((f) => f.product_id && !(Number(f.qty) > 0))) falta.push('la cantidad')
  if (filas.some((f) => f.product_id && !(Number(f.unit_cost) > 0))) falta.push('el costo unitario')
  const nombreDe = (id: string) => { const p = productos.find((x) => x.id === id); return p ? `${p.name}${p.sku ? ` · ${p.sku}` : ''}` : '' }
  const [revisando, setRevisando] = useState(false)
  // SIN FACTURA TAMBIÉN CON IVA (28 nov 2026, dueño: «antes de tesorería ya debería capturar lo mismo sin factura»):
  // si no se leyó una factura, se pregunta si lleva IVA y cuál es el total que se le paga (editable para casos mixtos).
  const sinFactura = cab.total == null
  // IVA SEGÚN EL PRODUCTO (21 dic 2026, Claudia: «al pagar indica cantidad más IVA, siendo que el producto no tiene IVA»).
  // Antes se proponía «+ IVA 16 %» a todo; ahora cada renglón lleva el IVA de la ficha fiscal de su producto (Mounjaro,
  // Saxenda… tasa cero) y solo si el producto no tiene ficha se supone 16 %.
  const [ivaManual, setIvaManual] = useState<'auto' | 'iva16' | 'sin'>('auto')
  const [tasas, setTasas] = useState<Record<string, number>>({})
  useEffect(() => { void cargarTasasIva().then(setTasas) }, [])
  const [totalManualTxt, setTotalManualTxt] = useState('')
  const ivaCalculado = Math.round(filas.reduce((s, f) => {
    const imp = (Number(f.qty) || 0) * (Number(f.unit_cost) || 0)
    const tasa = ivaManual === 'sin' ? 0 : ivaManual === 'iva16' ? 0.16 : (tasas[f.product_id] ?? 0.16)
    return s + imp * tasa
  }, 0) * 100) / 100
  const totalCalculado = Math.round((total + ivaCalculado) * 100) / 100
  const totalAPagar = totalManualTxt.trim() && Number(totalManualTxt) > 0 ? Math.round(Number(totalManualTxt) * 100) / 100 : totalCalculado
  const mcDe = (f: Fila) => esMediaCaja(productos.find((x) => x.id === f.product_id))
  const set = (k: string, patch: Partial<Fila>) => setFilas((xs) => xs.map((f) => (f.key === k ? { ...f, ...patch } : f)))

  const aplicar = (f: FacturaLeida, origen: 'xml' | 'pdf', path: string) => {
    setCab((c) => ({ ...c, llega_estimada: c.llega_estimada ?? null, proveedor: f.proveedor || c.proveedor, proveedor_rfc: f.rfc, factura_folio: f.folio, factura_uuid: f.uuid, factura_fecha: f.fecha, subtotal: f.subtotal, total: f.total, origen, archivo_path: path }))
    if (f.renglones.length) {
      setFilas(f.renglones.map((r) => ({ key: crypto.randomUUID(), product_id: sugerirProducto(r, f.rfc, catalogo, equiv) ?? '', qty: String(Math.round(r.cantidad)), unit_cost: r.costo_unitario ? String(r.costo_unitario) : '', descripcion: r.descripcion, clave: r.clave, facturaQty: Math.round(r.cantidad) })))
    }
    const sinProducto = f.renglones.filter((r) => !sugerirProducto(r, f.rfc, catalogo, equiv)).length
    setAviso(`Se leyeron ${f.renglones.length} renglones${origen === 'pdf' ? ' del PDF (revísalos: los leyó la IA)' : ' del XML'}.${sinProducto ? ` Elige el producto en ${sinProducto} renglón${sinProducto === 1 ? '' : 'es'}.` : ''} Revisa cantidades y costos antes de registrar.`)
  }

  const cargarArchivo = async (file: File) => {
    setError(null); setAviso(null)
    if (file.size > 10 * 1024 * 1024) { setError('El archivo pesa más de 10 MB.'); return }
    setLeyendo('Subiendo la factura…')
    const up = await subirArchivoCompra(file)
    if (!up.ok) { setLeyendo(null); setError(up.error); return }
    if (up.path.endsWith('.xml')) {
      const f = leerXmlCfdi(await file.text())
      setLeyendo(null)
      if (!f) { setCab((c) => ({ ...c, archivo_path: up.path })); setError('Ese XML no parece un CFDI; la factura quedó adjunta, captura los renglones a mano.'); return }
      aplicar(f, 'xml', up.path); return
    }
    if (up.path.endsWith('.pdf')) {
      setLeyendo('Leyendo el PDF con la IA… (puede tardar unos segundos)')
      const r = await leerPdfFactura(up.path)
      setLeyendo(null)
      if (r.ok) aplicar(r.factura, 'pdf', up.path)
      else { setCab((c) => ({ ...c, archivo_path: up.path, origen: 'pdf' })); setError(`${r.error} La factura quedó adjunta.`) }
      return
    }
    setLeyendo(null); setCab((c) => ({ ...c, archivo_path: up.path })); setAviso('La imagen quedó adjunta; captura los renglones a mano.')
  }

  const guardar = async () => {
    setGuardando(true); setError(null)
    const cabFinal = sinFactura ? { ...cab, subtotal: Math.round(total * 100) / 100, total: totalAPagar } : cab
    const r = await crearCompra(op, { ...cabFinal, proveedor: cab.proveedor.trim() },
      filas.map((f) => { const pr = productos.find((x) => x.id === f.product_id); return { product_id: f.product_id, qty: aInterno(pr, Number(f.qty)), unit_cost: Math.round((Number(f.unit_cost) / factor(pr)) * 100) / 100, descripcion: f.descripcion || null, clave: f.clave } }))
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    borrarBorrador(BORRADOR)
    onHecho(`Compra registrada: ${r.renglones} producto${r.renglones === 1 ? '' : 's'} por recibir. Almacén ya la ve en «Recibir mercancía».`)
  }

  const inp: React.CSSProperties = { padding: '7px 9px', border: '1px solid var(--line)', borderRadius: 9, fontSize: 13, background: 'var(--cp-surface)', fontFamily: 'inherit', width: '100%' }
  return (
    <div className="overlay">
      <div className="modal" style={{ maxWidth: 860 }} onClick={(e) => e.stopPropagation()} data-testid="registrar-compra">
        <div className="mhead"><h3>Registrar compra a proveedor</h3><button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><X size={16} /></button></div>
        <div className="mbody" style={{ display: 'grid', gap: 12 }}>
          <label className="sysnote" style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }} data-testid="compra-archivo">
            <FileUp size={18} aria-hidden />
            <span style={{ flex: 1 }}><b>Factura del proveedor (opcional):</b> sube el <b>XML</b> (se lee exacto) o el <b>PDF</b> (lo lee la IA). También puedes capturar todo a mano.</span>
            <input type="file" accept=".xml,.pdf,application/pdf,text/xml,application/xml,image/jpeg,image/png" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void cargarArchivo(f) }} />
            <span className="btn ghost sm">Elegir archivo</span>
          </label>
          {contexto && <div className="sysnote" data-testid="comprar-contexto"><span>{contexto}</span></div>}
          {recuperado && (
            <div className="sysnote" role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="compra-recuperada">
              <span style={{ flex: 1 }}>Recuperamos la compra que estabas capturando ({filas.filter((f) => f.product_id).length} producto{filas.filter((f) => f.product_id).length === 1 ? '' : 's'}). Se guarda sola en este equipo mientras escribes.</span>
              <button type="button" className="btn ghost sm" onClick={empezarDeCero} data-testid="compra-de-cero">Empezar de cero</button>
            </div>
          )}
          {leyendo && <div style={{ fontSize: 13, color: 'var(--ink-3)' }} role="status">{leyendo}</div>}
          {aviso && <div className="sysnote" role="status" data-testid="compra-aviso">{aviso}</div>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
            <label style={{ fontSize: 12 }}>Proveedor *<input style={inp} value={cab.proveedor} onChange={(e) => setCab({ ...cab, proveedor: e.target.value })} data-testid="compra-proveedor" /></label>
            <label style={{ fontSize: 12 }}>RFC<input style={inp} value={cab.proveedor_rfc ?? ''} onChange={(e) => setCab({ ...cab, proveedor_rfc: e.target.value.toUpperCase() || null })} /></label>
            <label style={{ fontSize: 12 }}>Folio de la factura<input style={inp} value={cab.factura_folio ?? ''} onChange={(e) => setCab({ ...cab, factura_folio: e.target.value || null })} /></label>
            <label style={{ fontSize: 12 }}>Fecha<input type="date" style={inp} value={cab.factura_fecha ?? ''} onChange={(e) => setCab({ ...cab, factura_fecha: e.target.value || null })} /></label>
            {/* 22 dic 2026 (Roberto): Ventas ve cuándo llega lo que viene en camino. */}
            <label style={{ fontSize: 12 }}>¿Cuándo llega? (aprox.)<input type="date" style={inp} value={cab.llega_estimada ?? ''} onChange={(e) => setCab({ ...cab, llega_estimada: e.target.value || null })} data-testid="compra-llega" /></label>
          </div>
          {cab.factura_uuid && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>Folio fiscal: <span className="mono">{cab.factura_uuid}</span></div>}

          <div style={{ display: 'grid', gap: 6 }}>
            <div className="eyebrow">Productos</div>
            {filas.map((f) => (
              <div key={f.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 2fr) 90px 120px 32px 32px', gap: 6, alignItems: 'end' }} data-testid="compra-renglon">
                <label style={{ fontSize: 12 }}>{f.descripcion ? <span style={{ color: 'var(--ink-3)' }}>Factura: {f.descripcion}{f.facturaQty ? ` (${f.facturaQty})` : ''}{f.grupo && f.facturaQty ? <b style={{ color: repartido(f.grupo) === f.facturaQty ? 'var(--ok)' : 'var(--warn)' }}> · repartidos {repartido(f.grupo)} de {f.facturaQty}</b> : null}</span> : 'Producto *'}
                  <BuscarProducto catalogo={catalogo} value={f.product_id} onChange={(id) => set(f.key, { product_id: id })} estilo={inp} />
                  {f.product_id && <span style={{ display: 'block', marginTop: 3, fontSize: 12, fontWeight: 600, color: 'var(--ink)' }} data-testid="compra-elegido">✓ {nombreDe(f.product_id)}</span>}
                </label>
                <label style={{ fontSize: 12 }}>{mcDe(f) ? 'Cajas' : 'Cantidad'}<input style={inp} inputMode={mcDe(f) ? 'decimal' : 'numeric'} value={f.qty} onChange={(e) => set(f.key, { qty: mcDe(f) ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value.replace(/[^0-9]/g, '') })} data-testid="compra-cantidad" /></label>
                <label style={{ fontSize: 12 }}>{mcDe(f) ? 'Costo por caja' : 'Costo unitario'}<input style={inp} inputMode="decimal" value={f.unit_cost} onChange={(e) => set(f.key, { unit_cost: e.target.value.replace(/[^0-9.]/g, '') })} data-testid="compra-costo" /></label>
                <button type="button" className="btn ghost sm" aria-label="Repartir en otro producto" title="Repartir este renglón en otro producto (p. ej. 90 hidrolizados de varios tipos)" onClick={() => repartir(f)} data-testid="compra-repartir"><Plus size={14} /></button>
                <button type="button" className="btn ghost sm" aria-label="Quitar renglón" disabled={filas.length === 1} onClick={() => setFilas((xs) => xs.filter((x) => x.key !== f.key))}><Trash2 size={14} /></button>
              </div>
            ))}
            <div><button type="button" className="btn ghost sm" onClick={() => setFilas((xs) => [...xs, filaVacia()])} data-testid="compra-agregar"><Plus size={14} /> Agregar producto</button></div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
            <span style={{ color: 'var(--ink-3)' }}>Costo sin IVA. No suma inventario hasta que Almacén recibe con lote y caducidad.</span>
            <span data-testid="compra-totales">Subtotal <b className="mono">{money2(total)}</b>
              {sinFactura && total > 0 && (
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginLeft: 6 }}>
                  <select value={ivaManual} onChange={(e) => { setIvaManual(e.target.value as 'auto' | 'iva16' | 'sin'); setTotalManualTxt('') }} aria-label="IVA de la compra" style={{ ...inp, width: 'auto', padding: '4px 8px' }} data-testid="compra-iva">
                    <option value="auto">IVA según cada producto</option>
                    <option value="iva16">+ IVA 16 % a todo</option>
                    <option value="sin">No lleva IVA</option>
                  </select>
                  <span data-testid="compra-iva-monto">IVA <b className="mono">{money2(ivaCalculado)}</b></span>
                  <span>Total a pagar</span>
                  <input value={totalManualTxt || totalCalculado.toFixed(2)} onChange={(e) => setTotalManualTxt(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" aria-label="Total a pagar"
                    title="Lo que de verdad se le paga al proveedor; cámbialo si es distinto (por ejemplo, productos con y sin IVA)" style={{ ...inp, width: 120, padding: '4px 8px' }} data-testid="compra-total-pagar" />
                </span>
              )}
              {cab.total != null && cab.subtotal != null
                ? <span> · IVA <b className="mono">{money2(cab.total - cab.subtotal)}</b> · <b>Total a pagar <span className="mono">{money2(cab.total)}</span></b>
                    {Math.abs(cab.subtotal - total) >= 0.01 ? <span style={{ color: 'var(--warn)' }}> · ojo: la factura dice subtotal {money2(cab.subtotal)}</span> : null}</span>
                : null}
            </span>
          </div>
          {error && <div role="alert" style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 13 }}>{error}</div>}
          {/* REVISAR ANTES DE REGISTRAR (28 nov 2026, Claudia: «necesito cotejar antes de registrar la compra»). */}
          {revisando && (
            <div className="sysnote" style={{ display: 'block' }} data-testid="compra-revision">
              <b style={{ display: 'block', marginBottom: 6 }}>Revisa contra la factura antes de registrar ({cab.proveedor.trim()}):</b>
              <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--ink-3)' }}><th>Producto</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Costo</th><th style={{ textAlign: 'right' }}>Importe</th></tr></thead>
                <tbody>{filas.map((f) => (
                  <tr key={f.key} style={{ borderTop: '1px solid var(--line)' }} data-testid="compra-revision-fila">
                    <td style={{ padding: '4px 0' }}>{nombreDe(f.product_id)}</td>
                    <td style={{ textAlign: 'right' }} className="mono">{f.qty}{mcDe(f) ? ' cajas' : ''}</td>
                    <td style={{ textAlign: 'right' }} className="mono">{money2(Number(f.unit_cost) || 0)}</td>
                    <td style={{ textAlign: 'right' }} className="mono">{money2((Number(f.qty) || 0) * (Number(f.unit_cost) || 0))}</td>
                  </tr>))}
                </tbody>
              </table>
              <div style={{ textAlign: 'right', marginTop: 6, fontSize: 13 }} data-testid="compra-revision-totales">
                Subtotal <b className="mono">{money2(total)}</b>{cab.total != null && cab.subtotal != null ? <> · IVA <b className="mono">{money2(cab.total - cab.subtotal)}</b> · Total a pagar <b className="mono">{money2(cab.total)}</b></> : <> · IVA <b className="mono">{money2(Math.round((totalAPagar - total) * 100) / 100)}</b> · Total a pagar <b className="mono">{money2(totalAPagar)}</b></>}
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 10 }}>
                <button className="btn ghost" type="button" onClick={() => setRevisando(false)} data-testid="compra-volver">Corregir algo</button>
                <button className="btn" type="button" disabled={guardando || !listo} onClick={() => void guardar()} data-testid="compra-registrar">{guardando ? 'Registrando…' : 'Todo cuadra: registrar compra'}</button>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
            {onProduccion && <button className="btn ghost sm" type="button" style={{ marginRight: 'auto' }} onClick={onProduccion} data-testid="compra-es-produccion">¿Lo producen ustedes? Registrar producción interna</button>}
            {!listo && falta.length > 0 && (
              <span style={{ fontSize: 12.5, color: 'var(--ink-3)', marginRight: 'auto' }} data-testid="compra-falta">
                La factura no hace falta. Para registrarla falta {falta.length === 1 ? falta[0] : `${falta.slice(0, -1).join(', ')} y ${falta[falta.length - 1]}`}.
              </span>
            )}
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!listo || guardando || !!leyendo} onClick={() => setRevisando(true)} data-testid="compra-revisar">Revisar y registrar</button>
          </div>
        </div>
      </div>
    </div>
  )
}
