// CC-3 · Conocimiento de producto (Dirección): cobertura por producto, versiones por sección,
// borrador → aprobar (T1/T2 exigen fuente; T2 exige habilitación + confirmación) → retirar /
// restaurar, fuentes y la importación del conocimiento ya existente como borrador.
// No muestra ni edita precio, stock, costo ni fiscal: eso tiene sus propias pantallas.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { confirmar as confirmarDlg, pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Cargando } from '../../app/EmptyState'
import { conocimiento as clientePorDefecto, SECCIONES, TIPOS_FUENTE, type ClienteConocimiento, type Cobertura, type Fuente, agruparCobertura, filtrarGrupos, resumenCobertura, aprobadasEfectivas, type Version, type Claim } from '../../data/ops/conocimiento'

const input: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid var(--line, #e5e7eb)', borderRadius: 10, fontFamily: 'inherit', fontSize: 14, background: 'var(--card, #fff)', color: 'inherit' }
const sutil: React.CSSProperties = { fontSize: 12, color: 'var(--ink-3, #667)' }
const COLOR_ESTADO: Record<string, string> = { draft: '#b45309', approved: '#15803d', retired: '#6b7280' }
const ETIQUETA_ESTADO: Record<string, string> = { draft: 'Borrador', approved: 'Aprobada', retired: 'Retirada' }
const etiquetaSeccion = (k: string) => SECCIONES.find((s) => s.key === k)?.label ?? k
// Los niveles T0/T1/T2 son el contrato interno (fuente y habilitación); en pantalla se leen en humano.
const ETIQUETA_NIVEL: Record<string, string> = { T0: 'General', T1: 'Técnico', T2: 'Clínico' }
const nivelHumano = (n?: string) => (n ? ETIQUETA_NIVEL[n] ?? n : '')

export function Conocimiento({ cliente = clientePorDefecto }: { cliente?: ClienteConocimiento }) {
  const [cobertura, setCobertura] = useState<Cobertura[]>([])
  const [fuentes, setFuentes] = useState<Fuente[]>([])
  const [filtro, setFiltro] = useState('')
  const [soloFaltantes, setSoloFaltantes] = useState(false)
  const [sel, setSel] = useState<Cobertura | null>(null)
  const [versiones, setVersiones] = useState<Version[]>([])
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  const [t2, setT2] = useState(false)
  const [editor, setEditor] = useState<{ id: string | null; rev: number | null; seccion: string; contenido: string; source_id: string } | null>(null)
  const [claims, setClaims] = useState<Claim[]>([])
  const [nuevaFuente, setNuevaFuente] = useState<{ tipo: string; referencia: string; documento_url: string; version: string } | null>(null)

  const cargar = useCallback(async () => {
    const [c, f] = await Promise.all([cliente.cobertura(), cliente.fuentes()])
    if (!c.ok) { setError(c.error); setCargando(false); return }
    setCobertura(c.data ?? []); if (f.ok) setFuentes(f.data ?? []); setError(null); setCargando(false)
  }, [cliente])
  const cargarVersiones = useCallback(async (p: Cobertura) => {
    const r = await cliente.listar(p.product_id)
    if (!r.ok) { setError(r.error); return }
    setVersiones(r.data ?? [])
  }, [cliente])
  useEffect(() => { void cargar() }, [cargar])

  const grupos = useMemo(() => agruparCobertura(cobertura), [cobertura])
  const lista = useMemo(() => filtrarGrupos(grupos, filtro, soloFaltantes), [grupos, filtro, soloFaltantes])
  const resumen = useMemo(() => resumenCobertura(grupos), [grupos])
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())
  const [mostrar, setMostrar] = useState(25)
  const alternar = (id: string) => setAbiertos((a) => { const n = new Set(a); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const padreDe = (c: Cobertura) => (c.padre ? cobertura.find((x) => x.product_id === c.padre) ?? null : null)

  const abrir = async (p: Cobertura) => { setSel(p); setEditor(null); setClaims([]); setAviso(null); await cargarVersiones(p) }
  const refrescar = async () => { await cargar(); if (sel) { const s = cobertura.find((c) => c.product_id === sel.product_id); await cargarVersiones(s ?? sel) } }

  const guardar = async () => {
    if (!sel || !editor) return
    const r = await cliente.guardar({ product_id: sel.product_id, seccion: editor.seccion, contenido: editor.contenido, source_id: editor.source_id || null, id: editor.id, rev: editor.rev })
    if (!r.ok) { setError(r.error); return }
    setError(null); setClaims(r.data.claims ?? []); setAviso(`Borrador v${r.data.version} guardado (${r.data.nivel}).`); setEditor(null); await refrescar()
  }
  const aprobar = async (v: Version) => {
    let confirmar = false
    if (v.nivel === 'T2') { confirmar = (await confirmarDlg('Contenido clínico/regulatorio. ¿Confirmas que fue revisado y que Renovacell asume su publicación a doctores verificados?')); if (!confirmar) return }
    const r = await cliente.aprobar(v.id, confirmar)
    if (!r.ok) { setError(r.error); return }
    setError(null); setAviso(`Aprobada ${etiquetaSeccion(v.seccion)} v${v.version}${r.data.retirada ? ' (la versión anterior quedó retirada)' : ''}.`); await refrescar()
  }
  // FICHAS POR FAMILIA · aprobar la ficha completa (borradores revisados). Lo clínico pide la misma confirmación.
  const aprobarFicha = async () => {
    if (!sel) return
    const hayClinico = versiones.some((v) => v.estado === 'draft' && v.nivel === 'T2')
    if (!(await confirmarDlg(`Se aprueban todos los borradores de ${sel.nombre}. ¿Ya los revisaste?`))) return
    const confirmar = hayClinico && t2 ? (await confirmarDlg('Incluye contenido clínico/regulatorio. ¿Confirmas que fue revisado y que Renovacell asume su publicación a doctores verificados?')) : false
    const r = await cliente.aprobarFicha(sel.product_id, confirmar)
    if (!r.ok) { setError(r.error); return }
    const MOTIVO: Record<string, string> = { FUENTE_REQUERIDA: 'falta su fuente', T2_BLOQUEADO: 'es información clínica (actívala y confirma)', CLAIM_PROHIBIDO: 'tiene una afirmación prohibida', CLAIM_REQUIERE_T2: 'tiene lenguaje clínico' }
    setError(null)
    setAviso(`Aprobadas ${r.data.aprobadas}.` + (r.data.pendientes.length ? ' Quedan en borrador: ' + r.data.pendientes.map((p) => `${etiquetaSeccion(p.seccion)} (${MOTIVO[p.motivo] ?? p.motivo})`).join(', ') + '.' : ''))
    await refrescar()
  }
  const retirar = async (v: Version) => {
    const motivo = (await pedirTexto('Motivo del retiro:')); if (!motivo) return
    const r = await cliente.retirar(v.id, motivo); if (!r.ok) { setError(r.error); return }
    setError(null); setAviso('Versión retirada.'); await refrescar()
  }
  const restaurar = async (v: Version) => {
    const r = await cliente.restaurar(v.id); if (!r.ok) { setError(r.error); return }
    setError(null); setAviso(`Copiada como borrador v${r.data.version}; revísala y apruébala.`); await refrescar()
  }
  const importar = async () => {
    if (!(await confirmarDlg('Importa como BORRADOR lo que el catálogo ya sabe (presentación, tagline, chips, folletos, textos del sitio). Nada se aprueba automáticamente. ¿Continuar?'))) return
    const r = await cliente.importar(); if (!r.ok) { setError(r.error); return }
    const d = r.data; setAviso(`Importado como borrador: ${Object.entries(d).map(([k, n]) => `${k} ${n}`).join(' · ')}.`); await refrescar()
  }
  const cambiarT2 = async () => {
    const siguiente = !t2
    if (siguiente && !(await confirmarDlg('Permitir información clínica deja aprobar y servir contenido clínico/regulatorio a doctores verificados. ¿Dirección lo autoriza?'))) return
    const r = await cliente.configurarT2(siguiente); if (!r.ok) { setError(r.error); return }
    setT2(r.data); setAviso(r.data ? 'Información clínica permitida.' : 'Información clínica bloqueada.')
  }
  const registrarFuente = async () => {
    if (!nuevaFuente?.referencia.trim()) return
    const r = await cliente.registrarFuente({ tipo: nuevaFuente.tipo, referencia: nuevaFuente.referencia.trim(), documento_url: nuevaFuente.documento_url.trim() || null, version: nuevaFuente.version.trim() || null })
    if (!r.ok) { setError(r.error); return }
    setNuevaFuente(null); setAviso('Fuente registrada.'); const f = await cliente.fuentes(); if (f.ok) setFuentes(f.data ?? [])
    if (editor) setEditor({ ...editor, source_id: r.data })
  }

  const editarVersion = (v: Version) => { setEditor({ id: v.id, rev: v.rev, seccion: v.seccion, contenido: v.contenido, source_id: v.source_id ?? '' }); setClaims([]) }
  const nuevaSeccion = (seccion: string) => { setEditor({ id: null, rev: null, seccion, contenido: '', source_id: '' }); setClaims([]) }
  const nivelEditor = SECCIONES.find((s) => s.key === editor?.seccion)?.nivel

  return (
    <div className="card" data-testid="conocimiento">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: '0 0 4px' }}>Conocimiento de producto</h2>
          <p style={{ margin: 0, ...sutil }}>Lo que la IA y el equipo pueden afirmar de cada producto: por sección, con versión, fuente y aprobación de Dirección. Precio, existencias y fiscal viven en sus propias pantallas.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label style={{ ...sutil, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={t2} onChange={cambiarT2} data-testid="t2-switch" /> Permitir información clínica para doctores verificados</label>
          <button type="button" className="btn ghost sm" onClick={importar} data-testid="btn-importar">Importar lo existente como borrador</button>
        </div>
      </div>
      {error && <div role="alert" style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: '#fef2f2', color: '#991b1b', fontSize: 13 }}>{error}</div>}
      {aviso && <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: '#f0fdf4', color: '#166534', fontSize: 13 }}>{aviso}</div>}
      <div style={{ display: 'flex', gap: 16, marginTop: 12, ...sutil }} data-testid="resumen">
        <span>Productos: <b>{resumen.productos}</b></span><span>Presentaciones: <b>{resumen.presentaciones}</b> <span style={{ fontWeight: 400 }}>(usan la ficha de su producto)</span></span><span>Con ficha aprobada: <b>{resumen.conFicha}</b></span><span>Con borradores: <b>{resumen.conBorrador}</b></span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: sel ? 'minmax(260px, 1fr) 2fr' : '1fr', gap: 16, marginTop: 16 }}>
        <section>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <input style={input} placeholder="Buscar producto, presentación, familia o categoría" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
            <label style={{ ...sutil, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={soloFaltantes} onChange={(e) => setSoloFaltantes(e.target.checked)} /> Sin ficha</label>
          </div>
          {cargando && <Cargando plano />}
          <div className="tasklist" data-testid="lista-productos">
            {lista.slice(0, filtro || soloFaltantes ? lista.length : mostrar).map(({ prod: c, hijos }) => {
              const abierto = abiertos.has(c.product_id) || ((!!filtro.trim() || soloFaltantes) && hijos.length > 0 && hijos.length < 8)
              const total = cobertura.filter((x) => x.padre === c.product_id).length
              return (
                <div key={c.product_id} className="kn-grupo">
                  <div className={'kn-fila' + (sel?.product_id === c.product_id ? ' kn-fila--sel' : '')}>
                    <button type="button" className="kn-fila-btn" onClick={() => void abrir(c)} data-testid="producto-item">
                      <span className="kn-nombre">{c.nombre}</span>
                      <span style={sutil}>{[c.categoria, c.familia && c.familia !== c.nombre ? c.familia : null].filter(Boolean).join(' · ')}</span>
                    </button>
                    <span className={'pill ' + (c.aprobadas.length ? 'p-ok' : c.borradores.length ? 'p-warn' : '')} data-testid="estado-ficha">
                      {c.aprobadas.length ? `${c.aprobadas.length} secciones aprobadas` : c.borradores.length ? `${c.borradores.length} en borrador` : 'Sin ficha'}
                    </span>
                    {total > 0 && (
                      <button type="button" className="btn ghost sm" onClick={() => alternar(c.product_id)} aria-expanded={abierto} data-testid="ver-presentaciones">
                        {total} presentaci{total === 1 ? 'ón' : 'ones'} {abierto ? '▴' : '▾'}
                      </button>
                    )}
                  </div>
                  {abierto && hijos.length > 0 && (
                    <div className="kn-hijos" data-testid="presentaciones">
                      {hijos.map((h) => {
                        const ef = aprobadasEfectivas(h, c)
                        return (
                          <button key={h.product_id} type="button" className={'kn-hijo' + (sel?.product_id === h.product_id ? ' kn-fila--sel' : '')} onClick={() => void abrir(h)} data-testid="presentacion-item">
                            <span>{h.nombre}</span>
                            <span style={sutil}>{h.aprobadas.length ? `${h.aprobadas.length} propias + usa la del producto` : ef.length ? 'Usa la ficha del producto' : 'Sin ficha'}{h.borradores.length ? ` · ${h.borradores.length} en borrador` : ''}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
            {!cargando && lista.length === 0 && <div className="task" style={sutil}>Nada coincide con la búsqueda.</div>}
            {!filtro && !soloFaltantes && lista.length > mostrar && (
              <button type="button" className="rh-mas" onClick={() => setMostrar(lista.length)} data-testid="ver-mas-productos">Ver los {lista.length - mostrar} restantes</button>
            )}
          </div>
        </section>

        {sel && (
          <section data-testid="detalle">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h3 style={{ margin: 0 }}>{sel.nombre}</h3>
              <span style={{ display: 'flex', gap: 6 }}>
                {versiones.some((v) => v.estado === 'draft') && <button type="button" className="btn sm" onClick={() => void aprobarFicha()} data-testid="btn-aprobar-ficha">Aprobar ficha completa</button>}
                <button type="button" className="btn ghost sm" onClick={() => { setSel(null); setEditor(null) }}>Cerrar</button>
              </span>
            </div>
            {padreDe(sel) && (
              <div className="kn-hereda" data-testid="aviso-hereda">Esta presentación usa la ficha de <button type="button" className="kn-link" onClick={() => { const p = padreDe(sel); if (p) void abrir(p) }}>{padreDe(sel)!.nombre}</button>{padreDe(sel)!.aprobadas.length ? ` (${padreDe(sel)!.aprobadas.length} secciones aprobadas)` : ' (todavía sin aprobar)'}. Aquí solo escribe lo que sea distinto en esta presentación.</div>
            )}
            <div style={{ ...sutil, margin: '4px 0 12px' }}>Falta lo general: {(sel.faltantes_t0 ?? []).filter((k) => !(padreDe(sel)?.aprobadas ?? []).includes(k)).map(etiquetaSeccion).join(', ') || 'nada'} · Falta lo técnico: {(sel.faltantes_t1 ?? []).filter((k) => !(padreDe(sel)?.aprobadas ?? []).includes(k)).map(etiquetaSeccion).join(', ') || 'nada'}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {SECCIONES.map((s) => <button key={s.key} type="button" className="btn ghost sm" onClick={() => nuevaSeccion(s.key)} data-testid={`nueva-${s.key}`}>+ {s.label} <span style={sutil}>{nivelHumano(s.nivel)}</span></button>)}
            </div>

            {editor && (
              <div style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 12, padding: 12, marginBottom: 12 }} data-testid="editor">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <strong>{editor.id ? 'Editar borrador' : 'Nueva versión'} · {etiquetaSeccion(editor.seccion)}</strong><span style={sutil}>{nivelHumano(nivelEditor)}{nivelEditor !== 'T0' ? ' · exige fuente' : ''}{nivelEditor === 'T2' ? ' · requiere permitir información clínica' : ''}</span>
                </div>
                <textarea style={{ ...input, minHeight: 120 }} maxLength={4000} value={editor.contenido} onChange={(e) => setEditor({ ...editor, contenido: e.target.value })} placeholder="Texto que Renovacell puede afirmar. Sin precios, sin existencias, sin promesas." data-testid="editor-contenido" />
                <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select style={{ ...input, width: 'auto', flex: 1 }} value={editor.source_id} onChange={(e) => setEditor({ ...editor, source_id: e.target.value })} data-testid="editor-fuente">
                    <option value="">Sin fuente</option>
                    {fuentes.map((f) => <option key={f.id} value={f.id}>{f.tipo} · {f.referencia}{f.version ? ` (${f.version})` : ''}</option>)}
                  </select>
                  <button type="button" className="btn ghost sm" onClick={() => setNuevaFuente({ tipo: 'fabricante', referencia: '', documento_url: '', version: '' })}>+ Fuente</button>
                  <button type="button" className="btn btn-primary" onClick={guardar} disabled={!editor.contenido.trim()} data-testid="btn-guardar">Guardar borrador</button>
                  <button type="button" className="btn ghost sm" onClick={() => setEditor(null)}>Cancelar</button>
                </div>
                {nuevaFuente && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr auto auto', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    <select style={{ ...input, width: 'auto' }} value={nuevaFuente.tipo} onChange={(e) => setNuevaFuente({ ...nuevaFuente, tipo: e.target.value })}>{TIPOS_FUENTE.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                    <input style={input} placeholder="Referencia (p. ej. Ficha técnica fabricante 2026)" value={nuevaFuente.referencia} onChange={(e) => setNuevaFuente({ ...nuevaFuente, referencia: e.target.value })} />
                    <input style={input} placeholder="URL del documento (https://…)" value={nuevaFuente.documento_url} onChange={(e) => setNuevaFuente({ ...nuevaFuente, documento_url: e.target.value })} />
                    <input style={{ ...input, width: 90 }} placeholder="Versión" value={nuevaFuente.version} onChange={(e) => setNuevaFuente({ ...nuevaFuente, version: e.target.value })} />
                    <button type="button" className="btn btn-primary" onClick={registrarFuente}>Registrar</button>
                  </div>
                )}
              </div>
            )}
            {claims.length > 0 && (
              <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#fffbeb', color: '#92400e', fontSize: 13 }} data-testid="claims">
                Revisión de claims: {claims.map((c) => `${c.tipo}: ${c.motivo}`).join(' · ')}
              </div>
            )}

            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {versiones.length === 0 && <li style={sutil}>Sin versiones. Crea la primera con los botones de sección.</li>}
              {versiones.map((v) => (
                <li key={v.id} style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 10, padding: '10px 12px' }} data-testid="version-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                    <div><strong>{etiquetaSeccion(v.seccion)}</strong> <span style={sutil}>{nivelHumano(v.nivel)} · v{v.version}</span> <span style={{ fontSize: 12, fontWeight: 600, color: COLOR_ESTADO[v.estado] }}>{ETIQUETA_ESTADO[v.estado]}</span></div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {v.estado === 'draft' && <><button type="button" className="btn ghost sm" onClick={() => editarVersion(v)}>Editar</button><button type="button" className="btn ghost sm" onClick={() => void aprobar(v)} data-testid="btn-aprobar">Aprobar</button></>}
                      {v.estado === 'approved' && <button type="button" className="btn ghost sm" style={{ color: 'var(--danger)' }} onClick={() => void retirar(v)}>Retirar</button>}
                      {v.estado === 'retired' && <button type="button" className="btn ghost sm" onClick={() => void restaurar(v)}>Restaurar como borrador</button>}
                    </div>
                  </div>
                  <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', fontSize: 14 }}>{v.contenido}</div>
                  <div style={{ ...sutil, marginTop: 4 }}>{v.fuente ? `Fuente: ${v.fuente}` : 'Sin fuente'}{v.importado_de ? ` · importado de ${v.importado_de}` : ''}{v.retired_reason ? ` · retiro: ${v.retired_reason}` : ''}</div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
