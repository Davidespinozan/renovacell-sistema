// ALM-1 · "Hoy en Almacén": UNA pantalla para el día de Alberto (lo que el sistema viejo mostraba junto). Arriba lo
// que cuenta hoy (por preparar, por enviar, guías DHL de hoy, recolección DHL de hoy); abajo una sola lista "Esperan tu
// decisión" con cada pedido: productos a empacar, dirección, cómo se vendió (ENT) y el botón de lo que toca ahora
// (Preparar → Asignar envío), sin cambiar de pestaña. Las pestañas de detalle (Preparar pedidos, Por enviar, Guías,
// Despacho, Seguimiento) siguen para consultar; esta es la de trabajar.
import { PaquetesDelPedido, paquetesDelPedido } from '../../app/PaquetesDelPedido'
import { envioDePaquete, extrasDe, extrasSinGuia, pedidoDePaquete, type EnvioExtra } from '../../data/ops/enviosExtra'   // 14 dic · guía de cada paquete aquí mismo (Alberto)
import { esEnvioACentral } from '../../data/ops/autobusCentral'   // AUTOBÚS · ya en la central
import { EmpacarConLote, lineasRecibe } from '../../app/EmpacarConLote'
import { ContactoCliente } from '../../app/ContactoCliente'
import { ProgramarSalida } from '../../app/ProgramarSalida'
import React, { useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { Vacio } from '../../app/EmptyState'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useProducts } from '../../data/hooks/useProducts'
import { useShipments } from '../../data/hooks/useShipments'
import { isSurtible, cantidadQueSale, siFaltaDe } from '../../data/ops/seguimiento'
import { AvisoParcial } from '../../app/AvisoParcial'   // ENTREGAS PARCIALES
import { lugarCorto, orderAddress, formatAddress } from '../../data/ops/shippingAddress'
import { recoleccionDe } from '../../data/shipping/recoleccion'
import { GuiaAntesDeEmpacar, guiaAntesDeEmpacar } from '../packing/GuiaAntesDeEmpacar'
import { AsignarModal, EntregaPill, conGuiaSinSalida, entregaDe, metodoSugerido, ordenarPorSalida } from '../packing/Cola'
import { textoSiguientePaso } from '../../data/ops/entregarChofer'
import { AnularGuia, CORREGIR_GUIA_EMPACADO } from '../packing/Guias'
import { FiltroPaqueteria } from '../../app/FiltroPaqueteria'   // 8 dic · corregir guía equivocada antes de la salida
import { agruparPorDia, esperaSalida, fechaCorta, grupoDeSalida, grupoDelDia, horaDelRenglon, medioDePreparar, textoLlevarACentral } from '../../data/ops/entrega'
import { sumarDias } from '../../data/periodo'
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { envioVigente } from '../../data/ops/seguimiento'
import { markShipped } from '../../data/store/ordersStore'
import { driverName } from '../../data/mock/shipments'
import { FilaRecoger, paraRecoger } from '../logistics/ParaRecoger'
import { SurtirModal } from './Surtido'
import { CambiosQueRegresan } from './Devoluciones'   // 21 dic · Toño S755848: el producto del cambio que regresa, a la vista
import { EntregarLote } from './EntregarLote'
import { autobusDe, useAgendaEntregas } from '../logistics/AgendaEntregas'
import { useRole } from '../../auth/RoleContext'
import type { ProductSafe, Shipment } from '../../data/types'
import { cantidadVista, numeroVista } from '../../lib/cajas'
import { capitalizarNombre } from '../../lib/nombres'
import { Hoja } from '../../app/Hoja'
import { useAnchoMinimo } from '../../app/useAnchoMinimo'
import { useLots } from '../../data/hooks/useLots'
import { planSurtido, mapaEnCustodia, canFulfill } from '../../data/ops/surtir'
import { daysUntil } from './expiry'
import { Seccion } from '../home/primitives'
import { entregar } from '../../data/ops/entregar'
import { nombreSugerido } from '../../data/ops/rutaChofer'
import { fmtDate } from '../../lib/format'
import { ocultoEnAlmacen, useNotasAbiertas } from '../../data/ops/notasPedido'
import { MarcaNota, NotasDelPedido } from '../../app/NotasDelPedido'

const hoyLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const diaLocal = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : '')

type Accion = { tipo: 'preparar' } | { tipo: 'enviar' } | { tipo: 'despacho' } | { tipo: 'salida_guia' } | { tipo: 'pago' } | { tipo: 'extra' }
export function accionDe(o: OrderWithItems, liberado: boolean, envio: Shipment | undefined, extrasPendientes = false): Accion | null {
  // ENVÍOS EXTRA (14 dic 2026, Alberto): el paquete principal ya salió pero a otro paquete le falta su guía → sigue aquí.
  if (o.status === 'shipped' && extrasPendientes) return { tipo: 'extra' }
  if (o.status === 'packed') return envio && envio.status === 'por_despachar' ? { tipo: 'despacho' } : conGuiaSinSalida(o, envio) ? { tipo: 'salida_guia' } : { tipo: 'enviar' }
  if (isSurtible(o, { liberado })) return { tipo: 'preparar' }
  if (!liberado && ['pending_payment', 'draft', 'paid'].includes(o.status ?? '')) return null   // espera pago: no es decisión de Almacén
  return null
}

function Tarjeta({ titulo, valor, pie, icono, alerta, testid }: { titulo: string; valor: React.ReactNode; pie: React.ReactNode; icono: React.ComponentProps<typeof Icon>['name']; alerta?: boolean; testid: string }) {
  return (
    // Tamaños en pulido-operacion.css (.hoy-kpi-*): en teléfono la rejilla pasa a 2 columnas compactas.
    <div className="card hoy-kpi" style={{ border: alerta ? '1.5px solid var(--warn)' : undefined, minWidth: 0 }} data-testid={testid}>
      <div className="hoy-kpi-t">{titulo}<span style={{ marginLeft: 'auto', color: alerta ? 'var(--warn)' : 'var(--green-deep)' }}><Icon name={icono} /></span></div>
      <div className="hoy-kpi-v" style={{ color: alerta ? 'var(--warn)' : 'var(--ink)' }}>{valor}</div>
      <div className="hoy-kpi-p">{pie}</div>
    </div>
  )
}

/** `encabezado`: el Inicio pone las tarjetas de números dentro de su franja verde, en la misma línea que el saludo (15 dic, David). */
/** Mayúsculas parejas en el lugar: «CULIACÁN, SINALOA» → «Culiacán, Sinaloa»; «Cdmx» → «CDMX». */
function parejo(t: string): string {
  return t.split(/(\s*[,·]\s*)/).map((x) => (/^[,·\s]+$/.test(x) ? x : x === x.toUpperCase() && x.length > 4 ? capitalizarNombre(x) : x))
    .join('').replace(/\b(Cdmx|Etn)\b/g, (m) => m.toUpperCase())
}

/** Junta los días seguidos que tienen el mismo estado (abiertos / cerrados), sin cambiar el orden. */
function tramos<T extends { abierto: boolean }>(xs: T[]): Array<{ abierto: boolean; dias: T[] }> {
  const out: Array<{ abierto: boolean; dias: T[] }> = []
  for (const x of xs) { const u = out[out.length - 1]; if (u && u.abierto === x.abierto) u.dias.push(x); else out.push({ abierto: x.abierto, dias: [x] }) }
  return out
}

export function HoyAlmacen({ encabezado }: { encabezado?: (kpis: React.ReactNode) => React.ReactNode } = {}) {
  const { data: orders, loading: cargandoPedidos } = useAllOrders()
  const { byOrder, loading: cargandoDinero } = useOrderMoney()
  // 15 dic 2026 (David: «al recargar sale "Nada pendiente" y secciones viejas»): mientras llegan los pedidos y sus cobros
  // no se dibuja la fila (salía vacía y todas las entregas locales como «fuera de la fila»): se ve «Cargando…».
  const cargando = cargandoPedidos || cargandoDinero
  const { data: products } = useProducts()
  const { data: shipments, dispatchShipment } = useShipments()
  const [preparar, setPreparar] = useState<OrderWithItems | null>(null)
  const [enviar, setEnviar] = useState<OrderWithItems | null>(null)
  const [extraActivo, setExtraActivo] = useState<{ order: OrderWithItems; extra: EnvioExtra } | null>(null)
  // ENTREGAR VARIOS AL CHOFER: los locales ya preparados de una misma salida, de una vez.
  const [lote, setLote] = useState<{ pedidos: OrderWithItems[]; salida: string } | null>(null)
  const hoy = hoyLocal()
  const { setScreen, user, role } = useRole()
  const corte = useCorteEntrega()
  const notas = useNotasAbiertas()   // NOTAS DEL PEDIDO (7 dic 2026): «No darle salida» detiene el botón hasta que se resuelva
  // FILA DEL DÍA (27 nov 2026) · el Inicio muestra TODO lo que le toca a Almacén, agrupado por cuándo sale: también lo
  // que ya tiene chofer y espera salida (antes desaparecía de aquí) y lo que espera a que el cliente lo recoja.
  const [filtro, setFiltro] = useState<'todos' | 'atrasados' | 'preparar' | 'salir' | 'recoger' | 'camino'>('todos')
  const [paqFiltro, setPaqFiltro] = useState('todos')
  const [despachando, setDespachando] = useState<string | null>(null)
  const [errDespacho, setErrDespacho] = useState<Record<string, string>>({})
  const despachar = async (o: OrderWithItems, envio: Shipment) => {
    if (!envio.driver_id || despachando) return
    setDespachando(o.id); setErrDespacho((m) => ({ ...m, [o.id]: '' }))
    const d = await dispatchShipment(envio.id, user?.name ?? 'Almacén', o.external_ref ?? o.id)
    const e = d.ok ? await markShipped(o.id, { method: 'chofer', driver: driverName(envio.driver_id), driver_id: envio.driver_id }) : d
    setDespachando(null)
    if (!e.ok) setErrDespacho((m) => ({ ...m, [o.id]: d.ok ? `La carga salió, pero el pedido NO pasó a En camino. ${e.error}` : `NO se despachó. ${e.error}` }))
  }
  // GUÍA SIN SALIDA (7 dic 2026, Alberto): la guía ya está; la salida se da cuando la paquetería se lo lleva.
  const darSalidaGuia = async (o: OrderWithItems, envio: Shipment) => {
    if (despachando) return
    setDespachando(o.id); setErrDespacho((m) => ({ ...m, [o.id]: '' }))
    const e = await markShipped(o.id, { method: 'paqueteria', carrier: envio.carrier ?? null, tracking: envio.tracking_number ?? null })
    setDespachando(null)
    if (!e.ok) setErrDespacho((m) => ({ ...m, [o.id]: `NO se le dio salida. ${e.error}` }))
  }
  // ENT-H · entregas locales de hoy con su horario (agenda del servidor).
  const agenda = useAgendaEntregas(hoy, hoy)
  const diaHoy = agenda.data?.dias.find((d) => d.fecha === hoy) ?? null
  const entregasHoy = diaHoy ? diaHoy.slots.flatMap((s) => s.pedidos.filter((p) => p.estado_pedido !== 'cancelled').map((p) => ({ ...p, inicio: s.inicio, fin: s.fin }))) : []
  const proxima = entregasHoy.find((e) => e.estado_pedido !== 'delivered')

  const byId = useMemo(() => { const m: Record<string, ProductSafe | undefined> = {}; products.forEach((p) => (m[p.id] = p)); return m }, [products])
  const envioDe = useMemo(() => { const m: Record<string, Shipment> = {}; shipments.forEach((s) => { if ((s.paquete ?? 0) !== 0) return; if (!m[s.order_id] || s.created_at > m[s.order_id].created_at) m[s.order_id] = s }); return m }, [shipments])

  const { data: lots } = useLots()
  // DETENIDOS (18 dic 2026, Alberto): lo que Ventas detuvo («No darle salida») no se le muestra a Almacén; entra a la fila
  // cuando el vendedor confirma la entrega con su fecha.
  const visiblesAlmacen = useMemo(() => orders.filter((o) => !ocultoEnAlmacen(notas[o.id], o.status)), [orders, notas])
  const casosTodos = useMemo(() => ordenarPorSalida(visiblesAlmacen.map((o) => ({ o, accion: accionDe(o, byOrder[o.id]?.liberado ?? o.payment_status === 'paid', envioDe[o.id], o.status === 'shipped' && extrasSinGuia(o, shipments).length > 0) })).filter((x) => x.accion).map((x) => Object.assign(x.o, { __accion: x.accion! })) as Array<OrderWithItems & { __accion: Accion }>), [visiblesAlmacen, byOrder, envioDe, shipments])
  // ESPERAN PRODUCTO (10 dic 2026, Alberto: «me salen pendientes pero son productos que no hay; que estén aparte para que no
  // estorben, y cuando se surta que salgan de nuevo»). Un pedido por preparar del que NO hay nada en inventario (ninguno de
  // sus productos tiene existencia) se aparta; en cuanto entra producto vuelve solo a la fila. Si hay algo, se queda en la
  // fila para «Preparar lo que hay».
  const esperaProducto = useMemo(() => casosTodos.filter((c) => c.__accion.tipo === 'preparar' && c.items.length > 0
    && (planSurtido(c, lots, mapaEnCustodia()).every((p) => p.item.qty <= 0 || p.allocations.length === 0)
      // SI FALTA ALGO (16 dic 2026): «todo junto» y no alcanza para todo → también espera aparte.
      || (siFaltaDe(c) === 'completo' && !canFulfill(planSurtido(c, lots, mapaEnCustodia()))))), [casosTodos, lots])
  const casos = useMemo(() => { const ids = new Set(esperaProducto.map((c) => c.id)); return casosTodos.filter((c) => !ids.has(c.id)) }, [casosTodos, esperaProducto])
  const [verSinProducto, setVerSinProducto] = useState(false)
  const nPreparar = casos.filter((c) => c.__accion.tipo === 'preparar').length
  // RECOGER EN SUCURSAL (5 dic 2026, David): un pedido preparado que el cliente recoge (o de mostrador) no «sale»: se cuenta
  // en «Para recoger» desde que está preparado, aunque falte darle «Listo para recoger».
  const seRecogeAqui = (o: OrderWithItems) => { const e = entregaDe(o); return (e?.tipo === 'recoge' || e?.tipo === 'mostrador') && !e?.lleva_asesor }   // «Lo llevo yo» va como chofer (8 dic)
  const porMarcarRecoger = casos.filter((c) => c.__accion.tipo !== 'preparar' && seRecogeAqui(c))
  const nSalir = casos.length - nPreparar - porMarcarRecoger.length   // preparados: por asignar envío o con chofer esperando salida
  const recoger = useMemo(() => paraRecoger(orders, (id) => !!envioVigente(shipments, id)), [orders, shipments])
  const atrasado = (o: OrderWithItems) => grupoDeSalida(entregaDe(o), hoy, corte).cuando === 'atrasado'
  const nAtrasados = casos.filter(atrasado).length
  const visibles = filtro === 'todos' ? casos : filtro === 'atrasados' ? casos.filter(atrasado) : filtro === 'preparar' ? casos.filter((c) => c.__accion.tipo === 'preparar') : filtro === 'salir' ? casos.filter((c) => c.__accion.tipo !== 'preparar' && !seRecogeAqui(c)) : filtro === 'recoger' ? porMarcarRecoger : []
  // Los atrasados van en UN solo grupo; cada renglón dice cuándo debió salir. 8 dic 2026 (David: «muy confuso, son locales y
  // salen separados»): un grupo por DÍA y POR CÓMO SALE (todo lo del chofer junto); la hora va en cada pedido.
  // 8 dic 2026 · botones por paquetería (como Preparar): Todos · DHL · Estafeta · Local (chofer) · ETN…
  const medioHoy = (o: OrderWithItems) => medioDePreparar(entregaDe(o) as never)
  const visiblesPaq = paqFiltro === 'todos' ? visibles : visibles.filter((o) => medioHoy(o).nombre === paqFiltro)
  const grupos = agruparPorDia(visiblesPaq, (o) => grupoDelDia(entregaDe(o), hoy, corte))
  // GRUPOS PLEGABLES (18 dic 2026, Alberto: «no se pueden contraer esos… tiene que quedar visualmente armónico»).
  // Abiertos de entrada: lo atrasado, lo de hoy y lo que no tiene fecha (y el primero, si no hay nada de hoy); los días
  // siguientes arrancan cerrados con su cuenta a la vista. Lo que abras o cierres se recuerda durante el día.
  const claveGuardada = `rc_hoy_grupos:${hoy}`
  const [plegado, setPlegado] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(`rc_hoy_grupos:${hoy}`) ?? '{}') as Record<string, boolean> } catch { return {} } })
  const claveDe = (g: { titulo: string }) => g.titulo.replace(/\s*\(antes de las[^)]*\)/, '')
  const abiertoDe = (g: { titulo: string; cuando: string }, i: number) => plegado[claveDe(g)] ?? (i === 0 || g.cuando === 'atrasado' || g.cuando === 'sin' || g.titulo.startsWith('Hoy') || g.titulo.toLowerCase().includes('· hoy'))
  const alternarGrupo = (g: { titulo: string; cuando: string }, i: number) => setPlegado((m) => { const n = { ...m, [claveDe(g)]: !abiertoDe(g, i) }; try { localStorage.setItem(claveGuardada, JSON.stringify(n)) } catch { /* sin almacenamiento */ } return n })
  const enGrupoAbierto = new Set(grupos.flatMap((g, i) => (abiertoDe(g, i) ? g.items.map((o) => o.id) : [])))
  // Ya salió (En camino): el «Debió salir el …» en rojo ya no aplica (Alberto, 2 dic).
  const debioSalir = (o: OrderWithItems) => { if (o.status === 'shipped') return null; const g = grupoDeSalida(entregaDe(o), hoy, corte); return g.cuando === 'atrasado' ? g.titulo.replace(/ antes de las [^·]+/, ' ').replace(/\s+/g, ' ').trim() : null }
  const verRecoger = (filtro === 'todos' || filtro === 'recoger') && recoger.length > 0
  const total = casos.length + recoger.length
  const guiasHoy = shipments.filter((s) => s.carrier && s.tracking_number && diaLocal(s.created_at) === hoy)
  const recolecciones = shipments.map((s) => recoleccionDe(s)).filter((r): r is NonNullable<typeof r> => !!r && r.date === hoy)
  const rec = recolecciones[0]
  // TARJETAS ARRIBA (2 dic 2026, Alberto; mismas tarjetas que el Inicio de Dirección): también filtran la fila.
  const esperanCobro = useMemo(() => visiblesAlmacen.filter((o) => o.status !== 'cancelled' && !(byOrder[o.id]?.liberado ?? o.payment_status === 'paid') && isSurtible(o, { liberado: true })), [visiblesAlmacen, byOrder])
  const recogerIds = useMemo(() => new Set(recoger.map((o) => o.id)), [recoger])
  const enFila = new Set(casos.map((c) => c.id))
  // 15 dic 2026 (David): tampoco las que ya salieron (cuentan en «En camino» arriba) ni las ya entregadas: aquí solo queda
  // lo de hoy que no aparece en ningún otro lado (p. ej. espera cobro).
  const fueraDeFila = entregasHoy.filter((e) => !enFila.has(e.order_id) && !ocultoEnAlmacen(notas[e.order_id], e.estado_pedido) && e.estado_pedido !== 'shipped' && e.envio_estado !== 'delivered' && !['delivered', 'fulfilled'].includes(e.estado_pedido ?? ''))
  // ORDEN CLARO (18 dic 2026, Alberto: «no está ordenado por fecha»): del que salió hace más tiempo al más reciente.
  const salioEl = (o: OrderWithItems) => envioDe[o.id]?.dispatched_at ?? envioDe[o.id]?.created_at ?? o.created_at
  const enCamino = useMemo(() => orders.filter((o) => o.status === 'shipped' && !recogerIds.has(o.id)).sort((a, b) => salioEl(a).localeCompare(salioEl(b))), [orders, recogerIds, envioDe])   // eslint-disable-line react-hooks/exhaustive-deps
  // AUTOBÚS (11 dic 2026): lo que ya se dejó en la central viaja en autobús, no «con el chofer».
  const vaConChofer = (o: OrderWithItems) => { const e = envioDe[o.id]; return !!e?.driver_id && !(e.status === 'in_transit' && esEnvioACentral(e)) }
  const choferesCamino = [...new Set(enCamino.filter(vaConChofer).map((o) => envioDe[o.id]?.driver_id).filter((d): d is string => !!d))]
  const conChofer = enCamino.filter(vaConChofer).length
  const sinGuia = casos.filter((c) => c.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(c)) === 'paqueteria').length
  const porCaducar = useMemo(() => lots.filter((l) => l.quantity > 0 && l.expiry_date).map((l) => daysUntil(l.expiry_date)).filter((d): d is number => d != null && d <= 60).sort((a, b) => a - b), [lots])
  const verCamino = filtro === 'camino'
  const verEspera = (filtro === 'todos' || filtro === 'preparar') && esperanCobro.length > 0
  // AGENDADOS (18 dic 2026, Alberto: «en Pedidos no puedo ver los pedidos que estaban pendientes de salir, los de próximas
  // fechas»). Pagados con salida después de mañana: todavía no se preparan (entran a la fila un día antes), pero se ven
  // aquí, por día de salida, con su detalle completo al tocarlos. Cambiar la fecha o adelantarlos sigue en «Preparar».
  const agendados = useMemo(() => { const manana = sumarDias(hoy, 1); return visiblesAlmacen
    .filter((o) => (byOrder[o.id]?.liberado ?? o.payment_status === 'paid') && !['packed', 'shipped', 'delivered', 'fulfilled', 'cancelled'].includes(o.status ?? '') && esperaSalida(entregaDe(o), manana))
    .sort((a, b) => (entregaDe(a)?.salida ?? '').localeCompare(entregaDe(b)?.salida ?? '')) }, [visiblesAlmacen, byOrder, hoy])
  const verAgendados = (filtro === 'todos' || filtro === 'preparar') && agendados.length > 0
  const diasAgendados = agendados.reduce<Array<{ dia: string; items: OrderWithItems[] }>>((xs, o) => { const d = entregaDe(o)?.salida ?? ''; const u = xs[xs.length - 1]; if (u && u.dia === d) u.items.push(o); else xs.push({ dia: d, items: [o] }); return xs }, [])

  const chip = (clave: typeof filtro, texto: string, n: number) => (
    <button type="button" className={'fchip' + (clave === 'atrasados' ? ' fchip--aviso' : '') + (filtro === clave ? ' on' : '')} aria-pressed={filtro === clave} onClick={() => setFiltro(clave)} data-testid={`hoy-filtro-${clave}`}>{texto} <b>{n}</b></button>
  )
  // LISTA + DETALLE (27 nov 2026, dueño: «¿ya se ve moderna?» — todavía no): había una tarjeta enorme por pedido, con su
  // barra de color y el mismo botón repetido 41 veces, y un tercio de la pantalla vacío. Ahora los pedidos van en UNA
  // lista de renglones cortos y el pedido elegido se abre al lado (en el celular, en una hoja) con sus productos, su
  // dirección y su botón. Alberto sigue viendo el pedido completo en la misma pantalla y cada botón hace lo de siempre.
  type Caso = (typeof casos)[number]
  const ancho = useAnchoMinimo(1000)
  const [sel, setSel] = useState<string | null>(null)
  const claves = [...visiblesPaq.filter((o) => enGrupoAbierto.has(o.id) || o.id === sel).map((o) => o.id), ...(verEspera ? esperanCobro.map((o) => 'e:' + o.id) : []), ...(verAgendados ? agendados.map((o) => 'a:' + o.id) : []), ...(verRecoger ? recoger.map((o) => 'r:' + o.id) : []), ...(verCamino ? enCamino.map((o) => 'c:' + o.id) : []), ...(verSinProducto ? esperaProducto.map((o) => 'p:' + o.id) : [])]
  const elegido = sel && claves.includes(sel) ? sel : ancho ? claves[0] ?? null : null   // en computadora siempre hay uno abierto
  const pedido = elegido && !/^[recpa]:/.test(elegido) ? visibles.find((o) => o.id === elegido) ?? null
    : elegido && elegido.startsWith('p:') ? esperaProducto.find((o) => 'p:' + o.id === elegido) ?? null : null
  const otro = elegido && /^[eca]:/.test(elegido) ? orders.find((o) => o.id === elegido.slice(2)) ?? null : null
  const porRecoger = elegido && elegido.startsWith('r:') ? recoger.find((o) => 'r:' + o.id === elegido) ?? null : null
  const nombreDe = (o: OrderWithItems) => capitalizarNombre(((o.shipping_meta ?? {}) as { customer?: { name?: string } | null }).customer?.name) || 'Cliente'
  const cajasDe = (o: OrderWithItems) => o.items.reduce((n, it) => n + (Number(numeroVista(byId[it.product_id ?? ''], Math.max(0, cantidadQueSale(o, it)))) || 0), 0)   // 16 dic: sin lo que pasó al complemento (S785865-2)
  const cajasTexto = (o: OrderWithItems) => { const n = cajasDe(o); return `${n} caja${n === 1 ? '' : 's'}` }
  const lugarDe = (o: OrderWithItems) => {
    const ent = entregaDe(o)
    if (ent?.lleva_asesor) return `Lo lleva ${ent.lleva_asesor.nombre ?? 'el asesor'}${ent.lleva_asesor.hora ? ` · pasa a las ${ent.lleva_asesor.hora}` : ''}`
    if (ent?.tipo === 'recoge' || ent?.tipo === 'mostrador') return 'Recoge en sucursal'
    const d = orderAddress(o.shipping_meta, null)
    return parejo(lugarCorto(d)) || 'Sin dirección'
  }
  // AUXILIAR (Blanca): la guía de paquetería la genera Almacén. En vez de un botón que la lleva a un aviso, lo dice aquí.
  const leTocaAAlmacen = (o: Caso) => role === 'packing' && o.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(o)) === 'paqueteria'
  // GUÍA ANTES DE EMPACAR (21 dic 2026, Alberto): la guía del paquete principal ya cargada en un pedido que aún no se empaca.
  const guiaCargada = (o: Caso) => (o.__accion.tipo === 'preparar' ? guiaAntesDeEmpacar(o, shipments) : null)
  const pasoDe = (o: Caso) => (leTocaAAlmacen(o) ? { texto: 'Espera la guía', pill: 'p-neu' } : o.__accion.tipo === 'preparar' ? (guiaCargada(o) ? { texto: 'Por preparar · ya tiene guía', pill: 'p-warn' } : { texto: 'Por preparar', pill: 'p-warn' }) : o.__accion.tipo === 'despacho' ? { texto: 'Falta darle salida', pill: 'p-blue' } : o.__accion.tipo === 'salida_guia' ? { texto: 'Con guía · falta salida', pill: 'p-blue' } : o.__accion.tipo === 'extra' ? { texto: 'Falta la guía de otro paquete', pill: 'p-warn' } : { texto: 'Preparado', pill: 'p-ok' })
  // En el celular el detalle es una hoja: se cierra antes de abrir la ventana de la acción (no se enciman dos capas).
  const accion = (o: Caso, que: 'preparar' | 'enviar') => { if (!ancho) setSel(null); if (que === 'preparar') setPreparar(o); else setEnviar(o) }
  const boton = (o: Caso) => {
    const ent = entregaDe(o); const envio = envioDe[o.id]
    if (leTocaAAlmacen(o)) return <span className="hoy-le-toca" data-testid={`hoy-le-toca-${o.id}`}>Le toca a Alberto: generar la guía. Déjalo empacado y listo.</span>
    if (notas[o.id]?.esperar) return <span className="hoy-le-toca hoy-le-toca--esperar" data-testid={`hoy-esperar-${o.id}`}>Ventas pidió <b>no darle salida</b> todavía. Lee la nota; cuando se pueda, toca «Ya se puede dar salida».</span>
    return o.__accion.tipo === 'preparar'
      ? <button className="btn hoy-accion" type="button" onClick={() => accion(o, 'preparar')} data-testid={`hoy-preparar-${o.id}`}><Icon name="layers" /> Preparar pedido</button>
      : o.__accion.tipo === 'salida_guia' && envio
      ? <>
          <button className="btn hoy-accion" type="button" disabled={despachando === o.id} onClick={() => void darSalidaGuia(o, envio)} data-testid={`hoy-salida-guia-${o.id}`}><Icon name="truck" /> {despachando === o.id ? 'Dando salida…' : `Ya se lo llevó ${envio.carrier ?? 'la paquetería'}: dar salida`}</button>
          {CORREGIR_GUIA_EMPACADO && (envio.paquete ?? 0) === 0 && <AnularGuia orderId={o.id} guia={envio.tracking_number ?? ''} folio={o.external_ref ?? ''} etiqueta="¿Te equivocaste de guía? Corregirla" />}
        </>
      : o.__accion.tipo === 'extra'
      ? <span className="hoy-le-toca" data-testid={`hoy-extra-${o.id}`}>El paquete 1 ya salió. Haz la guía del paquete que falta con su botón, en su tarjeta.</span>
      : o.__accion.tipo === 'despacho' && envio
      ? <button className="btn hoy-accion" type="button" disabled={despachando === o.id} onClick={() => void despachar(o, envio)} data-testid={`hoy-despachar-${o.id}`}><Icon name="truck" /> {despachando === o.id ? 'Despachando…' : 'Ya le entregué la carga: despachar'}</button>
      : extrasDe(o).length && !leTocaAAlmacen(o)
      ? <span className="hoy-le-toca" data-testid={`hoy-paquetes-${o.id}`}>Va en {extrasDe(o).length + 1} paquetes: haz la guía de cada uno con el botón de su tarjeta.</span>
      : <button className="btn hoy-accion" type="button" onClick={() => accion(o, 'enviar')} data-testid={`hoy-enviar-${o.id}`}><Icon name="truck" /> {textoSiguientePaso(ent ? metodoSugerido(ent) : null)}</button>
  }
  const cuerpo = (o: Caso) => {
    const dir = orderAddress(o.shipping_meta, null)
    const ent = entregaDe(o); const envio = envioDe[o.id]; const paso = pasoDe(o)
    const recoge = ent?.tipo === 'recoge' || ent?.tipo === 'mostrador'
    return (
      <div className="hoy-detalle-cuerpo" data-testid={`hoy-detalle-${o.id}`}>
        <div className="hoy-detalle-cab">
          <div className="hoy-detalle-nombre">{nombreDe(o)}</div>
          <div className="hoy-detalle-sub"><span className="mono">{o.external_ref}</span><span className={'pill ' + paso.pill}>{o.__accion.tipo === 'despacho' ? `Con ${driverName(envio?.driver_id ?? null)} · falta darle salida` : paso.texto}</span></div>
        </div>
        <EntregaPill e={ent} pedidoEl={o.created_at} porDefinir={!!notas[o.id]?.porDefinir} />
        {/* GUÍA ANTES DE EMPACAR (21 dic 2026, Alberto: «que SOLO a mí me deje subir la guía antes de que se empaque y que a
            Blanca le salga que ya está cargada»). Solo paquetería y un solo paquete; la auxiliar ve el aviso, no el botón. */}
        {o.__accion.tipo === 'preparar' && <GuiaAntesDeEmpacar o={o} bloqueado={!!notas[o.id]?.esperar} onCargar={() => accion(o, 'enviar')} />}
        <div className="hoy-detalle-dos">
        {/* 15 dic 2026 (David): las notas van abajo, junto a los productos (al lado de la dirección o los paquetes), para ver todo el pedido de una. */}
        <div className="hoy-detalle-col">
          <EmpacarConLote o={o} lots={lots} byId={byId} conLotes={o.__accion.tipo === 'preparar'} testid={`hoy-lotes-${o.id}`} aviso={<AvisoParcial o={o} nombre={(id) => byId[id]?.name ?? 'Producto'} />} />
          <NotasDelPedido orderId={o.id} />
        </div>
        <div className="hoy-detalle-col">
        <PaquetesDelPedido o={o} accion={(n) => {
          if (n === 1) {
            const e0 = envioDe[o.id]
            return e0?.tracking_number && e0.status !== 'cancelado'
              ? <span className="pill p-green"><span className="d" /> Guía {e0.carrier ?? ''} <span className="mono">{e0.tracking_number}</span></span>
              : o.__accion.tipo === 'enviar' && role !== 'packing' && !notas[o.id]?.esperar
              ? <button className="btn sm" type="button" onClick={() => accion(o, 'enviar')} data-testid={`hoy-extra-guia-${o.id}-1`}><Icon name="truck" /> Generar guía del paquete 1</button>
              : <span style={{ color: 'var(--ink-3)' }}>{o.status === 'packed' ? 'Su guía se hace desde aquí cuando toque.' : 'Su guía se hace cuando esté preparado.'}</span>
          }
          const x = extrasDe(o)[n - 2]; if (!x) return null
          const env = envioDePaquete(shipments, o.id, x.paquete)
          if (env) return <span className="pill p-green"><span className="d" /> Guía {env.carrier ?? ''} <span className="mono">{env.tracking_number}</span></span>
          if (o.status !== 'packed' && o.status !== 'shipped') return <span style={{ color: 'var(--ink-3)' }}>Su guía se hace cuando esté preparado.</span>
          if (role === 'packing') return <span style={{ color: 'var(--ink-3)' }}>La guía la hace Almacén.</span>
          return <button className="btn sm" type="button" onClick={() => setExtraActivo({ order: o, extra: x })} data-testid={`hoy-extra-guia-${o.id}-${n}`}><Icon name="truck" /> Generar guía del paquete {n}{x.guia_cliente ? ' (guía del cliente)' : ''}</button>
        }} />
        {!paquetesDelPedido(o).length && <div>
          <h4>{recoge ? 'Entrega' : 'Dirección'}</h4>
          <div className="hoy-detalle-dir">{recoge ? ent?.texto : dir ? formatAddress(dir) : <span style={{ color: 'var(--warn)' }}>Sin dirección en el pedido</span>}{dir?.refs ? `\nRef.: ${dir.refs}` : ''}{lineasRecibe(dir?.contact, dir?.phone)}</div>
        </div>}
        <ContactoCliente orderId={o.id} />
        </div>
        </div>
        {errDespacho[o.id] && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)' }}>{errDespacho[o.id]}</div>}
      </div>
    )
  }
  // key por pedido (4 dic, Alberto): el panel es el mismo al pasar al siguiente pedido y se quedaba el nombre del anterior
  const filaRecoger = (o: OrderWithItems) => <FilaRecoger key={o.id} o={o} nombreProducto={(id) => byId[id]?.name ?? 'Producto'} producto={(id) => byId[id]} />
  // RENGLÓN PAREJO (18 dic 2026, Alberto: «visualmente armónico»): todos con la misma forma — a la izquierda quién, qué y a
  // dónde; a la derecha, alineado, el paso (la píldora) y debajo la hora y la marca de nota. Antes la hora, la nota y el paso
  // eran píldoras sueltas de distinto ancho y cada renglón quedaba distinto.
  const renglon = (clave: string, o: OrderWithItems, paso: { texto: string; pill: string }) => {
    const hora = debioSalir(o) ? null : horaDelRenglon(entregaDe(o), hoy)?.replace(/ · central.*$/, '') ?? null
    return (
      <button key={clave} type="button" className={'taskrow hoy-renglon' + (elegido === clave ? ' hoy-renglon--sel' : '')} aria-pressed={elegido === clave} onClick={() => setSel(clave)} data-testid={`hoy-caso-${o.id}`}>
        <span className="taskrow-tx">
          <span className="taskrow-t">{nombreDe(o)}</span>
          <span className="taskrow-d"><span className="mono">{o.external_ref}</span> · {cajasTexto(o)} · {lugarDe(o)}</span>
          {debioSalir(o) && <span className="taskrow-d hoy-renglon-atraso">{debioSalir(o)}</span>}
        </span>
        <span className="hoy-renglon-lado">
          <span className={'pill ' + paso.pill} data-testid="hoy-paso">{paso.texto}</span>
          {(hora || notas[o.id]) && <span className="hoy-renglon-meta">{hora && <span className="hoy-renglon-hora" data-testid="hoy-hora">{hora}</span>}<MarcaNota r={notas[o.id]} /></span>}
        </span>
      </button>
    )
  }
  const kpi = (clave: 'preparar' | 'salir' | 'camino' | 'recoger', titulo: string, n: number, pie: React.ReactNode, tono = '') => (
    <button type="button" className={'pd-kpi' + tono + (filtro === clave ? ' pd-kpi--on' : '')} aria-pressed={filtro === clave} onClick={() => setFiltro(filtro === clave ? 'todos' : clave)} data-testid={`hoy-kpi-${clave}`}>
      <span className="pd-kpi-t">{titulo}</span><b className="pd-kpi-v">{cargando ? '…' : n}</b><span className="pd-kpi-p">{cargando ? 'cargando…' : pie}</span>
      <span className="pd-kpi-link">{filtro === clave ? 'Ver toda la fila →' : 'Ver solo esos →'}</span>
    </button>
  )
  const detalleOtro = (o: OrderWithItems) => {
    const espera = esperanCobro.some((x) => x.id === o.id)
    const agendado = !espera && agendados.some((x) => x.id === o.id)
    const envio = envioDe[o.id]
    // AUTOBÚS (11 dic 2026, Alberto: «los de la central ya los marqué y sale que siguen en camino, que van conmigo»):
    // dejado en la central = ya no va con el chofer, viaja en el autobús; Almacén lo cierra cuando el cliente lo recoge.
    const enAutobus = !!envio && envio.status === 'in_transit' && esEnvioACentral(envio)
    const conChoferVivo = !!envio?.driver_id && !enAutobus
    // AGENDADO COMPLETO (19 dic 2026, Alberto: «a mí no me sale lo mismo que a Blanca»): el mismo detalle que en «Preparar»
    // (productos con lotes, notas, dirección con referencias y quién recibe, contacto, cambiar la fecha y prepararlo antes).
    if (agendado) {
      const ent = entregaDe(o); const dir = orderAddress(o.shipping_meta, null)
      const recoge = ent?.tipo === 'recoge' || ent?.tipo === 'mostrador'
      const sePuede = canFulfill(planSurtido(o, lots, mapaEnCustodia()))
      return (
        <div className="hoy-detalle-cuerpo" data-testid={`hoy-detalle-${o.id}`}>
          <div className="hoy-detalle-cab">
            <div className="hoy-detalle-nombre">{nombreDe(o)}</div>
            <div className="hoy-detalle-sub"><span className="mono">{o.external_ref}</span><span className="pill p-neu">Agendado</span>
              {!sePuede && <span className="pill p-dang">Sin stock suficiente</span>}</div>
          </div>
          <EntregaPill e={ent} pedidoEl={o.created_at} porDefinir={!!notas[o.id]?.porDefinir} />
          <div className="hoy-detalle-dos">
            <div className="hoy-detalle-col">
              <EmpacarConLote o={o} lots={lots} byId={byId} conLotes testid={`hoy-lotes-${o.id}`} aviso={<AvisoParcial o={o} nombre={(id) => byId[id]?.name ?? 'Producto'} />} />
              <NotasDelPedido orderId={o.id} />
            </div>
            <div className="hoy-detalle-col">
              {paquetesDelPedido(o).length ? <PaquetesDelPedido o={o} /> : <div>
                <h4>{recoge ? 'Entrega' : 'Dirección'}</h4>
                <div className="hoy-detalle-dir" data-testid="hoy-agendado-dir">{recoge ? ent?.texto : dir ? formatAddress(dir) : <span style={{ color: 'var(--warn)' }}>Sin dirección en el pedido</span>}{dir?.refs ? `\nRef.: ${dir.refs}` : ''}{lineasRecibe(dir?.contact, dir?.phone)}</div>
              </div>}
              <ContactoCliente orderId={o.id} />
            </div>
          </div>
          <div className="hoy-detalle-accion surtido-prog-accion" data-testid="hoy-agendado-nota">
            <ProgramarSalida orderId={o.id} folio={o.external_ref} entrega={ent} />
            {sePuede && <button className="btn ghost" type="button" onClick={() => accion(o as Caso, 'preparar')} data-testid={`hoy-agendado-preparar-${o.id}`}>
              <Icon name="layers" /> Preparar antes de tiempo
            </button>}
          </div>
        </div>
      )
    }
    return (
      <div className="hoy-detalle-cuerpo" data-testid={`hoy-detalle-${o.id}`}>
        <div className="hoy-detalle-cab">
          <div className="hoy-detalle-nombre">{nombreDe(o)}</div>
          <div className="hoy-detalle-sub"><span className="mono">{o.external_ref}</span><span className={'pill ' + (espera || agendado ? 'p-neu' : 'p-blue')}>{espera ? 'Espera cobro' : agendado ? 'Agendado' : enAutobus ? `En autobús${envio?.carrier ? ` · ${envio.carrier}` : ''}` : conChoferVivo && envio?.driver_id ? `En camino con ${driverName(envio.driver_id)}` : 'En camino'}</span></div>
        </div>
        <NotasDelPedido orderId={o.id} />
        {espera || agendado ? <EntregaPill e={entregaDe(o)} /> : envio && <div className="hoy-detalle-prod" data-testid="hoy-salio">Salió el {fmtDate(envio.created_at)}{enAutobus && envio.driver_id ? ` · ${driverName(envio.driver_id)} lo dejó en la central${envio.carrier ? ` (${envio.carrier})` : ''}` : envio.driver_id ? ` con ${driverName(envio.driver_id)}` : envio.carrier ? ` por ${envio.carrier.replace(/\s*\(T1\)/i, '')}` : ''}{envio.tracking_number ? <> · guía <span className="mono">{envio.tracking_number}</span>{rastreoUrl(envio) && <> · <a href={rastreoUrl(envio)!} target="_blank" rel="noopener noreferrer" data-testid="hoy-rastrear">rastrear</a></>}</> : null}</div>}
        <div><h4>Productos</h4>{o.items.filter((it) => cantidadQueSale(o, it) > 0).map((it) => <div key={it.id} className="hoy-detalle-prod"><b>{cantidadVista(byId[it.product_id ?? ''], cantidadQueSale(o, it))}</b> × {byId[it.product_id ?? '']?.name ?? 'Producto'}</div>)}<AvisoParcial o={o} nombre={(id) => byId[id]?.name ?? 'Producto'} /></div>
        {espera
          ? <div className="hoy-le-toca">Todavía no se registra el pago. Pasa a «Preparar» en cuanto Ventas lo confirme.</div>
          : agendado
          ? <div className="hoy-le-toca" data-testid="hoy-agendado-nota">Se prepara el {fechaCorta(sumarDias(entregaDe(o)?.salida ?? hoy, -1))}, un día antes de salir. Para cambiar la fecha o adelantarlo, ve a «Preparar».</div>
          : conChoferVivo
            ? <div className="hoy-le-toca">Va con el chofer. Se cierra cuando él marque la entrega.</div>
            : envio && envio.status === 'in_transit' && !envio.driver_id && (envio.paquete ?? 0) === 0 && envio.tracking_number && !envio.pickup_confirmation && !envio.dispatched_at
            // CORREGIR GUÍA YA CON SALIDA (14 dic 2026, Alberto): mientras la paquetería no lo haya movido, se anula y se rehace.
            ? <><CerrarEntrega o={o} envio={envio} /><AnularGuia orderId={o.id} guia={envio.tracking_number} folio={o.external_ref ?? ''} etiqueta="¿Cambió algo? Corregir o rehacer la guía" /></>
            : enAutobus
            ? <><div className="hoy-le-toca" data-testid="hoy-en-autobus">Ya se dejó en la central y viaja en el autobús. Cuando el cliente lo recoja, ciérralo aquí.</div>{envio && <CerrarEntrega o={o} envio={envio} />}</>
            : envio
              ? <CerrarEntrega o={o} envio={envio} />
              : <div className="hoy-le-toca">Ya salió.</div>}
      </div>
    )
  }
  const kpisHoy = (
    <section className="pd-kpis pd-kpis--5" aria-label="Lo de hoy" data-testid="hoy-kpis">
      {kpi('preparar', 'Preparar', nPreparar, esperanCobro.length ? `${esperanCobro.length} más esperan cobro` : 'listos para empacar', nAtrasados ? ' pd-kpi--warn' : '')}
      {kpi('salir', 'Por enviar', nSalir, rec ? `Recolección ${rec.ready}–${rec.close}` : sinGuia ? `${sinGuia} sin guía` : 'listos para salir')}
      {kpi('camino', 'En camino', enCamino.length, conChofer ? (choferesCamino.length === 1 ? `${conChofer} con ${driverName(choferesCamino[0])}` : `${conChofer} con chofer`) : 'sin confirmar entrega')}
      {kpi('recoger', 'Para recoger', recoger.length + porMarcarRecoger.length, porMarcarRecoger.length ? `${porMarcarRecoger.length} por marcar «Listo para recoger»` : 'se recogen en sucursal')}
      <button type="button" className={'pd-kpi' + (porCaducar.length ? ' pd-kpi--dang' : '')} onClick={() => setScreen('caduc')} data-testid="hoy-kpi-caducar">
        <span className="pd-kpi-t">Por caducar</span><b className="pd-kpi-v">{porCaducar.length}</b>
        <span className="pd-kpi-p">{porCaducar.length ? (porCaducar[0] < 0 ? 'ya hay caducados' : porCaducar[0] === 0 ? 'el primero caduca hoy' : `el primero en ${porCaducar[0]} días`) : 'nada en 60 días'}</span>
        <span className="pd-kpi-link">Ver lotes →</span>
      </button>
    </section>
  )
  return (
    <div className="grid" style={{ gap: 16 }}>
      {encabezado ? encabezado(kpisHoy) : kpisHoy}
      <div className="hoy-fila-cab">
        <div className="eyebrow" style={{ margin: 0 }}>La fila de hoy <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>({total} {total === 1 ? 'pedido' : 'pedidos'}, por hora de salida)</span></div>
        {visibles.length > 0 && <FiltroPaqueteria items={visibles} medioDe={medioHoy} valor={paqFiltro} onCambio={setPaqFiltro} testid="hoy-paq" />}
        {(nAtrasados > 0 || filtro !== 'todos') && <div className="hoy-filtros" role="group" aria-label="Ver solo una parte de la fila">
          {/* 18 dic 2026 (Alberto): un «Todos» aquí se confundía con el «Todos» de paqueterías. Si quedó puesta una parte de la
              fila (por una tarjeta de arriba), se dice cuál y se quita con la ✕. */}
          {nAtrasados > 0 && chip('atrasados', 'Atrasados', nAtrasados)}
          {filtro !== 'todos' && filtro !== 'atrasados' && (
            <button type="button" className="fchip on hoy-quitar-filtro" onClick={() => setFiltro('todos')} aria-label="Ver toda la fila" data-testid="hoy-quitar-filtro">
              Solo {({ preparar: 'por preparar', salir: 'por enviar', camino: 'en camino', recoger: 'para recoger' } as Record<string, string>)[filtro]} <Icon name="x" />
            </button>
          )}
          {filtro === 'atrasados' && <button type="button" className="fchip" onClick={() => setFiltro('todos')} data-testid="hoy-filtro-todos">Ver toda la fila</button>}
        </div>}
      </div>
      {/* UN solo aviso de atraso, en vez de pintar de rojo cada grupo. En el celular basta el filtro «Atrasados N». */}
      {ancho && nAtrasados > 0 && filtro !== 'atrasados' && (
        <div className="hoy-atraso" role="status" data-testid="hoy-atraso">
          <Icon name="clock" />
          <span><b>{nAtrasados} {nAtrasados === 1 ? 'pedido ya pasó' : 'pedidos ya pasaron'} su fecha de salida.</b> Si ya {nAtrasados === 1 ? 'salió' : 'salieron'}, falta registrarlo.</span>
          <button type="button" className="btn ghost sm" onClick={() => setFiltro('atrasados')} data-testid="hoy-atraso-ver">Ver solo esos</button>
        </div>
      )}
      {cargando ? (
        <div className="card" style={{ padding: 18, color: 'var(--ink-3)', fontSize: 13.5 }} aria-busy="true" data-testid="hoy-cargando">Cargando la fila de hoy…</div>
      ) : claves.length === 0 && grupos.length === 0 && esperaProducto.length === 0 ? (   /* 18 dic: con todos los grupos cerrados no está vacía */
        <Vacio icono="check" titulo={filtro === 'todos' ? 'Nada pendiente por ahora.' : 'Nada en esta parte de la fila.'} pista={filtro === 'todos' ? 'Los pedidos pagados aparecen aquí para prepararlos y enviarlos.' : 'Toca «Todos» para ver la fila completa.'} />
      ) : (
        <div className={'hoy-md' + (ancho && (pedido || porRecoger || otro) ? '' : ' hoy-md--solo')}>
          <div className="md-bloques" data-testid="hoy-lista">{/* 15 dic 2026 (David): cada grupo en su recuadro, con respiro entre ellos */}
            {/* ORDEN Y ARMONÍA (18 dic 2026, Alberto: «se mira muy feo así»). Un día abierto va en su recuadro con sus pedidos;
                los días cerrados que van seguidos se juntan en UN recuadro, un renglón por día con quiénes van y cuántas cajas
                (región común: lo cerrado se lee como una sola lista, no como barras sueltas). Se respeta el orden de salida. */}
            {tramos(grupos.map((g, i) => ({ g, i, abierto: abiertoDe(g, i) }))).map((t) => t.abierto ? t.dias.map(({ g, i }) => (
              <div key={g.titulo + g.items[0].id} className="tasklist hoy-lista md-bloque">
                <div className="hoy-grupo hoy-grupo--plegable">
                  <button type="button" className="hoy-grupo-alternar" onClick={() => alternarGrupo(g, i)} aria-expanded data-testid="hoy-grupo-alternar">
                    <span className="hoy-grupo-t" data-testid="hoy-grupo"><Icon name="clock" /> {g.titulo} <span>({g.items.length})</span></span>
                    <span className="hoy-grupo-ch" aria-hidden><Icon name="chevronRight" /></span>
                  </button>{(() => {
                  // Los que ya están preparados y se vendieron con chofer, todavía sin asignar. Con dos o más, un solo botón.
                  const listos = g.items.filter((o) => o.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(o)) === 'chofer' && !notas[o.id]?.esperar)
                  return listos.length >= 2 ? <button type="button" className="btn sm hoy-lote" onClick={() => setLote({ pedidos: listos, salida: g.titulo })} data-testid="hoy-lote">Entregar los {listos.length} al chofer</button> : null
                })()}</div>
                {g.items.map((o) => renglon(o.id, o, pasoDe(o)))}
              </div>
            )) : (
              <div key={'cerrados-' + t.dias[0].g.titulo} className="tasklist hoy-lista md-bloque hoy-cerrados" data-testid="hoy-cerrados">
                {t.dias.map(({ g, i }) => {
                  const nombres = g.items.map((o) => nombreDe(o))
                  const cajas = g.items.reduce((n, o) => n + cajasDe(o), 0)
                  return (
                    <button key={g.titulo + g.items[0].id} type="button" className="hoy-cerrado" onClick={() => alternarGrupo(g, i)} aria-expanded={false} data-testid="hoy-grupo-alternar">
                      <span className="hoy-cerrado-cab">
                        <span className="hoy-grupo-t" data-testid="hoy-grupo"><Icon name="clock" /> {g.titulo} <span>({g.items.length})</span></span>
                        <span className="hoy-cerrado-quienes">{nombres.slice(0, 3).join(' · ')}{nombres.length > 3 ? ` y ${nombres.length - 3} más` : ''}</span>
                      </span>
                      <span className="hoy-grupo-res">{cajas} {cajas === 1 ? 'caja' : 'cajas'}</span>
                      <span className="hoy-grupo-ch" aria-hidden><Icon name="chevronRight" /></span>
                    </button>
                  )
                })}
              </div>
            ))}
            {verRecoger && (
              <div className="tasklist hoy-lista md-bloque">
                <div className="hoy-grupo" data-testid="hoy-grupo-recoger"><Icon name="box" /> Esperan a que el cliente los recoja <span>({recoger.length})</span></div>
                {recoger.map((o) => renglon('r:' + o.id, o, { texto: 'Listo para recoger', pill: 'p-ok' }))}
              </div>
            )}
            {verEspera && (
              <div className="tasklist hoy-lista md-bloque">
                <div className="hoy-grupo" data-testid="hoy-grupo-espera"><Icon name="clock" /> Esperan el cobro para prepararse <span>({esperanCobro.length})</span></div>
                {esperanCobro.map((o) => renglon('e:' + o.id, o, { texto: 'Espera cobro', pill: 'p-neu' }))}
              </div>
            )}
            {verAgendados && (
              <div className="tasklist hoy-lista md-bloque" data-testid="hoy-agendados">
                <div className="hoy-grupo"><Icon name="clock" /> Agendados para salir más adelante <span>({agendados.length})</span></div>
                {diasAgendados.map((d) => (
                  <React.Fragment key={d.dia}>
                    <div className="hoy-agendados-dia" data-testid="hoy-agendados-dia">Sale el {fechaCorta(d.dia) || 'día por definir'} <span>· {d.items.length}</span></div>
                    {d.items.map((o) => renglon('a:' + o.id, o, { texto: 'Agendado', pill: 'p-neu' }))}
                  </React.Fragment>
                ))}
              </div>
            )}
            {esperaProducto.length > 0 && (filtro === 'todos' || filtro === 'preparar') && (
              <div className="tasklist hoy-lista md-bloque">
                <button type="button" className="hoy-grupo" style={{ width: '100%', cursor: 'pointer', textAlign: 'left', background: 'none', border: 0 }} onClick={() => setVerSinProducto((v) => !v)} aria-expanded={verSinProducto} data-testid="hoy-grupo-sin-producto">
                  <Icon name="box" /> Esperan producto: no hay en inventario <span>({esperaProducto.length})</span> <span style={{ marginLeft: 'auto', fontWeight: 600 }}>{verSinProducto ? 'Ocultar' : 'Ver'}</span>
                </button>
                {verSinProducto && esperaProducto.map((o) => renglon('p:' + o.id, o, { texto: 'Espera producto', pill: 'p-neu' }))}
              </div>
            )}
            {verCamino && (
              <div className="tasklist hoy-lista md-bloque">
                <div className="hoy-grupo" data-testid="hoy-grupo-camino"><Icon name="truck" /> En camino, sin confirmar entrega <span>({enCamino.length})</span></div>
                {enCamino.map((o) => renglon('c:' + o.id, o, { texto: `Salió ${fmtDate(salioEl(o))}${envioDe[o.id]?.driver_id ? ` · ${driverName(envioDe[o.id]?.driver_id ?? null)}` : envioDe[o.id]?.carrier ? ` · ${envioDe[o.id]!.carrier!.replace(/\s*\(T1\)/i, '')}` : ''}`, pill: 'p-blue' }))}
              </div>
            )}
          </div>
          {/* 18 dic: con todo cerrado no hay pedido que mostrar; sin recuadro vacío a la derecha. */}
          {ancho && (pedido || porRecoger || otro) && (
            <aside className="card hoy-detalle" data-testid="hoy-detalle" aria-label="Pedido elegido">
              {pedido ? <>{cuerpo(pedido)}<div className="hoy-detalle-accion">{boton(pedido)}</div></> : porRecoger ? filaRecoger(porRecoger) : otro ? detalleOtro(otro) : null}
            </aside>
          )}
        </div>
      )}
      {!ancho && (
        <Hoja abierta={!!(pedido || porRecoger || otro)} onCerrar={() => setSel(null)} titulo={pedido ? `Pedido ${pedido.external_ref ?? ''}` : otro ? `Pedido ${otro.external_ref ?? ''}` : 'Para recoger'} pie={pedido ? boton(pedido) : undefined} testid="hoy-hoja">
          {pedido ? cuerpo(pedido) : porRecoger ? filaRecoger(porRecoger) : otro ? detalleOtro(otro) : null}
        </Hoja>
      )}

      <CambiosQueRegresan onAbrir={() => setScreen('devoluciones')} />
      {/* 15 dic 2026 (David): las que ya están en la fila de arriba no se repiten aquí; quedan las que ya salieron o se entregaron. */}
      {!cargando && fueraDeFila.length > 0 && (
      <Seccion titulo="Entregas locales de hoy" nivel="info" conteo={fueraDeFila.length} id="entregas-hoy" accion={{ label: 'Ver horarios de la semana', onClick: () => setScreen('agenda_entregas') }}>
        <div className="tasklist" data-testid="hoy-entregas-locales">
          {agenda.error ? <div className="taskrow"><span className="taskrow-d">No se pudo leer la agenda.</span></div>
            : !agenda.data ? <div className="taskrow"><span className="taskrow-d">Cargando…</span></div>
            : fueraDeFila.map((e) => {
              const hecha = e.envio_estado === 'delivered' || ['delivered', 'fulfilled'].includes(e.estado_pedido ?? '')
              const est = hecha ? { t: 'Entregado', p: 'p-ok' } : e.estado_pedido === 'shipped' ? { t: 'En ruta', p: 'p-blue' } : e.estado_pedido === 'packed' ? { t: 'Empacado', p: 'p-blue' } : (byOrder[e.order_id]?.liberado ?? e.pagado) ? { t: 'Por preparar', p: 'p-warn' } : { t: 'Espera cobro', p: 'p-neu' }   // 4 dic: con crédito / cobro al recibir ya se prepara
              return (
                // 4 dic 2026 (Alberto: «aquí no me deja darle clic»): el renglón abre el pedido (con «Preparar» si ya toca).
                <button key={e.order_id} type="button" className={'taskrow hoy-renglon' + (elegido === e.order_id || elegido === 'c:' + e.order_id ? ' hoy-renglon--sel' : '')}
                  disabled={!orders.some((o) => o.id === e.order_id)}
                  onClick={() => setSel(visibles.some((o) => o.id === e.order_id) ? e.order_id : 'c:' + e.order_id)} data-testid={`hoy-local-${e.order_id}`}>
                  <span className="taskrow-tx">
                    <span className="taskrow-t"><b className="mono">{e.inicio}</b> · {capitalizarNombre(e.cliente) || e.cliente}</span>
                    <span className="taskrow-d">{[e.folio, autobusDe(e) ? textoLlevarACentral(autobusDe(e), e.direccion?.city) : null, e.direccion?.cp ? `C.P. ${e.direccion.cp}` : null, e.chofer ? `chofer ${e.chofer}` : 'sin chofer'].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={'pill ' + est.p}>{est.t}</span>
                </button>
              )
            })}
        </div>
      </Seccion>
      )}
      {preparar && <SurtirModal order={preparar} productsById={byId} onClose={() => setPreparar(null)} />}
      {enviar && <AsignarModal order={enviar} onClose={() => setEnviar(null)} />}
      {extraActivo && <AsignarModal order={pedidoDePaquete(extraActivo.order, extraActivo.extra)} paquete={extraActivo.extra.paquete} guiaCliente={!!extraActivo.extra.guia_cliente} guiaClientePdf={extraActivo.extra.guia_cliente_pdf ?? null} onClose={() => setExtraActivo(null)} />}
      {lote && <EntregarLote pedidos={lote.pedidos} salida={lote.salida} quien={user?.name ?? 'Almacén'} onCerrar={() => setLote(null)} />}
    </div>
  )
}

// Enlace a la página de rastreo de la paquetería (no hay rastreo automático: DHL va por T1 y Estafeta sin llaves).
export function rastreoUrl(e: Pick<Shipment, 'carrier' | 'tracking_number'>): string | null {
  const g = (e.tracking_number ?? '').trim(); const c = (e.carrier ?? '').toLowerCase()
  if (!g) return null
  if (c.includes('dhl')) return `https://www.dhl.com/mx-es/home/rastreo.html?tracking-id=${encodeURIComponent(g)}&submit=1`
  if (c.includes('estafeta')) return `https://cs.estafeta.com/es/Tracking/searchByGet?wayBill=${encodeURIComponent(g)}&wayBillType=1&isShipmentDetail=False`
  return null
}

// CERRAR ENTREGA DESDE EL INICIO (2 dic 2026, Alberto: «¿cómo se cierra si no hay API?»). Con la paquetería sin
// rastreo automático, Almacén confirma aquí cuando el cliente ya lo recibió (mismo RPC que Seguimiento).
function CerrarEntrega({ o, envio }: { o: OrderWithItems; envio: Shipment }) {
  const [abierto, setAbierto] = useState(false)
  const [quien, setQuien] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cliente = (o.shipping_meta as { customer?: { name?: string } } | null)?.customer?.name ?? ''
  const sugerido = nombreSugerido(cliente)
  const confirmar = async () => {
    if (!quien.trim()) return
    setGuardando(true); setError(null)
    const r = await entregar(envio.id, o.id, null, quien.trim())
    setGuardando(false)
    if (!r.ok) setError('No se pudo guardar. Intenta de nuevo.')
  }
  if (!abierto) return (
    <div className="hoy-le-toca" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 200px' }}>Ya salió. Cuando la paquetería lo entregue, márcalo aquí y sale de «En camino».</span>
      <button type="button" className="btn sm" onClick={() => setAbierto(true)} data-testid="hoy-entregado"><Icon name="check" /> Ya lo recibió el cliente</button>
    </div>
  )
  return (
    <div className="hoy-le-toca" style={{ display: 'grid', gap: 8 }} data-testid="hoy-entregado-form">
      <span>¿Quién lo recibió? (lo dice el rastreo de la paquetería)</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input value={quien} onChange={(e) => setQuien(e.target.value)} placeholder="Nombre de quien recibió" aria-label="Quién lo recibió" autoComplete="off" data-testid="hoy-entregado-quien"
          style={{ flex: '1 1 180px', minWidth: 0, padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, backgroundColor: 'var(--cp-surface)' }} />
        <button type="button" className="btn sm" disabled={!quien.trim() || guardando} onClick={() => void confirmar()} data-testid="hoy-entregado-confirmar"><Icon name="check" /> {guardando ? 'Guardando…' : 'Confirmar entrega'}</button>
        <button type="button" className="btn ghost sm" onClick={() => setAbierto(false)}>Cancelar</button>
      </div>
      {!quien.trim() && sugerido && <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setQuien(sugerido)} data-testid="hoy-entregado-sugerido">Lo recibió {sugerido}</button>}
      {error && <span role="alert" style={{ color: 'var(--danger)', fontSize: 12.5 }}>{error}</span>}
    </div>
  )
}

