// DIRECCIÓN · Control de inventario (W1).
//  · Devoluciones por disponer: Dirección decide el destino de lo que Almacén recibió e
//    inspeccionó — VENDIBLE (regresa a su lote, solo si llegó en buen estado y vigente) o MERMA.
//  · Conciliación lote ↔ kardex: la existencia de cada lote debe ser la suma de sus
//    movimientos; también acumulados de compra, salidas por renglón, devoluciones ≤ surtido y
//    alertas (pago llegado tras cancelar). Errores esperados: 0.
//  · Bajas de almacén (D-06): mermas y ajustes negativos que Almacén aplica sin aprobación
//    previa, para revisión posterior de Dirección.
import React, { useMemo, useState } from 'react'
import { Vistas } from '../../app/Vistas'
import { Icon } from '../../app/icons'
import { QueEs, QueEsParte } from '../../app/QueEs'
import { Vacio, Cargando } from '../../app/EmptyState'
import { ListaInicio } from '../home/primitives'
import { fmtDate } from '../../lib/format'
import { hasSupabase, supabase } from '../../lib/supabase'
import { useStockReturns } from '../../data/hooks/useStockReturns'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { useOpId } from '../../data/hooks/useOpId'
import { w1Message } from '../../data/ops/w1Command'
import { pendingDisposicion, disponerDevolucion, type StockReturn, type StockReturnLine, type Disposition } from '../../data/store/stockReturnsStore'
import { cantidadVista, esMediaCaja } from '../../lib/cajas'
import { toast } from '../../app/Toast'
import { useAutorizacionesInv, decidirAutorizacion, lineasEnEspera, recargarAutorizaciones, ETIQUETA_TIPO_AUT, TEXTO_ENVIADA, type AutorizacionInv } from '../../data/ops/autorizacionesInv'

type Tab = 'aut' | 'disp' | 'conc' | 'bajas'
interface ConcRow { check_id: string; severidad: 'error' | 'alerta' | 'info'; entidad: string; entidad_id: string; detalle: string | null; esperado: number | null; obtenido: number | null }
interface BajaRow { movement_id: string; created_at: string; actor_email: string | null; actor_role: string | null; motivo: string | null; tipo: string; sku: string; lote: string; cantidad: number }

const CHECK_LABEL: Record<string, string> = {
  C1_lote_kardex: 'Existencia del lote ≠ suma del kardex',
  C2_compra_acumulado: 'Acumulado de compra ≠ recepciones',
  C3_renglon_salidas: 'Renglón surtido sin sus salidas exactas',
  C4_disposicion_movimiento: 'Disposición sin su movimiento',
  C5_devuelto_excede: 'Devuelto mayor que lo surtido',
  C6_pendiente_fisico: 'Pendiente físico (reingreso / disposición)',
  C7_pago_tras_cancelar: 'Pago llegado tras cancelar (revisar reembolso)',
  C8_caducado_en_stock: 'Lote caducado con existencia',
  C9_baja_almacen: 'Baja de almacén (últimos 30 días)',
}

export function ControlInventario() {
  // AUTORIZACIONES (10 dic 2026, dueño): si Almacén pidió mermas o correcciones, la vista abre ahí.
  const aut = useAutorizacionesInv()
  const pendientes = aut.data.filter((a) => a.estado === 'pendiente').length
  const [tab, setTab] = useState<Tab | null>(null)
  const t: Tab = tab ?? (pendientes > 0 ? 'aut' : 'disp')
  return (
    <div className="grid" style={{ gap: 16 }}>
      <QueEs id="control_inventario" sinPartes />
      {!hasSupabase && <div className="sysnote"><span>Disponible con el sistema conectado.</span></div>}
      <Vistas etiqueta="Control de inventario" valor={t} onCambio={setTab} opciones={[['aut', pendientes ? `Por autorizar (${pendientes})` : 'Por autorizar'], ['disp', 'Devoluciones por disponer'], ['conc', 'Conciliación'], ['bajas', 'Bajas de almacén']] as const} />
      {t !== 'aut' && <QueEsParte id="control_inventario" parte={t === 'disp' ? 'Devoluciones por disponer' : t === 'conc' ? 'Conciliación' : 'Bajas de almacén'} />}
      {t === 'aut' && <PorAutorizar lista={aut.data} cargando={aut.loading} />}
      {t === 'disp' && <Disposicion />}
      {t === 'conc' && <Conciliacion />}
      {t === 'bajas' && <Bajas />}
    </div>
  )
}

/** Solicitudes de Almacén / Auxiliar (mermas y correcciones) que esperan a Dirección. */
function PorAutorizar({ lista, cargando }: { lista: AutorizacionInv[]; cargando: boolean }) {
  // 15 dic 2026 (David: «necesita ser más específico de qué producto habla»): el producto sale del lote.
  const { data: lots } = useLots()
  const { data: products } = useProducts()
  const producto = (a: AutorizacionInv): string | null => {
    const lot = a.lot_id ? lots.find((l) => l.id === a.lot_id) : undefined
    return lot ? products.find((p) => p.id === lot.product_id)?.name ?? null : null
  }
  const pend = lista.filter((a) => a.estado === 'pendiente')
  const hechas = lista.filter((a) => a.estado !== 'pendiente').slice(0, 15)
  if (cargando) return <Cargando filas={2} />
  return (
    <>
      <div className="ms">Mermas y correcciones de inventario que pidió Almacén. Al <b>autorizar</b> se aplican en el inventario; al <b>rechazar</b> no se mueve nada y se le avisa por qué.</div>
      {pend.length === 0 && <div className="pa-vacio-c"><Vacio icono="check" titulo="Nada por autorizar" pista="Cuando Almacén pida una merma o una corrección, aparece aquí y te llega un aviso." /></div>}
      {pend.map((a) => <AutorizacionCard key={a.id} a={a} producto={producto(a)} />)}
      {hechas.length > 0 && (
        <div className="card inv-decididas">
          <div className="eyebrow" style={{ marginTop: 0 }}>Decididas (últimos 30 días)</div>
          <ListaInicio testid="inv-decididas">
            {hechas.map((a) => { const r = partesResumen(a.resumen, producto(a)); return (
              <div key={a.id} className="taskrow inv-dec-fila">
                <span className="taskrow-tx">
                  <span className="taskrow-t">{r.titulo}</span>
                  {r.detalle && <span className="taskrow-d">{r.detalle}{a.nota_decision && <> · <i>{a.nota_decision}</i></>}</span>}
                </span>
                <span className="inv-dec-lado">
                  <span className={'pill ' + (a.estado === 'aprobada' ? 'p-ok' : 'p-dang')}>{a.estado === 'aprobada' ? 'Autorizada' : 'Rechazada'}</span>
                  <span className="inv-dec-fecha">{a.decidido_at ? fmtDate(a.decidido_at) : ''}</span>
                </span>
              </div>
            ) })}
          </ListaInicio>
        </div>
      )}
    </>
  )
}

function AutorizacionCard({ a, producto }: { a: AutorizacionInv; producto?: string | null }) {
  const [rechazando, setRechazando] = useState(false)
  const [nota, setNota] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const decidir = async (aprobar: boolean) => {
    if (busy) return
    setBusy(true); setErr(null)
    const r = await decidirAutorizacion(a.id, aprobar, aprobar ? undefined : nota.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    toast(aprobar ? 'Autorizada: ya se aplicó en el inventario.' : 'Rechazada: se le avisó a Almacén.')
  }
  const r = partesResumen(a.resumen, producto)
  return (
    <div className="card inv-aut" data-testid={`inv-aut-${a.id}`}>
      <div className="inv-aut-fila">
        <div className="inv-aut-tx">
          <div className="inv-aut-t"><span className="pill p-warn">{ETIQUETA_TIPO_AUT[a.tipo]}</span> <b>{r.titulo}</b></div>
          {r.detalle && <div className="inv-aut-d">{r.detalle}</div>}
          <div className="inv-aut-f">Pedida el {fmtDate(a.created_at)}</div>
        </div>
        <div className="inv-aut-botones">
          {rechazando
            ? <><button className="btn ghost sm" type="button" onClick={() => setRechazando(false)} disabled={busy}>Volver</button>
                <button className="btn sm" type="button" style={{ background: 'var(--danger)' }} disabled={busy || nota.trim().length < 3} onClick={() => void decidir(false)} data-testid="inv-aut-rechazar-ok">{busy ? 'Guardando…' : 'Rechazar'}</button></>
            : <><button className="btn ghost sm" type="button" onClick={() => setRechazando(true)} disabled={busy} data-testid="inv-aut-rechazar">Rechazar</button>
                <button className="btn sm" type="button" disabled={busy} onClick={() => void decidir(true)} data-testid="inv-aut-aprobar"><Icon name="check" /> {busy ? 'Aplicando…' : 'Autorizar'}</button></>}
        </div>
      </div>
      {rechazando && <input className="mod-input" style={{ marginTop: 10, width: '100%' }} value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="¿Por qué la rechazas? (Almacén lo ve)" data-testid="inv-aut-nota" />}
      {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 10 }}><span>{err}</span></div>}
    </div>
  )
}

/** «Corrección · lote X · −53 · Ajuste · X · nota…» → título corto y el detalle sin repetir el lote (15 dic, David). */
export function partesResumen(resumen: string, producto?: string | null): { titulo: string; detalle: string } {
  const p = resumen.split(' · ').map((x) => x.trim()).filter(Boolean)
  if (p.length < 3 || !/^lote /i.test(p[1] ?? '')) return { titulo: resumen, detalle: '' }
  const lote = p[1].replace(/^lote /i, '')
  const delta = p[2]
  const titulo = `${producto ? `${producto} · ` : ''}lote ${lote} · ${/^[+−-]?\d/.test(delta) ? `${delta} ${Math.abs(Number(delta.replace('−', '-'))) === 1 ? 'pza' : 'pzas'}` : delta}`
  const detalle = p.slice(3).filter((x) => x !== lote).join(' · ')
  return { titulo, detalle }
}

/** Devoluciones por disponer. `almacen`: la ve Alberto (10 dic 2026) — «Merma» se manda a autorizar a Dirección. */
export function Disposicion({ almacen = false }: { almacen?: boolean }) {
  const { data: returns, loading } = useStockReturns()
  const aut = useAutorizacionesInv()
  const enEspera = useMemo(() => lineasEnEspera(aut.data), [aut.data])
  const groups = useMemo(() => {
    const m = new Map<string, { ret: StockReturn; lines: StockReturnLine[] }>()
    pendingDisposicion(returns).forEach(({ ret, line }) => {
      const g = m.get(ret.id) ?? { ret, lines: [] }
      g.lines.push(line); m.set(ret.id, g)
    })
    return [...m.values()]
  }, [returns])
  if (loading) return <Cargando filas={2} />
  if (groups.length === 0) return <div className="pa-vacio-c"><Vacio icono="check" titulo="No hay devoluciones pendientes" pista="Cuando regrese mercancía, aquí decides si vuelve al almacén o se da de baja." /></div>
  return <>
    {almacen && <div className="ms" data-testid="disp-almacen-ayuda">Decide el destino de lo que regresó: <b>Vendible</b> vuelve al inventario en ese momento; <b>Merma</b> la autoriza Dirección antes de aplicarse.</div>}
    {groups.map((g) => <DisposicionCard key={g.ret.id} ret={g.ret} lines={g.lines} enEspera={enEspera} almacen={almacen} />)}
  </>
}

function DisposicionCard({ ret, lines: todas, enEspera, almacen }: { ret: StockReturn; lines: StockReturnLine[]; enEspera: Set<string>; almacen: boolean }) {
  const lines = todas.filter((l) => !enEspera.has(l.id))
  const esperando = todas.filter((l) => enEspera.has(l.id))
  const { data: orders } = useAllOrders()
  const { data: lots } = useLots()
  const { data: products } = useProducts()
  const [dest, setDest] = useState<Record<string, Disposition>>(() => Object.fromEntries(lines.map((l) => [l.id, l.inspection === 'ok' ? 'vendible' : 'merma'])))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { opId } = useOpId()
  const folio = orders.find((o) => o.id === ret.order_id)?.external_ref ?? ret.order_id.slice(0, 8)

  const aplicar = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    const r = await disponerDevolucion(opId, lines.map((l) => ({ line_id: l.id, disposition: dest[l.id] })))
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    const d = r.data as { status?: string; merma_pendiente?: number } | undefined
    if (d?.status === 'pendiente_autorizacion' || (d?.merma_pendiente ?? 0) > 0) toast(TEXTO_ENVIADA, 'info')
    recargarAutorizaciones()
  }

  return (
    <div className="card">
      <div style={{ fontWeight: 600, marginBottom: 8 }}>{folio} · {ret.origin === 'cancelacion' ? 'reingreso de cancelación' : 'devolución'} <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-3)' }}>{fmtDate(ret.created_at)}</span></div>
      {lines.map((l) => {
        const lot = lots.find((x) => x.id === l.lot_id)
        const puedeVender = l.inspection === 'ok'
        return (
          <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 180 }}>
              {products.find((p) => p.id === l.product_id)?.name ?? 'Producto'} · <span className="mono">{lot?.lot_code ?? '—'}</span> · <b>{cantidadVista(products.find((p) => p.id === l.product_id), l.qty, 'u')}</b>{/* CAJAS-MEDIOS */}
              <span className={'pill ' + (l.inspection === 'ok' ? 'p-ok' : 'p-dang')} style={{ marginLeft: 8, fontSize: 10.5 }}>{l.inspection}</span>
              {l.notes && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)' }}>{l.notes}</span>}
            </span>
            <div className="seg">
              <button type="button" disabled={!puedeVender} title={puedeVender ? undefined : 'Dañado o caducado: solo merma'} className={dest[l.id] === 'vendible' ? 'active' : undefined} onClick={() => setDest((d) => ({ ...d, [l.id]: 'vendible' }))}>Vendible</button>
              <button type="button" className={dest[l.id] === 'merma' ? 'active' : undefined} onClick={() => setDest((d) => ({ ...d, [l.id]: 'merma' }))}>Merma</button>
            </div>
          </div>
        )
      })}
      {esperando.map((l) => (
        <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }} data-testid={`disp-espera-${l.id}`}>
          <span style={{ flex: 1, minWidth: 180 }}>{products.find((p) => p.id === l.product_id)?.name ?? 'Producto'} · <span className="mono">{lots.find((x) => x.id === l.lot_id)?.lot_code ?? '—'}</span> · <b>{cantidadVista(products.find((p) => p.id === l.product_id), l.qty, 'u')}</b></span>
          <span className="pill p-warn">Merma esperando autorización de Dirección</span>
        </div>
      ))}
      {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 10 }}><span>{err}</span></div>}
      {lines.length > 0 && <div style={{ textAlign: 'right', marginTop: 10 }}>
        <button className="btn sm" type="button" disabled={busy} onClick={aplicar} data-testid="disp-aplicar"><Icon name="check" /> {busy ? 'Aplicando…' : err ? 'Reintentar' : almacen && lines.some((l) => dest[l.id] === 'merma') ? 'Aplicar y pedir autorización de merma' : 'Aplicar destino'}</button>
      </div>}
    </div>
  )
}

function Conciliacion() {
  const [rows, setRows] = useState<ConcRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const correr = async () => {
    setBusy(true); setErr(null)
    const { data, error } = await supabase.rpc('conciliar_inventario') as unknown as { data: ConcRow[] | null; error: { message: string } | null }
    setBusy(false)
    if (error) { setErr(w1Message(error.message)); return }
    setRows(data ?? [])
  }
  const errores = (rows ?? []).filter((r) => r.severidad === 'error')
  const otros = (rows ?? []).filter((r) => r.severidad !== 'error')
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div className="eyebrow" style={{ margin: 0 }}>¿Las existencias cuadran con sus entradas y salidas?</div>
        <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} disabled={busy || !hasSupabase} onClick={() => void correr()}>{busy ? 'Conciliando…' : 'Conciliar ahora'}</button>
      </div>
      {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 10 }}><span>{err}</span></div>}
      {rows && (
        <div style={{ marginTop: 12 }}>
          <div className="sysnote" style={errores.length ? { background: 'var(--danger-bg)', color: 'var(--danger)' } : undefined}>
            <Icon name={errores.length ? 'x' : 'check'} />
            <span>{errores.length === 0 ? '0 diferencias: la existencia de cada lote cuadra con sus entradas y salidas.' : `${errores.length} ${errores.length === 1 ? 'diferencia' : 'diferencias'} de inventario. Revísalas antes de operar.`}</span>
          </div>
          {[...errores, ...otros].length > 0 && (
            <table className="tbl-cards" style={{ marginTop: 10 }}>
              <thead><tr><th>Tipo</th><th>Detalle</th><th>Esperado</th><th>Obtenido</th></tr></thead>
              <tbody>
                {[...errores, ...otros].map((r, i) => (
                  <tr key={`${r.check_id}-${r.entidad_id}-${i}`}>
                    <td data-label="Tipo"><span className={'pill ' + (r.severidad === 'error' ? 'p-dang' : r.severidad === 'alerta' ? 'p-warn' : 'p-neu')}>{CHECK_LABEL[r.check_id] ?? r.check_id}</span></td>
                    <td data-label="Detalle">{r.detalle ?? '—'}</td>
                    <td data-label="Esperado" className="mono">{r.esperado ?? '—'}</td>
                    <td data-label="Obtenido" className="mono">{r.obtenido ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}

function Bajas() {
  // CAJAS-MEDIOS: la baja de un producto de media caja se lee en cajas (se ubica por SKU).
  const { data: products } = useProducts()
  const cant = (sku: string, n: number) => {
    const p = products.find((x) => x.sku === sku)
    return esMediaCaja(p) ? `${n < 0 ? '-' : ''}${cantidadVista(p, Math.abs(n))}` : String(n)
  }
  const [rows, setRows] = useState<BajaRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const cargar = async () => {
    setBusy(true); setErr(null)
    const { data, error } = await supabase.rpc('auditoria_bajas') as unknown as { data: BajaRow[] | null; error: { message: string } | null }
    setBusy(false)
    if (error) { setErr(w1Message(error.message)); return }
    setRows(data ?? [])
  }
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div className="eyebrow" style={{ margin: 0 }}>Bajas de almacén · últimos 30 días</div>
        <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} disabled={busy || !hasSupabase} onClick={() => void cargar()}>{busy ? 'Cargando…' : rows ? 'Actualizar' : 'Ver bajas'}</button>
      </div>
      {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 10 }}><span>{err}</span></div>}
      {rows && (rows.length === 0 ? <div style={{ color: 'var(--ink-3)', marginTop: 10 }}>Sin bajas en el periodo.</div> : (
        <table className="tbl-cards" style={{ marginTop: 10 }}>
          <thead><tr><th>Fecha</th><th>Quién</th><th>Tipo</th><th>SKU / lote</th><th>Cant.</th><th>Motivo</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.movement_id}>
                <td data-label="Fecha">{fmtDate(r.created_at)}</td>
                <td data-label="Quién">{r.actor_email ?? '—'}{r.actor_role ? ` · ${r.actor_role}` : ''}</td>
                <td data-label="Tipo">{r.tipo}</td>
                <td data-label="SKU / lote" className="mono">{r.sku} · {r.lote}</td>
                <td data-label="Cant." className="mono">{cant(r.sku, r.cantidad)}</td>
                <td data-label="Motivo">{r.motivo ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  )
}
