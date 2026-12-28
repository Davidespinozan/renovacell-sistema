// ADMIN · Ventas → Detalle — el LIBRO DE VENTAS (solo lectura). Pedidos del
// Portal + ventas POS (mismo store), filtrable. NO es el Tablero ni Trazabilidad.
// Agrega de useAllOrders + useProducts + useDoctors vía data/metrics. Migrable a
// un select sobre Supabase sin tocar la pantalla.
import { PagoPorAplicar } from '../../app/PagoPorAplicar'   // USAR EL PAGO DE UN CANCELADO (15 dic 2026)
import { PaquetesDelPedido } from '../../app/PaquetesDelPedido'
import { PagosDelPedido } from '../../app/PagosDelPedido'   // ABONOS · cada pago y a dónde cayó
import { orderClientName } from '../../data/ops/orderClient'
import { escucharFiltro, tomarFiltro, verFiltro } from '../../data/store/filtroInicial'
import { capitalizarNombre } from '../../lib/nombres'
import { avisar, pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Vacio, Cargando, CargandoKpis } from '../../app/EmptyState'
import React, { useEffect, useMemo, useState } from 'react'
import { Search, X, FileText, Undo2, SlidersHorizontal } from 'lucide-react'
import { useAnchoMinimo } from '../../app/useAnchoMinimo'
import { money, fmtDate, fmtDateHora } from '../../lib/format'
import { cantidadVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'   // CAJAS-MEDIOS
import { useAllOrders, isCancelable, type OrderWithItems } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { RevivirPedido, SolicitarCancelacion } from '../../app/Cancelacion'
import { ComoMandar } from '../../app/ComoMandar'
import { useDoctors } from '../../data/hooks/useDoctors'
import { useTeam } from '../../data/hooks/useTeam'
import { nombreVendedorDe, ventasPorVendedor } from '../../data/comisiones'   // VENTAS POR VENDEDOR
import { useRefunds } from '../../data/hooks/useFinanzas'
import { useOrderMoney, usePaymentEntries } from '../../data/hooks/useMoney'
import { useOpId } from '../../data/hooks/useOpId'
import { autorizarCreditoDePedido, revocarCreditoDePedido, reloadOrders } from '../../data/store/ordersStore'
import { reloadMoney } from '../../data/store/moneyStore'
import { useIntentoVentas, consumirIntentoVentas } from '../../data/store/ventasIntentStore'   // PAY-EXP-01A-3
import { METODOS, reembolsoPagado, referenciasRepetidas, type OrderMoney, type PaymentEntry, type PaymentMethod } from '../../data/ops/money'
import { BotonCambioProducto, TrazaCambios } from '../../app/CambiosPedido'
import { BotonFacturar } from './FacturarDesdeVenta'   // FACTURAR DESDE LA VENTA (10 dic 2026)   // CAMBIO DE PRODUCTO (10 dic 2026)
import { anularReembolso } from '../../data/store/refundsStore'
import { creditoAbierto, creditoVencido, etiquetaLiberacion } from '../../data/ops/moneyView'
import { AMBIGUO_MSG, newOpId } from '../../data/ops/w1Command'
import { useRole } from '../../auth/RoleContext'
import { BotonDeshacerEntrega } from '../packing/DeshacerEntrega'   // DESHACER ENTREGA (5 dic)
import { deshacible } from '../../data/ops/deshacerEntrega'
import { salesSummary, topProducts, canalDeVenta, ventasPorCanal, CANALES, CANAL_TEXTO, type CanalVenta } from '../../data/metrics'

const VENDIDO_EN: Record<string, string> = { hoy: 'Vendido hoy', ayer: 'Vendido ayer', semana: 'Vendido esta semana', mes: 'Vendido este mes', todo: 'Vendido en total', otro: 'Vendido en esas fechas' }
import { statusView, seSurteSinPago } from '../doctor/orderStatus'
import { esRecoge } from '../../data/ops/seguimiento'
import { ExportButton } from '../../app/ExportButton'
import { CancelOrderModal } from '../../app/CancelOrderModal'
import { BotonNotaVenta } from '../../app/NotaVenta'
import { NotasDelPedido } from '../../app/NotasDelPedido'
import { AvisosDelPedido } from '../../app/AvisosDelPedido'
import { BotonCambiarAEnvio } from '../../app/CambiarAEnvio'   // VENTA DE MOSTRADOR → ENVÍO (3 dic 2026)
import { BotonPonerleCliente } from '../../app/PonerleCliente'   // 15 dic · mostrador sin nombre: ponerle cliente sin recapturar
import { BotonRegistrarDevolucion } from '../warehouse/Devoluciones'   // 16 dic · Toño: devolución desde la venta
import { BotonCambiarRecibe } from '../../app/CambiarRecibe'   // 14 dic · Roberto: otro nombre para recoger
import { AvisoDetenido } from '../../app/ConfirmarEnvio'   // DETENIDOS (18 dic 2026)
import { BotonCambiarEntrega } from '../../app/CambiarEntrega'   // 3 dic · cambiar entrega/fecha/horario
import { BotonPonerDeCortesia } from '../../app/PonerDeCortesia'   // 18 dic · Toño: producto o envío de cortesía, aunque ya haya salido
import { BotonModificarPedido } from '../../app/ModificarPedido'   // MODIFICAR PEDIDO antes de salir de Almacén (27 nov 2026)   // AVISOS AL CLIENTE, a la vista (27 nov 2026)
import { GuiaManualVoid } from './GuiaManualVoid'
import type { ProductSafe, Profile } from '../../data/types'
import { enPeriodo, hoyNegocio, rangoPeriodo, type PeriodoRapido } from '../../data/periodo'
import { entregaDeVenta, TIPO_ENTREGA_TEXTO, type TipoEntregaVenta } from '../../data/ops/entrega'   // ENTREGA EN VENTAS
import { extrasDe, nombrePaqueteriaExtra } from '../../data/ops/enviosExtra'
import { orderAddress, formatAddress } from '../../data/ops/shippingAddress'
import { etapaSeguimiento, seguimientoDe, fechaHora, textoIncidente, useSeguimiento, type EtapaSeguimiento } from '../../data/ops/seguimientoVenta'   // SEGUIMIENTO (Roberto, 26 nov)

type ChannelFilter = 'todos' | CanalVenta
type EntregaFilter = 'todos' | TipoEntregaVenta
const ENTREGA_FILTROS: TipoEntregaVenta[] = ['local', 'foraneo', 'recoge', 'mostrador']
type PayFilter = 'todos' | 'pagado' | 'parcial' | 'contra' | 'pendiente'

// W2 · El estado de cobro sale del LIBRO. "Contra pedido" ya no es una forma de pago
// inventada: es un CRÉDITO autorizado, y se muestra como deuda, no como pago.
interface PayInfo { key: Exclude<PayFilter, 'todos'>; label: string; pill: string }
function payInfo(o: OrderWithItems, m?: OrderMoney | null): PayInfo {
  if (!m) {
    if (o.payment_status === 'paid') return { key: 'pagado', label: 'Pagado', pill: 'p-ok' }
    return { key: 'pendiente', label: 'Por cobrar', pill: 'p-neu' }
  }
  if (m.estado_pago === 'paid') return { key: 'pagado', label: 'Pagado', pill: 'p-ok' }
  if (creditoAbierto(m)) return { key: 'contra', label: creditoVencido(m) ? 'Crédito vencido' : 'A crédito', pill: creditoVencido(m) ? 'p-dang' : 'p-warn' }
  if (m.estado_pago === 'parcial') return { key: 'parcial', label: 'Pago parcial', pill: 'p-warn' }
  if (m.estado_pago === 'refunded') return { key: 'pendiente', label: 'Reembolsado', pill: 'p-neu' }
  return { key: 'pendiente', label: 'Por cobrar', pill: 'p-neu' }
}
const channelOf = (o: OrderWithItems): CanalVenta => canalDeVenta(o)   // CANAL DE VENTA · quién capturó el pedido

const sel: React.CSSProperties = {
  padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 12,
  fontFamily: 'inherit', fontSize: 13, backgroundColor: 'var(--cp-surface)', outline: 'none',
}

/** `fuente`: pedidos y dinero ya leídos (Ventas del equipo del jefe de ventas); sin ella, los de la sesión.
 *  `soloLectura`: sin acciones de Dirección (crédito, devoluciones, guía, cancelar). */
export function VentasDetalle({ fuente, soloLectura = false }: { fuente?: { orders: OrderWithItems[]; byOrder: Record<string, OrderMoney>; cargando: boolean; vendedores?: Array<{ id: string; email: string; name: string }> }; soloLectura?: boolean } = {}) {
  const propios = useAllOrders()
  const dineroPropio = useOrderMoney()
  // TRAZABILIDAD (26 nov 2026): Dirección también ve empacado / salió / entregado de cada venta.
  const segPropio = useSeguimiento(propios.data.map((o) => o.id), !fuente)
  const conSeg = useMemo(() => propios.data.map((o) => (segPropio[o.id] ? { ...o, seguimiento: segPropio[o.id] } : o)), [propios.data, segPropio])
  const orders = fuente ? fuente.orders : conSeg
  const cargandoPedidos = fuente ? fuente.cargando : propios.loading
  const byOrder = fuente ? fuente.byOrder : dineroPropio.byOrder
  // REF-OPCIONAL · referencias de pago que están en más de un pedido (solo Dirección: ve todos los cobros).
  const { data: cobrosLibro } = usePaymentEntries()
  const repetidas = useMemo(() => (fuente ? {} : referenciasRepetidas(cobrosLibro as PaymentEntry[])), [fuente, cobrosLibro])
  const folioDe = (id: string) => orders.find((x) => x.id === id)?.external_ref ?? 'otro pedido'
  const avisoRef = (id: string): string | null => { const r = repetidas[id]; return r?.length ? r.map((x) => `«${x.referencia}» también en ${x.otros.map(folioDe).join(', ')}`).join(' · ') : null }
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const { data: products } = useProducts()
  const { data: doctors } = useDoctors()
  const { data: team } = useTeam()
  const vendedores = useMemo(() => fuente?.vendedores?.length ? fuente.vendedores : team.map((u) => ({ id: u.id, email: u.email, name: u.name })), [team, fuente?.vendedores])
  const vendedorDeVenta = (o: OrderWithItems) => nombreVendedorDe(o, vendedores)

  const productsById = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])) as Record<string, ProductSafe | undefined>, [products])
  const doctorsById = useMemo(() => Object.fromEntries(doctors.map((d) => [d.id, d])) as Record<string, Profile | undefined>, [doctors])
  // Nombre del cliente del pedido: el snapshot del servidor (cuentas sin portal = casi todas), luego el doctor.
  const clientName = (o: OrderWithItems) => orderClientName(o, (id) => doctorsById[id]?.full_name, o.doctor_id ? 'Doctor' : 'Mostrador (POS)')
  const productsSummary = (o: OrderWithItems) => {
    const names = o.items.map((it) => productsById[it.product_id ?? '']?.name ?? 'Producto')
    if (names.length === 0) return '—'
    return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`
  }

  // ABRE EN «HOY» (27 nov 2026): la pregunta de todos los días es «¿qué se vendió hoy?» y contestarla costaba poner la
  // fecha dos veces. Los botones de periodo llenan las fechas; escribir una fecha a mano deja el periodo en «otras fechas».
  // Llegada desde un pendiente de Inicio (cancelación, reembolso, pago de más): la venta puede ser de otro día, así
  // que abre en «Todo». Al entrar por el menú abre en «Hoy».
  // También llega así un pedido encontrado en el buscador de arriba («pedido:<id>»): se abre ESA venta.
  const [llegada] = useState(() => (fuente ? null : verFiltro('av_ventas')))
  useEffect(() => { if (!fuente) tomarFiltro('av_ventas') }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const [inicial] = useState<PeriodoRapido>(() => (llegada ? 'todo' : 'hoy'))
  const [periodo, setPeriodo] = useState<PeriodoRapido | 'otro'>(inicial)
  const [from, setFrom] = useState(() => rangoPeriodo(inicial, hoyNegocio()).from)
  const [to, setTo] = useState(() => rangoPeriodo(inicial, hoyNegocio()).to)
  const elegirPeriodo = (p: PeriodoRapido) => { const r = rangoPeriodo(p, hoyNegocio()); setPeriodo(p); setFrom(r.from); setTo(r.to) }
  const [channel, setChannel] = useState<ChannelFilter>('todos')
  const [pay, setPay] = useState<PayFilter>('todos')
  const [entrega, setEntrega] = useState<EntregaFilter>('todos')
  const [vendedor, setVendedor] = useState<string>('todos')
  // SEGUIMIENTO · solo en Ventas del equipo (el servidor manda cuándo se empacó, salió y se entregó cada pedido).
  const conSeguimiento = true
  // «en_almacen» junta por preparar y preparado: es el paso que cuenta el Inicio de Dirección.
  const [etapa, setEtapa] = useState<'todos' | 'en_almacen' | EtapaSeguimiento>(() => (llegada?.startsWith('paso:') ? (llegada.slice(5) as 'en_almacen' | EtapaSeguimiento) : 'todos'))
  const [q, setQ] = useState('')
  // DINERO POR RESOLVER (7 dic 2026, Toño: «le pico a Reembolsos por resolver y se me va a todas las ventas»): llegando
  // desde ese pendiente se ven SOLO esos pedidos (y lo mismo con «Pagos de más»).
  const [dineroFil, setDineroFil] = useState<'reembolso' | 'sobrepago' | null>(() => (llegada === 'reembolso' || llegada === 'sobrepago' ? llegada : null))
  // MÁS FILTROS (27 nov 2026): a la vista quedan el buscador y los periodos; lo demás se abre con un botón que dice cuántos
  // hay puestos. Llegando desde una cifra de Inicio («paso:…») se abre solo, para que se vea por qué la lista viene filtrada.
  const [masFiltros, setMasFiltros] = useState(() => !!llegada?.startsWith('paso:'))
  // VENTA AL LADO (27 nov 2026): en computadora la venta elegida se abre junto a la lista y se puede pasar de una a otra
  // sin cerrar. En el celular sigue abriendo su ventana.
  const ancho = useAnchoMinimo(1100)
  const [selected, setSelected] = useState<string | null>(() => (llegada?.startsWith('pedido:') ? llegada.slice(7) : null))
  // Si Ventas ya está abierta y se busca otro pedido, llega aquí al momento.
  useEffect(() => (fuente ? undefined : escucharFiltro('av_ventas', (f) => { elegirPeriodo('todo'); if (f.startsWith('pedido:')) setSelected(f.slice(7)); if (f.startsWith('paso:')) { setEtapa(f.slice(5) as 'en_almacen' | EtapaSeguimiento); setMasFiltros(true) } setDineroFil(f === 'reembolso' || f === 'sobrepago' ? f : null) })), [])   // eslint-disable-line react-hooks/exhaustive-deps
  // PAY-EXP-01A-3 · "Abrir pedido en Ventas" desde Revisión económica: abre su detalle (reembolsos canónicos) si el
  // pedido está en la lista de este usuario; se consume una sola vez.
  const intento = useIntentoVentas()
  useEffect(() => {
    if (!intento) return
    consumirIntentoVentas(intento.id)
    if (intento.folio) setQ(intento.folio)
    setSelected(intento.orderId)
  }, [intento])   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase()
    return orders
      .filter((o) => {
        // «Del … al …» son DÍAS DEL NEGOCIO, ambos inclusive (mismo corte que los indicadores).
        if (!enPeriodo(o.created_at, { desde: from || null, hasta: to || null })) return false
        if (channel !== 'todos' && channelOf(o) !== channel) return false
        if (pay !== 'todos' && payInfo(o, byOrder[o.id]).key !== pay) return false
        if (entrega !== 'todos' && entregaDeVenta(o).tipo !== entrega) return false
        if (vendedor !== 'todos' && vendedorDeVenta(o).clave !== vendedor) return false
        if (dineroFil === 'reembolso' && !((byOrder[o.id]?.reembolso_pendiente ?? 0) > 0.0001)) return false
        if (dineroFil === 'sobrepago' && !byOrder[o.id]?.sobrepago) return false
        if (conSeguimiento && etapa !== 'todos') { const e = etapaSeguimiento(o).etapa; if (etapa === 'en_almacen' ? !(e === 'almacen' || e === 'empacado') : e !== etapa) return false }
        if (query) {
          const hay = `${o.external_ref ?? ''} ${clientName(o)}`.toLowerCase()
          if (!hay.includes(query)) return false
        }
        return true
      })
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, from, to, channel, pay, entrega, vendedor, etapa, vendedores, q, doctorsById, dineroFil, byOrder])

  const sum = salesSummary(rows)
  // Vendedores con ventas (cualquier periodo) para el filtro, del que más vende al que menos; «Sin vendedor» al final.
  const opcionesVendedor = useMemo(() => ventasPorVendedor(orders, vendedores), [orders, vendedores])
  const ch = ventasPorCanal(rows)
  const prods = topProducts(rows, productsById, 3)
  const selectedOrder = orders.find((o) => o.id === selected) ?? null
  const alLado = ancho && !!selectedOrder
  useEffect(() => {
    if (!alLado) return
    document.body.classList.add('rc-acoplado')
    return () => document.body.classList.remove('rc-acoplado')
  }, [alLado])
  // Cobrado y por cobrar de los pedidos del filtro (los cancelados y los borradores no cuentan). «Vendido» conserva su
  // definición de siempre (pedidos ya confirmados); los que esperan pago se ven en «Por cobrar».
  const vivos = rows.filter((o) => o.status !== 'cancelled' && o.status !== 'draft')
  const cobrado = vivos.reduce((t, o) => t + (byOrder[o.id] ? Math.max(0, byOrder[o.id].cobrado_neto) : o.payment_status === 'paid' ? (o.total ?? 0) : 0), 0)
  const conSaldo = vivos.filter((o) => (byOrder[o.id] ? byOrder[o.id].saldo : o.payment_status === 'paid' ? 0 : (o.total ?? 0)) > 0.0001)
  const porCobrar = conSaldo.reduce((t, o) => t + (byOrder[o.id] ? byOrder[o.id].saldo : (o.total ?? 0)), 0)
  const filtrosPuestos = [channel !== 'todos', pay !== 'todos', entrega !== 'todos', vendedor !== 'todos', etapa !== 'todos'].filter(Boolean).length

  if (cargandoPedidos && orders.length === 0) {
    return (<div className="grid" style={{ gap: 16 }}><CargandoKpis n={5} /><Cargando filas={6} /></div>)
  }
  if (orders.length === 0) {
    return (
      <Vacio icono="chart" titulo="Aún no hay ventas." pista="Levanta un pedido, cobra en Punto de venta o espera un pedido del portal." />
    )
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="vd-periodos" role="group" aria-label="Periodo" data-testid="vd-periodos">
        {([['hoy', 'Hoy'], ['ayer', 'Ayer'], ['semana', 'Esta semana'], ['mes', 'Este mes'], ['todo', 'Todo']] as Array<[PeriodoRapido, string]>).map(([k, t]) => (
          <button key={k} type="button" className={'fchip' + (periodo === k ? ' on' : '')} aria-pressed={periodo === k} onClick={() => elegirPeriodo(k)} data-testid={`vd-periodo-${k}`}>{t}</button>
        ))}
        {/* 28 dic 2026 (David): el rango de fechas a la vista, junto a los periodos (antes escondido en «Más filtros»). */}
        <span className={'vd-rango' + (periodo === 'otro' ? ' on' : '')} data-testid="vd-rango">
          <label>Del <input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPeriodo('otro') }} aria-label="Desde" data-testid="vd-desde" /></label>
          <label>al <input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPeriodo('otro') }} aria-label="Hasta" data-testid="vd-hasta" /></label>
        </span>
      </div>
      {/* RESUMEN (27 nov 2026): tres cifras grandes —vendido, cobrado, por cobrar— y lo demás en una línea. Antes eran
          cinco tarjetas del mismo peso. Las mismas cifras siguen aquí; el desglose completo está en «Resumen». */}
      <div className="card vd-resumen" data-testid="vd-resumen">
        <div className="vd-resumen-cifras">
          <div title="Pedidos ya confirmados. Los que esperan pago se cuentan en «Por cobrar»."><b className="mono" data-testid="vd-vendido">{money(sum.revenue)}</b><span>{periodo === 'otro' && (from || to) ? `Vendido${from ? ` del ${fmtDate(from)}` : ''}${to ? ` al ${fmtDate(to)}` : ''}` : (VENDIDO_EN[periodo] ?? 'Vendido')} · {sum.orders} {sum.orders === 1 ? 'venta' : 'ventas'}</span></div>
          <div><b className="mono vd-ok" data-testid="vd-cobrado">{money(cobrado)}</b><span>Cobrado</span></div>
          <div><b className={'mono' + (porCobrar > 0 ? ' vd-warn' : '')} data-testid="vd-por-cobrar">{money(porCobrar)}</b><span>Por cobrar{conSaldo.length ? ` · ${conSaldo.length} ${conSaldo.length === 1 ? 'pedido' : 'pedidos'}` : ''}</span></div>
        </div>
        <div className="vd-resumen-extra" data-testid="vd-resumen-extra">
          <span>Ticket promedio <b>{money(sum.avgTicket)}</b></span>
          <span>Vendedores <b>{money(ch.vendedor.revenue + ch.direccion.revenue)}</b> ({ch.vendedor.orders + ch.direccion.orders})</span>
          <span>Caja <b>{money(ch.mostrador.revenue + ch.evento.revenue)}</b> ({ch.mostrador.orders + ch.evento.orders})</span>
          <span>Portal <b>{money(ch.portal.revenue)}</b> ({ch.portal.orders})</span>
          {prods[0] && <span>Más vendido <b>{prods[0].name}</b> ({money(prods[0].revenue)})</span>}
        </div>
      </div>

      {/* Filtros */}
      <div className="card filters">
        <div className="searchbox">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente o folio…" />
        </div>
        <button type="button" className={'btn ghost sm vd-mas' + (masFiltros ? ' on' : '')} aria-expanded={masFiltros} onClick={() => setMasFiltros((v) => !v)} data-testid="vd-mas-filtros"><SlidersHorizontal size={14} /> Más filtros{filtrosPuestos ? ` · ${filtrosPuestos}` : ''}</button>
        <div className="vd-filtros-mas" hidden={!masFiltros} data-testid="vd-filtros-mas">
        <select style={sel} value={channel} onChange={(e) => setChannel(e.target.value as ChannelFilter)}>
          <option value="todos">Todos los canales</option>
          {CANALES.map((c) => <option key={c} value={c}>{CANAL_TEXTO[c]}</option>)}
        </select>
        <select style={sel} value={pay} onChange={(e) => setPay(e.target.value as PayFilter)}>
          <option value="todos">Todo cobro</option>
          <option value="pagado">Pagado</option>
          <option value="parcial">Pago parcial</option>
          <option value="contra">A crédito</option>
          <option value="pendiente">Por cobrar</option>
        </select>
        <select style={sel} value={entrega} onChange={(e) => setEntrega(e.target.value as EntregaFilter)} aria-label="Entrega" data-testid="ventas-filtro-entrega">
          <option value="todos">Toda entrega</option>
          {ENTREGA_FILTROS.map((t) => <option key={t} value={t}>{TIPO_ENTREGA_TEXTO[t]}</option>)}
        </select>
        <select style={sel} value={vendedor} onChange={(e) => setVendedor(e.target.value)} aria-label="Vendedor" data-testid="ventas-filtro-vendedor">
          <option value="todos">Todos los vendedores</option>
          {opcionesVendedor.map((v) => <option key={v.clave} value={v.clave}>{v.nombre}</option>)}
        </select>
        {conSeguimiento && (
          <select style={sel} value={etapa} onChange={(e) => setEtapa(e.target.value as 'todos' | 'en_almacen' | EtapaSeguimiento)} aria-label="Seguimiento" data-testid="ventas-filtro-seguimiento">
            <option value="todos">En cualquier paso</option>
            <option value="en_almacen">En almacén (todos)</option>
            <option value="por_confirmar">Por confirmar · falta el pago</option>
            <option value="esperando_mercancia">Esperando mercancía (sobre pedido)</option>
            <option value="almacen">En almacén · por preparar</option>
            <option value="empacado">En almacén · preparado</option>
            <option value="salio">En camino o listo para recoger</option>
            <option value="entregado">Entregado</option>
          </select>
        )}
        </div>
        {(from || to || channel !== 'todos' || pay !== 'todos' || entrega !== 'todos' || vendedor !== 'todos' || etapa !== 'todos' || q) && (
          <button className="btn ghost sm" type="button" onClick={() => { elegirPeriodo('todo'); setChannel('todos'); setPay('todos'); setEntrega('todos'); setVendedor('todos'); setEtapa('todos'); setQ('') }}>Limpiar</button>
        )}
        <ExportButton name="ventas" label="Por pedido" rows={rows} style={{ marginLeft: 'var(--filters-end, auto)' }} columns={[
          { key: 'external_ref', label: 'Folio' },
          { key: 'created_at', label: 'Fecha', format: (v) => (v ? fmtDate(v as string) : '') },
          { key: 'id', label: 'Cliente', format: (_v, o) => clientName(o) },
          { key: 'id', label: 'Productos', format: (_v, o) => productsSummary(o) },
          { key: 'id', label: 'Canal', format: (_v, o) => CANAL_TEXTO[channelOf(o)] },
          { key: 'id', label: 'Vendedor', format: (_v, o) => vendedorDeVenta(o).nombre },
          { key: 'id', label: 'Entrega', format: (_v, o) => entregaDeVenta(o).corto },
          { key: 'id', label: 'Destino', format: (_v, o) => { const a = orderAddress(o.shipping_meta); return a ? [a.city, (a as { state?: string }).state].filter(Boolean).join(', ') : '' } },
          { key: 'total', label: 'Total', format: (v) => money(v as number) },
          { key: 'id', label: 'Cobro', format: (_v, o) => payInfo(o, byOrder[o.id]).label },
          { key: 'status', label: 'Estatus', format: (_v, o) => statusView(o.status, { recoge: esRecoge(o), liberado: seSurteSinPago(o) }).label },
          { key: 'invoice_requested', label: 'Factura', format: (v) => (v ? 'Solicitada' : '') },
          ...(conSeguimiento ? [
            { key: 'id' as const, label: 'Empacado', format: (_v: unknown, o: OrderWithItems) => fechaHora(seguimientoDe(o)?.empacado_at) },
            { key: 'id' as const, label: 'Salió del almacén', format: (_v: unknown, o: OrderWithItems) => fechaHora(seguimientoDe(o)?.salio_at) },
            { key: 'id' as const, label: 'Entregado', format: (_v: unknown, o: OrderWithItems) => fechaHora(seguimientoDe(o)?.entregado_at) },
            { key: 'id' as const, label: 'Chofer / paquetería', format: (_v: unknown, o: OrderWithItems) => seguimientoDe(o)?.chofer ?? seguimientoDe(o)?.paqueteria ?? '' },
            { key: 'id' as const, label: 'Recibió', format: (_v: unknown, o: OrderWithItems) => seguimientoDe(o)?.recibio ?? '' },
          ] : []),
        ]} />
        <ExportButton
          name="ventas-partidas"
          label="Por partida"
          rows={rows.flatMap((o) => o.items.filter((it) => it.unit_price != null).map((it) => {
            const p = productsById[it.product_id ?? '']
            return {
              folio: o.external_ref, fecha: o.created_at, cliente: clientName(o),
              canal: CANAL_TEXTO[channelOf(o)],
              sku: p?.sku ?? '', producto: p?.name ?? 'Producto',
              cantidad: it.qty, precio_unitario: it.unit_price ?? 0, importe: (it.unit_price ?? 0) * it.qty,
            }
          }))}
          columns={[
            { key: 'folio', label: 'Folio' },
            { key: 'fecha', label: 'Fecha', format: (v) => (v ? fmtDate(v as string) : '') },
            { key: 'cliente', label: 'Cliente' },
            { key: 'canal', label: 'Canal' },
            { key: 'sku', label: 'SKU' },
            { key: 'producto', label: 'Producto' },
            { key: 'cantidad', label: 'Cantidad' },
            { key: 'precio_unitario', label: 'Precio unitario', format: (v) => money(v as number) },
            { key: 'importe', label: 'Importe', format: (v) => money(v as number) },
          ]}
        />
      </div>

      {dineroFil && (
        <div className="sysnote" role="status" data-testid="vd-filtro-dinero" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>{dineroFil === 'reembolso' ? <>Solo los pedidos con <b>reembolso por resolver</b> ({rows.length}). Ábrelo para registrar que ya se le devolvió el dinero.</> : <>Solo los pedidos con <b>pago de más</b> ({rows.length}).</>}</span>
          <button type="button" className="rc-link" onClick={() => setDineroFil(null)}>Ver todas las ventas</button>
        </div>
      )}
      {/* Tabla */}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '8px 14px 0' }}>
          <table className={'tbl-cards' + (alLado ? ' vd-angosta' : '')}>
            <thead>
              {/* MENOS COLUMNAS (27 nov 2026, «sistema sencillo por rol»): de 11 a 7. Canal y entrega van como segunda línea
                  del cliente; productos y estado del pedido se ven al abrir la venta. El Excel conserva todas las columnas. */}
              <tr><th>Folio</th><th className="vd-sec">Fecha</th><th>Cliente</th><th className="vd-sec">Vendedor</th><th>Monto</th><th className="vd-sec">Cobro</th>{conSeguimiento && <th>Dónde va</th>}</tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const p = payInfo(o, byOrder[o.id]); const sv = statusView(o.status, { recoge: esRecoge(o), liberado: seSurteSinPago(o) }); const canal = channelOf(o)
                return (
                  <tr key={o.id} className={'clickrow' + (alLado && o.id === selected ? ' vd-elegida' : '')} aria-selected={alLado ? o.id === selected : undefined} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }} onClick={() => setSelected(o.id)}>
                    <td data-label="Folio" className="mono">{o.external_ref}</td>
                    <td data-label="Fecha" className="vd-sec" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.created_at)}</td>
                    <td data-label="Cliente"><div className="vd-cliente"><b>{capitalizarNombre(clientName(o)) || clientName(o)}</b><small>{CANAL_TEXTO[canal]} · <span data-testid="venta-entrega">{entregaDeVenta(o).corto}</span></small></div></td>
                    <td data-label="Vendedor" className="vd-sec">{vendedorDeVenta(o).nombre}{(() => {
                      // «DE ANTONIO · VENDIÓ CLAUDIA» (28 nov 2026): si quien capturó no es el vendedor, se dice.
                      const pid = (o.shipping_meta as { placed_by_id?: string } | null)?.placed_by_id
                      const capt = pid ? vendedores.find((v) => v.id === pid) : undefined
                      return capt && capt.email !== vendedorDeVenta(o).clave ? <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)' }} data-testid="vd-capturo">vendió {capt.name}</span> : null
                    })()}</td>
                    <td data-label="Monto" data-rol="valor" className="mono">{money(o.total)}</td>
                    <td data-label="Cobro" className="vd-sec"><span className={'pill ' + p.pill}>{p.label}</span>{avisoRef(o.id) && <span className="pill p-warn" style={{ marginLeft: 4 }} title={`Referencia repetida: ${avisoRef(o.id)}`} data-testid="venta-ref-repetida">Ref. repetida</span>}</td>
                    {conSeguimiento
                      ? (() => { const et = etapaSeguimiento(o); return <td data-label="Dónde va" data-rol="estado" data-testid="venta-seguimiento"><span className={'pill ' + et.pill}>{et.texto}</span></td> })()
                      : <td data-label="Pedido" data-rol="estado"><span className={'pill ' + sv.pill}>{sv.label}</span></td>}
                  </tr>
                )
              })}
              {rows.length === 0 && <tr><td colSpan={7} style={{ color: 'var(--ink-3)' }} data-testid="vd-vacio">{periodo === 'hoy' ? 'Todavía no hay ventas hoy con esos filtros. Mira ayer o esta semana con los botones de arriba.' : 'Sin ventas con esos filtros.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && (
        <SaleDetail key={selectedOrder.id} acoplado={alLado} avisoRepetida={avisoRef(selectedOrder.id)} order={selectedOrder} productsById={productsById} clientName={capitalizarNombre(clientName(selectedOrder)) || clientName(selectedOrder)} channel={channelOf(selectedOrder)} dinero={byOrder[selectedOrder.id] ?? null} onClose={() => setSelected(null)} onCancel={() => setCancelling(selectedOrder)} soloLectura={soloLectura} />
      )}
      {cancelling && (
        <CancelOrderModal orderId={cancelling.id} folio={cancelling.external_ref ?? cancelling.id} requireReason actor="Administración"
          onClose={() => { setCancelling(null); setSelected(null) }} />
      )}
    </div>
  )
}

/** ENTREGA EN VENTAS · cómo y a dónde se entrega: tipo, paquetería u horario, promesa, flete, domicilio y envíos extra. */
function EntregaDeLaVenta({ order }: { order: OrderWithItems }) {
  const ev = entregaDeVenta(order, hoyNegocio())
  const e = (order.shipping_meta as { entrega?: { flete?: number } } | null)?.entrega ?? null
  const dir = ev.tipo === 'local' || ev.tipo === 'foraneo' ? orderAddress(order.shipping_meta) : null
  const extras = extrasDe(order)
  return (
    <div className="sysnote" style={{ marginBottom: 14, display: 'grid', gap: 4 }} data-testid="venta-detalle-entrega">
      <div><b>{ev.corto}</b>{ev.promesa ? ` · ${ev.promesa}` : ''}{e && typeof e.flete === 'number' ? ` · envío ${e.flete > 0 ? money(e.flete) : 'gratis'}` : ''}</div>
      {dir && <div style={{ color: 'var(--ink-2)' }}>{formatAddress(dir)}</div>}
      {extras.map((x) => (
        <div key={x.paquete} style={{ color: 'var(--ink-2)' }}>Envío extra {x.paquete}{nombrePaqueteriaExtra(x.paqueteria) ? ` (${nombrePaqueteriaExtra(x.paqueteria)})` : ''}: {formatAddress(x.address)}{x.flete > 0 ? ` · ${money(x.flete)}` : ''}</div>
      ))}
    </div>
  )
}

/** SEGUIMIENTO · cuándo se empacó, salió del almacén y se entregó; quién despachó, el chofer y quién recibió. */
function SeguimientoDeLaVenta({ order }: { order: OrderWithItems }) {
  const s = seguimientoDe(order) ?? {}
  const pasos: Array<[string, string | null | undefined, string?]> = [
    ['Empacado', s.empacado_at],
    ['Salió del almacén', s.salio_at, [s.despacho_por ? `despachó ${s.despacho_por}` : '', s.chofer ? `chofer ${s.chofer}` : '', s.paqueteria ? s.paqueteria.toUpperCase() : '', s.guia ? (extrasDe(order).length ? 'cada paquete con su guía (arriba)' : `guía ${s.guia}`) : ''].filter(Boolean).join(' · ')],
    ['El chofer recibió la carga', s.carga_recibida_at],
    ['Entregado', s.entregado_at, [s.recibio ? `recibió ${s.recibio}` : '', s.con_foto ? 'con foto de evidencia' : '', s.sin_ubicacion ? `sin ubicación: «${s.sin_ubicacion}»` : ''].filter(Boolean).join(' · ')],
  ]
  return (
    <div className="sysnote" style={{ marginBottom: 14, display: 'grid', gap: 4 }} data-testid="venta-detalle-seguimiento">
      <div><b>Seguimiento</b></div>
      {pasos.filter(([, at]) => !!at || false).map(([k, at, extra]) => (
        <div key={k}>✓ {k}: {fechaHora(at)}{extra ? <span style={{ color: 'var(--ink-2)' }}> · {extra}</span> : null}</div>
      ))}
      {!s.empacado_at && !s.salio_at && !s.entregado_at && <div style={{ color: 'var(--ink-2)' }}>Aún en almacén: no se ha empacado.</div>}
      {textoIncidente(s.incidente) && <div style={{ color: typeof s.incidente === 'object' && s.incidente?.resolved ? 'var(--ink-2)' : 'var(--dang, #b42318)' }} data-testid="venta-incidente">Incidente: {textoIncidente(s.incidente)}</div>}
    </div>
  )
}

function SaleDetail({ order, productsById, clientName, channel, dinero = null, onClose, onCancel, soloLectura = false, avisoRepetida = null, acoplado = false }: {
  /** En computadora la venta va junto a la lista (sin velo); se cierra con la X o con Esc. */
  acoplado?: boolean
  soloLectura?: boolean
  avisoRepetida?: string | null
  order: OrderWithItems
  productsById: Record<string, ProductSafe | undefined>
  clientName: string
  channel: CanalVenta
  dinero?: OrderMoney | null
  onClose: () => void
  onCancel: () => void
}) {
  const p = payInfo(order, dinero); const sv = statusView(order.status, { recoge: esRecoge(order), liberado: seSurteSinPago(order) })
  const { user, role } = useRole()
  const { data: refunds, refundedByOrder } = useRefunds()
  const { data: entries } = usePaymentEntries()
  const misDevs = refunds.filter((r) => r.order_id === order.id)
  const yaDevuelto = refundedByOrder(refunds)[order.id] ?? 0
  const restante = (order.total ?? 0) - yaDevuelto
  // TOPE real de un reembolso: no se puede devolver dinero que nunca entró. El servidor
  // reimpone ambos topes (restante del pedido y cobrado neto).
  const topeReembolso = Math.min(restante, dinero ? dinero.cobrado_neto : restante)
  // Un pedido CANCELADO que ya se cobró también se reembolsa (Revisión económica manda aquí); solo dinero: el
  // producto regresa por el reingreso de la cancelación.
  // 15 dic 2026 (David): Ventas también abre esta ventana desde «Mis ventas» (toda la trazabilidad de sus clientes).
  // Lo que decide Dirección no cambia: el vendedor no autoriza devoluciones y la cancelación la SOLICITA.
  const esVendedor = role === 'pos'
  // 15 dic 2026 (David, 2ª): el vendedor también hace las devoluciones de dinero de SUS pedidos con su motivo; Dirección
  // las ve y las acepta en Revisión económica (el servidor lo anota).
  const puedeDevolver = !soloLectura && order.status !== 'draft' && topeReembolso > 0.0001
  const lib = dinero ? etiquetaLiberacion(dinero) : null
  const [showForm, setShowForm] = useState(false)
  useEffect(() => {
    if (!acoplado) return
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.overlay:not(.overlay--acoplado)')) onClose() }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [acoplado, onClose])
  const placedBy = (order.shipping_meta as { placed_by?: string } | null)?.placed_by
  const envio = Number((order as { shipping_cost?: number | null }).shipping_cost ?? 0)
  const cancelado = order.status === 'cancelled'
  const vencido = !!dinero && creditoVencido(dinero)
  // VENTANA DEL PEDIDO V2 (10 dic 2026, David): una sola tarjeta por secciones (Productos · Entrega · Cobro · Notas y
  // avisos); los botones del pedido arriba en una sola fila y los que deshacen o corrigen abajo en «Otras acciones».
  // El color solo aparece cuando algo pide atención.
  return (
    <div className={'overlay' + (acoplado ? ' overlay--acoplado' : '')} onClick={acoplado ? undefined : onClose} data-testid="venta-detalle">
      <div className="modal vd2" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div style={{ minWidth: 0 }}>
            <h3>{order.external_ref} <span className="vd2-cliente">· {clientName}</span></h3>
            <div className="ms">{CANAL_TEXTO[channel]}{placedBy && channel !== 'portal' && channel !== 'mostrador' ? ` · ${placedBy}` : ''} · {fmtDateHora(order.created_at)}</div>
            <div className="vd2-pills">
              <span className={'pill ' + p.pill}>{p.label}</span>
              <span className={'pill ' + sv.pill}>{sv.label}</span>
              {order.invoice_requested && <span className="pill p-blue"><FileText size={12} /> Pidió factura</span>}
            </div>
          </div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          {!soloLectura && <AvisoDetenido order={order} />}
          {!soloLectura
            ? <div className="vd2-acciones" data-testid="vd2-acciones"><BotonPonerleCliente order={order} /><BotonModificarPedido order={order} /><BotonPonerDeCortesia order={order} role={role} /><BotonCambiarEntrega order={order} /><BotonCambiarRecibe order={order} /><BotonCambiarAEnvio order={order} /><BotonRegistrarDevolucion order={order} role={role} /><BotonFacturar order={order} /><BotonNotaVenta order={order} /></div>
            : <div className="vd2-acciones"><BotonNotaVenta order={order} /></div>}

          <div className="vd2-resumen" data-testid="vd2-resumen">
            <div><span>Total</span><b className="mono">{money(order.total)}</b></div>
            {dinero && !cancelado && <div><span>Cobrado</span><b className="mono">{money(dinero.cobrado_neto)}</b></div>}
            {dinero && !cancelado && <div className={dinero.saldo > 0.0001 ? (vencido ? 'vd2-mal' : 'vd2-debe') : 'vd2-bien'}><span>{dinero.saldo > 0.0001 ? 'Debe' : 'Saldo'}</span><b className="mono">{dinero.saldo > 0.0001 ? money(dinero.saldo) : 'Pagado'}</b>
              {dinero.saldo > 0.0001 && dinero.due_date && <small>{vencido ? 'venció' : 'vence'} {fmtDate(dinero.due_date)}</small>}</div>}
            {dinero && cancelado && <div><span>Cobrado neto</span><b className="mono">{money(dinero.cobrado_neto)}</b></div>}
          </div>

          {avisoRepetida && <div className="sysnote vd2-alerta" data-testid="venta-detalle-ref-repetida"><b>Referencia repetida:</b> {avisoRepetida}. Revisa que no sea el mismo pago registrado dos veces.</div>}

          <section className="vd2-sec">
            <h4>Productos</h4>
            <table className="tbl-cards">
              <thead><tr><th>Producto</th><th>Cant.</th><th>Precio</th><th>Importe</th></tr></thead>
              <tbody>
                {order.items.map((it) => (
                  <tr key={it.id}>
                    <td data-label="Producto">{productsById[it.product_id ?? '']?.name ?? 'Producto'}</td>
                    {/* CAJAS-MEDIOS: cantidad y precio por caja para la media caja; el importe no cambia */}
                    <td data-label="Cant." className="mono">{cantidadVista(productsById[it.product_id ?? ''], it.qty)}</td>
                    <td data-label="Precio" className="mono">{money(precioVista(productsById[it.product_id ?? ''], it.unit_price ?? 0))}{esMediaCaja(productsById[it.product_id ?? '']) ? ' por caja' : ''}</td>
                    <td data-label="Importe" className="mono">{money((it.unit_price ?? 0) * it.qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {envio > 0 && <div className="cototal" style={{ marginTop: 10, fontSize: 13 }} data-testid="detalle-envio"><span>Envío</span><b>{money(envio)}</b></div>}
            <div className="cototal" style={{ marginTop: 10 }}><span>Total</span><b>{money(order.total)}</b></div>
            {yaDevuelto > 0 && (
              <>
                <div className="cototal" style={{ color: 'var(--danger)' }}><span>Devoluciones</span><b>− {money(yaDevuelto)}</b></div>
                <div className="cototal" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}><span>Neto cobrado</span><b>{money(restante)}</b></div>
              </>
            )}
            {/* CAMBIO DE PRODUCTO (10 dic 2026): la historia completa del cambio */}
            <TrazaCambios orderId={order.id} />
          </section>

          <section className="vd2-sec">
            <h4>Entrega</h4>
            <EntregaDeLaVenta order={order} />
            <PaquetesDelPedido o={order} />
            {seguimientoDe(order) ? <SeguimientoDeLaVenta order={order} /> : null}
            {/* DESHACER ENTREGA (5 dic 2026): si se marcó entregado por error, Almacén o Dirección lo regresan a «Pedidos listos». */}
            {!soloLectura && deshacible(order, role) && (
              <div className="sysnote" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="vd-deshacer-entrega">
                <span>¿Se marcó como entregado por error?</span>
                <span style={{ marginLeft: 'auto' }}><BotonDeshacerEntrega orderId={order.id} folio={order.external_ref ?? 'Pedido'} /></span>
              </div>
            )}
            {!soloLectura && order.status === 'packed' && <GuiaManualVoid orderId={order.id} />}
          </section>

          <section className="vd2-sec">
            <h4>Cobro</h4>
            {dinero && (cancelado || !dinero.credito_autorizado || dinero.reembolso_pendiente > 0.0001) && (
              <div className={'sysnote' + (!cancelado && lib?.tono === 'bad' ? ' vd2-alerta' : '')}>
                <span style={{ flex: 1 }}>
                  {cancelado
                    // Cancelado: ya no se cobra; lo único que importa es si queda dinero del cliente por devolver.
                    ? <>Pedido cancelado · cobrado neto <b>{money(dinero.cobrado_neto)}</b>{dinero.cobrado_neto > 0.0001 && dinero.reembolso_pendiente <= 0.0001 ? ' · falta autorizar su reembolso' : dinero.cobrado_neto <= 0.0001 ? ' · nada por cobrar ni por devolver' : ''}</>
                    : <>{lib ? lib.texto : ''}{lib && !dinero.credito_autorizado && lib.detalle ? ` · ${lib.detalle}` : ''}</>}
                  {dinero.reembolso_pendiente > 0.0001 && <> · <b style={{ color: 'var(--warn)' }}>reembolso autorizado sin pagar: {money(dinero.reembolso_pendiente)}</b></>}
                </span>
              </div>
            )}
            {dinero && !cancelado && !soloLectura && dinero.saldo > 0.0001 && <PagoPorAplicar orderId={order.id} folio={order.external_ref ?? 'este pedido'} saldo={dinero.saldo} onCambio={() => { void reloadMoney(); void reloadOrders() }} />}   {/* 15 dic 2026: recaptura sin registrar el pago otra vez */}
            {dinero && role === 'admin' && !cancelado && dinero.saldo > 0.0001 && <CreditoAcciones order={order} dinero={dinero} />}
            <PagosDelPedido orderId={order.id} recargar={Number(dinero?.cobrado_neto ?? 0)} puedeCorregir={role === 'admin' || role === 'pos'} />
            {misDevs.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Devoluciones y correcciones</div>
                {misDevs.map((r) => {
                  const pagado = reembolsoPagado(entries as PaymentEntry[], r.id)
                  return (
                  <div key={r.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
                    <span className={'pill ' + (r.tipo === 'devolucion' ? 'p-neu' : 'p-warn')}>{({ devolucion: 'Devolución', correccion: 'Corrección', cortesia: 'Cortesía' } as Record<string, string>)[r.tipo] ?? 'Devolución'}</span>
                    <span className="mono" style={{ color: 'var(--danger)' }}>− {money(r.monto)}</span>
                    <span className={'pill ' + (pagado ? 'p-ok' : 'p-warn')}>{pagado ? 'dinero entregado' : 'autorizado · sin pagar'}</span>
                    <span style={{ color: 'var(--ink-2)', flex: 1 }}>{r.motivo}</span>
                    <span style={{ color: 'var(--ink-3)', fontSize: 11.5, whiteSpace: 'nowrap' }}>{fmtDate(r.created_at)} · {r.usuario}</span>
                    {!pagado && (role === 'admin' || esVendedor) && <PagarReembolso refundId={r.id} monto={r.monto} usuario={user?.name ?? 'Administración'} />}
                    {!pagado && (role === 'admin' || esVendedor) && <AnularReembolso refundId={r.id} monto={r.monto} />}
                  </div>
                )})}
              </div>
            )}
            {puedeDevolver && showForm && (
              <DevolverForm order={order} restante={topeReembolso} usuario={user?.name ?? 'Administración'} productsById={productsById} onClose={() => setShowForm(false)} />
            )}
          </section>

          {/* ESPERANDO MERCANCÍA (28 dic 2026, David) · la decisión de mandar lo que hay o esperar, mientras el pedido vive. */}
          {!soloLectura && <ComoMandar order={order} />}

          <section className="vd2-sec">
            <h4>Notas y avisos al cliente</h4>
            <NotasDelPedido orderId={order.id} />
            <AvisosDelPedido orderId={order.id} />
          </section>

          {!soloLectura && (
            <section className="vd2-sec vd2-otras" data-testid="vd2-otras">
              <h4>Otras acciones</h4>
              <div className="vd2-acciones">
                <BotonCambioProducto order={order} nombreProducto={Object.fromEntries(Object.entries(productsById).map(([k, v]) => [k, v?.name ?? 'Producto']))} />
                {puedeDevolver && !showForm && <button className="btn ghost sm" type="button" onClick={() => setShowForm(true)}><Undo2 size={14} /> {cancelado ? 'Reembolsar al cliente' : 'Devolver / Corregir'}</button>}
                {isCancelable(order.status) && (esVendedor
                  ? <SolicitarCancelacion orderId={order.id} folio={order.external_ref ?? 'este pedido'} className="btn ghost sm vd2-peligro" />
                  : <button className="btn ghost sm vd2-peligro" type="button" onClick={onCancel}>Cancelar pedido</button>)}
                {/* REVIVIR (28 dic 2026, David): deshacer una cancelación sin tener que levantar el pedido otra vez. */}
                <RevivirPedido orderId={order.id} folio={order.external_ref ?? 'este pedido'} status={order.status} />
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

// Formulario de Devolver/Corregir. W2 · AUTORIZA el reembolso: queda el compromiso, el
// dinero NO sale todavía (eso es "Pagar reembolso"). El monto tiene TOPE (lo que resta
// del pedido y lo realmente cobrado) y el motivo es obligatorio; el servidor reimpone ambos.
const PRESETS_CORR = ['Cobro duplicado', 'No pagó (era cortesía)', 'Error de captura']
const PRESETS_DEV = ['Producto devuelto', 'Cliente canceló', 'Producto dañado']
function DevolverForm({ order, restante, usuario, productsById, onClose }: {
  order: OrderWithItems
  restante: number
  usuario: string
  productsById: Record<string, ProductSafe | undefined>
  onClose: () => void
}) {
  const { data: refunds, autorizarReembolso, returnedByItem } = useRefunds()
  const { opId, renew } = useOpId()
  const cancelado = order.status === 'cancelled'
  const [tipo, setTipo] = useState<'devolucion' | 'correccion' | 'cortesia'>(cancelado ? 'correccion' : 'devolucion')
  const [qtys, setQtys] = useState<Record<string, number>>({})   // piezas a regresar por renglón
  const [montoCorr, setMontoCorr] = useState(String(restante))    // monto libre para corrección
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const sellable = order.items.filter((it) => it.unit_price != null)
  const returned = returnedByItem(refunds, order.id)
  const returnable = (it: (typeof sellable)[number]) => Math.max(0, it.qty - (returned[it.id] ?? 0))
  const setQ = (id: string, v: number, max: number) => setQtys((q) => ({ ...q, [id]: Math.max(0, Math.min(max, v)) }))

  // Devolución: el monto se DERIVA de los renglones que regresan (no se teclea).
  const montoDev = sellable.reduce((s, it) => s + (qtys[it.id] ?? 0) * (it.unit_price ?? 0), 0)
  const montoN = tipo === 'devolucion' ? montoDev : Math.max(0, Number(montoCorr) || 0)
  const valid = montoN > 0 && montoN <= restante + 0.0001 && motivo.trim().length >= 3

  const submit = async () => {
    if (!valid || busy) return
    setBusy(true); setErr('')
    const items = tipo === 'devolucion'
      ? sellable.filter((it) => (qtys[it.id] ?? 0) > 0).map((it) => ({ item_id: it.id, lot_id: it.lot_id ?? null, qty: qtys[it.id] }))
      : undefined
    const r = await autorizarReembolso(opId, { orderId: order.id, tipo, monto: montoN, motivo, usuario, items })
    setBusy(false)
    if (!r.ok) { setErr(r.ambiguous ? AMBIGUO_MSG : (r.error ?? 'No se pudo autorizar el reembolso.')); return }
    renew()
    onClose()
  }

  const fld: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none' }
  return (
    <div style={{ marginTop: 14, padding: 14, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--hueso, #f8f9f6)' }}>
      <div className="seg" style={{ marginBottom: 12 }}>
        {!cancelado && <button type="button" className={tipo === 'devolucion' ? 'active' : undefined} onClick={() => setTipo('devolucion')}>Devolución</button>}
        <button type="button" className={tipo === 'correccion' ? 'active' : undefined} onClick={() => setTipo('correccion')}>{cancelado ? 'Reembolso por cancelación' : 'Corrección'}</button>
        {!cancelado && <button type="button" className={tipo === 'cortesia' ? 'active' : undefined} onClick={() => setTipo('cortesia')}>Cortesía</button>}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginBottom: 10 }}>
        {cancelado ? 'El pedido se canceló después de cobrarse: devuelve el dinero al cliente. Esto AUTORIZA el reembolso; el dinero sale cuando se registre su pago. El producto regresa por el reingreso de la cancelación.'
          : tipo === 'devolucion' ? 'Reembolso por producto devuelto: elige renglones y piezas para calcular el monto. Esto AUTORIZA el reembolso; el dinero sale cuando se registre su pago. La entrada física del producto la registra Almacén en «Devoluciones y reingresos» y Dirección decide su destino.'
          : tipo === 'correccion' ? 'El cobro estuvo mal (no entró producto). Solo corrige el dinero; no toca inventario.'
          : 'Se cobró pero no debía (cortesía). Regresa el dinero; el producto se queda con el cliente, no toca inventario.'}
      </div>

      {tipo === 'devolucion' ? (
        <div style={{ marginBottom: 12 }}>
          {sellable.map((it) => {
            const max = returnable(it); const q = qtys[it.id] ?? 0
            const yaDev = it.qty - max
            const p = productsById[it.product_id ?? '']   // CAJAS-MEDIOS: se muestra en cajas; el −/+ mueve media caja (interno)
            return (
              <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13 }}>{productsById[it.product_id ?? '']?.name ?? 'Producto'}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{money(precioVista(p, it.unit_price ?? 0))}{esMediaCaja(p) ? ' por caja' : ''} · comprado {cantidadVista(p, it.qty)}{yaDev > 0 ? ` · ya devuelto ${cantidadVista(p, yaDev)}` : ''}</div>
                </div>
                {max === 0 ? <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Devuelto</span> : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button type="button" className="btn ghost sm" disabled={q <= 0} onClick={() => setQ(it.id, q - 1, max)}>−</button>
                    <span className="mono" style={{ minWidth: 24, textAlign: 'center' }}>{numeroVista(p, q)}<span style={{ color: 'var(--ink-3)' }}>/{numeroVista(p, max)}</span></span>
                    <button type="button" className="btn ghost sm" disabled={q >= max} onClick={() => setQ(it.id, q + 1, max)}>+</button>
                  </div>
                )}
              </div>
            )
          })}
          <div className="cototal" style={{ marginTop: 10 }}><span>A devolver</span><b>{money(montoDev)}</b></div>
        </div>
      ) : (
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)' }}>Monto (máx {money(restante)})</label>
          <input type="number" min={0} max={restante} style={{ ...fld, marginTop: 5, maxWidth: 200 }} value={montoCorr} onChange={(e) => setMontoCorr(e.target.value)} />
        </div>
      )}

      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)' }}>Motivo</label>
      <input style={{ ...fld, marginTop: 5, marginBottom: 8 }} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="¿Por qué?" />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {(cancelado ? ['Cliente canceló', 'Pedido duplicado', 'Sin existencia'] : tipo === 'devolucion' ? PRESETS_DEV : PRESETS_CORR).map((pz) => (
          <button key={pz} type="button" className="chip-btn" style={{ fontSize: 11.5, padding: '4px 10px', border: '1px solid var(--line)', borderRadius: 999, backgroundColor: 'var(--cp-surface)', cursor: 'pointer' }} onClick={() => setMotivo(pz)}>{pz}</button>
        ))}
      </div>
      {err && <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginBottom: 10 }}><span>{err}</span></div>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button className="btn ghost sm" type="button" onClick={onClose}>Cancelar</button>
        <button className="btn sm" type="button" disabled={!valid || busy} style={!valid || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={submit}>
          {busy ? 'Autorizando…' : `Autorizar ${cancelado ? 'reembolso' : ({ devolucion: 'devolución', correccion: 'corrección', cortesia: 'cortesía' } as const)[tipo]}`}
        </button>
      </div>
    </div>
  )
}

// CRÉDITO (contra pedido) — solo Dirección. Autorizarlo LIBERA el surtido sin decir que
// el pedido está pagado: el saldo sigue ahí y la etiqueta lo dice.
function CreditoAcciones({ order, dinero }: { order: OrderWithItems; dinero: OrderMoney }) {
  const [abierto, setAbierto] = useState(false)
  const [vence, setVence] = useState('')
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const { opId, renew } = useOpId()

  const autorizar = async () => {
    if (busy) return
    if (!vence) { setErr('Indica la fecha límite de pago.'); return }
    if (motivo.trim().length < 3) { setErr('Escribe el motivo del crédito.'); return }
    setBusy(true); setErr('')
    const r = await autorizarCreditoDePedido(opId, { orderId: order.id, dueDate: vence, motivo: motivo.trim() })
    setBusy(false)
    if (!r.ok) { setErr(r.ambiguous ? AMBIGUO_MSG : (r.error ?? 'No se pudo autorizar el crédito.')); return }
    renew(); setAbierto(false); setVence(''); setMotivo('')
  }

  const revocar = async () => {
    const m = (await pedirTexto('Motivo para revocar el crédito (el pedido dejará de estar liberado si no hay cobro suficiente).'))
    if (m == null) return
    if (!m.trim()) { void avisar('La revocación necesita un motivo.'); return }
    const r = await revocarCreditoDePedido(newOpId(), { orderId: order.id, motivo: m })
    if (!r.ok) void avisar(r.ambiguous ? AMBIGUO_MSG : (r.error ?? 'No se pudo revocar el crédito.'))
  }

  const fld: React.CSSProperties = { padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)' }

  // Crédito que después se cobró completo: quedó saldado. Ya no se debe nada ni hay qué revocar.
  if (dinero.credito_autorizado && !creditoAbierto(dinero)) {
    return (
      <div className="sysnote" style={{ marginBottom: 14 }} data-testid="credito-saldado">
        <span style={{ flex: 1 }}><b>Crédito saldado.</b> Se autorizó a crédito y ya se cobró completo.</span>
      </div>
    )
  }

  if (dinero.credito_autorizado) {
    return (
      <div className={'sysnote' + (creditoVencido(dinero) ? ' vd2-alerta' : '')} style={{ marginBottom: 14, alignItems: 'center' }} data-testid="credito-autorizado">
        <span style={{ flex: 1 }}>
          <b>Crédito autorizado{creditoVencido(dinero) ? ' y vencido' : ''}.</b> Se puede surtir aunque deba {money(dinero.saldo)}{dinero.due_date ? ` · ${creditoVencido(dinero) ? 'venció' : 'vence'} el ${fmtDate(dinero.due_date)}` : ''}.
        </span>
        <button className="btn ghost sm" type="button" onClick={() => void revocar()}>Revocar crédito</button>
      </div>
    )
  }

  return abierto ? (
    <div style={{ marginBottom: 14, padding: 12, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--hueso, #f8f9f6)' }}>
      <div style={{ fontSize: 12.5, marginBottom: 8 }}>
        Autorizar crédito libera el surtido de este pedido <b>sin marcarlo pagado</b>. Queda registrado quién lo autorizó, por qué y para cuándo.
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="date" style={fld} value={vence} onChange={(e) => setVence(e.target.value)} />
        <input style={{ ...fld, flex: 1, minWidth: 180 }} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo del crédito" />
        <button className="btn sm" type="button" disabled={busy} onClick={() => void autorizar()}>{busy ? 'Autorizando…' : 'Autorizar crédito'}</button>
        <button className="btn ghost sm" type="button" onClick={() => { setAbierto(false); setErr('') }}>Cancelar</button>
      </div>
      {err && <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 8 }}>{err}</div>}
    </div>
  ) : (
    <div style={{ marginBottom: 14 }}>
      <button className="btn ghost sm" type="button" onClick={() => setAbierto(true)}>Autorizar crédito (contra pedido)</button>
    </div>
  )
}

// PAGAR un reembolso autorizado: aquí SÍ sale el dinero (asiento 'out' en el libro).
function PagarReembolso({ refundId, monto, usuario }: { refundId: string; monto: number; usuario: string }) {
  const { pagarReembolso } = useRefunds()
  const { opId, renew } = useOpId()
  const [abierto, setAbierto] = useState(false)
  const [metodo, setMetodo] = useState<PaymentMethod>('transferencia')
  const [referencia, setReferencia] = useState('')
  const [motivoVia, setMotivoVia] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const pagar = async () => {
    if (busy) return
    setBusy(true); setErr('')
    const r = await pagarReembolso(opId, {
      refundId, method: metodo, reference: referencia.trim() || null,
      motivoVia: motivoVia.trim() || null, usuario,
    })
    setBusy(false)
    if (!r.ok) { setErr(r.ambiguous ? AMBIGUO_MSG : (r.error ?? 'No se pudo registrar el pago del reembolso.')); return }
    renew(); setAbierto(false)
  }

  const fld: React.CSSProperties = { padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, outline: 'none', backgroundColor: 'var(--cp-surface)' }

  if (!abierto) return <button className="btn ghost sm" type="button" onClick={() => setAbierto(true)}>Pagar {money(monto)}</button>
  return (
    <div style={{ width: '100%', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
      <select style={fld} value={metodo} onChange={(e) => setMetodo(e.target.value as PaymentMethod)}>
        {METODOS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
      </select>
      <input style={{ ...fld, flex: 1, minWidth: 120 }} value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Referencia (opcional)" />
      <input style={{ ...fld, flex: 1, minWidth: 140 }} value={motivoVia} onChange={(e) => setMotivoVia(e.target.value)} placeholder="Si la vía es distinta a la del cobro: por qué" />
      <button className="btn sm" type="button" disabled={busy} onClick={() => void pagar()}>{busy ? 'Registrando…' : 'Registrar salida'}</button>
      <button className="btn ghost sm" type="button" onClick={() => { setAbierto(false); setErr('') }}>Cancelar</button>
      {err && <div style={{ fontSize: 12, color: 'var(--danger)', width: '100%' }}>{err}</div>}
    </div>
  )
}

// ANULAR UN REEMBOLSO AUTORIZADO POR ERROR (10 dic 2026, caso Rocío: se autorizó $19,300 y en realidad fue un CAMBIO de
// producto). Solo Dirección y solo si el dinero NO ha salido; queda registrado en la historia del pedido.
function AnularReembolso({ refundId, monto }: { refundId: string; monto: number }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const anular = async () => {
    if (busy || motivo.trim().length < 3) return
    setBusy(true); setErr('')
    const r = await anularReembolso(refundId, motivo)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setAbierto(false)
  }
  if (!abierto) return <button className="btn ghost sm" type="button" onClick={() => setAbierto(true)} data-testid="reembolso-anular">Anular</button>
  return (
    <div style={{ width: '100%', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
      <input style={{ padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, flex: 1, minWidth: 200 }}
        value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={`¿Por qué se anula el reembolso de ${money(monto)}?`} data-testid="reembolso-anular-motivo" />
      <button className="btn sm" type="button" disabled={busy || motivo.trim().length < 3} onClick={() => void anular()} data-testid="reembolso-anular-ok">{busy ? 'Anulando…' : 'Anular reembolso'}</button>
      <button className="btn ghost sm" type="button" onClick={() => { setAbierto(false); setErr('') }}>Cancelar</button>
      {err && <div style={{ fontSize: 12, color: 'var(--danger)', width: '100%' }}>{err}</div>}
    </div>
  )
}

/** VENTANA DE LA VENTA para otras pantallas (15 dic 2026, «Mis ventas» de Ventas): la misma que abre Dirección, con
 *  productos, entrega, seguimiento, cobro y pagos, reembolsos, notas y avisos del pedido. */
export function VentanaVenta({ order, onClose }: { order: OrderWithItems; onClose: () => void }) {
  const { data: products } = useProducts()
  const { data: doctors } = useDoctors()
  const { byOrder } = useOrderMoney()
  const productsById = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])) as Record<string, ProductSafe | undefined>, [products])
  const nombre = orderClientName(order, (id) => doctors.find((d) => d.id === id)?.full_name, order.doctor_id ? 'Doctor' : 'Mostrador (POS)')
  return <SaleDetail order={order} productsById={productsById} clientName={capitalizarNombre(nombre) || nombre} channel={channelOf(order)}
    dinero={byOrder[order.id] ?? null} onClose={onClose} onCancel={() => undefined} />
}
