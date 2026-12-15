// ADMIN · Ventas — reportes comerciales (solo lectura). Alineado al estándar de
// sala-studio: selector de período, KpiCards con delta, gráficas recharts y un
// bloque avanzado de retención/recompra. Agrega de los stores vía data/metrics.
import React, { useEffect, useMemo, useState } from 'react'
import { Vistas } from '../../app/Vistas'
import { Search } from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell,
} from 'recharts'
import { money } from '../../lib/format'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useTeam } from '../../data/hooks/useTeam'
import { ventasPorVendedor, sinCuentasOcultas, nombreVendedorDe } from '../../data/comisiones'   // VENTAS POR VENDEDOR
import { ventasPorCanal, CANALES, CANAL_TEXTO, topProducts, lineMix, cfdiSolicitados, monthlySales } from '../../data/metrics'
import { clientesPorVendedor, clientesSinComprar, metricasClientes, clientesDelPeriodo, enGrupo, type GrupoCliente, type ClientePeriodo } from '../../data/clientesMetricas'
import { Customer360Page } from '../../app/Customer360'
import { useAltaClientes } from '../../data/hooks/useAltaClientes'
import { clienteDePedido } from '../../data/mock/profiles'
import { capitalizarNombre } from '../../lib/nombres'
import { orderAddress } from '../../data/ops/shippingAddress'
import { tomarFiltro, verFiltro, escucharFiltro } from '../../data/store/filtroInicial'
import { useKpiVentas } from '../../data/hooks/useKpis'
import { esteMes, mesPasado, ultimosDias, todoElHistorico, periodoAnterior, enPeriodo, hoyNegocio, type Periodo as PeriodoNegocio } from '../../data/periodo'
import { cifra, AvisoKpi } from '../../app/Kpi'
import type { ProductSafe } from '../../data/types'
import { VentasDetalle } from './VentasDetalle'
import { SolicitudesCancelacionPendientes } from '../../app/Cancelacion'   // CANCELACIÓN · lo que piden cancelar

const GREEN = '#007311'
const pct = (n: number) => `${Math.round(n * 100)}%`

// Periodos de CALENDARIO del negocio. «Este mes» es el mes calendario, no "los últimos
// 30 días": una ventana móvil con nombre de mes era la ambigüedad que se retiró.
type Periodo = 'mes' | 'pasado' | 'dias90' | 'todo'
const PERIODOS: { v: Periodo; label: string }[] = [
  { v: 'mes', label: 'Este mes' },
  { v: 'pasado', label: 'Mes pasado' },
  { v: 'dias90', label: 'Últimos 90 días' },
  { v: 'todo', label: 'Todo' },
]
const periodoDe = (v: Periodo): PeriodoNegocio =>
  v === 'mes' ? esteMes() : v === 'pasado' ? mesPasado() : v === 'dias90' ? ultimosDias(90) : todoElHistorico()

export function Ventas() {
  const [tab, setTab] = useState<'detalle' | 'resumen'>(() => (verFiltro('av_ventas_vista') === 'resumen' ? 'resumen' : 'detalle'))
  useEffect(() => { tomarFiltro('av_ventas_vista') }, [])   // desde Inicio («Tus clientes»): abre en Resumen
  return (
    <div className="grid" style={{ gap: 18 }}>
      <div>
        <div className="eyebrow crumb" style={{ marginBottom: 0 }}>Administración · Ventas</div>
      </div>
      <SolicitudesCancelacionPendientes />
      <Vistas etiqueta="Vista de ventas" testid="ventas-vista" valor={tab} onCambio={setTab} opciones={[['detalle', 'Detalle'], ['resumen', 'Resumen']] as const} />
      {tab === 'detalle' ? <VentasDetalle /> : <VentasResumen />}
    </div>
  )
}

// VENTAS · RESUMEN (5 dic 2026, propuesta aprobada por el dueño): el MISMO diseño de tarjetas que Inicio de Dirección y
// las métricas de clientes que faltaban (cuántos compraron, nuevos, volvieron, repitieron, concentración y quién dejó de
// comprar). Las cifras de dinero de cabecera siguen saliendo del servidor (kpi_ventas).
function VentasResumen() {
  const { data: orders } = useAllOrders()
  const { data: products } = useProducts()
  const { data: team } = useTeam()
  const alta = useAltaClientes()
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  // Desde Inicio («28 volvieron a comprar», «11 nuevos»…): abre la lista de clientes ya filtrada.
  const [grupo, setGrupo] = useState<GrupoCliente>(() => (verFiltro('av_ventas_clientes') as GrupoCliente | null) ?? 'todos')
  const [ficha, setFicha] = useState<string | null>(null)
  const listaRef = React.useRef<HTMLElement>(null)
  useEffect(() => {
    const ir = () => window.setTimeout(() => listaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    if (tomarFiltro('av_ventas_clientes')) ir()
    return escucharFiltro('av_ventas_clientes', (g) => { setGrupo(g as GrupoCliente); ir() })
  }, [])

  const hoy = hoyNegocio()
  const p = useMemo(() => periodoDe(periodo), [periodo, hoy]) // eslint-disable-line react-hooks/exhaustive-deps
  const pPrev = useMemo(() => periodoAnterior(p), [p])
  const filtered = useMemo(() => orders.filter((o) => enPeriodo(o.created_at, p)), [orders, p])
  const productsById = useMemo(() => Object.fromEntries(products.map((x) => [x.id, x])) as Record<string, ProductSafe | undefined>, [products])

  const cur = useKpiVentas(p)
  const prev = useKpiVentas(pPrev ?? p)
  const revDelta = pPrev && cur.data && prev.data && prev.data.ventas > 0 ? (cur.data.ventas - prev.data.ventas) / prev.data.ventas : null

  const cl = useMemo(() => metricasClientes(orders, p, (k) => alta?.get(k) ?? null), [orders, p, alta])
  const vendedores = useMemo(() => team.map((u) => ({ id: u.id, email: u.email, name: u.name })), [team])
  const propios = useMemo(() => sinCuentasOcultas(filtered, new Set(team.map((u) => u.id))), [filtered, team])
  const porVendedor = ventasPorVendedor(propios, vendedores)
  const clientesVend = useMemo(() => clientesPorVendedor(propios, (o) => nombreVendedorDe(o, vendedores).clave, cl.clavesNuevas), [propios, vendedores, cl.clavesNuevas])
  const porCanal = ventasPorCanal(filtered)
  const totalCanales = CANALES.reduce((n, c) => n + porCanal[c].revenue, 0)
  const mix = lineMix(filtered, productsById)
  const prods = topProducts(filtered, productsById, 8)
  const cfdi = cfdiSolicitados(filtered)
  const trend = monthlySales(orders)
  const perdidos = useMemo(() => clientesSinComprar(orders, hoy, (o) => clienteDePedido(o).name), [orders, hoy])
  const ciudades = useMemo(() => {
    const m = new Map<string, number>()
    for (const o of filtered) {
      if (o.status === 'cancelled' || o.status === 'draft') continue
      const c = capitalizarNombre((orderAddress(o.shipping_meta, null)?.city ?? '').trim()) || 'Sin ciudad'
      m.set(c, (m.get(c) ?? 0) + Number(o.total ?? 0))
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  }, [filtered])
  const totalCiudades = ciudades.reduce((t, [, v]) => t + v, 0)
  const pctNuevos = cl.clientes ? (cl.nuevos / cl.clientes) * 100 : 0
  const unaVez = cl.clientes - cl.repitieron
  const lista = useMemo(() => clientesDelPeriodo(orders, p, (o) => clienteDePedido(o).name, cl.clavesNuevas), [orders, p, cl.clavesNuevas])
  const verGrupo = (g: GrupoCliente) => { setGrupo(g); window.setTimeout(() => listaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30) }

  if (ficha) return <Customer360Page customerId={ficha} onBack={() => setFicha(null)} />
  return (
    <div className="grid vr" style={{ gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div className="fchips" style={{ margin: 0 }}>
          {PERIODOS.map((x) => (
            <button key={x.v} type="button" className={'fchip' + (periodo === x.v ? ' on' : '')} onClick={() => setPeriodo(x.v)}>{x.label}</button>
          ))}
        </div>
        <span className="pd-kpi-p">{p.etiqueta}{p.desde && p.hasta ? ` · del ${p.desde} al ${p.hasta}` : ''}</span>
      </div>
      <AvisoKpi estados={[cur, prev]} />

      <section className="pd-kpis pd-kpis--5" data-testid="vr-kpis">
        <div className="pd-kpi pd-kpi--fija">
          <span className="pd-kpi-t">Ventas</span>
          <b className="pd-kpi-v">{cifra(cur, (k) => money(k.ventas))}</b>
          <span className="pd-kpi-p">{cifra(cur, (k) => `${k.pedidos} pedido${k.pedidos === 1 ? '' : 's'}`)}</span>
          {revDelta != null && <span className={'pd-kpi-cambio ' + (revDelta >= 0 ? 'sube' : 'baja')}>{revDelta >= 0 ? '↑' : '↓'} {Math.abs(Math.round(revDelta * 100))} % vs. {pPrev?.etiqueta.toLowerCase()}</span>}
        </div>
        <button type="button" className="pd-kpi" data-testid="vr-clientes" onClick={() => verGrupo('todos')}>
          <span className="pd-kpi-t">Clientes que compraron</span>
          <b className="pd-kpi-v">{cl.clientes}</b>
          <span className="pd-kpi-p">{alta ? `${cl.yaEran} ya eran · ${cl.nuevos} nuevo${cl.nuevos === 1 ? '' : 's'}` : 'contando nuevos…'}</span>
          <span className="pd-kpi-link">Ver quiénes →</span>
        </button>
        <div className="pd-kpi pd-kpi--fija">
          <span className="pd-kpi-t">Ticket promedio</span>
          <b className="pd-kpi-v">{cifra(cur, (k) => money(k.ticket))}</b>
          <span className="pd-kpi-p">{money(Math.round(cl.ticketCliente))} por cliente</span>
        </div>
        <button type="button" className="pd-kpi" data-testid="vr-volvieron" onClick={() => verGrupo('volvieron')}>
          <span className="pd-kpi-t">Volvieron a comprar</span>
          <b className="pd-kpi-v">{cl.volvieron}</b>
          <span className="pd-kpi-p">{p.desde ? 'ya habían comprado antes' : 'todo el historial'}</span>
          <span className="pd-kpi-link">Ver quiénes →</span>
        </button>
        <div className="pd-kpi pd-kpi--fija">
          <span className="pd-kpi-t">Concentración</span>
          <b className="pd-kpi-v">{cl.concentracionTop10} %</b>
          <span className="pd-kpi-p">de la venta en 10 clientes</span>
        </div>
      </section>

      <section className="pd-fila pd-fila--mitad">
        <div className="pd-card" data-testid="vr-clientes-detalle">
          <div className="pd-card-h"><h3>Clientes del periodo</h3><span>{cl.clientes} compraron</span></div>
          <span className="pd-mezcla" aria-hidden><i style={{ width: `${100 - pctNuevos}%` }} /><i className="nuevo" style={{ width: `${pctNuevos}%` }} /></span>
          <div className="pd-lista">
            <button type="button" onClick={() => verGrupo('ya_eran')}><span><i className="pd-punto" /> Ya eran clientes (de Odoo o con compras antes)</span><b>{alta ? cl.yaEran : '…'}</b></button>
            <button type="button" onClick={() => verGrupo('nuevos')}><span><i className="pd-punto nuevo" /> Nuevos (primera compra)</span><b>{alta ? cl.nuevos : '…'}</b></button>
            <button type="button" onClick={() => verGrupo('volvieron')}><span>Volvieron (ya habían comprado antes)</span><b>{cl.volvieron}</b></button>
            <div className="pd-lista-sep"><span>Compraron 1 vez</span><b>{unaVez}</b></div>
            <button type="button" onClick={() => verGrupo('repitieron')}><span>Compraron 2 veces o más</span><b>{cl.repitieron}</b></button>
            <div><span>Pidieron factura (CFDI)</span><b>{pct(cfdi)}</b></div>
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-card-h"><h3>Productos que más se venden</h3><span>piezas · venta</span></div>
          <div className="pd-lista" data-testid="vr-productos">
            {prods.length === 0 && <span className="pd-kpi-p">Sin productos vendidos en el periodo.</span>}
            {prods.map((x) => (<div key={x.id}><span>{x.name}<small> · {x.units} pza{x.units === 1 ? '' : 's'}</small></span><b>{money(x.revenue)}</b></div>))}
          </div>
        </div>
      </section>

      <ListaClientes refSeccion={listaRef} lista={lista} grupo={grupo} onGrupo={setGrupo} onFicha={setFicha} periodo={p.etiqueta.toLowerCase()} alta={!!alta} />

      <section className="pd-card">
        <div className="pd-card-h"><h3>Por vendedor</h3><span>cuenta para el vendedor del cliente, como en Metas y comisiones</span></div>
        <div className="vr-tabla" data-testid="ventas-por-vendedor">
          {porVendedor.length === 0 ? <span className="pd-kpi-p">Sin ventas en el periodo.</span> : (
            <table className="tbl-cards">
              <thead><tr><th>Vendedor</th><th>Ventas</th><th>Pedidos</th><th>Clientes</th><th>Nuevos</th><th>Ticket</th></tr></thead>
              <tbody>
                {porVendedor.map((v) => (
                  <tr key={v.clave}>
                    <td data-label="Vendedor"><b>{capitalizarNombre(v.nombre)}</b></td>
                    <td data-label="Ventas" data-rol="valor" className="mono">{money(v.revenue)}</td>
                    <td data-label="Pedidos" className="mono">{v.orders}</td>
                    <td data-label="Clientes" className="mono">{clientesVend[v.clave]?.clientes ?? 0}</td>
                    <td data-label="Nuevos" className="mono">{alta ? clientesVend[v.clave]?.nuevos ?? 0 : '…'}</td>
                    <td data-label="Ticket" className="mono">{money(v.orders ? Math.round(v.revenue / v.orders) : 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section className="pd-tres">
        <div className="pd-card">
          <div className="pd-card-h"><h3>Por canal</h3></div>
          <div className="pd-vend">
            {CANALES.filter((c) => porCanal[c].orders > 0 || c === 'vendedor' || c === 'portal').map((c) => (
              <Reparto key={c} etiqueta={CANAL_TEXTO[c]} monto={porCanal[c].revenue} total={totalCanales} detalle={`${porCanal[c].orders} pedido${porCanal[c].orders === 1 ? '' : 's'}`} />
            ))}
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-card-h"><h3>Por línea</h3></div>
          <div className="pd-vend">
            <Reparto etiqueta="Professional" monto={mix.prof.revenue} total={mix.cosm.revenue + mix.prof.revenue} detalle={`${mix.prof.units} pzas`} />
            <Reparto etiqueta="Home Care" monto={mix.cosm.revenue} total={mix.cosm.revenue + mix.prof.revenue} detalle={`${mix.cosm.units} pzas`} />
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-card-h"><h3>Por ciudad</h3><span>a dónde se entrega</span></div>
          <div className="pd-vend" data-testid="vr-ciudades">
            {ciudades.length === 0 && <span className="pd-kpi-p">Sin ventas en el periodo.</span>}
            {ciudades.map(([c, v]) => <Reparto key={c} etiqueta={c} monto={v} total={totalCiudades} />)}
          </div>
        </div>
      </section>

      <section className="pd-fila pd-fila--mitad">
        <div className="pd-card">
          <div className="pd-card-h"><h3>Cobro</h3><span>{p.etiqueta.toLowerCase()}</span></div>
          <div className="pd-lista">
            <div><span>Cobrado en el periodo</span><b className="vr-ok">{cifra(cur, (k) => money(k.cobrado_neto))}</b></div>
            <div><span>Falta cobrar de lo vendido</span><b className="vr-warn">{cifra(cur, (k) => money(k.saldo_ventas))}</b></div>
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-card-h"><h3>Ventas por mes</h3><span>últimos 6 meses</span></div>
          <ResponsiveContainer width="100%" height={170}>
            <BarChart data={trend} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => money(Number(v))} width={70} />
              <Tooltip formatter={(v) => money(Number(v))} cursor={{ fill: 'rgba(95,184,115,.08)' }} />
              <Bar dataKey="revenue" name="Ventas" radius={[6, 6, 0, 0]} fill={GREEN} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="pd-card" data-testid="vr-perdidos">
        <div className="pd-card-h"><h3>Clientes que dejaron de comprar</h3><span>compraban y llevan 45 días o más sin pedir · los de más valor primero</span></div>
        {perdidos.length === 0
          ? <span className="pd-kpi-p" style={{ display: 'block', marginTop: 10 }}>Nadie lleva 45 días sin comprar. El sistema registra ventas desde el 23 de noviembre, así que esta lista empieza a llenarse en enero.</span>
          : (
            <div className="pd-lista" style={{ maxHeight: 520, overflowY: 'auto', overscrollBehavior: 'contain' }}>
              {perdidos.map((c) => (
                <div key={c.clave}>
                  <span>{capitalizarNombre(c.nombre)}<small> · hace {c.diasSinComprar} días · {c.pedidos} pedido{c.pedidos === 1 ? '' : 's'}</small></span><b>{money(c.total)}</b>
                </div>
              ))}
            </div>
          )}
      </section>
    </div>
  )
}

const GRUPOS: Array<[GrupoCliente, string]> = [['todos', 'Todos'], ['volvieron', 'Volvieron a comprar'], ['nuevos', 'Nuevos'], ['ya_eran', 'Ya eran clientes'], ['repitieron', '2 veces o más']]
const fecha = (d: string) => { const [, m, dd] = d.split('-'); return `${Number(dd)} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(m) - 1]}` }

/** Quiénes son: cada cliente del periodo con cuántas veces compró, cuánto, su última compra y si volvió o es nuevo. */
function ListaClientes({ refSeccion, lista, grupo, onGrupo, onFicha, periodo, alta }: {
  refSeccion: React.RefObject<HTMLElement>; lista: ClientePeriodo[]; grupo: GrupoCliente; onGrupo: (g: GrupoCliente) => void
  onFicha: (id: string) => void; periodo: string; alta: boolean
}) {
  const [q, setQ] = useState('')
  const filas = lista.filter((c) => enGrupo(c, grupo) && (!q.trim() || c.nombre.toLowerCase().includes(q.trim().toLowerCase())))
  const total = filas.reduce((t, c) => t + c.total, 0)
  return (
    <section className="pd-card" ref={refSeccion} data-testid="vr-lista-clientes" style={{ scrollMarginTop: 80 }}>
      <div className="pd-card-h"><h3>Quiénes compraron</h3><span>periodo: {periodo} · los que más compraron primero · toca un nombre para abrir su ficha</span></div>
      <div className="fchips" style={{ margin: '10px 0' }}>
        {GRUPOS.map(([g, t]) => {
          const n = lista.filter((c) => enGrupo(c, g)).length
          return <button key={g} type="button" className={'fchip' + (grupo === g ? ' on' : '')} onClick={() => onGrupo(g)} data-testid={`vr-grupo-${g}`}>{t} · {(g === 'nuevos' || g === 'ya_eran') && !alta ? '…' : n}</button>
        })}
      </div>
      <span className="searchbox op-search" style={{ maxWidth: 420, marginBottom: 10 }}><Search size={15} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente" aria-label="Buscar cliente" /></span>
      <span className="pd-kpi-p" style={{ display: 'block', marginBottom: 8 }}>{filas.length} cliente{filas.length === 1 ? '' : 's'} · {money(total)}</span>
      {filas.length === 0 ? <span className="pd-kpi-p">No hay clientes en este grupo.</span> : (
        <div className="vr-tabla" style={{ maxHeight: 560, overflowY: 'auto', overscrollBehavior: 'contain' }}>
          <table className="tbl-cards">
            <thead><tr><th>Cliente</th><th>Pedidos en el periodo</th><th>Compró en el periodo</th><th>Última compra</th><th>Pedidos de antes</th><th>Pedidos en total</th></tr></thead>
            <tbody>
              {filas.map((c) => (
                <tr key={c.clave}>
                  <td data-label="Cliente">
                    {c.customerId ? <button type="button" className="rc-link" onClick={() => onFicha(c.customerId!)}><b>{capitalizarNombre(c.nombre || 'Cliente')}</b></button> : <b>{capitalizarNombre(c.nombre || 'Cliente')}</b>}
                    {c.nuevo && <small className="vr-ok"> · nuevo</small>}
                  </td>
                  <td data-label="Pedidos en el periodo" className="mono">{c.pedidos}</td>
                  <td data-label="Compró en el periodo" data-rol="valor" className="mono">{money(c.total)}</td>
                  <td data-label="Última compra">{fecha(c.ultimo)}</td>
                  <td data-label="Pedidos de antes">{c.volvio ? `${c.pedidosAntes} pedido${c.pedidosAntes === 1 ? '' : 's'} · ${money(c.totalAntes)}` : c.nuevo ? 'ninguno: es su primera compra' : 'ninguno en el sistema (venía de Odoo)'}</td>
                  <td data-label="Pedidos en total" className="mono">{c.pedidos + c.pedidosAntes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Reparto({ etiqueta, monto, total, detalle }: { etiqueta: string; monto: number; total: number; detalle?: string }) {
  const w = total > 0 ? Math.round((monto / total) * 100) : 0
  return (
    <div className="pd-vend-f">
      <div className="pd-vend-t"><span>{etiqueta}{detalle ? <small> · {detalle}</small> : null}</span><b>{money(monto)}</b></div>
      <span className="pd-barra" aria-hidden><i style={{ width: `${Math.max(2, w)}%` }} /></span>
    </div>
  )
}
