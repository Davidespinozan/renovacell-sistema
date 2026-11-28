// ADMIN · REVISIÓN FISCAL DEL CATÁLOGO (W3-C · C3)
//
// Aquí Renovacell revisa, corrige y VALIDA el dato fiscal de cada producto. Tres
// autoridades distintas, deliberadamente separadas en pantalla para que nadie las
// confunda:
//
//   1. VERDAD COMERCIAL   — solo lectura. Es lo que ya se vendió; no se toca desde aquí.
//   2. BORRADOR FISCAL    — editable, pero NO es autoridad hasta que una persona lo valida.
//   3. EVIDENCIA HISTÓRICA — evidencia de PRECIO. Nunca de impuesto.
//
// Dos reglas que gobiernan la pantalla completa:
//   · Validar es un acto humano explícito, producto por producto. No hay "validar
//     todo", ni validación automática porque los campos estén llenos, ni validación
//     derivada de la aritmética de precios o de los candidatos de categoría.
//   · La autoridad vive en el servidor. Que un botón se vea no significa permiso:
//     el comando puede negarse y aquí solo se traduce su respuesta.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BadgeCheck, Check, FileSearch, Info, Layers, Lock, Pencil, Search, Unlink, X } from 'lucide-react'
import { QueEs, QueEsParte } from '../../app/QueEs'
import { EnvioFiscal } from './EnvioFiscal'   // BLOQUE1 · concepto «Envío» de la factura
import { ExportButton } from '../../app/ExportButton'
import { ConfirmModal } from '../../app/ConfirmModal'
import { money } from '../../lib/format'
import { useRevisionFiscal, useEvidenciaProducto, useFichaFiscal } from '../../data/hooks/useRevisionFiscal'
import {
  editarFiscal, validarFiscal, invalidarFiscal, aplicarPropuestaCategoria, definirDefaults,
  estadoDeFila, EVIDENCIA, OBJETOS, TRATAMIENTOS, PROCEDENCIA_TEXTO,
  type CambiosFiscales, type EvidenciaClase, type FilaRevisionFiscal,
  type ObservacionEvidencia, type Procedencia, type EstadoFila,
} from '../../data/ops/fiscalCatalogo'

type Tab = 'productos' | 'categorias' | 'huerfanas' | 'envio'
type Aviso = { ok: boolean; text: string } | null

// Cada bloque del detalle se separa visualmente según QUIÉN manda en él.
const BLOQUE: React.CSSProperties = { marginTop: 16, padding: '12px 14px', borderRadius: 12 }

// El sistema de diseño no tiene clase de input: se estilan en línea, como en Precios.
const INP: React.CSSProperties = {
  padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 12,
  fontFamily: 'inherit', fontSize: 13, outline: 'none', backgroundColor: 'var(--cp-surface)', width: '100%',
}

const ESTADO: Record<EstadoFila, { label: string; cls: string }> = {
  validado: { label: 'Validado', cls: 'p-ok' },
  pendiente: { label: 'Completo · sin validar', cls: 'p-warn' },
  incompleto: { label: 'Incompleto', cls: 'p-dang' },
}

const FALTANTE_TEXTO: Record<string, string> = {
  clave_prod_serv: 'Clave de producto/servicio del SAT',
  clave_unidad: 'Clave de unidad del SAT',
  objeto_imp: 'Objeto de impuesto',
  tratamiento_iva: 'Tratamiento de IVA',
  descripcion_fiscal: 'Descripción fiscal',
}
const faltanteTexto = (k: string) => FALTANTE_TEXTO[k] ?? k

export function RevisionFiscal() {
  const { data, defaults, huerfanas, avance, categorias, loading, reload } = useRevisionFiscal()
  const [tab, setTab] = useState<Tab>('productos')

  return (
    <div className="grid" style={{ gap: 16 }}>
      <QueEs id="revision_fiscal" sinPartes />

      <Avance a={avance} loading={loading} />

      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {([['productos', `Productos (${avance.total})`],
           ['categorias', `Sugerencias por categoría (${defaults.length})`],
           ['huerfanas', `Histórico sin producto (${huerfanas.length})`],
           ['envio', 'Envío']] as const).map(([k, lbl]) => (
          <button key={k} type="button" className={tab === k ? 'active' : undefined} onClick={() => setTab(k)}>{lbl}</button>
        ))}
      </div>
      <QueEsParte id="revision_fiscal" parte={tab === 'productos' ? 'Productos' : tab === 'categorias' ? 'Sugerencias por categoría' : tab === 'huerfanas' ? 'Histórico sin producto' : 'Envío'} />

      {tab === 'productos' && <TabProductos filas={data} categorias={categorias} loading={loading} reload={reload} />}
      {tab === 'categorias' && <TabCategorias defaults={defaults} categorias={categorias} reload={reload} />}
      {tab === 'huerfanas' && <TabHuerfanas filas={huerfanas} />}
      {tab === 'envio' && <EnvioFiscal />}
    </div>
  )
}

// ============================== AVANCE ==============================
function Avance({ a, loading }: { a: ReturnType<typeof useRevisionFiscal>['avance']; loading: boolean }) {
  const pct = a.total ? Math.round((a.validados / a.total) * 100) : 0
  return (
    <div className="card" style={{ padding: 16, display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center' }}>
      <div>
        <div className="eyebrow" style={{ margin: 0 }}>Avance de validación</div>
        <div style={{ fontSize: 26, fontWeight: 700 }}>
          {loading ? '…' : <>{a.validados} <span style={{ fontSize: 15, fontWeight: 400, color: 'var(--muted)' }}>de {a.total} · {pct}%</span></>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <span className="pill p-ok">{a.validados} validados</span>
        <span className="pill p-warn">{a.pendientes} completos sin validar</span>
        <span className="pill p-dang">{a.incompletos} incompletos</span>
      </div>
      {a.total > 0 && a.validados < a.total && (
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', maxWidth: 420 }}>
          Mientras falte un producto por validar, solo se pueden facturar pedidos cuyos productos
          <b> ya estén validados</b>. No hay facturación parcial ni valores por omisión.
        </p>
      )}
    </div>
  )
}

// ============================== PRODUCTOS ==============================
function TabProductos({ filas, categorias, loading, reload }: {
  filas: FilaRevisionFiscal[]; categorias: string[]; loading: boolean; reload: () => Promise<void>
}) {
  const [q, setQ] = useState('')
  const [estado, setEstado] = useState<'todos' | EstadoFila>('todos')
  const [cat, setCat] = useState('')
  // Filtro por evidencia histórica. 'con'/'sin' y además por clasificación, para
  // poder revisar en bloque los casos que más cuidado piden (MISMATCH, EQUALS_FINAL).
  const [ev, setEv] = useState<'todas' | 'con' | 'sin' | EvidenciaClase>('todas')
  const [abierto, setAbierto] = useState<string | null>(null)

  const lista = useMemo(() => {
    const s = q.trim().toLowerCase()
    return filas.filter((f) => {
      if (estado !== 'todos' && estadoDeFila(f) !== estado) return false
      if (cat && f.categoria !== cat) return false
      if (ev === 'con' && !f.evidencia_historica) return false
      if (ev === 'sin' && f.evidencia_historica) return false
      if (ev !== 'todas' && ev !== 'con' && ev !== 'sin' && f.evidencia_historica !== ev) return false
      if (s && !`${f.sku ?? ''} ${f.nombre}`.toLowerCase().includes(s)) return false
      return true
    })
  }, [filas, q, estado, cat, ev])

  const sel = useMemo(() => filas.find((f) => f.product_id === abierto) ?? null, [filas, abierto])

  // El detalle se abre DEBAJO de la lista: sin esto, pulsar "Revisar" no parece
  // hacer nada en una pantalla alta. Lo llevamos a la vista.
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (abierto) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [abierto])

  // VALIDAR TODOS (28 nov 2026, dueño: «ya te di todos los datos»): los datos los dio el contador; validar uno por uno no
  // aporta. Un clic valida TODOS los completos sin validar con la misma regla del servidor (cada uno con su rastro y la
  // firma de quien lo hace). Los incompletos no se tocan y se dicen por nombre.
  const pendientes = useMemo(() => filas.filter((f) => estadoDeFila(f) === 'pendiente'), [filas])
  const incompletos = useMemo(() => filas.filter((f) => estadoDeFila(f) === 'incompleto'), [filas])
  const [confirmandoTodos, setConfirmandoTodos] = useState(false)
  const [progreso, setProgreso] = useState<{ hechos: number; total: number; fallas: string[] } | null>(null)
  const validarTodos = async () => {
    setConfirmandoTodos(false)
    const total = pendientes.length; const fallas: string[] = []; let hechos = 0
    setProgreso({ hechos, total, fallas })
    for (const f of pendientes) {
      const r = await validarFiscal(f.product_id, 'Datos fiscales del contador (Excel de claves, unidad e IVA, 26–27 nov 2026)')
      if (r.ok) hechos += 1; else fallas.push(`${f.sku ?? ''} ${f.nombre}: ${r.error}`.trim())
      setProgreso({ hechos, total, fallas: [...fallas] })
    }
    await reload()
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      {(pendientes.length > 0 || progreso) && (
        <div className="sysnote" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-testid="rf-validar-todos">
          <BadgeCheck size={18} aria-hidden />
          <span style={{ flex: 1, minWidth: 220 }}>
            {progreso
              ? progreso.hechos + progreso.fallas.length < progreso.total
                ? <>Validando… {progreso.hechos} de {progreso.total}</>
                : <><b>Listo: {progreso.hechos} productos validados.</b>{progreso.fallas.length ? ` ${progreso.fallas.length} no se pudieron: ${progreso.fallas.join(' · ')}` : ' Ya se puede facturar con ellos.'}</>
              : <><b>{pendientes.length} productos tienen sus datos fiscales completos</b> (los del contador) y falta validarlos para poder facturar.{incompletos.length ? ` ${incompletos.length} siguen incompletos y no se tocan: ${incompletos.slice(0, 4).map((f) => f.nombre).join(', ')}${incompletos.length > 4 ? '…' : ''}.` : ''}</>}
          </span>
          {!progreso && <button type="button" className="btn" onClick={() => setConfirmandoTodos(true)} data-testid="rf-validar-todos-btn"><Check size={14} /> Validar los {pendientes.length}</button>}
        </div>
      )}
      {confirmandoTodos && (
        <ConfirmModal title={`Validar ${pendientes.length} productos`} confirmLabel="Sí, validar todos"
          message={<>Se validan con los datos que dio el contador (clave SAT, unidad e IVA). Quedan a tu nombre como quien validó, con fecha. Si después el contador corrige alguno, se edita y se vuelve a validar.</>}
          onConfirm={() => void validarTodos()} onClose={() => setConfirmandoTodos(false)} />
      )}
      <div className="card" style={{ padding: 0, minWidth: 0 }}>
        <div className="filters" style={{ padding: '14px 16px' }}>
          <div className="eyebrow" style={{ margin: 0 }}><FileSearch size={13} /> Productos vendibles · {lista.length}</div>
          <div className="filters" style={{ marginLeft: 'var(--filters-end, auto)', gap: 8 }}>
            <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
              <Search size={13} style={{ position: 'absolute', left: 9, color: 'var(--muted)' }} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar SKU o producto" aria-label="Buscar producto"
                style={{ padding: '8px 11px 8px 27px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, outline: 'none' }} />
            </span>
            <select value={estado} onChange={(e) => setEstado(e.target.value as 'todos' | EstadoFila)} aria-label="Filtrar por estado"
              style={{ padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13 }}>
              <option value="todos">Todos los estados</option>
              <option value="incompleto">Incompletos</option>
              <option value="pendiente">Completos sin validar</option>
              <option value="validado">Validados</option>
            </select>
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filtrar por categoría"
              style={{ padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13 }}>
              <option value="">Todas las categorías</option>
              {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={ev} onChange={(e) => setEv(e.target.value as typeof ev)} aria-label="Filtrar por evidencia histórica"
              style={{ padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13 }}>
              <option value="todas">Toda la evidencia</option>
              <option value="con">Con evidencia histórica</option>
              <option value="sin">Sin evidencia histórica</option>
              {(Object.keys(EVIDENCIA) as EvidenciaClase[]).map((k) => (
                <option key={k} value={k}>{EVIDENCIA[k].etiqueta}</option>
              ))}
            </select>
            <ExportButton name="revision-fiscal" title="Revisión fiscal del catálogo" rows={lista} columns={[
              { key: 'sku', label: 'SKU' },
              { key: 'nombre', label: 'Producto' },
              { key: 'categoria', label: 'Categoría' },
              { key: 'clave_prod_serv', label: 'Clave SAT' },
              { key: 'clave_unidad', label: 'Unidad SAT' },
              { key: 'objeto_imp', label: 'Objeto imp.' },
              { key: 'tratamiento_iva', label: 'Tratamiento IVA' },
              { key: 'iva_tasa', label: 'Tasa' },
              { key: 'validado', label: 'Validado', format: (v) => (v === true ? 'sí' : 'no') },
              { key: 'validado_por_nombre', label: 'Validado por' },
              { key: 'faltantes', label: 'Falta capturar', format: (v) => ((v as string[]) ?? []).map(faltanteTexto).join(' · ') },
            ]} />
          </div>
        </div>
        <div className="tbl-scroll">
          <table className="tbl-cards">
            <thead><tr><th>SKU</th><th>Producto</th><th>Categoría</th><th>Precio final</th><th>Fiscal</th><th>Evidencia</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {loading && <tr><td colSpan={8} style={{ color: 'var(--muted)' }}>Cargando el catálogo fiscal…</td></tr>}
              {!loading && lista.length === 0 && (
                <tr><td colSpan={8} style={{ color: 'var(--muted)' }}>
                  {filas.length === 0
                    ? 'Todavía no hay productos vendibles con ficha fiscal. Revisa que el catálogo comercial esté cargado.'
                    : 'Ningún producto coincide con los filtros.'}
                </td></tr>
              )}
              {lista.map((f) => {
                const e = estadoDeFila(f)
                return (
                  <tr key={f.product_id} className="clickrow" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }} onClick={() => setAbierto(f.product_id)}>
                    <td data-label="SKU" className="mono" style={{ fontSize: 12 }}>{f.sku ?? '—'}</td>
                    <td data-label="Producto">{f.nombre}</td>
                    <td data-label="Categoría">{f.categoria ?? '—'}</td>
                    <td data-label="Precio final">{f.precio_final != null ? money(f.precio_final) : '—'}</td>
                    <td data-label="Fiscal">
                      <span className="mono" style={{ fontSize: 12 }}>
                        {f.clave_prod_serv ?? '—'} · {f.clave_unidad ?? '—'} · {f.objeto_imp ?? '—'} · {f.tratamiento_iva ?? '—'}
                        {f.iva_tasa != null ? ` · ${f.iva_tasa}` : ''}
                      </span>
                      {f.descripcion_fiscal && (
                        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>{f.descripcion_fiscal}</div>
                      )}
                    </td>
                    <td data-label="Evidencia">
                      {f.evidencia_historica
                        ? <EtiquetaEvidencia clase={f.evidencia_historica as EvidenciaClase} />
                        : <span style={{ fontSize: 12, color: 'var(--muted)' }}>sin evidencia</span>}
                    </td>
                    <td data-label="Estado">
                      <span className={`pill ${ESTADO[e].cls}`}>{ESTADO[e].label}</span>
                      {f.validado && (f.validado_por_nombre || f.validado_at) && (
                        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>
                          {f.validado_por_nombre ?? 'validado'}
                          {f.validado_at ? ` · ${new Date(f.validado_at).toLocaleDateString('es-MX')}` : ''}
                        </div>
                      )}
                      {e === 'incompleto' && (
                        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>
                          Falta: {f.faltantes.map(faltanteTexto).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td data-label=""><button type="button" className="btn ghost sm" onClick={(ev) => { ev.stopPropagation(); setAbierto(f.product_id) }}>Revisar</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div ref={panel}>
        {sel && <DetalleProducto f={sel} filas={filas} onClose={() => setAbierto(null)} reload={reload} />}
      </div>
    </div>
  )
}

// ============================== DETALLE ==============================
const vacio = (v: string | null | undefined) => (v == null ? '' : String(v))

// FICHA FISCAL EN PALABRAS NORMALES (28 nov 2026, dueño: «no se le entiende ni madres»). Antes eran 4 bloques con
// 8 campos técnicos, «borrador», «fuente» repetida y un validar aparte. Ahora: arriba si ya se puede facturar o qué
// falta; 4 datos con opciones; «Copiar de un producto parecido»; y UN botón que guarda y deja listo para facturar.
// Las reglas del servidor no cambian (editar_fiscal_producto + validar_fiscal_producto, cada uno con su rastro).
const UNIDADES_SAT: { valor: string; etiqueta: string }[] = [
  { valor: 'H87', etiqueta: 'Pieza (H87)' }, { valor: 'XBX', etiqueta: 'Caja (XBX)' }, { valor: 'E48', etiqueta: 'Servicio (E48)' },
  { valor: 'KGM', etiqueta: 'Kilogramo (KGM)' }, { valor: 'LTR', etiqueta: 'Litro (LTR)' },
]
type OpcionIva = '' | 'iva16' | 'iva0' | 'otro'
const ivaDe = (trat: string, tasa: string): OpcionIva =>
  trat === 'gravado' && Number(tasa) === 0.16 ? 'iva16' : trat === 'tasa_cero' ? 'iva0' : trat ? 'otro' : ''

function DetalleProducto({ f, filas, onClose, reload }: { f: FilaRevisionFiscal; filas: FilaRevisionFiscal[]; onClose: () => void; reload: () => Promise<void> }) {
  const { data: evidencia, loading: cargandoEv } = useEvidenciaProducto(f.product_id)
  const ficha = useFichaFiscal(f.product_id, 0)
  const inicial = () => ({
    clave_prod_serv: vacio(f.clave_prod_serv), clave_unidad: vacio(f.clave_unidad),
    objeto_imp: vacio(f.objeto_imp), tratamiento_iva: vacio(f.tratamiento_iva),
    iva_tasa: f.iva_tasa == null ? '' : String(Number(f.iva_tasa)),
    descripcion_fiscal: vacio(f.descripcion_fiscal) || f.nombre,
  })
  const [form, setForm] = useState(inicial)
  useEffect(() => { setForm(inicial()) }, [f.product_id, f.validado, f.clave_prod_serv, f.clave_unidad, f.tratamiento_iva, f.iva_tasa, f.descripcion_fiscal])   // eslint-disable-line react-hooks/exhaustive-deps
  const [fuente, setFuente] = useState('Datos del contador')
  const [aviso, setAviso] = useState<Aviso>(null)
  const [guardando, setGuardando] = useState(false)
  const [quitando, setQuitando] = useState(false)
  const [motivoQuitar, setMotivoQuitar] = useState('')
  const [verHistorico, setVerHistorico] = useState(false)
  useEffect(() => { if (ficha?.fuente) setFuente(ficha.fuente) }, [ficha])

  const iva = ivaDe(form.tratamiento_iva, form.iva_tasa)
  const elegirIva = (v: OpcionIva) => setForm((x) => v === 'iva16' ? { ...x, tratamiento_iva: 'gravado', iva_tasa: '0.16', objeto_imp: '02' }
    : v === 'iva0' ? { ...x, tratamiento_iva: 'tasa_cero', iva_tasa: '0', objeto_imp: '02' } : x)

  // Copiar de un producto parecido: los ya validados, primero los de la misma categoría.
  const parecidos = useMemo(() => filas.filter((x) => x.validado && x.product_id !== f.product_id)
    .sort((a, b) => Number(b.categoria === f.categoria) - Number(a.categoria === f.categoria) || a.nombre.localeCompare(b.nombre)), [filas, f.product_id, f.categoria])
  const copiarDe = (id: string) => {
    const p = filas.find((x) => x.product_id === id); if (!p) return
    setForm((x) => ({ ...x, clave_prod_serv: vacio(p.clave_prod_serv), clave_unidad: vacio(p.clave_unidad), objeto_imp: vacio(p.objeto_imp),
      tratamiento_iva: vacio(p.tratamiento_iva), iva_tasa: p.iva_tasa == null ? '' : String(Number(p.iva_tasa)) }))
    setAviso({ ok: true, text: `Se copiaron los datos de «${p.nombre}». Revísalos y dale «Guardar y dejar listo».` })
  }

  const cambios = useMemo<CambiosFiscales>(() => {
    const c: CambiosFiscales = {}
    const orig: Record<string, string> = {
      clave_prod_serv: vacio(f.clave_prod_serv), clave_unidad: vacio(f.clave_unidad), objeto_imp: vacio(f.objeto_imp),
      tratamiento_iva: vacio(f.tratamiento_iva), iva_tasa: f.iva_tasa == null ? '' : String(Number(f.iva_tasa)), descripcion_fiscal: vacio(f.descripcion_fiscal),
    }
    for (const [k, v] of Object.entries(form)) {
      if (v.trim() === (orig[k] ?? '').trim()) continue
      ;(c as Record<string, string | null>)[k] = v.trim() === '' ? null : v.trim()
    }
    return c
  }, [form, f])
  const sucio = Object.keys(cambios).length > 0
  const falta = [
    !/^\d{8}$/.test(form.clave_prod_serv.trim()) && '¿qué es? (clave del SAT de 8 números)',
    !form.clave_unidad.trim() && '¿cómo se cuenta?',
    !iva && 'el IVA',
    !form.descripcion_fiscal.trim() && 'cómo aparece en la factura',
  ].filter(Boolean) as string[]

  const guardarYValidar = async () => {
    setGuardando(true); setAviso(null)
    if (sucio) {
      const r = await editarFiscal(f.product_id, cambios, 'Ficha fiscal')
      if (!r.ok) { setGuardando(false); setAviso({ ok: false, text: r.error }); return }
    }
    const v = await validarFiscal(f.product_id, fuente.trim() || 'Datos del contador')
    setGuardando(false)
    if (!v.ok) { setAviso({ ok: false, text: v.error }); await reload(); return }
    setAviso({ ok: true, text: 'Listo: este producto ya se puede facturar.' })
    await reload()
  }
  const quitar = async () => {
    setGuardando(true); setAviso(null)
    const r = await invalidarFiscal(f.product_id, motivoQuitar.trim())
    setGuardando(false); setQuitando(false)
    if (!r.ok) { setAviso({ ok: false, text: r.error }); return }
    setMotivoQuitar(''); setAviso({ ok: true, text: 'Se quitó: este producto ya no se puede facturar hasta volver a dejarlo listo.' })
    await reload()
  }

  const listo = f.validado && !sucio
  return (
    <div className="card" style={{ padding: 16, minWidth: 0 }} data-testid="rf-ficha">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 19 }}>{f.nombre}</h2>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>{f.sku ?? 's/SKU'} · {f.categoria ?? 'sin categoría'} · {f.unidad_comercial ?? 'sin unidad'} · {f.precio_final != null ? money(f.precio_final) : '—'}</div>
        </div>
        <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Cerrar"><X size={14} /> Cerrar</button>
      </div>

      {/* Lo primero: ¿se puede facturar? */}
      <div style={{ ...BLOQUE, background: listo ? 'var(--ok-bg)' : 'var(--warn-bg)', fontSize: 14 }} data-testid="rf-estado">
        {listo
          ? <><b>✓ Ya se puede facturar.</b>{f.validado_por_nombre ? <span style={{ color: 'var(--ink-2)' }}> Lo dejó listo {f.validado_por_nombre}{f.validado_at ? ` el ${new Date(f.validado_at).toLocaleDateString('es-MX')}` : ''}.</span> : null}</>
          : falta.length
            ? <><b>Todavía no se puede facturar.</b> Falta: {falta.join(', ')}.</>
            : <><b>Datos completos.</b> Dale «Guardar y dejar listo» para poder facturarlo.</>}
      </div>
      {aviso && <p role="status" style={{ margin: '10px 0 0', padding: '9px 12px', borderRadius: 10, fontSize: 13, background: aviso.ok ? 'var(--ok-bg)' : 'var(--danger-bg)' }}>{aviso.text}</p>}

      <section style={{ ...BLOQUE, backgroundColor: 'var(--cp-surface)', border: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
          <b style={{ fontSize: 14 }}>Datos que pide el SAT</b>
          {parecidos.length > 0 && (
            <select defaultValue="" onChange={(e) => { if (e.target.value) copiarDe(e.target.value); e.target.value = '' }} aria-label="Copiar de un producto parecido"
              style={{ ...INP, width: 'auto', marginLeft: 'auto', maxWidth: 340 }} data-testid="rf-copiar">
              <option value="">Copiar de un producto parecido…</option>
              {parecidos.map((p) => <option key={p.product_id} value={p.product_id}>{p.categoria === f.categoria ? '★ ' : ''}{p.nombre}</option>)}
            </select>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <Campo label="¿Qué es? · clave del SAT" hint="8 números, la da el contador (ej. 53131619 = cosméticos)">
            <input value={form.clave_prod_serv} onChange={(e) => setForm({ ...form, clave_prod_serv: e.target.value.replace(/\D/g, '').slice(0, 8) })} inputMode="numeric" style={INP} data-testid="rf-clave" />
          </Campo>
          <Campo label="¿Cómo se cuenta?" hint="pieza, caja…">
            <select value={UNIDADES_SAT.some((u) => u.valor === form.clave_unidad) || !form.clave_unidad ? form.clave_unidad : '__otra'} onChange={(e) => setForm({ ...form, clave_unidad: e.target.value === '__otra' ? form.clave_unidad : e.target.value })} style={INP} data-testid="rf-unidad">
              <option value="">Elige…</option>
              {UNIDADES_SAT.map((u) => <option key={u.valor} value={u.valor}>{u.etiqueta}</option>)}
              {form.clave_unidad && !UNIDADES_SAT.some((u) => u.valor === form.clave_unidad) && <option value="__otra">Otra: {form.clave_unidad}</option>}
            </select>
          </Campo>
          <Campo label="IVA" hint="lo que diga el contador">
            <select value={iva} onChange={(e) => elegirIva(e.target.value as OpcionIva)} style={INP} data-testid="rf-iva">
              <option value="">Elige…</option>
              <option value="iva16">Lleva IVA 16 %</option>
              <option value="iva0">IVA 0 % (tasa cero)</option>
              {iva === 'otro' && <option value="otro">Otro: {TRATAMIENTOS.find((t) => t.valor === form.tratamiento_iva)?.etiqueta ?? form.tratamiento_iva}</option>}
            </select>
          </Campo>
          <Campo label="Cómo aparece en la factura" hint="el nombre que verá el cliente">
            <input value={form.descripcion_fiscal} onChange={(e) => setForm({ ...form, descripcion_fiscal: e.target.value })} style={INP} data-testid="rf-descripcion" />
          </Campo>
        </div>
        {f.validado && sucio && <p style={{ margin: '10px 0 0', fontSize: 12.5, color: 'var(--warn)' }}><AlertTriangle size={13} /> Al guardar, se vuelve a dejar listo con estos datos nuevos.</p>}
        <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Campo label="¿De dónde salen los datos?" hint="queda registrado con tu nombre">
            <input value={fuente} onChange={(e) => setFuente(e.target.value)} style={{ ...INP, minWidth: 240 }} data-testid="rf-fuente" />
          </Campo>
          <button type="button" className="btn" disabled={guardando || falta.length > 0 || (listo && !sucio)} onClick={() => void guardarYValidar()} data-testid="rf-guardar-validar">
            <BadgeCheck size={14} /> {guardando ? 'Guardando…' : 'Guardar y dejar listo para facturar'}
          </button>
        </div>
      </section>

      <details style={{ marginTop: 14 }} open={verHistorico} onToggle={(e) => setVerHistorico((e.target as HTMLDetailsElement).open)}>
        <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--ink-2)' }}>Ver a cuánto se vendía antes (solo referencia, no decide nada fiscal)</summary>
        <div style={{ marginTop: 8 }}>
          {cargandoEv && <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>Buscando…</p>}
          {!cargandoEv && evidencia.length === 0 && <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>No hay precios anteriores de este producto.</p>}
          {evidencia.map((o) => <Observacion key={o.id} o={o} />)}
        </div>
      </details>

      {f.validado && (
        <div style={{ marginTop: 14, fontSize: 12.5 }}>
          {!quitando
            ? <button type="button" className="btn ghost sm" onClick={() => setQuitando(true)} data-testid="rf-quitar"><Unlink size={13} /> Ya no se debe facturar así (quitar)</button>
            : <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input value={motivoQuitar} onChange={(e) => setMotivoQuitar(e.target.value)} placeholder="¿Por qué? (obligatorio)" style={{ ...INP, width: 260 }} />
                <button type="button" className="btn ghost sm" disabled={guardando || motivoQuitar.trim().length < 3} onClick={() => void quitar()}>Quitar</button>
                <button type="button" className="btn ghost sm" onClick={() => setQuitando(false)}>Cancelar</button>
              </span>}
        </div>
      )}
    </div>
  )
}

function Observacion({ o }: { o: ObservacionEvidencia }) {
  const meta = EVIDENCIA[o.clasificacion as EvidenciaClase]
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '10px 12px', marginBottom: 8, backgroundColor: 'var(--cp-surface)' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <span className={`pill ${meta?.tono === 'dang' ? 'p-dang' : meta?.tono === 'warn' ? 'p-warn' : 'p-neu'}`}>
          {meta?.etiqueta ?? o.clasificacion}
        </span>
        <span className="mono" style={{ fontSize: 12 }}>{o.source_ref}</span>
        <span>{o.source_nombre}</span>
        {o.precio_historico != null && <span>histórico {money(o.precio_historico)}</span>}
        {o.precio_publicado != null && <span>publicado {money(o.precio_publicado)}</span>}
      </div>
      {meta && <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>{meta.advertencia}</p>}
      {o.procedencia && (
        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
          {PROCEDENCIA_TEXTO[o.procedencia as Procedencia]}
          {o.familia_publicada ? ` · familia: ${o.familia_publicada}` : ''}
        </p>
      )}
      {/* Cómo se asoció esta fila al producto: es parte de la evidencia, no un detalle técnico. */}
      {o.mapeo_metodo && (
        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
          Asociada al producto por: {o.mapeo_metodo}
        </p>
      )}
      {o.mapeo_motivo && (
        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>{o.mapeo_motivo}</p>
      )}
    </div>
  )
}

// ============================== CATEGORÍAS ==============================
function TabCategorias({ defaults, categorias, reload }: {
  defaults: ReturnType<typeof useRevisionFiscal>['defaults']; categorias: string[]; reload: () => Promise<void>
}) {
  const [aviso, setAviso] = useState<Aviso>(null)
  const [aplicando, setAplicando] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<string | null>(null)

  const aplicar = async (categoria: string) => {
    setAplicando(categoria); setAviso(null); setConfirmar(null)
    const r = await aplicarPropuestaCategoria(categoria)
    setAplicando(null)
    if (!r.ok) { setAviso({ ok: false, text: r.error }); return }
    setAviso({ ok: true, text: `Propuesta aplicada a ${categoria}: ${r.data.prellenados} ${r.data.prellenados === 1 ? 'producto prellenado' : 'productos prellenados'} y ${r.data.validados} ${r.data.validados === 1 ? 'validado' : 'validados'}. Siguen requiriendo validación una por una.` })
    await reload()
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card" style={{ padding: 16 }}>
        <div className="eyebrow" style={{ marginTop: 0 }}><Layers size={13} /> Sugerencias por categoría</div>
        <p style={{ margin: 0, fontSize: 13 }}>
          Son <b>propuestas</b> para no teclear lo mismo muchas veces. Aplicarlas solo rellena los huecos de
          los productos <b>no validados</b>: nunca pisa un valor ya capturado, nunca toca un producto validado
          y <b>nunca valida nada</b>. La validación sigue siendo producto por producto.
        </p>
        <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
          <Info size={12} /> Definir los candidatos de una categoría es facultad de Dirección. Si no tienes
          ese permiso, el servidor rechazará el cambio.
        </p>
      </div>

      {aviso && (
        <p role="status" style={{ margin: 0, padding: '10px 12px', borderRadius: 10, fontSize: 13,
          background: aviso.ok ? 'var(--ok-bg)' : 'var(--danger-bg)' }}>{aviso.text}</p>
      )}

      <div className="card" style={{ padding: 0, minWidth: 0 }}>
        <div className="tbl-scroll">
          <table className="tbl-cards">
            <thead><tr><th>Categoría</th><th>Clave SAT</th><th>Unidad</th><th>Objeto</th><th>IVA</th><th /></tr></thead>
            <tbody>
              {defaults.length === 0 && (
                <tr><td colSpan={6} style={{ color: 'var(--muted)' }}>
                  Aún no hay candidatos definidos por categoría. Puedes trabajar producto por producto sin ellos.
                </td></tr>
              )}
              {defaults.map((d) => (
                <tr key={d.categoria}>
                  <td data-label="Categoría">{d.categoria}</td>
                  <td data-label="Clave SAT" className="mono" style={{ fontSize: 12 }}>{d.clave_prod_serv ?? '—'}</td>
                  <td data-label="Unidad" className="mono" style={{ fontSize: 12 }}>{d.clave_unidad ?? '—'}</td>
                  <td data-label="Objeto">{d.objeto_imp ?? '—'}</td>
                  <td data-label="IVA">{d.tratamiento_iva ?? '—'}{d.iva_tasa != null ? ` · ${d.iva_tasa}` : ''}</td>
                  <td data-label="">
                    <button type="button" className="btn ghost sm" disabled={aplicando === d.categoria} onClick={() => setConfirmar(d.categoria)}>
                      {aplicando === d.categoria ? 'Aplicando…' : 'Aplicar propuesta'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <DefinirCandidatos categorias={categorias} onDone={async (msg, ok) => { setAviso({ ok, text: msg }); if (ok) await reload() }} />

      {confirmar && (
        <ConfirmModal
          title="Aplicar la propuesta de la categoría"
          message={`Se rellenarán los huecos de los productos no validados de "${confirmar}". No se validará ningún producto y no se sobrescribirá ningún valor existente.`}
          confirmLabel="Aplicar propuesta"
          onClose={() => setConfirmar(null)}
          onConfirm={() => void aplicar(confirmar)}
        />
      )}
    </div>
  )
}

function DefinirCandidatos({ categorias, onDone }: { categorias: string[]; onDone: (msg: string, ok: boolean) => Promise<void> }) {
  const [cat, setCat] = useState('')
  const [form, setForm] = useState({ clave_prod_serv: '', clave_unidad: '', objeto_imp: '', tratamiento_iva: '', iva_tasa: '', notas: '' })
  const [guardando, setGuardando] = useState(false)
  const trat = TRATAMIENTOS.find((t) => t.valor === form.tratamiento_iva)

  const guardar = async () => {
    setGuardando(true)
    const cambios: CambiosFiscales = {}
    for (const [k, v] of Object.entries(form)) if (v.trim() !== '') (cambios as Record<string, string>)[k] = v.trim()
    const r = await definirDefaults(cat, cambios)
    setGuardando(false)
    await onDone(r.ok ? `Candidatos de ${cat} guardados. No validan ningún producto.` : r.error, r.ok)
  }

  return (
    <div className="card" style={{ padding: 16 }}>
      <div className="eyebrow" style={{ marginTop: 0 }}>Definir la sugerencia de una categoría</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <Campo label="Categoría">
          <select value={cat} onChange={(e) => setCat(e.target.value)} style={INP}>
            <option value="">Elegir…</option>
            {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Campo>
        <Campo label="Clave de producto/servicio">
          <input value={form.clave_prod_serv} onChange={(e) => setForm({ ...form, clave_prod_serv: e.target.value })} style={INP} inputMode="numeric" />
        </Campo>
        <Campo label="Clave de unidad">
          <input value={form.clave_unidad} onChange={(e) => setForm({ ...form, clave_unidad: e.target.value.toUpperCase() })} style={INP} />
        </Campo>
        <Campo label="Objeto de impuesto">
          <select value={form.objeto_imp} onChange={(e) => setForm({ ...form, objeto_imp: e.target.value })} style={INP}>
            <option value="">Sin definir</option>
            {OBJETOS.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
          </select>
        </Campo>
        <Campo label="Tratamiento de IVA">
          <select value={form.tratamiento_iva} onChange={(e) => {
            const v = e.target.value
            const t = TRATAMIENTOS.find((x) => x.valor === v)
            setForm({ ...form, tratamiento_iva: v, iva_tasa: t?.llevaTasa ? form.iva_tasa : '' })
          }} style={INP}>
            <option value="">Sin definir</option>
            {TRATAMIENTOS.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </select>
        </Campo>
        <Campo label="Tasa de IVA" hint={trat?.llevaTasa ? 'gravado: 0.16 · tasa cero: 0' : 'no aplica'}>
          <input value={form.iva_tasa} onChange={(e) => setForm({ ...form, iva_tasa: e.target.value })} style={INP} inputMode="decimal" disabled={!trat?.llevaTasa} />
        </Campo>
      </div>
      <div style={{ marginTop: 12 }}>
        <button type="button" className="btn" disabled={!cat || guardando} onClick={() => void guardar()}>
          {guardando ? 'Guardando…' : 'Guardar candidatos'}
        </button>
      </div>
    </div>
  )
}

// ============================== EVIDENCIA SIN PRODUCTO ==============================
function TabHuerfanas({ filas }: { filas: ObservacionEvidencia[] }) {
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card" style={{ padding: 16 }}>
        <div className="eyebrow" style={{ marginTop: 0 }}><Unlink size={13} /> Histórico sin producto · solo consulta</div>
        <p style={{ margin: 0, fontSize: 13 }}>
          Filas de la conciliación histórica que <b>no se pudieron asociar a un producto del catálogo con
          certeza</b>. Se conservan como evidencia; no se adivinó a qué producto pertenecen.
        </p>
        <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
          Desde aquí <b>no</b> se crean productos ni se asocian observaciones: asociar una fila es un cambio de
          evidencia fiscal y solo ocurre con una importación autorizada por Dirección, que agrega una
          observación nueva sin borrar la anterior.
        </p>
      </div>
      <div className="card" style={{ padding: 0, minWidth: 0 }}>
        <div className="tbl-scroll">
          <table className="tbl-cards">
            <thead><tr><th>Origen</th><th>Nombre en el archivo</th><th>Referencia</th><th>Precios</th><th>Clasificación</th><th>Por qué no se asoció</th></tr></thead>
            <tbody>
              {filas.length === 0 && <tr><td colSpan={6} style={{ color: 'var(--muted)' }}>No hay observaciones sin asociar.</td></tr>}
              {filas.map((o) => (
                <tr key={o.id}>
                  <td data-label="Origen" className="mono" style={{ fontSize: 12 }}>{o.source_ref}</td>
                  <td data-label="Nombre en el archivo">{o.source_nombre}</td>
                  <td data-label="Referencia" className="mono" style={{ fontSize: 12 }}>{o.source_referencia ?? '—'}</td>
                  <td data-label="Precios">
                    {o.precio_historico != null ? money(o.precio_historico) : '—'}
                    {o.precio_publicado != null ? ` → ${money(o.precio_publicado)}` : ''}
                  </td>
                  <td data-label="Clasificación">{EVIDENCIA[o.clasificacion as EvidenciaClase]?.etiqueta ?? o.clasificacion}</td>
                  <td data-label="Por qué no se asoció" style={{ fontSize: 12.5, color: 'var(--muted)' }}>{o.mapeo_motivo ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ============================== ÁTOMOS ==============================
/** Etiqueta de clasificación. Nunca dice ni insinúa una tasa de IVA. */
function EtiquetaEvidencia({ clase }: { clase: EvidenciaClase }) {
  const meta = EVIDENCIA[clase]
  if (!meta) return <span style={{ fontSize: 12 }}>{clase}</span>
  const tono = meta.tono === 'dang' ? 'p-dang' : meta.tono === 'warn' ? 'p-warn' : 'p-neu'
  return <span className={`pill ${tono}`} title={meta.advertencia}>{meta.etiqueta}</span>
}

function Dato({ k, v }: { k: string; v: string }) {
  return <span><span style={{ color: 'var(--muted)' }}>{k}: </span><b>{v}</b></span>
}

function Campo({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
      <span style={{ color: 'var(--muted)' }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{hint}</span>}
    </label>
  )
}
