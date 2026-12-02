// ALM-1 · "Hoy en Almacén": UNA pantalla para el día de Alberto (lo que el sistema viejo mostraba junto). Arriba lo
// que cuenta hoy (por preparar, por enviar, guías DHL de hoy, recolección DHL de hoy); abajo una sola lista "Esperan tu
// decisión" con cada pedido: productos a empacar, dirección, cómo se vendió (ENT) y el botón de lo que toca ahora
// (Preparar → Asignar envío), sin cambiar de pestaña. Las pestañas de detalle (Preparar pedidos, Por enviar, Guías,
// Despacho, Seguimiento) siguen para consultar; esta es la de trabajar.
import React, { useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { Vacio } from '../../app/EmptyState'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useProducts } from '../../data/hooks/useProducts'
import { useShipments } from '../../data/hooks/useShipments'
import { isSurtible } from '../../data/ops/seguimiento'
import { orderAddress, formatAddress } from '../../data/ops/shippingAddress'
import { recoleccionDe } from '../../data/shipping/recoleccion'
import { AsignarModal, EntregaPill, entregaDe, metodoSugerido, ordenarPorSalida } from '../packing/Cola'
import { textoSiguientePaso } from '../../data/ops/entregarChofer'
import { agruparPorSalida, grupoDeSalida } from '../../data/ops/entrega'
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { envioVigente } from '../../data/ops/seguimiento'
import { markShipped } from '../../data/store/ordersStore'
import { driverName } from '../../data/mock/shipments'
import { FilaRecoger, paraRecoger } from '../logistics/ParaRecoger'
import { SurtirModal } from './Surtido'
import { EntregarLote } from './EntregarLote'
import { useAgendaEntregas } from '../logistics/AgendaEntregas'
import { useRole } from '../../auth/RoleContext'
import type { ProductSafe, Shipment } from '../../data/types'
import { cantidadVista, numeroVista } from '../../lib/cajas'
import { capitalizarNombre } from '../../lib/nombres'
import { Hoja } from '../../app/Hoja'
import { useAnchoMinimo } from '../../app/useAnchoMinimo'
import { useLots } from '../../data/hooks/useLots'
import { planSurtido, mapaEnCustodia } from '../../data/ops/surtir'
import { daysUntil } from './expiry'

const hoyLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const diaLocal = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)) : '')

type Accion = { tipo: 'preparar' } | { tipo: 'enviar' } | { tipo: 'despacho' } | { tipo: 'pago' }
export function accionDe(o: OrderWithItems, liberado: boolean, envio: Shipment | undefined): Accion | null {
  if (o.status === 'packed') return envio && envio.status === 'por_despachar' ? { tipo: 'despacho' } : { tipo: 'enviar' }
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

export function HoyAlmacen() {
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: products } = useProducts()
  const { data: shipments, dispatchShipment } = useShipments()
  const [preparar, setPreparar] = useState<OrderWithItems | null>(null)
  const [enviar, setEnviar] = useState<OrderWithItems | null>(null)
  // ENTREGAR VARIOS AL CHOFER: los locales ya preparados de una misma salida, de una vez.
  const [lote, setLote] = useState<{ pedidos: OrderWithItems[]; salida: string } | null>(null)
  const hoy = hoyLocal()
  const { setScreen, user, role } = useRole()
  const corte = useCorteEntrega()
  // FILA DEL DÍA (27 nov 2026) · el Inicio muestra TODO lo que le toca a Almacén, agrupado por cuándo sale: también lo
  // que ya tiene chofer y espera salida (antes desaparecía de aquí) y lo que espera a que el cliente lo recoja.
  const [filtro, setFiltro] = useState<'todos' | 'atrasados' | 'preparar' | 'salir' | 'recoger' | 'camino'>('todos')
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
  // ENT-H · entregas locales de hoy con su horario (agenda del servidor).
  const agenda = useAgendaEntregas(hoy, hoy)
  const diaHoy = agenda.data?.dias.find((d) => d.fecha === hoy) ?? null
  const entregasHoy = diaHoy ? diaHoy.slots.flatMap((s) => s.pedidos.filter((p) => p.estado_pedido !== 'cancelled').map((p) => ({ ...p, inicio: s.inicio, fin: s.fin }))) : []
  const proxima = entregasHoy.find((e) => e.estado_pedido !== 'delivered')

  const byId = useMemo(() => { const m: Record<string, ProductSafe | undefined> = {}; products.forEach((p) => (m[p.id] = p)); return m }, [products])
  const envioDe = useMemo(() => { const m: Record<string, Shipment> = {}; shipments.forEach((s) => { if (!m[s.order_id] || s.created_at > m[s.order_id].created_at) m[s.order_id] = s }); return m }, [shipments])

  const casos = useMemo(() => ordenarPorSalida(orders.map((o) => ({ o, accion: accionDe(o, byOrder[o.id]?.liberado ?? o.payment_status === 'paid', envioDe[o.id]) })).filter((x) => x.accion).map((x) => Object.assign(x.o, { __accion: x.accion! })) as Array<OrderWithItems & { __accion: Accion }>), [orders, byOrder, envioDe])
  const nPreparar = casos.filter((c) => c.__accion.tipo === 'preparar').length
  const nSalir = casos.length - nPreparar   // preparados: por asignar envío o con chofer esperando salida
  const recoger = useMemo(() => paraRecoger(orders, (id) => !!envioVigente(shipments, id)), [orders, shipments])
  const atrasado = (o: OrderWithItems) => grupoDeSalida(entregaDe(o), hoy, corte).cuando === 'atrasado'
  const nAtrasados = casos.filter(atrasado).length
  const visibles = filtro === 'todos' ? casos : filtro === 'atrasados' ? casos.filter(atrasado) : filtro === 'preparar' ? casos.filter((c) => c.__accion.tipo === 'preparar') : filtro === 'salir' ? casos.filter((c) => c.__accion.tipo !== 'preparar') : []
  // Los atrasados van en UN solo grupo (antes: un grupito por cada día y paquetería); cada renglón dice cuándo debió salir.
  const grupos = agruparPorSalida(visibles, (o) => { const g = grupoDeSalida(entregaDe(o), hoy, corte); return g.cuando === 'atrasado' ? { titulo: 'Ya pasó su fecha de salida', cuando: g.cuando } : g })
  const debioSalir = (o: OrderWithItems) => { const g = grupoDeSalida(entregaDe(o), hoy, corte); return g.cuando === 'atrasado' ? g.titulo.replace(/ antes de las [^·]+/, ' ').replace(/\s+/g, ' ').trim() : null }
  const verRecoger = (filtro === 'todos' || filtro === 'recoger') && recoger.length > 0
  const total = casos.length + recoger.length
  const guiasHoy = shipments.filter((s) => s.carrier && s.tracking_number && diaLocal(s.created_at) === hoy)
  const recolecciones = shipments.map((s) => recoleccionDe(s)).filter((r): r is NonNullable<typeof r> => !!r && r.date === hoy)
  const rec = recolecciones[0]
  // INICIO ESTILO TABLERO (2 dic 2026, Alberto): cinco tarjetas arriba que también filtran la lista.
  const { data: lots } = useLots()
  const esperanCobro = useMemo(() => orders.filter((o) => !(byOrder[o.id]?.liberado ?? o.payment_status === 'paid') && isSurtible(o, { liberado: true }) && o.status !== 'cancelled'), [orders, byOrder])
  const recogerIds = useMemo(() => new Set(recoger.map((o) => o.id)), [recoger])
  const enCamino = useMemo(() => orders.filter((o) => o.status === 'shipped' && !recogerIds.has(o.id)), [orders, recogerIds])
  const conChofer = enCamino.map((o) => envioDe[o.id]?.driver_id).filter((d): d is string => !!d)
  const choferes = [...new Set(conChofer)]
  const sinGuia = casos.filter((c) => c.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(c)) === 'paqueteria').length
  const porCaducar = useMemo(() => lots.filter((l) => l.quantity > 0 && l.expiry_date).map((l) => daysUntil(l.expiry_date)).filter((d): d is number => d != null && d <= 60).sort((a, b) => a - b), [lots])
  const verCamino = filtro === 'camino'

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
  const claves = [...visibles.map((o) => o.id), ...(verRecoger ? recoger.map((o) => 'r:' + o.id) : []), ...(verCamino ? enCamino.map((o) => 'c:' + o.id) : [])]
  const elegido = sel && claves.includes(sel) ? sel : ancho ? claves[0] ?? null : null   // en computadora siempre hay uno abierto
  const pedido = elegido && !elegido.startsWith('r:') && !elegido.startsWith('c:') ? visibles.find((o) => o.id === elegido) ?? null : null
  const porRecoger = elegido && elegido.startsWith('r:') ? recoger.find((o) => 'r:' + o.id === elegido) ?? null : null
  const camino = elegido && elegido.startsWith('c:') ? enCamino.find((o) => 'c:' + o.id === elegido) ?? null : null
  const nombreDe = (o: OrderWithItems) => capitalizarNombre(((o.shipping_meta ?? {}) as { customer?: { name?: string } | null }).customer?.name) || 'Cliente'
  // Columnas cortas del renglón (2 dic 2026): cómo sale, cómo va el pago y cuántas cajas lleva.
  const entregaCorta = (o: OrderWithItems) => {
    const ent = entregaDe(o)
    if (!ent) return 'Sin elegir'
    if (ent.tipo === 'recoge' || ent.tipo === 'mostrador') return 'Recoge'
    if (ent.tipo === 'local' || ent.paqueteria === 'chofer') return ent.horario?.inicio ? `Local ${ent.horario.inicio}` : 'Local'
    return `Foráneo ${ent.paqueteria ? String(ent.paqueteria).toUpperCase() : ''}`.trim()
  }
  const pagoCorto = (o: OrderWithItems): { t: string; c: string } => {
    const m = byOrder[o.id]
    if (!m) return o.payment_status === 'paid' ? { t: 'Pagado', c: 'hoy-pago--ok' } : { t: 'Por cobrar', c: 'hoy-pago--warn' }
    if (m.saldo <= 0.009) return { t: 'Pagado', c: 'hoy-pago--ok' }
    if (m.credito_autorizado) return { t: (o as { payment_method?: string | null }).payment_method === 'contra_entrega' ? 'Cobra al entregar' : 'Crédito autorizado', c: 'hoy-pago--ok' }
    return { t: 'Por cobrar', c: 'hoy-pago--warn' }
  }
  const cajasDe = (o: OrderWithItems) => o.items.reduce((n, it) => n + (Number(numeroVista(byId[it.product_id ?? ''], it.qty)) || 0), 0)
  const lotesDe = (o: OrderWithItems) => planSurtido(o, lots, mapaEnCustodia())
  const lugarDe = (o: OrderWithItems) => {
    const ent = entregaDe(o)
    if (ent?.tipo === 'recoge' || ent?.tipo === 'mostrador') return 'Recoge en sucursal'
    const d = orderAddress(o.shipping_meta, null)
    return [d?.city, d?.state].filter(Boolean).join(', ') || 'Sin dirección'
  }
  // AUXILIAR (Blanca): la guía de paquetería la genera Almacén. En vez de un botón que la lleva a un aviso, lo dice aquí.
  const leTocaAAlmacen = (o: Caso) => role === 'packing' && o.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(o)) === 'paqueteria'
  const pasoDe = (o: Caso) => (leTocaAAlmacen(o) ? { texto: 'Espera la guía', pill: 'p-neu' } : o.__accion.tipo === 'preparar' ? { texto: 'Por preparar', pill: 'p-warn' } : o.__accion.tipo === 'despacho' ? { texto: 'Falta darle salida', pill: 'p-blue' } : { texto: 'Preparado', pill: 'p-ok' })
  // En el celular el detalle es una hoja: se cierra antes de abrir la ventana de la acción (no se enciman dos capas).
  const accion = (o: Caso, que: 'preparar' | 'enviar') => { if (!ancho) setSel(null); if (que === 'preparar') setPreparar(o); else setEnviar(o) }
  const boton = (o: Caso) => {
    const ent = entregaDe(o); const envio = envioDe[o.id]
    if (leTocaAAlmacen(o)) return <span className="hoy-le-toca" data-testid={`hoy-le-toca-${o.id}`}>Le toca a Alberto: generar la guía. Déjalo empacado y listo.</span>
    return o.__accion.tipo === 'preparar'
      ? <button className="btn hoy-accion" type="button" onClick={() => accion(o, 'preparar')} data-testid={`hoy-preparar-${o.id}`}><Icon name="layers" /> Preparar pedido</button>
      : o.__accion.tipo === 'despacho' && envio
      ? <button className="btn hoy-accion" type="button" disabled={despachando === o.id} onClick={() => void despachar(o, envio)} data-testid={`hoy-despachar-${o.id}`}><Icon name="truck" /> {despachando === o.id ? 'Despachando…' : 'Ya le entregué la carga: despachar'}</button>
      : <button className="btn hoy-accion" type="button" onClick={() => accion(o, 'enviar')} data-testid={`hoy-enviar-${o.id}`}><Icon name="truck" /> {textoSiguientePaso(ent ? metodoSugerido(ent) : null)}</button>
  }
  const cuerpo = (o: Caso) => {
    const dir = orderAddress(o.shipping_meta, null)
    const ent = entregaDe(o); const envio = envioDe[o.id]; const paso = pasoDe(o)
    const recoge = ent?.tipo === 'recoge' || ent?.tipo === 'mostrador'
    return (
      <div className="hoy-detalle-cuerpo" data-testid={`hoy-detalle-${o.id}`}>
        <div className="hoy-detalle-banda">
          <div className="hoy-detalle-folio"><span className="mono">{o.external_ref}</span><span className={'hoy-pago ' + pagoCorto(o).c}>{pagoCorto(o).t}</span></div>
          <div className="hoy-detalle-nombre">{nombreDe(o)}</div>
          <div className="hoy-detalle-sub"><span className={'pill ' + paso.pill}>{o.__accion.tipo === 'despacho' ? `Con ${driverName(envio?.driver_id ?? null)} · falta darle salida` : paso.texto}</span></div>
        </div>
        <EntregaPill e={ent} />
        {o.__accion.tipo === 'preparar' && (() => {
          const planes = lotesDe(o)
          const filas = planes.flatMap((pl) => pl.allocations.map((a) => ({ k: pl.item.id + a.lot.id, prod: byId[pl.item.product_id ?? '']?.name ?? 'Producto', lote: a.lot.lot_code, qty: numeroVista(byId[pl.item.product_id ?? ''], a.qty) })))
          const faltan = planes.filter((pl) => pl.shortfall > 0)
          return (
            <div data-testid={`hoy-lotes-${o.id}`}>
              <h4>Lotes que se descuentan</h4>
              <div className="hoy-lotes-nota">El que caduca primero sale primero.</div>
              {filas.map((f) => <div key={f.k} className="hoy-lote-fila"><span>{f.prod}</span><span className="mono">{f.lote}</span><b>{f.qty}</b></div>)}
              {faltan.map((pl) => <div key={'f' + pl.item.id} className="hoy-lote-falta" role="alert">Falta existencia de {byId[pl.item.product_id ?? '']?.name ?? 'un producto'}: {numeroVista(byId[pl.item.product_id ?? ''], pl.shortfall)}</div>)}
            </div>
          )
        })()}
        <div>
          <h4>Productos a empacar</h4>
          {o.items.map((it) => <div key={it.id} className="hoy-detalle-prod"><b>{cantidadVista(byId[it.product_id ?? ''], it.qty)}</b> × {byId[it.product_id ?? '']?.name ?? 'Producto'}{/* CAJAS-MEDIOS */}</div>)}
        </div>
        <div>
          <h4>{recoge ? 'Entrega' : 'Dirección'}</h4>
          <div className="hoy-detalle-dir">{recoge ? ent?.texto : dir ? formatAddress(dir) : <span style={{ color: 'var(--warn)' }}>Sin dirección en el pedido</span>}{dir?.refs ? `\nRef.: ${dir.refs}` : ''}{dir?.phone ? `\nTel: ${dir.phone}` : ''}</div>
        </div>
        {errDespacho[o.id] && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)' }}>{errDespacho[o.id]}</div>}
      </div>
    )
  }
  const filaRecoger = (o: OrderWithItems) => <FilaRecoger o={o} nombreProducto={(id) => byId[id]?.name ?? 'Producto'} producto={(id) => byId[id]} />
  const renglon = (clave: string, o: OrderWithItems, paso: { texto: string; pill: string }, deshabilitado = false) => (
    <button key={clave} type="button" className={'hoy-fila' + (elegido === clave ? ' hoy-fila--sel' : '') + (deshabilitado ? ' hoy-fila--espera' : '')} aria-pressed={elegido === clave} onClick={() => setSel(clave)} data-testid={`hoy-caso-${o.id}`}>
      <span className="hoy-fila-ped">
        <b>{nombreDe(o)}</b>
        <span className="mono">{o.external_ref}{!ancho ? ` · ${lugarDe(o)}` : ''}</span>
        {debioSalir(o) && <span className="hoy-renglon-atraso">{debioSalir(o)}</span>}
      </span>
      <span className="hoy-fila-ent" data-label="Entrega">{entregaCorta(o)}</span>
      <span className={'hoy-fila-pago hoy-pago ' + pagoCorto(o).c} data-label="Pago">{pagoCorto(o).t}</span>
      <span className="hoy-fila-cajas mono" data-label="Cajas">{cajasDe(o)}</span>
      <span className={'pill ' + paso.pill} data-testid="hoy-paso">{paso.texto}</span>
    </button>
  )
  // INICIO ESTILO TABLERO (2 dic 2026, Alberto: «algo así, a nuestro estilo»): cinco tarjetas arriba que filtran la
  // lista; la lista con columnas (pedido, entrega, pago, cajas) y el pedido elegido al lado con los lotes que se
  // descuentan; abajo las entregas locales de hoy. Cada botón hace lo de siempre.
  const tab = (clave: 'preparar' | 'salir' | 'camino' | 'recoger', titulo: string, n: number, pie: string) => (
    <button type="button" className={'hoy-tab' + (filtro === clave ? ' on' : '')} aria-pressed={filtro === clave} onClick={() => setFiltro(filtro === clave ? 'todos' : clave)} data-testid={`hoy-filtro-${clave}`}>
      <span className="hoy-tab-t">{titulo}</span><b className="hoy-tab-n">{n}</b><span className="hoy-tab-p">{pie}</span>
    </button>
  )
  const tituloLista = filtro === 'preparar' ? 'Preparar' : filtro === 'salir' ? 'Por enviar' : filtro === 'camino' ? 'En camino' : filtro === 'recoger' ? 'Para recoger' : filtro === 'atrasados' ? 'Atrasados' : 'La fila de hoy'
  const verEspera = (filtro === 'todos' || filtro === 'preparar') && esperanCobro.length > 0
  const hayFilas = claves.length > 0 || verEspera
  const ESTADO_LOCAL: Record<string, { t: string; c: string }> = { delivered: { t: 'Entregado', c: 'hoy-pago--ok' }, fulfilled: { t: 'Entregado', c: 'hoy-pago--ok' }, shipped: { t: 'En ruta', c: 'hoy-pago--azul' }, packed: { t: 'Empacado', c: 'hoy-pago--azul' } }
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="hoy-tabs" role="group" aria-label="Lo de hoy">
        {tab('preparar', 'Preparar', nPreparar, esperanCobro.length ? `${esperanCobro.length} espera${esperanCobro.length === 1 ? '' : 'n'} cobro` : 'listos para empacar')}
        {tab('salir', 'Por enviar', nSalir, rec ? `recolección ${rec.ready}–${rec.close}` : sinGuia ? `${sinGuia} sin guía` : 'listos para salir')}
        {tab('camino', 'En camino', enCamino.length, conChofer.length ? (choferes.length === 1 ? `${conChofer.length} con ${driverName(choferes[0])}` : `${conChofer.length} con chofer`) : 'sin confirmar entrega')}
        {tab('recoger', 'Para recoger', recoger.length, 'se recoge en sucursal')}
        <button type="button" className={'hoy-tab hoy-tab--caduca' + (porCaducar.length ? ' alerta' : '')} onClick={() => setScreen('caduc')} data-testid="hoy-filtro-caducar">
          <span className="hoy-tab-t">Por caducar</span><b className="hoy-tab-n">{porCaducar.length}</b><span className="hoy-tab-p">{porCaducar.length ? (porCaducar[0] < 0 ? 'ya hay caducados' : porCaducar[0] === 0 ? 'el primero caduca hoy' : `el primero en ${porCaducar[0]} días`) : 'nada en 60 días'}</span>
        </button>
      </div>
      {/* UN solo aviso de atraso, en vez de pintar de rojo cada grupo. */}
      {nAtrasados > 0 && filtro !== 'atrasados' && (
        <div className="hoy-atraso" role="status" data-testid="hoy-atraso">
          <Icon name="clock" />
          <span><b>{nAtrasados} {nAtrasados === 1 ? 'pedido ya pasó' : 'pedidos ya pasaron'} su fecha de salida.</b> Si ya {nAtrasados === 1 ? 'salió' : 'salieron'}, falta registrarlo.</span>
          <button type="button" className="btn ghost sm" onClick={() => setFiltro('atrasados')} data-testid="hoy-atraso-ver">Ver solo esos</button>
        </div>
      )}
      <div className="card hoy-panel">
        <div className="hoy-panel-cab">
          <b>{tituloLista}</b>
          {filtro !== 'todos' && <button type="button" className="fchip" onClick={() => setFiltro('todos')} data-testid="hoy-filtro-todos">Ver todo <b>{total}</b></button>}
          {filtro === 'todos' && <span className="fchip on" data-testid="hoy-filtro-todos">Todos <b>{total}</b></span>}
          {nAtrasados > 0 && <span className="fchip fchip--aviso" data-testid="hoy-filtro-atrasados" onClick={() => setFiltro('atrasados')} role="button" tabIndex={0}>Atrasados <b>{nAtrasados}</b></span>}
          <span className="hoy-panel-orden">Orden: hora de salida</span>
        </div>
        {!hayFilas ? (
          <Vacio icono="check" titulo={filtro === 'todos' ? 'Nada pendiente por ahora.' : 'Nada en esta parte.'} pista={filtro === 'todos' ? 'Los pedidos pagados aparecen aquí para prepararlos y enviarlos.' : 'Toca «Ver todo» para ver la fila completa.'} />
        ) : (
          <div className={'hoy-md' + (ancho ? '' : ' hoy-md--solo')}>
            <div className="hoy-lista" data-testid="hoy-lista">
              {ancho && <div className="hoy-fila hoy-fila--cab" aria-hidden="true"><span>Pedido</span><span>Entrega</span><span>Pago</span><span>Cajas</span><span /></div>}
              {grupos.map((g) => (
                <React.Fragment key={g.titulo + g.items[0].id}>
                  <div className="hoy-grupo" data-testid="hoy-grupo"><Icon name="clock" /> {g.titulo} <span>({g.items.length})</span>{(() => {
                    // Los que ya están preparados y se vendieron con chofer, todavía sin asignar. Con dos o más, un solo botón.
                    const listos = g.items.filter((o) => o.__accion.tipo === 'enviar' && metodoSugerido(entregaDe(o)) === 'chofer')
                    return listos.length >= 2 ? <button type="button" className="btn sm hoy-lote" onClick={() => setLote({ pedidos: listos, salida: g.titulo })} data-testid="hoy-lote">Entregar los {listos.length} al chofer</button> : null
                  })()}</div>
                  {g.items.map((o) => renglon(o.id, o, pasoDe(o)))}
                </React.Fragment>
              ))}
              {verEspera && (
                <>
                  <div className="hoy-grupo" data-testid="hoy-grupo-espera"><Icon name="clock" /> Esperan el cobro para prepararse <span>({esperanCobro.length})</span></div>
                  {esperanCobro.map((o) => <div key={'e' + o.id} className="hoy-fila hoy-fila--espera" data-testid={`hoy-espera-${o.id}`}>
                    <span className="hoy-fila-ped"><b>{nombreDe(o)}</b><span className="mono">{o.external_ref}</span></span>
                    <span className="hoy-fila-ent">{entregaCorta(o)}</span>
                    <span className={'hoy-fila-pago hoy-pago ' + pagoCorto(o).c}>{pagoCorto(o).t}</span>
                    <span className="hoy-fila-cajas mono">{cajasDe(o)}</span>
                    <span className="pill p-neu">Espera cobro</span>
                  </div>)}
                </>
              )}
              {verRecoger && (
                <>
                  <div className="hoy-grupo" data-testid="hoy-grupo-recoger"><Icon name="box" /> Esperan a que el cliente los recoja <span>({recoger.length})</span></div>
                  {recoger.map((o) => renglon('r:' + o.id, o, { texto: 'Listo para recoger', pill: 'p-ok' }))}
                </>
              )}
              {verCamino && (
                <>
                  <div className="hoy-grupo" data-testid="hoy-grupo-camino"><Icon name="truck" /> En camino, sin confirmar entrega <span>({enCamino.length})</span></div>
                  {enCamino.map((o) => renglon('c:' + o.id, o, { texto: envioDe[o.id]?.driver_id ? `Con ${driverName(envioDe[o.id]?.driver_id ?? null)}` : envioDe[o.id]?.tracking_number ? 'Con guía' : 'En camino', pill: 'p-blue' }))}
                </>
              )}
            </div>
            {ancho && (
              <aside className="hoy-detalle" data-testid="hoy-detalle" aria-label="Pedido elegido">
                {pedido ? <>{cuerpo(pedido)}<div className="hoy-detalle-accion">{boton(pedido)}</div></> : porRecoger ? filaRecoger(porRecoger) : camino ? <div className="hoy-detalle-cuerpo"><div className="hoy-detalle-banda"><div className="hoy-detalle-folio"><span className="mono">{camino.external_ref}</span></div><div className="hoy-detalle-nombre">{nombreDe(camino)}</div></div><EntregaPill e={entregaDe(camino)} /><button type="button" className="btn ghost" onClick={() => setScreen('seguimiento')}>Ver seguimiento</button></div> : null}
              </aside>
            )}
          </div>
        )}
      </div>
      {!ancho && (
        <Hoja abierta={!!(pedido || porRecoger)} onCerrar={() => setSel(null)} titulo={pedido ? `Pedido ${pedido.external_ref ?? ''}` : 'Para recoger'} pie={pedido ? boton(pedido) : undefined} testid="hoy-hoja">
          {pedido ? cuerpo(pedido) : porRecoger ? filaRecoger(porRecoger) : null}
        </Hoja>
      )}

      <div className="card hoy-panel" data-testid="hoy-entregas-locales">
        <div className="hoy-panel-cab">
          <b>Entregas locales de hoy</b>
          <button type="button" className="hoy-link" onClick={() => setScreen('agenda_entregas')} data-testid="hoy-ver-horarios">Ver horarios de la semana</button>
        </div>
        {agenda.error ? <div className="hoy-locales-vacio">No se pudo leer la agenda.</div>
          : !agenda.data ? <div className="hoy-locales-vacio">Cargando…</div>
          : entregasHoy.length === 0 ? <div className="hoy-locales-vacio">No hay entregas locales agendadas para hoy.</div>
          : entregasHoy.map((e) => {
            const est = ESTADO_LOCAL[e.envio_estado === 'delivered' ? 'delivered' : e.estado_pedido ?? ''] ?? { t: e.pagado ? 'Por preparar' : 'Espera cobro', c: 'hoy-pago--warn' }
            return (
              <div key={e.order_id} className="hoy-local" data-testid={`hoy-local-${e.order_id}`}>
                <b className="hoy-local-h">{e.inicio}</b>
                <span className="hoy-local-c">{capitalizarNombre(e.cliente) || e.cliente}</span>
                <span className="hoy-local-d">{[e.direccion?.cp ? `CP ${e.direccion.cp}` : null, e.chofer ? `chofer ${e.chofer}` : null].filter(Boolean).join(', ') || '—'}</span>
                <span className={'hoy-pago ' + est.c}>{est.t}</span>
              </div>
            )
          })}
      </div>
      {preparar && <SurtirModal order={preparar} productsById={byId} onClose={() => setPreparar(null)} />}
      {enviar && <AsignarModal order={enviar} onClose={() => setEnviar(null)} />}
      {lote && <EntregarLote pedidos={lote.pedidos} salida={lote.salida} quien={user?.name ?? 'Almacén'} onCerrar={() => setLote(null)} />}
    </div>
  )
}
