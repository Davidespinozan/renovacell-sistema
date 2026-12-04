// COMERCIAL · Metas y comisiones de vendedor (solo Dirección).
//
// La comisión que aquí se muestra es una ESTIMACIÓN, no una liquidación ni una cifra
// "a pagar": el modelo de comisiones sigue pendiente de decisión de Dirección (D-15).
// La pantalla solo LEE: no congela tasas, no reconstruye vendedores, no aplica reversas
// y no escribe ningún movimiento de dinero. Toda la regla vive en `data/comisiones.ts`.
import React, { useMemo, useState } from 'react'
import { pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Target, Percent, Trophy, Receipt, Info, TrendingUp, TrendingDown } from 'lucide-react'
import { movimientoProductos } from '../../data/metrics'
import { money, money2 } from '../../lib/format'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useTeam } from '../../data/hooks/useTeam'
import { useMetas } from '../../data/hooks/useMetas'
import { usePaymentEntries } from '../../data/hooks/useMoney'
import { useRefunds } from '../../data/hooks/useFinanzas'
import { hasSupabase } from '../../lib/supabase'
import { entriesFromOrders } from '../../data/ops/moneyMock'
import { estimarComisiones, sinCuentasOcultas, type EstimacionVendedor } from '../../data/comisiones'
import { esteMes, mesPasado, diaNegocio, hoyNegocio, mesDe, nombreMes, primerDiaMes, sumarMeses, ultimoDiaMes, type Periodo } from '../../data/periodo'
import { fmtDate } from '../../lib/format'
import { capitalizarNombre } from '../../lib/nombres'
import { metasDe, useComisionesEquipo, type leerComisionesEquipo } from '../../data/ops/comisionesEquipo'
import { FacturasComisionDireccion } from '../../app/FacturasComision'
import { HistorialComisionesDireccion } from '../../app/HistorialComisiones'   // 4 dic 2026   // FACTURAS DE COMISIÓN (30 nov 2026)

// PERIODOS (28 nov 2026, dueño: «mensuales, trimestrales, semestrales, anuales»), en meses del negocio.
export type CualPeriodo = 'mes' | 'pasado' | 'trimestre' | 'semestre' | 'anio' | 'rango'
/** FECHAS EXACTAS (4 dic 2026, dueño: «no nomás periodos preestablecidos, sino marcar de cuándo a cuándo»). */
export function periodoRango(desde: string, hasta: string): Periodo {
  const [a, b] = desde <= hasta ? [desde, hasta] : [hasta, desde]
  return { clave: `rango:${a}:${b}`, desde: a, hasta: b, etiqueta: `Del ${fmtDate(a)} al ${fmtDate(b)}` }
}
export function periodoComision(cual: CualPeriodo, hoy: string): Periodo {
  if (cual === 'mes') return esteMes()
  if (cual === 'rango') return periodoRango(primerDiaMes(mesDe(hoy)), hoy)
  if (cual === 'pasado') return mesPasado()
  const mes = mesDe(hoy); const y = mes.slice(0, 4); const m = Number(mes.slice(5, 7))
  const ini = cual === 'anio' ? 1 : cual === 'semestre' ? (m <= 6 ? 1 : 7) : Math.floor((m - 1) / 3) * 3 + 1
  const largo = cual === 'anio' ? 12 : cual === 'semestre' ? 6 : 3
  const mi = `${y}-${String(ini).padStart(2, '0')}`; const mf = sumarMeses(mi, largo - 1)
  const nombre = cual === 'anio' ? `Año ${y}` : `${cual === 'semestre' ? 'Semestre' : 'Trimestre'} ${nombreMes(mi)}–${nombreMes(mf)} ${y}`
  return { clave: `${cual}:${mi}`, desde: primerDiaMes(mi), hasta: ultimoDiaMes(mf), etiqueta: nombre }
}
const PERIODOS: Array<{ k: CualPeriodo; t: string }> = [{ k: 'mes', t: 'Este mes' }, { k: 'pasado', t: 'Mes pasado' }, { k: 'trimestre', t: 'Trimestre' }, { k: 'semestre', t: 'Semestre' }, { k: 'anio', t: 'Año' }, { k: 'rango', t: 'Elegir fechas' }]
const pct = (r: number | null) => (r == null ? '—' : `${+(r * 100).toFixed(2)} %`)

// Con backend los datos salen de comisiones_equipo (Dirección y jefe de ventas: la misma lectura y el mismo cálculo);
// solo Dirección edita metas y tasas. Sin backend (demo y pruebas) se usan los datos locales.
export function Comisiones({ leer }: { leer?: typeof leerComisionesEquipo } = {}) {
  const { data: orders } = useAllOrders()
  const { data: products } = useProducts()
  const { data: team } = useTeam()
  const { data: asientos } = usePaymentEntries()
  const { data: refunds } = useRefunds()
  const { targetFor, setTarget, rateFor, jefe, setSellerRate, setJefeRate } = useMetas()

  // Periodo en MESES DEL NEGOCIO (America/Mazatlan), el mismo corte que los indicadores.
  const [cual, setCual] = useState<CualPeriodo>('mes')
  const hoy = hoyNegocio()
  const [rango, setRango] = useState<{ desde: string; hasta: string }>(() => ({ desde: primerDiaMes(mesDe(hoy)), hasta: hoy }))
  const periodo = useMemo(() => (cual === 'rango' && rango.desde && rango.hasta ? periodoRango(rango.desde, rango.hasta) : periodoComision(cual, hoy)), [cual, hoy, rango])
  const [abierto, setAbierto] = useState<string | null>(null)
  const srv = useComisionesEquipo(periodo.desde, periodo.hasta, leer ? { leer } : {})
  const datos = srv.datos
  const puedeEditar = datos ? datos.puede_editar : true
  // El jefe de ventas lee metas y tasas del servidor; Dirección usa el almacén de metas (vivo, lo edita aquí mismo).
  const soloLectura = datos && !puedeEditar ? metasDe(datos.metas) : null
  const metaDe = soloLectura ? soloLectura.targetFor : targetFor
  const tasaDe = soloLectura ? soloLectura.rateFor : rateFor
  const jefeVig = soloLectura ? soloLectura.jefe : jefe

  const sellers = useMemo(() => team.filter((u) => u.role === 'pos' && u.active), [team])
  // Cuentas internas: sus pedidos de prueba no cuentan (su vendedor no está en el equipo visible).
  const pedidos = useMemo(() => (datos ? datos.pedidos : sinCuentasOcultas(orders, new Set(team.map((u) => u.id)))), [datos, orders, team])

  const est = useMemo(() => estimarComisiones({
    orders: pedidos,
    // Con backend, el cobrado sale del libro; en la demo se deriva de los pedidos pagados.
    entries: datos ? datos.asientos : hasSupabase ? asientos : entriesFromOrders(pedidos, refunds, diaNegocio),
    vendedores: datos ? datos.vendedores : sellers.map((s) => ({ id: s.id, email: s.email, name: s.name })),   // CX-0c · id = identidad canónica
    tasaDe, jefe: jefeVig,
  }, periodo), [datos, pedidos, asientos, refunds, sellers, tasaDe, jefeVig, periodo])

  // HERRAMIENTAS DEL VENDEDOR · productos más y menos movidos del periodo (por piezas; los menos incluyen los que no se vendieron).
  const mov = useMemo(() => movimientoProductos(pedidos as Parameters<typeof movimientoProductos>[0], products, periodo, 5), [pedidos, products, periodo])
  // El dueño (tasa 0) no entra al esquema de comisiones (28 nov 2026): no aparece en la tabla.
  const rows = useMemo(() => est.filas.filter((f) => f.tasa !== 0 || f.vendido > 0).map((f) => {   // con 0 % (el dueño) se ve si vendió: así la suma cuadra con Inicio
    const meta = metaDe(f.email)
    return { ...f, meta, avance: meta > 0 ? (f.vendido / meta) * 100 : 0 }
  }), [est, metaDe])
  const sinVend = est.sinVendedor
  const tot = useMemo(() => rows.reduce((t, r) => ({ vendido: t.vendido + r.vendido, cobrado: t.cobrado + r.cobrado, comisionEstimada: t.comisionEstimada + r.comisionEstimada }), { vendido: 0, cobrado: 0, comisionEstimada: 0 }), [rows])

  // FACTURAS DE COMISIÓN · solo meses completos (este mes o el pasado) y solo Dirección.
  const idDe = (email: string) => (datos?.vendedores.find((v) => v.email === email)?.id ?? team.find((u) => u.email === email)?.id ?? null)
  const filasFactura = useMemo(() => rows.filter((r) => r.comisionEstimada > 0 || r.tasa !== 0).flatMap((r) => { const id = idDe(r.email); return id ? [{ id, nombre: capitalizarNombre(r.nombre), comision: Math.round(r.comisionEstimada * 100) / 100 }] : [] }),
    [rows, datos, team])   // eslint-disable-line react-hooks/exhaustive-deps
  // Un mes completo elegido con «Elegir fechas» (del 1 al último día) también deja subir y pagar sus facturas (meses anteriores).
  const mesCompleto = cual === 'rango' && !!periodo.desde && periodo.desde.endsWith('-01') && periodo.hasta === ultimoDiaMes(periodo.desde.slice(0, 7))
  const mesFactura = (cual === 'mes' || cual === 'pasado' || mesCompleto) && periodo.desde ? periodo.desde.slice(0, 7) + '-01' : null

  const editarTasa = async (f: EstimacionVendedor) => {
    if (!puedeEditar) return
    const raw = await pedirTexto(`Comisión de ${capitalizarNombre(f.nombre)} (%) sobre el total que vende en el periodo. Ej. 1.5 = 1.5 %. Pon 0 si no genera comisión (el dueño).`, f.tasa == null ? '' : String(+(f.tasa * 100).toFixed(3)))
    if (raw == null) return
    const n = Number(raw.replace(',', '.'))
    if (Number.isFinite(n) && n >= 0 && n <= 100) setSellerRate(f.email, n / 100)
  }
  const editarJefe = async () => {
    if (!puedeEditar) return
    const quien = await pedirTexto('Correo del jefe de ventas (cobra un % extra sobre lo que venden los demás).', jefeVig?.email ?? '')
    if (!quien) return
    const raw = await pedirTexto('¿Qué % cobra sobre lo que venden los demás? Ej. 0.5 = 0.5 %.', jefeVig ? String(+(jefeVig.tasa * 100).toFixed(3)) : '0.5')
    if (raw == null) return
    const n = Number(raw.replace(',', '.'))
    if (Number.isFinite(n) && n >= 0 && n <= 100) setJefeRate(quien.trim().toLowerCase(), n / 100)
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="eyebrow crumb" style={{ margin: 0 }}>Comercial · Metas y comisiones</div>
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{periodo.etiqueta}</span>
      </div>

      {/* LA REGLA EN PALABRAS (28 nov 2026): cómo se calcula, sin tecnicismos. */}
      <div className="sysnote" role="note" style={{ alignItems: 'flex-start' }} data-testid="comisiones-regla">
        <Info size={16} />
        <span>
          <b>Cómo se calcula:</b> <b>Vendido</b> y <b>cobrado</b> son el total de sus pedidos del periodo (igual que Inicio). Cada vendedor cobra su %
          sobre los <b>productos de sus ventas ya pagadas</b> (sin envío); lo que falta cobrar entra cuando se pague.{jefeVig && jefeVig.tasa > 0 ? <> El jefe de ventas (<b>{capitalizarNombre(team.find((u) => u.email === jefeVig.email)?.name ?? jefeVig.email)}</b>) cobra además <b>{pct(jefeVig.tasa)}</b> de lo cobrado de las ventas de los demás.</> : null}
          {' '}Quien tiene 0 % (el dueño) no genera comisión. Es una estimación con las tasas de hoy: no descuenta devoluciones.
          {puedeEditar && <> <button type="button" className="rc-link" onClick={() => void editarJefe()} data-testid="comisiones-jefe">{jefeVig ? 'Cambiar jefe de ventas' : 'Definir jefe de ventas'}</button></>}
        </span>
      </div>

      {srv.error && <div role="alert" className="sysnote" data-testid="comisiones-error">{srv.error}</div>}
      {!puedeEditar && <div className="ms" style={{ color: 'var(--ink-3)' }} data-testid="comisiones-solo-lectura">Vista del jefe de ventas: las metas y las tasas las define Dirección.</div>}

      <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }} data-testid="comisiones-periodos">
        {PERIODOS.map((x) => <button key={x.k} type="button" className={cual === x.k ? 'active' : undefined} onClick={() => { setCual(x.k); setAbierto(null) }} data-testid={`periodo-${x.k}`}>{x.t}</button>)}
      </div>
      {cual === 'rango' && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }} data-testid="comisiones-rango">
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Del
            <input type="date" className="mod-input" style={{ width: 'auto' }} value={rango.desde} max={hoy} onChange={(e) => e.target.value && setRango((r) => ({ ...r, desde: e.target.value }))} data-testid="rango-desde" /></label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>al
            <input type="date" className="mod-input" style={{ width: 'auto' }} value={rango.hasta} max={hoy} onChange={(e) => e.target.value && setRango((r) => ({ ...r, hasta: e.target.value }))} data-testid="rango-hasta" /></label>
          <span style={{ color: 'var(--ink-3)' }}>Cuenta las ventas de esos días, los dos incluidos.</span>
        </div>
      )}

      <div className="grid sigs">
        <div className="card sig"><div className="chip"><Target size={18} /></div><div className="v">{money(tot.vendido)}</div><div className="k">Vendido</div><div className="s">pedidos del periodo atribuidos a vendedores</div></div>
        <div className="card sig"><div className="chip"><Receipt size={18} /></div><div className="v">{money(tot.cobrado)}</div><div className="k">Cobrado de lo vendido</div><div className="s">ventas del periodo ya pagadas · base de la comisión</div></div>
        <div className="card sig"><div className="chip"><Percent size={18} /></div><div className="v">{money(tot.comisionEstimada)}</div><div className="k">Comisión estimada</div><div className="s">tasa de cada vendedor + jefe de ventas</div></div>
        <div className="card sig"><div className="chip"><Trophy size={18} /></div><div className="v pa-sig-nombre">{rows[0] && rows[0].vendido > 0 ? rows[0].nombre.split('·')[0].trim() : '—'}</div><div className="k">Mayor venta del periodo</div><div className="s">{rows[0] && rows[0].vendido > 0 ? money(rows[0].vendido) : 'sin ventas'}</div></div>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '14px 16px 6px' }}>
          <div className="eyebrow" style={{ margin: 0 }}>Por vendedor</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>Toca a un vendedor para ver todas sus ventas de {periodo.etiqueta.toLowerCase()}.</div>
        </div>
        <div style={{ padding: '0 14px 10px' }}>
          <table className="tbl-cards">
            <thead><tr><th>Vendedor</th><th>Vendido</th><th>Cobrado</th><th>Pedidos</th><th>Su %</th><th>Comisión</th><th>Meta</th><th>Avance</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <MetaRow key={r.email} row={r} abierto={abierto === r.email} onAbrir={() => setAbierto(abierto === r.email ? null : r.email)}
                  onSetMeta={puedeEditar ? (v) => setTarget(r.email, v) : null} onTasa={puedeEditar ? () => void editarTasa(r) : null}
                  tasaJefe={jefeVig && r.email === jefeVig.email ? pct(jefeVig.tasa) : null} />
              ))}
              {rows.length === 0 && <tr><td colSpan={8} style={{ color: 'var(--ink-3)' }}>Sin vendedores activos.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {puedeEditar && mesFactura && <FacturasComisionDireccion mes={mesFactura} filas={filasFactura} />}
      {puedeEditar && datos && <HistorialComisionesDireccion {...(leer ? { leer } : {})} />}

      <div className="grid pmov" data-testid="productos-movimiento">
        <div className="card">
          <div className="eyebrow pmov-h"><TrendingUp size={15} /> Más vendidos · {periodo.etiqueta}</div>
          {mov.mas.length === 0 ? <div className="pmov-vacio">Sin ventas en el periodo.</div> : (
            <ol className="pmov-lista">{mov.mas.map((p) => <li key={p.id}><span>{p.name}</span><b className="mono">{p.units} pz</b><small className="mono">{money(p.revenue)}</small></li>)}</ol>
          )}
        </div>
        <div className="card">
          <div className="eyebrow pmov-h"><TrendingDown size={15} /> Menos vendidos · {periodo.etiqueta}</div>
          {mov.menos.length === 0 ? <div className="pmov-vacio">Sin productos en el catálogo.</div> : (
            <ol className="pmov-lista">{mov.menos.map((p) => <li key={p.id}><span>{p.name}</span><b className="mono">{p.units} pz</b><small className="mono">{p.units ? money(p.revenue) : 'sin ventas'}</small></li>)}</ol>
          )}
        </div>
      </div>

      {sinVend.pedidos > 0 && (
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--ink-3)' }}>Ventas sin vendedor registrado (mostrador / autoservicio del doctor):</span>
          <b className="mono">{money(sinVend.vendido)}</b>
          <span style={{ color: 'var(--ink-3)' }}>· {sinVend.pedidos} {sinVend.pedidos === 1 ? 'pedido' : 'pedidos'} · fuera de la estimación</span>
        </div>
      )}
    </div>
  )
}

type Row = EstimacionVendedor & { meta: number; avance: number }

function MetaRow({ row, onSetMeta, onTasa, abierto, onAbrir, tasaJefe }: { row: Row; onSetMeta: ((v: number) => void) | null; onTasa: (() => void) | null; abierto: boolean; onAbrir: () => void; tasaJefe: string | null }) {
  const [val, setVal] = useState(String(row.meta || ''))
  const save = () => { const n = Number(val.trim()); if (onSetMeta && Number.isFinite(n)) onSetMeta(n) }
  const pctAv = Math.min(100, Math.round(row.avance))
  const ok = row.meta > 0 && row.vendido >= row.meta
  const dueno = row.tasa === 0
  return (
    <>
      <tr data-testid={`comision-fila-${row.email}`}>
        <td data-label="Vendedor">
          <button type="button" className="rc-link" onClick={onAbrir} aria-expanded={abierto} data-testid="comision-abrir">{capitalizarNombre(row.nombre)} {abierto ? '▾' : '▸'}</button>
          {dueno && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>no genera comisión</div>}
        </td>
        <td data-label="Vendido" className="mono">{money(row.vendido)}</td>
        <td data-label="Cobrado" className="mono" title="Base de la comisión: lo ya pagado de sus ventas"><b>{money(row.cobrado)}</b></td>
        <td data-label="Pedidos" className="mono">{row.pedidos}</td>
        <td data-label="Su %">
          {onTasa ? <button type="button" className="btn ghost sm" onClick={onTasa} data-testid="comision-tasa">{row.tasa == null ? 'Definir %' : pct(row.tasa)}</button>
            : <span className="mono">{pct(row.tasa)}</span>}
        </td>
        <td data-label="Comisión" className="mono" data-testid="comision-total">
          <b>{dueno ? '—' : money2(row.comisionEstimada)}</b>
          {!dueno && row.baseComision > 0 && row.comisionJefe === 0 && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 400 }}>sobre {money(row.baseComision)} en productos cobrados</div>}
          {row.comisionJefe > 0 && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 400 }}>{money2(row.comisionPropia)} propia (de {money(row.baseComision)}) + {money2(row.comisionJefe)} de jefe ({tasaJefe} de {money(row.baseJefe)})</div>}
        </td>
        <td data-label="Meta">
          {!onSetMeta ? <span className="mono">{row.meta > 0 ? money(row.meta) : '—'}</span> : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--ink-3)' }}>$</span>
            <input value={val} onChange={(e) => setVal(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} inputMode="numeric"
              placeholder="0" style={{ width: 92, padding: '6px 9px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, outline: 'none' }} />
          </span>}
        </td>
        <td data-label="Avance">
          {row.meta > 0 ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 120 }}>
              <span style={{ flex: 1, height: 7, borderRadius: 5, background: 'var(--line)', overflow: 'hidden', minWidth: 64, display: 'inline-block' }}>
                <span style={{ display: 'block', height: '100%', width: `${pctAv}%`, background: ok ? 'var(--grad-green)' : 'var(--green-soft)' }} />
              </span>
              <span className="mono" style={{ fontSize: 12, color: ok ? 'var(--green-deep)' : 'var(--ink-3)' }}>{Math.round(row.avance)}%</span>
            </span>
          ) : <span style={{ color: 'var(--ink-3)', opacity: 0.6 }} title="Sin meta asignada">—</span>}
        </td>
      </tr>
      {abierto && (
        <tr data-testid="comision-ventas"><td colSpan={8}>
          {row.ventas.length === 0 ? <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Sin ventas en este periodo.</span> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--ink-3)' }}><th>Folio</th><th>Fecha</th><th>Cliente</th><th style={{ textAlign: 'right' }}>Vendido</th><th>Pago</th></tr></thead>
                <tbody>{row.ventas.map((v) => (
                  <tr key={v.id} style={{ borderTop: '1px solid var(--line)' }} data-testid="comision-venta">
                    <td className="mono" style={{ padding: '5px 0' }}>{v.folio ?? '—'}</td>
                    <td>{fmtDate(v.fecha)}</td>
                    <td>{capitalizarNombre(v.cliente) || '—'}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{money(v.vendido)}</td>
                    <td>{v.estado_pago === 'paid' ? 'Pagado' : v.estado_pago === 'partial' || v.estado_pago === 'parcial' ? 'Parcial' : 'Por cobrar'}</td>
                  </tr>))}
                  <tr style={{ borderTop: '1px solid var(--line)', fontWeight: 700 }}><td colSpan={3}>{row.ventas.length} venta{row.ventas.length === 1 ? '' : 's'}</td><td className="mono" style={{ textAlign: 'right' }}>{money(row.vendido)}</td><td /></tr>
                </tbody>
              </table>
            </div>
          )}
        </td></tr>
      )}
    </>
  )
}
