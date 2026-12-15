// PANEL DE DIRECCIÓN (28 nov 2026, dueño: «el dashboard de Numa se siente más bonito que el Inicio de Renovacell»).
// Lo que Toño ve en 5 segundos, arriba de las listas de acción: cifras grandes del mes (vendido, cobrado, por cobrar,
// Almacén), ventas por día y quién vendió. MISMAS cuentas que el Tablero y Ventas para que nunca den cifras distintas:
//   · vendido = salesSummary (isSale: todo pedido salvo cancelados y borradores; regla del dueño 28 nov) del mes del negocio;
//   · cobrado/por cobrar = libro de dinero (v_order_money: cobrado_neto y saldo);
//   · quién vendió = ventasPorVendedor (misma atribución que Metas y comisiones).
import React, { useMemo } from 'react'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useTeam } from '../../data/hooks/useTeam'
import { isSale, salesSummary } from '../../data/metrics'
import { SIN_VENDEDOR, ventasPorVendedor } from '../../data/comisiones'
import { diaNegocio, diasEntre, hoyNegocio, mesDe, sumarDias, sumarMeses } from '../../data/periodo'
import { money } from '../../lib/format'
import { capitalizarNombre } from '../../lib/nombres'
import { useProducts } from '../../data/hooks/useProducts'
import { useAltaClientes } from '../../data/hooks/useAltaClientes'
import { clientesSinComprar, metricasClientes } from '../../data/clientesMetricas'
import { topProducts } from '../../data/metrics'
import { clienteDePedido } from '../../data/mock/profiles'
import { pedirFiltro } from '../../data/store/filtroInicial'
import type { GrupoCliente } from '../../data/clientesMetricas'

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const corto = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : money(n))

export interface CifrasDireccion {
  mes: string; vendido: number; pedidos: number; vendidoPrevio: number | null
  cobrado: number; porCobrar: number; pedidosPorCobrar: number; esperanPago: number; pedidosEsperan: number
  dias: Array<{ dia: string; etiqueta: string; total: number; hoy: boolean }>
  vendedores: Array<{ clave: string; nombre: string; revenue: number; orders: number }>
}

/** Todas las cifras del panel, puras (se prueban sin pantalla). `hoy` = día del negocio AAAA-MM-DD. */
export function cifrasDireccion(orders: OrderWithItems[], dinero: Record<string, { cobrado_neto?: number; saldo?: number } | undefined>,
  vendedoresEquipo: Array<{ id: string; email: string; name: string }>, hoy: string, nDias = 7): CifrasDireccion {
  const mes = hoy.slice(0, 7)
  const delMes = orders.filter((o) => diaNegocio(o.created_at ?? '').startsWith(mes))
  const s = salesSummary(delMes)
  // Mes pasado al MISMO corte (del día 1 al día de hoy): comparar contra el mes completo engañaría.
  const m = Number(hoy.slice(5, 7))
  const prevMes = sumarMeses(mesDe(hoy), -1)
  const corte = `${prevMes}-${hoy.slice(8, 10)}`
  const previos = orders.filter((o) => { const x = diaNegocio(o.created_at ?? ''); return x.startsWith(prevMes) && x <= corte })
  const vendidoPrevio = previos.length ? salesSummary(previos).revenue : null
  const vivos = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'draft')
  const cobrado = delMes.filter(isSale).reduce((t, o) => t + Number(dinero[o.id]?.cobrado_neto ?? 0), 0)
  const conSaldo = vivos.filter((o) => Number(dinero[o.id]?.saldo ?? 0) > 0.009)
  const porCobrar = conSaldo.reduce((t, o) => t + Number(dinero[o.id]?.saldo ?? 0), 0)
  // Lo que solo espera pago aún no es venta: se dice aparte para que cuadre con «Cobrado · % de lo vendido» (28 nov 2026).
  const esperan = conSaldo.filter((o) => o.status === 'pending_payment')
  const esperanPago = esperan.reduce((t, o) => t + Number(dinero[o.id]?.saldo ?? 0), 0)
  const dias = Array.from({ length: nDias }, (_, i) => {
    const dia = sumarDias(hoy, i - (nDias - 1))
    const total = orders.filter((o) => isSale(o) && diaNegocio(o.created_at ?? '') === dia).reduce((t, o) => t + Number(o.total ?? 0), 0)
    const dow = ((diasEntre('2026-11-22', dia) % 7) + 7) % 7   // 22 nov 2026 fue domingo: sin el reloj del dispositivo
    return { dia, etiqueta: `${DIAS[dow]} ${Number(dia.slice(8))}`, total, hoy: dia === hoy }
  })
  const vendedores = ventasPorVendedor(delMes, vendedoresEquipo).map((v) => ({ clave: v.clave, nombre: v.nombre, revenue: v.revenue, orders: v.orders }))
  return { mes: MESES[m - 1], vendido: s.revenue, pedidos: s.orders, vendidoPrevio, cobrado, porCobrar, pedidosPorCobrar: conSaldo.length, esperanPago, pedidosEsperan: esperan.length, dias, vendedores }
}

export type DestinoPanel = 'ventas' | 'cobrar' | 'almacen' | 'comisiones' | 'clientes'

// UN SOLO DISEÑO (5 dic 2026, dueño: «después del saludo muestras las métricas de una manera y después cambias el diseño;
// no se siente orgánico ni moderno»; propuesta aprobada). Arriba: 5 cifras del mes en la MISMA tarjeta, las ventas por día
// y los clientes del mes. Abajo de las listas de acción (PanelDireccionPie): pedidos en curso, quién vendió y lo que más se
// vende. El «Tablero» viejo que vivía al final se quitó: repetía estas cifras con otro diseño.
/** `parte` (15 dic 2026, David: «roba mucho espacio el cuadro verde vacío»): las 5 cifras van DENTRO de la franja
 *  verde del saludo ('kpis') y las gráficas abajo ('resto'); sin `parte` sale todo junto como antes. */
export function PanelDireccion({ onVer, parte }: { onVer: (a: DestinoPanel) => void; parte?: 'kpis' | 'resto' }) {
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: team } = useTeam()
  const alta = useAltaClientes()
  const hoy = hoyNegocio()
  const c = useMemo(() => cifrasDireccion(orders, byOrder as never, team.map((u) => ({ id: u.id, email: u.email, name: u.name })), hoy, 14), [orders, byOrder, team, hoy])
  const desde = `${hoy.slice(0, 7)}-01`
  const cl = useMemo(() => metricasClientes(orders, { desde, hasta: `${hoy.slice(0, 7)}-31` }, (k) => alta?.get(k) ?? null), [orders, desde, hoy, alta])
  const perdidos = useMemo(() => clientesSinComprar(orders, hoy, (o) => clienteDePedido(o).name).length, [orders, hoy])
  const pctCobrado = c.vendido > 0 ? Math.min(100, Math.round((c.cobrado / c.vendido) * 100)) : 0
  const cambio = c.vendidoPrevio && c.vendidoPrevio > 0 ? Math.round(((c.vendido - c.vendidoPrevio) / c.vendidoPrevio) * 100) : null
  const maxDia = Math.max(1, ...c.dias.map((x) => x.total))
  const conVenta = c.dias.filter((x) => x.total > 0)
  const promedio = conVenta.length ? conVenta.reduce((t, x) => t + x.total, 0) / conVenta.length : 0
  const pctNuevos = cl.clientes ? (cl.nuevos / cl.clientes) * 100 : 0
  // Cada cifra de clientes abre Ventas → Resumen con la lista de QUIÉNES ya filtrada (15 dic 2026, dueño).
  const verClientes = (g: GrupoCliente) => { pedirFiltro('av_ventas_clientes', g); onVer('clientes') }
  return (
    <>
      {parte !== 'resto' && <section className="pd-kpis pd-kpis--5" aria-label={`Tu mes · ${c.mes}`} data-testid="pd-kpis">
        <button type="button" className="pd-kpi" onClick={() => onVer('ventas')} data-testid="pd-vendido">
          <span className="pd-kpi-t" title={`Vendido en ${c.mes}`}>Vendido este mes</span>
          <b className="pd-kpi-v">{money(c.vendido)}</b>
          <span className="pd-kpi-p">{c.pedidos} pedido{c.pedidos === 1 ? '' : 's'}</span>
          {cambio != null
            ? <span className={'pd-kpi-cambio ' + (cambio >= 0 ? 'sube' : 'baja')} data-testid="pd-cambio">{cambio >= 0 ? '↑' : '↓'} {Math.abs(cambio)} % vs. mismo corte del mes pasado</span>
            : <span className="pd-kpi-cambio" data-testid="pd-cambio">vs. mes pasado: desde enero</span>}
        </button>
        <div className="pd-kpi" data-testid="pd-clientes">
          <button type="button" className="pd-kpi-sub" onClick={() => verClientes('todos')}><span className="pd-kpi-t">Compraron</span></button>
          <button type="button" className="pd-kpi-sub" onClick={() => verClientes('todos')}><b className="pd-kpi-v">{cl.clientes}</b></button>
          {alta
            ? <span className="pd-kpi-p"><button type="button" className="pd-kpi-sub pd-kpi-sub--link" onClick={() => verClientes('ya_eran')}>{cl.yaEran} ya eran clientes</button> · <button type="button" className="pd-kpi-sub pd-kpi-sub--link" onClick={() => verClientes('nuevos')} data-testid="pd-ver-nuevos">{cl.nuevos} nuevo{cl.nuevos === 1 ? '' : 's'}</button></span>
            : <span className="pd-kpi-p">contando nuevos…</span>}
          <button type="button" className="pd-kpi-sub pd-kpi-cambio sube" onClick={() => verClientes('volvieron')} data-testid="pd-ver-volvieron">{cl.volvieron} volvieron a comprar →</button>
        </div>
        <button type="button" className="pd-kpi" onClick={() => onVer('ventas')} data-testid="pd-ticket">
          <span className="pd-kpi-t">Ticket promedio</span>
          <b className="pd-kpi-v">{money(Math.round(cl.ticketPedido))}</b>
          <span className="pd-kpi-p">por pedido</span>
          <span className="pd-kpi-cambio">{money(Math.round(cl.ticketCliente))} por cliente</span>
        </button>
        <button type="button" className="pd-kpi" onClick={() => onVer('ventas')} data-testid="pd-cobrado">
          <span className="pd-kpi-t">Cobrado</span>
          <b className="pd-kpi-v">{money(c.cobrado)}</b>
          <span className="pd-kpi-p">{pctCobrado} % de lo vendido</span>
          <span className="pd-barra" aria-hidden><i style={{ width: `${pctCobrado}%` }} /></span>
        </button>
        {/* POR COBRAR (28 nov 2026, regla del dueño: un pedido no pagado YA es venta). Cuadra con «Cobrado · % de lo vendido». */}
        <button type="button" className="pd-kpi" onClick={() => onVer('cobrar')} data-testid="pd-por-cobrar">
          <span className="pd-kpi-t">Por cobrar</span>
          <b className="pd-kpi-v">{money(c.porCobrar)}</b>
          <span className="pd-kpi-p">{c.pedidosPorCobrar} pedido{c.pedidosPorCobrar === 1 ? '' : 's'}</span>
          <span className="pd-kpi-link">Ver a quién cobrar →</span>
        </button>
      </section>}

      {parte !== 'kpis' && <section className="pd-fila" data-testid="pd-graficas">
        <div className="pd-card pd-card--llena">
          <div className="pd-card-h"><h3>Ventas por día</h3><span>últimos 14 días{promedio > 0 ? ` · la línea es tu promedio (${corto(promedio)})` : ''}</span></div>
          <div className="pd-barras pd-barras--prom" role="img" aria-label={c.dias.map((x) => `${x.etiqueta}: ${money(x.total)}`).join(', ')}>
            {promedio > 0 && <span className="pd-prom" style={{ bottom: `calc(var(--pd-pie, 22px) + var(--pd-h, 150px) * ${(promedio / maxDia).toFixed(3)})` }} aria-hidden />}
            {c.dias.map((x) => (
              <div key={x.dia} className={'pd-col' + (x.hoy ? ' hoy' : '')}>
                <span className="pd-col-v">{x.total > 0 ? corto(x.total) : '—'}</span>
                <span className="pd-col-b" style={{ height: `max(3px, calc(var(--pd-h, 150px) * ${(x.total / maxDia).toFixed(3)}))` }} />
                <span className="pd-col-d">{x.hoy ? 'hoy' : x.etiqueta}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="pd-card" data-testid="pd-clientes-mes">
          <div className="pd-card-h"><h3>Tus clientes en {c.mes}</h3><span>{cl.clientes} compraron</span></div>
          <span className="pd-mezcla" aria-hidden><i style={{ width: `${100 - pctNuevos}%` }} /><i className="nuevo" style={{ width: `${pctNuevos}%` }} /></span>
          <div className="pd-lista">
            <button type="button" onClick={() => verClientes('ya_eran')}><span><i className="pd-punto" /> Ya eran clientes</span><b data-testid="pd-ya-eran">{alta ? cl.yaEran : '…'}</b></button>
            <button type="button" onClick={() => verClientes('nuevos')}><span><i className="pd-punto nuevo" /> Nuevos</span><b data-testid="pd-nuevos">{alta ? cl.nuevos : '…'}</b></button>
            <button type="button" className="pd-lista-sep" onClick={() => verClientes('volvieron')}><span>Volvieron (ya habían comprado antes)</span><b data-testid="pd-volvieron">{cl.volvieron}</b></button>
            <button type="button" onClick={() => verClientes('repitieron')}><span>Compraron 2 veces o más este mes</span><b data-testid="pd-repitieron">{cl.repitieron}</b></button>
            <div><span>Los 10 que más compran</span><b>{cl.concentracionTop10} % de la venta</b></div>
            <div><span>Dejaron de comprar (45 días o más)</span><b data-testid="pd-perdidos">{perdidos}</b></div>
          </div>
          <button type="button" className="rc-link" onClick={() => verClientes('todos')}>Ver quiénes son →</button>
        </div>
      </section>}
    </>
  )
}

/** Abajo de las listas de acción: cómo van los pedidos, quién vendió y lo que más se vende (mismo diseño de tarjeta). */
export function PanelDireccionPie({ pasos, onPaso, onVer }: {
  pasos: { por_confirmar: number; en_almacen: number; salio: number; atrasados: number; entregados: number }
  onPaso: (paso: 'por_confirmar' | 'en_almacen' | 'salio') => void; onVer: (a: DestinoPanel) => void
}) {
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: team } = useTeam()
  const { data: products } = useProducts()
  const hoy = hoyNegocio()
  const c = useMemo(() => cifrasDireccion(orders, byOrder as never, team.map((u) => ({ id: u.id, email: u.email, name: u.name })), hoy), [orders, byOrder, team, hoy])
  const prods = useMemo(() => {
    const porId = Object.fromEntries(products.map((x) => [x.id, x]))
    return topProducts(orders.filter((o) => diaNegocio(o.created_at ?? '').startsWith(hoy.slice(0, 7))), porId, 5)
  }, [orders, products, hoy])
  const maxVend = Math.max(1, ...c.vendedores.map((v) => v.revenue))
  return (
    <section className="pd-tres" data-testid="pd-pie">
      <div className="pd-card">
        <div className="pd-card-h"><h3>Pedidos en curso</h3></div>
        <div className="pd-lista" data-testid="dir-pasos">
          <button type="button" onClick={() => onPaso('por_confirmar')} data-testid="dir-paso-por_confirmar"><span>Esperan pago o confirmación</span><b>{pasos.por_confirmar}</b></button>
          <button type="button" onClick={() => onPaso('en_almacen')} data-testid="dir-paso-en_almacen"><span>En almacén{pasos.atrasados > 0 ? <strong> · {pasos.atrasados} atrasado{pasos.atrasados === 1 ? '' : 's'}</strong> : ''}</span><b>{pasos.en_almacen}</b></button>
          <button type="button" onClick={() => onPaso('salio')} data-testid="dir-paso-salio"><span>En camino o para recoger</span><b>{pasos.salio}</b></button>
          <div className="pd-lista-sep"><span>Entregados este mes</span><b>{pasos.entregados}</b></div>
        </div>
      </div>
      <div className="pd-card">
        <div className="pd-card-h"><h3>Quién vendió en {c.mes}</h3><button type="button" className="rc-link" onClick={() => onVer('comisiones')}>Comisiones →</button></div>
        <div className="pd-vend" data-testid="pd-vendedores">
          {c.vendedores.length === 0 && <span className="pd-kpi-p">Todavía no hay ventas este mes.</span>}
          {c.vendedores.map((v) => (
            <div key={v.clave} className="pd-vend-f">
              <div className="pd-vend-t"><span>{v.clave === SIN_VENDEDOR ? 'Sin vendedor' : capitalizarNombre(v.nombre)}</span><b>{money(v.revenue)}</b></div>
              <span className="pd-barra" aria-hidden><i style={{ width: `${Math.round((v.revenue / maxVend) * 100)}%` }} className={v.clave === SIN_VENDEDOR ? 'gris' : undefined} /></span>
              <span className="pd-kpi-p">{v.orders} pedido{v.orders === 1 ? '' : 's'}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="pd-card">
        <div className="pd-card-h"><h3>Lo que más se vende</h3><span>{c.mes}</span></div>
        <div className="pd-lista" data-testid="pd-productos">
          {prods.length === 0 && <span className="pd-kpi-p">Todavía no hay ventas este mes.</span>}
          {prods.map((p) => (<div key={p.id}><span>{p.name}<small> · {p.units} pza{p.units === 1 ? '' : 's'}</small></span><b>{money(p.revenue)}</b></div>))}
        </div>
      </div>
    </section>
  )
}
