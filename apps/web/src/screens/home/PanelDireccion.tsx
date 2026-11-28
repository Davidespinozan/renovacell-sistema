// PANEL DE DIRECCIÓN (28 nov 2026, dueño: «el dashboard de Numa se siente más bonito que el Inicio de Renovacell»).
// Lo que Toño ve en 5 segundos, arriba de las listas de acción: cifras grandes del mes (vendido, cobrado, por cobrar,
// Almacén), ventas por día y quién vendió. MISMAS cuentas que el Tablero y Ventas para que nunca den cifras distintas:
//   · vendido = salesSummary (isSale: sin cancelados, borradores ni «por pagar») de los pedidos del mes del negocio;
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
  vendedoresEquipo: Array<{ id: string; email: string; name: string }>, hoy: string): CifrasDireccion {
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
  const dias = Array.from({ length: 7 }, (_, i) => {
    const dia = sumarDias(hoy, i - 6)
    const total = orders.filter((o) => isSale(o) && diaNegocio(o.created_at ?? '') === dia).reduce((t, o) => t + Number(o.total ?? 0), 0)
    const dow = ((diasEntre('2026-11-22', dia) % 7) + 7) % 7   // 22 nov 2026 fue domingo: sin el reloj del dispositivo
    return { dia, etiqueta: `${DIAS[dow]} ${Number(dia.slice(8))}`, total, hoy: dia === hoy }
  })
  const vendedores = ventasPorVendedor(delMes, vendedoresEquipo).map((v) => ({ clave: v.clave, nombre: v.nombre, revenue: v.revenue, orders: v.orders }))
  return { mes: MESES[m - 1], vendido: s.revenue, pedidos: s.orders, vendidoPrevio, cobrado, porCobrar, pedidosPorCobrar: conSaldo.length, esperanPago, pedidosEsperan: esperan.length, dias, vendedores }
}

export function PanelDireccion({ enAlmacen, atrasados, onVer }: { enAlmacen: number; atrasados: number; onVer: (a: 'ventas' | 'cobrar' | 'almacen' | 'comisiones') => void }) {
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: team } = useTeam()
  const c = useMemo(() => cifrasDireccion(orders, byOrder as never, team.map((u) => ({ id: u.id, email: u.email, name: u.name })), hoyNegocio()), [orders, byOrder, team])
  const pctCobrado = c.vendido > 0 ? Math.min(100, Math.round((c.cobrado / c.vendido) * 100)) : 0
  const cambio = c.vendidoPrevio && c.vendidoPrevio > 0 ? Math.round(((c.vendido - c.vendidoPrevio) / c.vendidoPrevio) * 100) : null
  const maxDia = Math.max(1, ...c.dias.map((x) => x.total))
  const maxVend = Math.max(1, ...c.vendedores.map((v) => v.revenue))
  return (
    <>
      <section className="pd-kpis" aria-label={`Tu mes · ${c.mes}`} data-testid="pd-kpis">
        <button type="button" className="pd-kpi" onClick={() => onVer('ventas')} data-testid="pd-vendido">
          <span className="pd-kpi-t">Vendido en {c.mes}</span>
          <b className="pd-kpi-v">{money(c.vendido)}</b>
          <span className="pd-kpi-p">{c.pedidos} pedido{c.pedidos === 1 ? '' : 's'}</span>
          {cambio != null
            ? <span className={'pd-kpi-cambio ' + (cambio >= 0 ? 'sube' : 'baja')} data-testid="pd-cambio">{cambio >= 0 ? '↑' : '↓'} {Math.abs(cambio)} % vs. mismo corte del mes pasado</span>
            : <span className="pd-kpi-cambio" data-testid="pd-cambio">↑↓ vs. mes pasado: desde diciembre</span>}
        </button>
        <button type="button" className="pd-kpi" onClick={() => onVer('ventas')} data-testid="pd-cobrado">
          <span className="pd-kpi-t">Cobrado</span>
          <b className="pd-kpi-v">{money(c.cobrado)}</b>
          <span className="pd-kpi-p">{pctCobrado} % de lo vendido</span>
          <span className="pd-barra" aria-hidden><i style={{ width: `${pctCobrado}%` }} /></span>
        </button>
        {/* POR COBRAR (28 nov 2026, dueño: «¿los 194 mil son el 4 % no cobrado?»). La cifra grande es SOLO lo vendido que
            falta cobrar (cuadra con «Cobrado · % de lo vendido»); lo que solo espera pago aún no es venta y va aparte. */}
        <button type="button" className={'pd-kpi' + (c.porCobrar - c.esperanPago > 0.5 ? ' pd-kpi--warn' : '')} onClick={() => onVer('cobrar')} data-testid="pd-por-cobrar">
          <span className="pd-kpi-t">Por cobrar de lo vendido</span>
          <b className="pd-kpi-v">{money(Math.max(0, c.porCobrar - c.esperanPago))}</b>
          <span className="pd-kpi-p">{c.pedidosPorCobrar - c.pedidosEsperan} pedido{c.pedidosPorCobrar - c.pedidosEsperan === 1 ? '' : 's'} ya vendido{c.pedidosPorCobrar - c.pedidosEsperan === 1 ? '' : 's'}{c.pedidosEsperan > 0 ? <> · aparte, {c.pedidosEsperan} esperan pago ({money(c.esperanPago)})</> : null}</span>
          <span className="pd-kpi-link">Ver a quién cobrar →</span>
        </button>
        <button type="button" className={'pd-kpi' + (atrasados > 0 ? ' pd-kpi--dang' : '')} onClick={() => onVer('almacen')} data-testid="pd-almacen">
          <span className="pd-kpi-t">En Almacén</span>
          <b className="pd-kpi-v">{enAlmacen}</b>
          <span className="pd-kpi-p">{atrasados > 0 ? <strong>{atrasados} atrasado{atrasados === 1 ? '' : 's'}</strong> : 'al día'}</span>
          <span className="pd-kpi-link">Ver seguimiento →</span>
        </button>
      </section>

      <section className="pd-fila" data-testid="pd-graficas">
        <div className="pd-card">
          <div className="pd-card-h"><h3>Ventas por día</h3><span>últimos 7 días</span></div>
          <div className="pd-barras" role="img" aria-label={c.dias.map((x) => `${x.etiqueta}: ${money(x.total)}`).join(', ')}>
            {c.dias.map((x) => (
              <div key={x.dia} className={'pd-col' + (x.hoy ? ' hoy' : '')}>
                <span className="pd-col-v">{x.total > 0 ? corto(x.total) : '—'}</span>
                <span className="pd-col-b" style={{ height: `max(3px, calc(var(--pd-h, 150px) * ${(x.total / maxDia).toFixed(3)}))` }} />
                <span className="pd-col-d">{x.hoy ? 'hoy' : x.etiqueta}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="pd-card">
          <div className="pd-card-h"><h3>Quién vendió este mes</h3><button type="button" className="rc-link" onClick={() => onVer('comisiones')}>Comisiones →</button></div>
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
      </section>
    </>
  )
}
