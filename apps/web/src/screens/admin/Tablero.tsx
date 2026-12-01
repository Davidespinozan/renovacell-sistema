// TABLERO de Administración: centro de mando. Solo lectura; AGREGA de los stores
// compartidos (orders, shipments, lots) y reutiliza los detectores existentes
// (atorados de Seguimiento, caducidad de Almacén). No inventa datos nuevos.
import { Cargando, CargandoKpis } from '../../app/EmptyState'
import React, { useMemo, useState } from 'react'
import { ResponsiveContainer, AreaChart, Area, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'   // CALIDAD VISUAL · tendencia del mes
import { Icon, type IconName } from '../../app/icons'
import { ExportButton } from '../../app/ExportButton'
import { money, fmtDate } from '../../lib/format'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useShipments } from '../../data/hooks/useShipments'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { useDoctors } from '../../data/hooks/useDoctors'
import { diagnoseShipment, isSurtible } from '../../data/ops/seguimiento'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useKpiVentas, useKpiPorCobrar } from '../../data/hooks/useKpis'
import { avanceDeCobro } from '../../data/kpis'
import { esteMes, mesPasado, todoElHistorico, hoyNegocio, diaNegocio } from '../../data/periodo'
import { cifra, AvisoKpi } from '../../app/Kpi'
import { doctorActivity, leadTime, valorEnRiesgo, doctoresEnRiesgo, DIAS_RIESGO } from '../../data/metrics'
import { statusView, seSurteSinPago } from '../doctor/orderStatus'
import { daysUntil, severity, sevPill, sevLabel } from '../warehouse/expiry'

// UN SOLO IDIOMA (27 nov 2026): los mismos cuatro pasos que el resto del sistema (antes Pedido · Empacado · En camino · Entregado).
type Bucket = 'Por confirmar' | 'En almacén' | 'En camino' | 'Entregado'
function bucketOf(status: string | null, sinPago = false): Bucket | null {
  if (status === 'draft' || (status === 'pending_payment' && !sinPago)) return 'Por confirmar'
  if (['pending_payment', 'paid', 'picking', 'packed'].includes(status ?? '')) return 'En almacén'
  if (status === 'shipped') return 'En camino'
  if (status === 'delivered' || status === 'fulfilled') return 'Entregado'
  return null // cancelado
}

/** `embebido` (1 dic 2026, portada única de Dirección): dentro de Inicio, sin miga ni las 4 cifras que el panel de Inicio ya
 *  muestra (ventas, cobrado, te deben, por preparar); quedan el estatus con Exportar, la gráfica, las alertas y lo demás. */
export function Tablero({ embebido = false }: { embebido?: boolean } = {}) {
  const { data: orders, loading: cargandoPedidos } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: shipments } = useShipments()
  const { data: lots } = useLots()
  const { data: products } = useProducts()

  // CIFRAS DE CABECERA: las responde el servidor (kpi_ventas / kpi_por_cobrar), con el
  // mes del NEGOCIO. Aquí no se suma dinero de pedidos.
  const hoy = hoyNegocio()
  const pMes = useMemo(() => esteMes(), [hoy])           // eslint-disable-line react-hooks/exhaustive-deps
  const pAnterior = useMemo(() => mesPasado(), [hoy])    // eslint-disable-line react-hooks/exhaustive-deps
  const pTodo = useMemo(() => todoElHistorico(), [])
  const kMes = useKpiVentas(pMes)
  const kAnterior = useKpiVentas(pAnterior)
  const kTodo = useKpiVentas(pTodo)
  const cxc = useKpiPorCobrar()

  const prodName = useMemo(() => {
    const m: Record<string, string> = {}
    products.forEach((p) => (m[p.id] = p.name))
    return m
  }, [products])

  // Servicio: cuánto tardamos de pedido a entrega. Riesgo: cuánto dinero está por caducar.
  const lt = useMemo(() => leadTime(orders, shipments), [orders, shipments])
  const act = doctorActivity(orders)
  // Dato hero = ventas del MES en curso + variación vs el mes anterior (ambos del servidor).
  const deltaPct = kMes.data && kAnterior.data && kAnterior.data.ventas > 0
    ? ((kMes.data.ventas - kAnterior.data.ventas) / kAnterior.data.ventas) * 100 : null
  const avance = kMes.data ? avanceDeCobro(kMes.data) : null

  const porEstatus = useMemo(() => {
    const acc: Record<Bucket, number> = { 'Por confirmar': 0, 'En almacén': 0, 'En camino': 0, Entregado: 0 }
    orders.forEach((o) => {
      const b = bucketOf(o.status, seSurteSinPago(o))
      if (b) acc[b] += 1
    })
    return acc
  }, [orders])

  // Reusa el MISMO detector de Seguimiento.
  const atorados = useMemo(() => {
    return orders
      .filter((o) => ['packed', 'shipped'].includes(o.status ?? ''))
      .map((o) => ({ order: o, dx: diagnoseShipment(o, shipments.find((s) => s.order_id === o.id && (s.paquete ?? 0) === 0)) }))
      .filter((r) => r.dx.stuck)
  }, [orders, shipments])

  const porSurtir = orders.filter((o) => isSurtible(o, byOrder[o.id]))

  // Reusa los helpers de caducidad de Almacén.
  const porCaducar = useMemo(
    () =>
      lots
        .filter((l) => l.quantity > 0)
        .map((l) => ({ lot: l, d: daysUntil(l.expiry_date) }))
        .filter((x) => severity(x.d) === 'expired' || severity(x.d) === 'critical')
        .sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9)),
    [lots],
  )

  const recientes = orders.slice(0, 6)
  const riesgo = useMemo(() => valorEnRiesgo(porCaducar.map(({ lot }) => lot)), [porCaducar])
  // Un lote sin costo no vale cero: el valor se muestra como mínimo y se dice cuántos faltan.
  const riesgoTexto = riesgo.completo
    ? `${money(riesgo.valor)} en riesgo`
    : `al menos ${money(riesgo.valor)} en riesgo · ${riesgo.lotesSinCosto} ${riesgo.lotesSinCosto === 1 ? 'lote' : 'lotes'} sin costo`

  return (
    <div className="grid pa-tablero" style={{ gap: 18 }}>
      {/* La miga queda oculta por CSS; «Exportar» se mudó junto a «Tu dinero» para no dejarlo solo en su renglón. */}
      {!embebido && <div className="eyebrow crumb">Administración · Tablero</div>}
      {cargandoPedidos && orders.length === 0 ? (<><CargandoKpis n={4} /><Cargando filas={4} /></>) : (<>

      <AvisoKpi estados={[kMes, kAnterior, kTodo, cxc]} />

      {/* UX MODERNO · Fase 4 (15 nov 2026, auditoría: "el Tablero no tiene jerarquía"): 4 cifras clave en una fila, la
          gráfica del mes, y el resto de indicadores plegado. Antes: tarjeta verde gigante + 12 tarjetas iguales. */}
      {!embebido && <div className="tb-clave">
        <div className="tb-cifra">
          <span>Ventas · {pMes.etiqueta}</span>
          <b>{cifra(kMes, (k) => money(k.ventas))}</b>
          <small>{deltaPct != null ? <span className={'delta ' + (deltaPct >= 0 ? 'up' : 'down')}>{deltaPct >= 0 ? '▲' : '▼'} {Math.abs(deltaPct).toFixed(1)}%</span> : null} vs. {pAnterior.etiqueta.toLowerCase()}</small>
        </div>
        <div className="tb-cifra">
          <span>Cobrado en el mes</span>
          <b>{cifra(kMes, (k) => money(k.cobrado_neto))}</b>
          <small>{avance == null ? 'de lo vendido en el mes' : `${Math.round(avance)}% de lo vendido`}</small>
        </div>
        {/* TE DEBEN (28 nov 2026, dueño: «dice que deben 185 mil y cobrado va en 96 %, no cuadra»). Separado en lo que
            de verdad se debe (mercancía entregada o liberada a crédito) y lo que solo espera pago, que aún no es venta. */}
        <div className={'tb-cifra' + (cxc.data && cxc.data.total > 0 ? ' tb-cifra--warn' : '')} data-testid="tb-te-deben">
          <span>Te deben</span>
          <b>{cifra(cxc, (c) => money(c.total))}</b>
          <small>{cxc.data ? `${cxc.data.pedidos} ${cxc.data.pedidos === 1 ? 'pedido' : 'pedidos'}` : 'saldo a hoy'}</small>
        </div>
        <div className={'tb-cifra' + (porSurtir.length ? ' tb-cifra--warn' : '')}>
          <span>Por preparar</span>
          <b>{porSurtir.length}</b>
          <small>{atorados.length ? `${atorados.length} envíos atorados` : 'pedidos esperando almacén'}</small>
        </div>
      </div>}
      <div className="tb-estatus" aria-label="Pedidos por estatus">
        {(['Por confirmar', 'En almacén', 'En camino', 'Entregado'] as Bucket[]).map((b) => (
          <span key={b}><b className="mono">{porEstatus[b]}</b> {b}</span>
        ))}
        <span style={{ marginLeft: 'auto' }}>
            <ExportButton
              name="tablero-indicadores"
              rows={[
                { indicador: `Ventas · ${pMes.etiqueta}`, valor: kMes.data?.ventas ?? 'No disponible' },
                { indicador: `Cobrado · ${pMes.etiqueta}`, valor: kMes.data?.cobrado_neto ?? 'No disponible' },
                { indicador: 'Por cobrar · a hoy', valor: cxc.data?.total ?? 'No disponible' },
                { indicador: 'Pedidos · histórico', valor: kTodo.data?.pedidos ?? 'No disponible' },
                { indicador: 'Ventas · histórico', valor: kTodo.data?.ventas ?? 'No disponible' },
                { indicador: 'Ticket promedio · histórico', valor: kTodo.data?.ticket ?? 'No disponible' },
                { indicador: 'Doctores con compra · histórico', valor: act.active },
                { indicador: 'Por preparar', valor: porSurtir.length },
                { indicador: 'Envíos atorados', valor: atorados.length },
                { indicador: 'Lotes por caducar', valor: porCaducar.length },
                { indicador: riesgo.completo ? 'Valor en riesgo por caducidad' : 'Valor en riesgo por caducidad (mínimo: hay lotes sin costo)', valor: riesgo.valor },
                { indicador: 'Lotes por caducar sin costo registrado', valor: riesgo.lotesSinCosto },
                { indicador: 'Lead time pedido→entrega (días)', valor: lt.promedioDias ?? '' },
                { indicador: 'Entregas medidas', valor: lt.entregados },
              ]}
              columns={[
                { key: 'indicador', label: 'Indicador' },
                { key: 'valor', label: 'Valor' },
              ]}
            />
        </span>
      </div>

      {/* CALIDAD VISUAL · ventas acumuladas por día: este mes contra el mes pasado (al mismo día se ve si vas arriba o abajo) */}
      <TendenciaMes orders={orders} />

      <details className="tb-mas">
        <summary>Más indicadores</summary>
        <div className="grid sigs" style={{ marginTop: 12 }}>
          <Sig icon="check" value={cifra(kMes, () => (avance == null ? '—' : `${Math.round(avance)}%`))} k="Avance de cobro" s="de lo vendido en el mes, ya cobrado" tone={avance != null && avance < 70 ? 'warn' : undefined} />
          <Sig icon="bag" value={cifra(kTodo, (k) => String(k.pedidos))} k="Pedidos" s="histórico · ventas confirmadas" />
          <Sig icon="chart" value={cifra(kTodo, (k) => money(k.ventas))} k="Ventas" s="histórico" />
          <Sig icon="receipt" value={cifra(kTodo, (k) => money(k.ticket))} k="Ticket promedio" s="histórico · por pedido" />
          <Sig icon="usercheck" value={String(act.active)} k="Doctores con compra" s="histórico" />
          <Sig icon="truck" value={String(atorados.length)} k="Atorados" s="requieren atención" tone={atorados.length ? 'dang' : undefined} />
          <Sig icon="clock" value={String(porCaducar.length)} k="Lotes por caducar" s={porCaducar.length ? riesgoTexto : '≤ 60 días o caducados'} tone={porCaducar.length ? 'warn' : undefined} />
          <Sig icon="truck" value={lt.promedioDias == null ? '—' : `${lt.promedioDias} d`} k="Pedido → entrega" s={lt.entregados ? `promedio de ${lt.entregados} ${lt.entregados === 1 ? 'entrega' : 'entregas'} · peor ${lt.peorDias} d` : 'sin entregas aún'} />
        </div>
      </details>

      {/* ALERTAS */}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 16 }}>
        <AlertCard title="Envíos atorados" icon="truck" tone="dang" empty="Sin envíos atorados.">
          {atorados.map(({ order, dx }) => (
            <AlertItem key={order.id} folio={order.external_ref} text={dx.reason} pill="p-dang" />
          ))}
        </AlertCard>

        <AlertCard title="Lotes por caducar" icon="clock" tone="warn" empty="Nada por caducar pronto.">
          {porCaducar.map(({ lot, d }) => (
            <AlertItem
              key={lot.id}
              folio={prodName[lot.product_id] ?? 'Producto'}
              text={`${lot.lot_code} · ${fmtDate(lot.expiry_date ?? '')}`}
              pill={sevPill(severity(d))}
              badge={sevLabel(d)}
            />
          ))}
        </AlertCard>

        <AlertCard title="Por preparar" icon="layers" tone="warn" empty="Nada por preparar.">
          {porSurtir.map((o) => (
            <AlertItem key={o.id} folio={o.external_ref} text={`${o.items.length} ${o.items.length === 1 ? 'producto' : 'productos'}`} pill="p-warn" badge={money(o.total)} />
          ))}
        </AlertCard>
      </div>

      {/* Actividad reciente */}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '18px 18px 0' }}><div className="eyebrow">Actividad reciente</div></div>
        <div style={{ padding: '0 14px 8px' }}>
          <table className="tbl-cards">
            <thead><tr><th>Pedido</th><th>Estatus</th><th>Fecha</th><th>Total</th></tr></thead>
            <tbody>
              {recientes.map((o) => {
                const sv = statusView(o.status, { liberado: seSurteSinPago(o) })
                return (
                  <tr key={o.id}>
                    <td data-label="Pedido" className="mono">{o.external_ref}</td>
                    <td data-label="Estatus"><span className={'pill ' + sv.pill}>{sv.label}</span></td>
                    <td data-label="Fecha">{fmtDate(o.created_at)}</td>
                    <td data-label="Total" data-rol="valor" className="mono">{money(o.total)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <DoctoresRiesgo />
      </>)}
    </div>
  )
}

// Retención: doctores verificados que ya compraban y llevan tiempo sin pedir.
// Lista para LLAMAR antes de perderlos, ordenada por urgencia, con contacto directo.
function DoctoresRiesgo() {
  const { data: orders } = useAllOrders()
  const { data: doctors } = useDoctors()
  const [days, setDays] = useState(DIAS_RIESGO)
  const enRiesgo = useMemo(() => doctoresEnRiesgo(orders, doctors, { days }), [orders, doctors, days])
  const OPCIONES = [30, 45, 60, 90]

  return (
    <div className="card" style={{ padding: 0 }}>
      <div style={{ padding: '18px 18px 0', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="eyebrow" style={{ margin: 0 }}>Doctores en riesgo · llámalos</div>
        <div className="seg" style={{ marginLeft: 'auto' }}>
          {OPCIONES.map((d) => (
            <button key={d} type="button" className={days === d ? 'active' : undefined} onClick={() => setDays(d)}>+{d}d</button>
          ))}
        </div>
        {enRiesgo.length > 0 && (
          <ExportButton name={`doctores-en-riesgo-${days}d`} rows={enRiesgo} columns={[
            { key: 'name', label: 'Doctor' },
            { key: 'organization', label: 'Consultorio' },
            { key: 'diasSinPedir', label: 'Días sin pedir' },
            { key: 'lastOrder', label: 'Último pedido', format: (v) => fmtDate(v as string) },
            { key: 'orders', label: 'Pedidos' },
            { key: 'total', label: 'Gasto histórico', format: (v) => money(v as number) },
            { key: 'phone', label: 'Teléfono' },
            { key: 'email', label: 'Correo' },
          ]} />
        )}
      </div>
      <div style={{ padding: '10px 18px 6px', fontSize: 12.5, color: 'var(--ink-3)' }}>
        Doctores verificados que ya compraron y llevan <b>{days} días o más</b> sin pedir. Contáctalos antes de perderlos.
      </div>
      <div style={{ padding: '0 14px 8px' }}>
        {enRiesgo.length === 0 ? (
          <div style={{ padding: '14px 4px', color: 'var(--ink-3)', fontSize: 13 }}>Ningún doctor con +{days} días sin pedir. 👍</div>
        ) : (
          <table className="tbl-cards">
            <thead><tr><th>Doctor</th><th>Sin pedir</th><th>Histórico</th><th>Contacto</th></tr></thead>
            <tbody>
              {enRiesgo.slice(0, 20).map((d) => (
                <tr key={d.id}>
                  <td data-label="Doctor">
                    <div style={{ fontWeight: 600 }}>{d.name}</div>
                    {d.organization && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{d.organization}</div>}
                  </td>
                  <td data-label="Sin pedir">
                    <span className={'pill ' + (d.diasSinPedir >= 90 ? 'p-dang' : d.diasSinPedir >= 60 ? 'p-warn' : 'p-neu')}>{d.diasSinPedir} días</span>
                    <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>últ. {fmtDate(d.lastOrder)}</div>
                  </td>
                  <td data-label="Histórico" className="mono">{money(d.total)}<div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{d.orders} {d.orders === 1 ? 'pedido' : 'pedidos'}</div></td>
                  <td data-label="Contacto">
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {d.phone && <a className="btn ghost sm" href={`tel:${d.phone}`}><Icon name="usercheck" /> Llamar</a>}
                      {d.email && <a className="btn ghost sm" href={`mailto:${d.email}`}>Correo</a>}
                      {!d.phone && !d.email && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Sin contacto</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {enRiesgo.length > 20 && <div style={{ padding: '8px 4px', fontSize: 12, color: 'var(--ink-3)' }}>…y {enRiesgo.length - 20} más (usa Exportar para verlos todos).</div>}
      </div>
    </div>
  )
}

function Sig({ icon, value, k, s, tone }: { icon: IconName; value: string; k: string; s: string; tone?: 'warn' | 'dang' }) {
  return (
    <div className={'card sig' + (tone ? ' ' + tone : '')}>
      <div className="chip"><Icon name={icon} /></div>
      <div className="v">{value}</div>
      <div className="k">{k}</div>
      <div className="s">{s}</div>
    </div>
  )
}

function AlertCard({ title, icon, tone, empty, children }: {
  title: string
  icon: IconName
  tone: 'dang' | 'warn'
  empty: string
  children: React.ReactNode
}) {
  const items = React.Children.toArray(children)
  const color = tone === 'dang' ? 'var(--danger)' : 'var(--warn)'
  return (
    <div className="card" style={{ borderLeft: `4px solid ${color}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
        <Icon name={icon} style={{ width: 17, height: 17, color }} />
        <h3 style={{ fontSize: 15, fontWeight: 600 }}>{title}</h3>
        <span className="mono" style={{ marginLeft: 'auto', color }}>{items.length}</span>
      </div>
      {items.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{empty}</div> : children}
    </div>
  )
}

function AlertItem({ folio, text, pill, badge }: { folio: string | null; text: string; pill: string; badge?: string }) {
  return (
    <div className="lrow">
      <div>
        <div className="nm mono">{folio}</div>
        <div className="lt">{text}</div>
      </div>
      <span className={'pill ' + pill}>{badge ?? '!'}</span>
    </div>
  )
}

// CALIDAD VISUAL (7 nov 2026) · tendencia del mes en el Tablero. Suma pedidos no cancelados por día de negocio (Culiacán);
// es una vista de apoyo: las cifras oficiales siguen siendo los indicadores del servidor de arriba.
type PedidoSerie = { created_at?: string | null; total?: number | null; status?: string | null }
export function serieMes(orders: PedidoSerie[], hoy: string) {
  const [y, m] = hoy.split('-').map(Number)
  const diasDe = (a: number, b: number) => (b === 2 ? ((a % 4 === 0 && a % 100 !== 0) || a % 400 === 0 ? 29 : 28) : [4, 6, 9, 11].includes(b) ? 30 : 31)
  const diasEste = diasDe(y, m)
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1
  const diasAnt = diasDe(py, pm)
  const pre = (a: number, b: number) => `${a}-${String(b).padStart(2, '0')}-`
  const este = new Array(diasEste + 1).fill(0), ant = new Array(diasAnt + 1).fill(0)
  for (const o of orders) {
    // Misma regla que «Ventas» (isSale): lo que aún espera pago o es borrador no es venta (28 nov 2026: la gráfica
    // sumaba los pedidos por confirmar y no cuadraba con la cifra de arriba).
    if (!o.created_at || !o.status || ['cancelled', 'draft'].includes(o.status)) continue   // misma regla que isSale
    const d = diaNegocio(o.created_at); const n = Number(d.slice(8, 10))
    if (d.startsWith(pre(y, m))) este[n] += Number(o.total ?? 0)
    else if (d.startsWith(pre(py, pm))) ant[n] += Number(o.total ?? 0)
  }
  const hoyN = Number(hoy.slice(8, 10)); let a = 0, b = 0
  return Array.from({ length: diasEste }, (_, i) => {
    const dia = i + 1
    a += este[dia]; b += dia <= diasAnt ? ant[dia] : 0
    return { dia, este: dia <= hoyN ? a : null, anterior: b }
  })
}
function TendenciaMes({ orders }: { orders: PedidoSerie[] }) {
  const hoy = hoyNegocio()
  const serie = useMemo(() => serieMes(orders, hoy), [orders, hoy])
  const hoyN = Number(hoy.slice(8, 10))
  const actual = serie[hoyN - 1]?.este ?? 0, mismoDia = serie[hoyN - 1]?.anterior ?? 0
  const dif = mismoDia > 0 ? ((actual - mismoDia) / mismoDia) * 100 : null
  return (
    <div className="card tendencia" data-testid="tablero-tendencia">
      <div className="tendencia-h">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>Ventas del mes, día por día</div>
          <div className="tendencia-s">Acumulado al día {hoyN}: <b>{money(actual)}</b>{dif != null && <> · <span className={dif >= 0 ? 'tendencia-up' : 'tendencia-down'}>{dif >= 0 ? '▲' : '▼'} {Math.abs(dif).toFixed(0)}%</span> vs. el mismo día del mes pasado</>}</div>
        </div>
        <div className="tendencia-ley"><span className="tl-este" /> Este mes <span className="tl-ant" /> Mes pasado</div>
      </div>
      {serie.every((p) => !p.este && !p.anterior) ? (
        <div className="tendencia-vacia">Todavía no hay ventas este mes ni el anterior. La gráfica aparece con la primera venta.</div>
      ) : (
      <ResponsiveContainer width="100%" height={200}>
        <AreaChart data={serie} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="gEste" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1f8f43" stopOpacity={0.28} /><stop offset="100%" stopColor="#1f8f43" stopOpacity={0} /></linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
          <XAxis dataKey="dia" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={56} allowDecimals={false} tickFormatter={(v) => (Number(v) >= 1000 ? `$${Math.round(Number(v) / 1000)}k` : `$${v}`)} />
          <Tooltip formatter={(v, n) => [money(Number(v)), n === 'este' ? 'Este mes' : 'Mes pasado']} labelFormatter={(d) => `Día ${d}`} />
          <Line type="monotone" dataKey="anterior" stroke="#94a3b8" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          <Area type="monotone" dataKey="este" stroke="#1f8f43" strokeWidth={2.5} fill="url(#gEste)" connectNulls={false} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
      )}
    </div>
  )
}
