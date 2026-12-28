// Cola de empaque: pedidos en estado "Empacado" (surtidos por Almacén), listos
// para enviar. Asignar envío por paquetería (carrier+guía) o chofer propio.
// Al asignar se crea el shipment y el pedido pasa a "En camino".
import { PaquetesDelPedido } from '../../app/PaquetesDelPedido'
import type { Shipment } from '../../data/types'
import { ContactoCliente } from '../../app/ContactoCliente'
import { clienteDePedido } from '../../data/mock/profiles'   // nombre del cliente junto al folio
import { choferSugerido, leerUltimoChofer, recordarChofer, textoSiguientePaso } from '../../data/ops/entregarChofer'   // ALMACÉN · entregar al chofer en un paso
import { Vacio } from '../../app/EmptyState'
import { ListaInicio } from '../home/primitives'   // 15 dic · listas sin scroll interno: 5 y «Ver los N restantes»
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { fmtDate, money } from '../../lib/format'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useShipments } from '../../data/hooks/useShipments'
import { markShipped } from '../../data/store/ordersStore'
import { getDrivers, driverName, nombreRepartidor } from '../../data/mock/shipments'
import { envioVigente, cantidadQueSale } from '../../data/ops/seguimiento'
import { AvisoParcial } from '../../app/AvisoParcial'   // ENTREGAS PARCIALES
import { quoteShipment, createShipmentReal, estadoEstafeta, NOMBRE_PROVEEDOR, type RateQuote, type LabelResult, type ProveedorPaqueteria } from '../../data/shipping/provider'
import { envioYaRegistrado } from '../../data/store/shipmentsStore'   // reintento tras un corte

// PAQ-SIMPLE · con qué se hace la guía: DHL (API), Estafeta (manual por ahora) o T1 (agregador).
// PAQ-AUTOBÚS (24 nov 2026) · ETN, Unidos de Sinaloa y Norte de Sinaloa: guía manual, igual que Estafeta.
type GuiaCon = ProveedorPaqueteria | PaqManual
const GUIAS_CON: GuiaCon[] = ['dhl', 'estafeta', 'etn', 'tus', 'tns', 't1']
const NOMBRE_GUIA: Record<GuiaCon, string> = { ...NOMBRE_PROVEEDOR, estafeta: 'Estafeta (guía manual)', etn: 'ETN (manual)', tus: 'Unidos de Sinaloa (manual)', tns: 'Norte de Sinaloa (manual)', t1: 'T1 Envíos (manual)' }
import { lugarCorto, orderAddress } from '../../data/ops/shippingAddress'
import { esTerminal, textoTerminal } from '../../data/ops/terminalAutobus'   // AUTOBÚS SOLO CIUDAD
import { shipperFromCompany } from '../../data/shipping/shipper'
import { currentCompany } from '../../data/store/companyStore'
import { missingForShipment } from '../../data/shipping/validate'
import { cpSugerido, faltantesEntrega, receptorParaGuia } from '../../data/shipping/entregaGuia'
import type { LogisticsPackage, Receiver } from '../../data/shipping/model'
import type { ProductSafe } from '../../data/types'
import { BotonRemision } from './Remision'
import { BotonRegresarAPreparar } from './RegresarAPreparar'   // 4 dic · Alberto: deshacer «preparado» si se equivocó
import { regresableAPreparar } from '../../data/ops/regresarAPreparar'
import { useRole, useRoleOpcional } from '../../auth/RoleContext'
import { CancelOrderModal } from '../../app/CancelOrderModal'
import { AvisoCancelacion, SolicitarCancelacion } from '../../app/Cancelacion'
import { solicitudDe, useSolicitudesCancelacion } from '../../data/ops/cancelacionSolicitud'
import { NOMBRE_PAQUETERIA, esAutobusConChofer, fechasDelPedido, medioDePreparar, promesaDe, resumenPaqueteria, salidaDePedido, textoLlevarACentral, type EntregaPedido } from '../../data/ops/entrega'
import { envioDeChofer } from '../../data/ops/autobusCentral'   // AUTOBÚS CON HORARIO · el chofer lo lleva a la central
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { sinServiciosExcluidos } from '../../../../../supabase/functions/_shared/cotizarEnvio'   // PAQ-SIMPLE · la MISMA lista de servicios prohibidos que el servidor
import { ocultoEnAlmacen, useNotasAbiertas } from '../../data/ops/notasPedido'
import { leerGuiaPdf, nombreEnGuia, type GuiaLeida } from '../../lib/leerGuiaPdf'   // 4 dic · subir la guía en PDF y que la detecte
import { SucursalDhlPicker, AvisosRecibe } from '../../app/SucursalDhl'   // QUIÉN RECIBE Y OCURRE (28 dic 2026)
import { buscarSucursalesDhl, type SucursalDhl } from '../../data/shipping/provider'
import { revisarQuienRecibe, conSucursal } from '../../../../../supabase/functions/_shared/quienRecibe'
import { imprimirPdf } from '../../lib/imprimirPdf'   // 7 dic · al subirla sale para imprimir
// En diferido a propósito: ese archivo importa de aquí (la ventana de la guía), y así no quedan dos módulos
// importándose en círculo.
const GuiaAntesDeEmpacar = lazy(() => import('./GuiaAntesDeEmpacar').then((m) => ({ default: m.GuiaAntesDeEmpacar })))
import { AnularGuia, CORREGIR_GUIA_EMPACADO } from './Guias'
import { FiltroPaqueteria } from '../../app/FiltroPaqueteria'   // 8 dic · corregir una guía equivocada antes de la salida
import { PAQ_MANUALES, esPaqManual, guardarEtiquetaSubida, registrarGuiaManual, urlRastreoEstafeta, validarCostoGuia, validarGuiaManual, type PaqManual, NOMBRE_CON_API, registrarGuiaFuera, validarGuiaFuera, type ProveedorConApi } from '../../data/shipping/estafeta'
import { listarEmpaques, medidasTexto, type Empaque } from '../../data/ops/empaques'
// INSUMOS · CONSUMO AL EMPACAR (28 dic 2026, David): el empaque que se elige aquí y los geles que se capturan se
// descuentan solos cuando la guía queda registrada. Nunca detiene el empaque: si falla, el pedido sigue su camino.
import { consumoDelPedido, gelesDelCatalogo, type Insumo } from '../../data/ops/insumos'
import { cantidadVista } from '../../lib/cajas'
import { ListaDetalle } from '../../app/ListaDetalle'
import { capitalizarNombre } from '../../lib/nombres'
import { archivoGuiaCliente, envioDePaquete, extrasDe, extrasSinGuia, lugarDe, nombrePaqueteriaExtra, pedidoDePaquete, type EnvioExtra } from '../../data/ops/enviosExtra'   // ENVÍOS EXTRA

// Destinatario REAL del pedido: sale del snapshot autoritativo del pedido
// (shipping_meta.address + customer). NUNCA de mock ni con CP placeholder; si
// falta un dato obligatorio, la validación lo bloquea con el detalle exacto.
function receiverOf(order: OrderWithItems): Receiver {
  const meta = (order.shipping_meta ?? {}) as { customer?: { name?: string; phone?: string | null } | null }
  const address = orderAddress(order.shipping_meta, null) ?? { line1: '' }
  // QUIÉN RECIBE (8 dic 2026, Alejandra): la guía va a nombre de quien recibe cuando el domicilio lo trae.
  const name = (address as { contact?: string }).contact?.trim() || meta.customer?.name || ''
  return { name, address: { ...address, phone: address.phone ?? meta.customer?.phone ?? '' } }
}

// ENT-3 · La entrega que se prometió al crear el pedido (tipo, paquetería, salida y llegada) manda en Empaque:
// ordena la cola por el día de salida y preselecciona el método; nunca se inventa otra fecha.
export function entregaDe(order: OrderWithItems): EntregaPedido | null {
  const m = order.shipping_meta && typeof order.shipping_meta === 'object' ? (order.shipping_meta as { entrega?: EntregaPedido | null }) : null
  return m?.entrega ?? null
}
export function ordenarPorSalida<T extends OrderWithItems>(lista: T[]): T[] {
  // HORA DE SALIDA (26 nov 2026): dentro del mismo día, primero lo que sale más temprano (horario del chofer / corte).
  const clave = (o: T) => salidaDePedido(entregaDe(o), '0000-00-00')?.orden ?? '9999-12-31T23:59'
  return [...lista].sort((a, b) => {
    const ea = clave(a), eb = clave(b)
    return ea < eb ? -1 : ea > eb ? 1 : (a.created_at ?? '') < (b.created_at ?? '') ? -1 : 1
  })
}
/** GUÍA SIN SALIDA (7 dic 2026, Alberto): empacado, con guía de paquetería guardada y todavía sin salida. */
export function conGuiaSinSalida(o: { status?: string | null }, env: Shipment | undefined | null): boolean {
  return o.status === 'packed' && !!env && !env.driver_id && !!env.tracking_number && env.status !== 'cancelado' && env.status !== 'por_despachar'
}
export function metodoSugerido(e: EntregaPedido | null): Method {
  if (!e) return 'paqueteria'
  // LO LLEVA UN ASESOR (8 dic 2026, Alberto: «si ella lo va a llevar, que salga como chofer»): va como su chofer; ella
  // confirma la carga, marca entregado con evidencia y registra el cobro en «Mis entregas».
  if (e.lleva_asesor) return 'chofer'
  // AUTOBÚS CON HORARIO (4 dic 2026) · ETN / Unidos / Norte de Sinaloa con horario: los lleva el chofer a la central.
  return e.tipo === 'recoge' || e.tipo === 'mostrador' ? 'recoge' : e.paqueteria === 'chofer' || (esAutobusConChofer(e) && !!e.horario) ? 'chofer' : 'paqueteria'
}
const hoyLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mazatlan', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

/** FECHAS DEL PEDIDO (15 dic 2026, David: «todo aplastado y con la misma jerarquía»). Franja con cada dato en su
 *  casilla: el nombre pequeño arriba y la fecha grande abajo. Lo atrasado se ve en rojo de un vistazo. */
export function EntregaPill({ e, sinSalida, pedidoEl, porDefinir }: { e: EntregaPedido | null
  /** ENVÍO POR DEFINIR (16 dic 2026, Toño): mientras no se confirme, sale y llega dicen «Por definir». */
  porDefinir?: boolean
  /** La fila del día ya dice cuándo sale en el encabezado del grupo: dentro de la tarjeta no se repite. */
  sinSalida?: boolean
  /** Fecha en que se hizo el pedido (created_at). */
  pedidoEl?: string | null }) {
  const corte = useCorteEntrega()
  if (!e) return null
  const f = fechasDelPedido(e, hoyLocal(), corte)
  if (!f) return null
  const recoge = e.tipo === 'recoge' || e.tipo === 'mostrador'
  if (porDefinir) return (
    <div className="ped-fechas" data-testid="cola-entrega">
      {!sinSalida && <div className="ped-fecha ped-fecha--sale"><span className="ped-fecha-et">Sale</span><b className="ped-fecha-val" data-testid="pedido-por-definir">Por definir</b><span className="ped-fecha-hora">el vendedor confirma</span></div>}
      {f.medio && <div className="ped-fecha"><span className="ped-fecha-et">{recoge ? 'Entrega' : 'Se va por'}</span><b className="ped-fecha-val">{f.medio}</b></div>}
      <div className="ped-fecha"><span className="ped-fecha-et">{recoge ? 'Para recoger' : 'Llega al cliente'}</span><b className="ped-fecha-val">Por definir</b></div>
      {pedidoEl && <div className="ped-fecha"><span className="ped-fecha-et">Lo pidieron</span><b className="ped-fecha-val">{fmtDate(pedidoEl)}</b></div>}
    </div>
  )
  return (
    <div className={'ped-fechas' + (f.estado?.tono === 'dang' ? ' ped-fechas--tarde' : '')} data-testid="cola-entrega">
      {f.sale && !sinSalida && (
        <div className="ped-fecha ped-fecha--sale">
          <span className="ped-fecha-et">{f.sale.etiqueta}{f.estado && <span className={'pill ped-fecha-estado p-' + f.estado.tono} data-testid="pedido-salida">{f.estado.texto}</span>}</span>
          <b className="ped-fecha-val">{f.sale.dia}</b>
          {f.sale.hora && <span className="ped-fecha-hora">{f.sale.hora}</span>}
        </div>
      )}
      {f.medio && <div className="ped-fecha"><span className="ped-fecha-et">{recoge ? 'Entrega' : 'Se va por'}</span><b className="ped-fecha-val">{f.medio}</b>{e.flete ? <span className="ped-fecha-hora">flete {money(e.flete)}</span> : null}</div>}
      {f.llega && <div className="ped-fecha"><span className="ped-fecha-et">{recoge ? 'Para recoger' : 'Llega al cliente'}</span><b className="ped-fecha-val">{f.llega}</b></div>}
      {pedidoEl && <div className="ped-fecha"><span className="ped-fecha-et">Lo pidieron</span><b className="ped-fecha-val">{fmtDate(pedidoEl)}</b></div>}
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '10px 12px', border: '1px solid var(--line)',
  borderRadius: 11, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)',
}
const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em',
  textTransform: 'uppercase', color: 'var(--ink-3)', margin: '0 0 6px',
}

/** Pedido que todavía se está empacando y va por paquetería: a ese se le puede adelantar la guía (28 dic 2026). No
 *  entran los detenidos por una nota de Ventas («no darle salida»), ni los de chofer o los que el cliente recoge. */
export function seEstaEmpacando(o: OrderWithItems, nota?: { esperar?: boolean; porDefinir?: boolean } | null): boolean {
  if (ocultoEnAlmacen(nota as never, o.status)) return false
  if (!['pending_payment', 'paid', 'picking'].includes(o.status ?? '')) return false
  const e = entregaDe(o)
  return !!e && metodoSugerido(e) === 'paqueteria'
}

export function Cola() {
  const { data: orders } = useAllOrders()
  const notasPD = useNotasAbiertas()   // ENVÍO POR DEFINIR (16 dic 2026): las fechas dicen «Por definir»
  const { data: products } = useProducts()
  const { data: shipments = [], dispatchShipment } = useShipments()
  const [active, setActive] = useState<OrderWithItems | null>(null)
  // CANCELACIÓN · Dirección cancela directo; los demás la solicitan. Con una solicitud pendiente no se envía.
  const { role, user } = useRole()
  // Ya asignado a un chofer y esperando salida: se despacha desde aquí (no se vuelve a asignar: eso duplicaba el envío).
  const [despachando, setDespachando] = useState<string | null>(null)
  const [errDespacho, setErrDespacho] = useState<Record<string, string>>({})
  const despachar = async (o: OrderWithItems, shipmentId: string, driverId: string) => {
    setDespachando(o.id); setErrDespacho((m) => ({ ...m, [o.id]: '' }))
    const folio = o.external_ref ?? o.id
    const d = await dispatchShipment(shipmentId, user?.name ?? 'Almacén', folio)
    const e = d.ok ? await markShipped(o.id, { method: 'chofer', driver: driverName(driverId), driver_id: driverId }) : d
    setDespachando(null)
    if (!e.ok) setErrDespacho((m) => ({ ...m, [o.id]: d.ok ? `La carga salió, pero el pedido NO pasó a En camino. ${e.error}` : `NO se despachó. ${e.error}` }))
  }
  // GUÍA SIN SALIDA · la paquetería ya se lo llevó: el pedido pasa a «En camino» con su guía.
  const darSalidaGuia = async (o: OrderWithItems, env: Shipment) => {
    setDespachando(o.id); setErrDespacho((m) => ({ ...m, [o.id]: '' }))
    const e = await markShipped(o.id, { method: 'paqueteria', carrier: env.carrier ?? null, tracking: env.tracking_number ?? null })
    setDespachando(null)
    if (!e.ok) setErrDespacho((m) => ({ ...m, [o.id]: `NO se le dio salida. ${e.error}` }))
  }
  const esDireccion = role === 'admin'
  const solicitudes = useSolicitudesCancelacion()
  const [cancelando, setCancelando] = useState<OrderWithItems | null>(null)
  const corte = useCorteEntrega()

  const byId = useMemo(() => {
    const m: Record<string, ProductSafe | undefined> = {}
    products.forEach((p) => (m[p.id] = p))
    return m
  }, [products])

  // ENVÍOS EXTRA · también se queda el pedido cuyo principal ya salió pero tiene envíos extra sin guía
  const queue = ordenarPorSalida(orders.filter((o) => !ocultoEnAlmacen(notasPD[o.id], o.status) && (o.status === 'packed' || (o.status === 'shipped' && extrasSinGuia(o, shipments).length > 0))))   // DETENIDOS (18 dic): no se muestran   // ENT-3 · primero lo que debe salir antes
  const [extraActivo, setExtraActivo] = useState<{ order: OrderWithItems; extra: EnvioExtra } | null>(null)
  // 8 dic 2026 · mismo filtro por paquetería que Preparar (David: «en donde aplique pon así también»).
  const [medioFiltro, setMedioFiltro] = useState('todos')
  const medioCola = (o: OrderWithItems) => medioDePreparar(entregaDe(o) as never)
  const filtrada = medioFiltro === 'todos' ? queue : queue.filter((o) => medioCola(o).nombre === medioFiltro)
  // LA GUÍA SIN ESPERAR A QUE SE EMPAQUE (28 dic 2026, David: «en Por enviar que deje subir la guía aunque Blanca siga
  // empacando, que una vez subida la guía Blanca la pueda imprimir»). Esta pantalla solo enseñaba lo ya preparado, así
  // que para adelantar la guía había que irse a Preparar o al Inicio de Almacén. Ahora los que siguen en el empaque
  // salen aquí abajo: Alberto les carga la guía desde donde ya está parado y quien empaca la imprime en cuanto esté.
  const empacando = ordenarPorSalida(orders.filter((o) => seEstaEmpacando(o, notasPD[o.id])))

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="eyebrow crumb">Envíos · Por enviar</div>

      {queue.length === 0 && empacando.length > 0 ? (
        <div className="ms">Nada preparado todavía. Abajo están los que siguen en el empaque: a esos ya se les puede cargar la guía.</div>
      ) : queue.length === 0 ? (
        <Vacio icono="pkg" titulo="No hay pedidos preparados por enviar." pista="Cuando prepares un pedido, llega aquí." />
      ) : (
        /* LISTA + DETALLE (27 nov 2026): antes era una tarjeta grande por pedido con tres botones cada una. Ahora los
           pedidos van en renglones cortos y el elegido se abre al lado (en el celular, debajo de su renglón), con los
           mismos botones de siempre. */
        <>
        <FiltroPaqueteria items={queue} medioDe={medioCola} valor={medioFiltro} onCambio={setMedioFiltro} testid="cola-medios" />
        {filtrada.length === 0 && <Vacio icono="check" titulo={`No hay pedidos de ${medioFiltro} por enviar.`} pista="Toca «Todos» para ver los demás." />}
        <ListaDetalle
          testid="cola" items={filtrada} clave={(o) => o.id}
          renglon={(o) => {
            const e = entregaDe(o); const sal = e ? salidaDePedido(e, hoyLocal(), corte) : null; const env = envioVigente(shipments, o.id)
            const d = orderAddress(o.shipping_meta, null)
            const lugar = e?.lleva_asesor ? `Lo lleva ${e.lleva_asesor.nombre ?? 'el asesor'}${e.lleva_asesor.hora ? ` (pasa a las ${e.lleva_asesor.hora})` : ''} · ${lugarCorto(d)}` : e?.tipo === 'recoge' || e?.tipo === 'mostrador' ? 'Recoge en sucursal' : lugarCorto(d)
            const conChofer = o.status === 'packed' && env && env.status === 'por_despachar' && env.driver_id
            const conGuia = conGuiaSinSalida(o, env)
            return {
              titulo: capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name,
              sub: <><span className="mono">{o.external_ref}</span> · {o.items.length} producto{o.items.length === 1 ? '' : 's'}{lugar ? ` · ${lugar}` : ''}</>,
              nota: sal ? `${sal.etiqueta}${esAutobusConChofer(e) && e?.horario ? ` · chofer · ${textoLlevarACentral(e.paqueteria, (d as { city?: string } | null)?.city)}` : e?.tipo === 'foraneo' && e.paqueteria ? ` · ${NOMBRE_PAQUETERIA[e.paqueteria] ?? e.texto}` : e?.tipo === 'local' ? ' · chofer' : ''}` : undefined,
              aviso: sal?.cuando === 'atrasado',
              pill: solicitudDe(solicitudes, o.id) ? { texto: 'Cancelación pedida', clase: 'p-dang' } : o.status === 'shipped' ? { texto: 'Falta guía extra', clase: 'p-warn' } : conChofer ? { texto: 'Falta darle salida', clase: 'p-blue' } : conGuia ? { texto: 'Con guía · falta salida', clase: 'p-blue' } : { texto: 'Preparado', clase: 'p-ok' },
            }
          }}
          detalle={(o) => { const sol = solicitudDe(solicitudes, o.id); return (
          <div className="hoy-detalle-cuerpo" data-testid={`cola-detalle-${o.id}`}>
            <div className="hoy-detalle-cab">
              <div className="hoy-detalle-nombre">{capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name}</div>
              <div className="hoy-detalle-sub">
                <span className="mono">{o.external_ref}</span>
                {o.status === 'shipped' ? <span className="pill p-green"><span className="d" /> Principal enviado</span> : <span className="pill p-ok">Preparado</span>}
              </div>
            </div>
            <EntregaPill e={entregaDe(o)} pedidoEl={o.created_at} porDefinir={!!notasPD[o.id]?.porDefinir} />
            <PaquetesDelPedido o={o} />
            <div>
              <h4>{extrasDe(o).length ? 'Productos (todo el pedido)' : 'Productos'}</h4>
            {o.items.filter((it) => cantidadQueSale(o, it) > 0).map((it) => (
              <div key={it.id} className="coitem">
                <span>{byId[it.product_id ?? '']?.name ?? 'Producto'} <span style={{ color: 'var(--ink-3)' }}>×{cantidadVista(byId[it.product_id ?? ''], cantidadQueSale(o, it))}</span></span>{/* CAJAS-MEDIOS */}
                <span className="mono">{money((it.unit_price ?? 0) * it.qty)}</span>
              </div>
            ))}
            </div>
            <AvisoParcial o={o} nombre={(id) => byId[id]?.name ?? 'Producto'} />
            <ContactoCliente orderId={o.id} />
            {extrasDe(o).length > 0 && (
              <div data-testid="cola-extras" style={{ marginTop: 10, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12, display: 'grid', gap: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700 }}>{extrasDe(o).length === 1 ? '1 envío extra' : `${extrasDe(o).length} envíos extra`} · una guía por cada uno{o.status !== 'shipped' ? ' (el principal lleva lo demás)' : ''}</div>
                {extrasDe(o).map((x) => { const env = envioDePaquete(shipments, o.id, x.paquete); return (
                  <div key={x.paquete} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid={`cola-extra-${x.paquete}`}>
                    <span style={{ flex: 1, minWidth: 200, fontSize: 13 }}>
                      <b>Extra {x.paquete} · {lugarDe(x.address)}{nombrePaqueteriaExtra(x.paqueteria) ? ` · ${nombrePaqueteriaExtra(x.paqueteria)}` : ''}</b>{x.contacto ? ` · recibe ${x.contacto}` : ''}{x.guia_cliente ? <span className="pill p-warn" style={{ marginLeft: 6 }} data-testid={`cola-extra-guia-cliente-${x.paquete}`}>Guía del cliente: pídela a Ventas y súbela</span> : null}
                      <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)' }}>{x.lineas.map((l) => `${byId[l.product_id]?.name ?? l.nombre ?? 'Producto'} ×${cantidadVista(byId[l.product_id], l.qty)}`).join(' · ')}</span>
                    </span>
                    {env ? <span className="pill p-green"><span className="d" /> Guía {env.carrier ?? ''} <span className="mono">{env.tracking_number}</span></span>
                      : <button className="btn sm" type="button" disabled={!!sol} onClick={() => setExtraActivo({ order: o, extra: x })} data-testid={`cola-extra-guia-${x.paquete}`}><Icon name="truck" /> Generar guía</button>}
                  </div>
                ) })}
              </div>
            )}
            {sol && <AvisoCancelacion solicitud={sol} esDireccion={esDireccion} />}
            {o.status === 'packed' && (() => { const env = envioVigente(shipments, o.id); return env && env.status === 'por_despachar' && env.driver_id ? (
              <div className="sysnote" style={{ marginTop: 10 }} data-testid="cola-asignado">
                <Icon name="truck" /><span>Asignado a <b>{driverName(env.driver_id)}</b> · por despachar. Cuando le entregues la carga, despáchala.</span>
              </div>
            ) : null })()}
            {(() => { const env = envioVigente(shipments, o.id); return conGuiaSinSalida(o, env) ? (
              <div className="sysnote" style={{ marginTop: 10 }} data-testid="cola-con-guia">
                <Icon name="check" /><span>Ya tiene guía <b>{env!.carrier}</b> <span className="mono">{env!.tracking_number}</span>. Cuando se lo lleve la paquetería, dale salida.</span>
              </div>
            ) : null })()}
            {/* 8 dic 2026 · Alberto: «me equivoqué de guía y no me deja editarla». Se anula y se registra la correcta. */}
            {(() => { const env = envioVigente(shipments, o.id); return CORREGIR_GUIA_EMPACADO && conGuiaSinSalida(o, env) && (env!.paquete ?? 0) === 0 ? (
              <AnularGuia orderId={o.id} guia={env!.tracking_number ?? ''} folio={o.external_ref ?? ''} etiqueta="¿Te equivocaste de guía? Corregirla" />
            ) : null })()}
            {errDespacho[o.id] && <div style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 8 }}>{errDespacho[o.id]}</div>}
            {o.status === 'packed' && <div className="md-detalle-botones">
              {(() => { const env = envioVigente(shipments, o.id); return conGuiaSinSalida(o, env) ? (
                <button className="btn" type="button" disabled={!!sol || despachando === o.id} onClick={() => void darSalidaGuia(o, env!)} data-testid="cola-salida-guia">
                  <Icon name="truck" /> {despachando === o.id ? 'Dando salida…' : 'Ya se lo llevó: dar salida'}
                </button>
              ) : env && env.status === 'por_despachar' && env.driver_id ? (
                <button className="btn" type="button" disabled={!!sol || despachando === o.id} onClick={() => void despachar(o, env.id, env.driver_id!)} data-testid="cola-despachar">
                  <Icon name="truck" /> {despachando === o.id ? 'Despachando…' : 'Ya le entregué la carga: despachar'}
                </button>
              ) : (
                <button className="btn" type="button" onClick={() => setActive(o)} disabled={!!sol} title={sol ? 'Hay una cancelación por resolver' : undefined} data-testid="cola-siguiente">
                  {/* El botón dice el paso que sigue según cómo se vendió (antes «Asignar envío» hasta para el que recoge). */}
                  <Icon name="truck" /> {(() => { const e = entregaDe(o); return textoSiguientePaso(e ? metodoSugerido(e) : null) })()}
                </button>
              ) })()}
              <BotonRemision order={o} className="btn ghost" />
              {!sol && regresableAPreparar(o, shipments) && <BotonRegresarAPreparar orderId={o.id} folio={o.external_ref ?? o.id} />}
              {!sol && (esDireccion
                ? <button className="btn ghost" type="button" style={{ color: 'var(--danger)', marginLeft: 'auto' }} onClick={() => setCancelando(o)} data-testid="btn-cancelar-pedido">Cancelar pedido</button>
                : <span style={{ marginLeft: 'auto' }}><SolicitarCancelacion orderId={o.id} folio={o.external_ref ?? o.id} className="btn ghost" /></span>)}
            </div>}
          </div>
          ) }}
        />
        </>
      )}
      {empacando.length > 0 && (
        <section className="card" style={{ padding: 14 }} data-testid="cola-empacando">
          <h3 style={{ margin: '0 0 2px', fontSize: 15 }}>Todavía se están empacando</h3>
          <div className="ms" style={{ marginBottom: 10 }}>
            No hace falta esperar a que estén listos para hacerles la guía: se carga ahora y queda guardada en el pedido,
            sin darle salida. Quien empaca la ve aquí y la imprime para pegarla a la caja.
          </div>
          {/* 15 dic · regla de David: sin scroll interno; salen 5 y «Ver los N restantes» abre todas. Hoy hay 26 pedidos
              en empaque contra 0 preparados, así que sin esto la sección de abajo se comía la pantalla. */}
          <ListaInicio inicial={5} testid="cola-empacando-lista">
            {empacando.map((o) => (
              <div key={o.id} className="cola-empacando-fila" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                  <b>{capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name}</b>
                  <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{o.external_ref}</span>
                  {(() => { const e = entregaDe(o); return e?.paqueteria ? <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>· {NOMBRE_PAQUETERIA[e.paqueteria] ?? e.texto}</span> : null })()}
                </div>
                <Suspense fallback={null}><GuiaAntesDeEmpacar o={o} bloqueado={!!notasPD[o.id]?.esperar} /></Suspense>
              </div>
            ))}
          </ListaInicio>
        </section>
      )}
      {cancelando && <CancelOrderModal orderId={cancelando.id} folio={cancelando.external_ref ?? cancelando.id} requireReason actor="Administración" onClose={() => setCancelando(null)} />}

      {active && <AsignarModal order={active} onClose={() => setActive(null)} />}
      {extraActivo && <AsignarModal order={pedidoDePaquete(extraActivo.order, extraActivo.extra)} paquete={extraActivo.extra.paquete} guiaCliente={!!extraActivo.extra.guia_cliente} guiaClientePdf={extraActivo.extra.guia_cliente_pdf ?? null} onClose={() => setExtraActivo(null)} />}
    </div>
  )
}

type Method = 'paqueteria' | 'chofer' | 'recoge'
/** Errores del seam (proveedor sin llaves) en palabras; lo demás pasa tal cual. */
export function mensajeProveedor(m: string): string {
  if (m === 't1_not_configured') return 'T1 Envíos no está configurado en el servidor (faltan las llaves de la API). Cotiza con DHL o pide a Dirección activar T1.'
  if (m === 'estafeta_not_configured') return 'Estafeta no está conectado por API todavía. Usa «Registrar a mano».'
  if (m === 'shipping_not_configured') return 'DHL no está configurado en el servidor (faltan las llaves). Pide a Dirección activarlo.'
  return m
}

export function AsignarModal({ order, onClose, paquete = 0, guiaCliente = false, guiaClientePdf = null }: { order: OrderWithItems; onClose: () => void
  /** ENVÍOS EXTRA · 1..n = guía de un envío extra: solo paquetería, al domicilio del extra, sin cambiar el estado del pedido. */
  paquete?: number; guiaCliente?: boolean; guiaClientePdf?: string | null }) {
  const { createShipment, dispatchShipment } = useShipments()
  // AUXILIAR DE ALMACÉN (rol packing): empaca y despacha; la guía de paquetería la genera Almacén (Alberto). El servidor
  // también se la niega (Edge shipping), aquí solo se explica en vez de ofrecer un botón que fallaría.
  const sesion = useRoleOpcional()
  const puedeGuia = sesion?.role !== 'packing'
  const entregaPedido = useMemo(() => entregaDe(order), [order])
  const sugerido = metodoSugerido(entregaPedido)
  const puedeRecoger = !entregaPedido || entregaPedido.tipo === 'recoge' || entregaPedido.tipo === 'mostrador' || !!entregaPedido.lleva_asesor
  // GUÍA ANTES DE EMPACAR (21 dic 2026, Alberto: «que SOLO a mí me deje subir la guía antes de que se empaque un pedido y
  // que a Blanca le salga que ya está cargada»). Solo paquetería; la guía se guarda SIN dar salida ni marcar enviado: cuando
  // Blanca lo empaque, pasa a «Con guía · falta salida» y se le da salida como siempre. La auxiliar no hace guías (puedeGuia).
  const antesDeEmpacar = paquete === 0 && !['packed', 'shipped', 'delivered', 'fulfilled'].includes(order.status ?? '')
  const [method, setMethod] = useState<Method>(paquete > 0 || antesDeEmpacar ? 'paqueteria' : sugerido)   // ENT-3 · lo que se vendió manda; Empaque puede cambiarlo a sabiendas
  // PAQ-SIMPLE (23 nov 2026) · con qué se genera la guía: la paquetería que se vendió (DHL o Estafeta) viene preseleccionada;
  // Almacén puede cambiarla. T1 cotiza varias paqueterías a la vez. Estafeta, por ahora, es guía MANUAL (sin API).
  const [proveedor, setProveedor] = useState<GuiaCon>(entregaPedido?.paqueteria === 't1' ? 't1' : esPaqManual(entregaPedido?.paqueteria) ? entregaPedido!.paqueteria as PaqManual : 'dhl')
  // GUÍA HECHA FUERA (28 nov 2026, Alberto) · DHL o T1 con la guía ya hecha en su portal: se registra a mano.
  const [aMano, setAMano] = useState(!!guiaCliente)   // GUÍA DEL CLIENTE (14 dic 2026): se registra a mano, no se genera
  // EST-1 (1 dic 2026) · Estafeta por API cuando el servidor tiene sus llaves; si no, sigue la guía manual de siempre.
  const [estafetaApi, setEstafetaApi] = useState(false)
  useEffect(() => { let vivo = true; void estadoEstafeta().then((r) => { if (vivo) setEstafetaApi(r.api) }); return () => { vivo = false } }, [])
  const estafetaPorApi = proveedor === 'estafeta' && estafetaApi && !aMano
  const manual: PaqManual | null = esPaqManual(proveedor) && !estafetaPorApi ? proveedor : null   // PAQ-AUTOBÚS · paquetería sin API: guía a mano
  // T1 (28 nov 2026, dueño): no está conectado por API; su guía SIEMPRE se captura a mano.
  const fuera: ProveedorConApi | null = manual ? null : proveedor === 't1' ? 't1' : aMano && proveedor === 'dhl' ? 'dhl' : null
  const nombreAMano = manual ? PAQ_MANUALES[manual] : fuera ? NOMBRE_CON_API[fuera] : ''
  const [paqT1, setPaqT1] = useState('')
  // 4 dic 2026 · Alberto: «en las de T1 y Estafeta que me deje subir la guía y que solo detecte todo». Se lee el PDF aquí
  // mismo (sin mandarlo a nadie): paquetería, número de guía, servicio, peso y C.P. destino; el PDF queda como etiqueta.
  const [subida, setSubida] = useState<{ archivo: File; leida: GuiaLeida | null } | null>(null)
  const [leyendo, setLeyendo] = useState(false)
  const subirGuia = async (archivo: File | null | undefined) => {
    if (!archivo) return
    imprimirPdf(archivo)   // 7 dic · Alberto: «al subir la guía, que me salga para imprimir»
    setLeyendo(true); setError(null)
    const leida = await leerGuiaPdf(archivo)
    setLeyendo(false)
    setSubida({ archivo, leida })
    if (!leida) { setError('No pude leer el número en ese PDF. Escríbelo abajo; el PDF sí se guarda con la guía.'); return }
    setGuiaManual((g) => ({ ...g, guia: leida.guia }))
    if (fuera === 't1') setPaqT1(leida.paqueteria)
  }
  const [doneRecoge, setDoneRecoge] = useState(false)
  // ENTREGAR AL CHOFER EN UN PASO (27 nov 2026) · el chofer ya viene elegido: el único que hay o el último que se eligió.
  // «Lo llevo yo»: el chofer es quien lo lleva (si es repartidor); si no, el sugerido de siempre.
  const choferInicial = () => { const a = entregaPedido?.lleva_asesor?.id; return a && getDrivers().some((d) => d.id === a) ? a : choferSugerido(getDrivers(), leerUltimoChofer()) }
  const [driverId, setDriverId] = useState(choferInicial)
  const choferVinoElegido = useMemo(choferInicial, [])   // eslint-disable-line react-hooks/exhaustive-deps

  // Paquetería: datos reales del pedido/empresa → validar → cotizar → guía.
  // El pedido manda. Si su domicilio no trae C.P. estructurado o teléfono utilizable (domicilios en texto libre),
  // empaque los captura SOLO para esta guía; el C.P. detectado en el texto es una sugerencia, no un valor por defecto.
  const destino = useMemo(() => receiverOf(order), [order])
  const faltaEntrega = useMemo(() => faltantesEntrega(destino), [destino])
  const sugerenciaCp = useMemo(() => (faltaEntrega.cp ? cpSugerido(destino) : null), [destino, faltaEntrega.cp])
  const [entrega, setEntrega] = useState({ cp: '', phone: '' })
  const receiverBase = useMemo(() => receptorParaGuia(destino, entrega), [destino, entrega])
  // 16 dic 2026 (Toño) · cuando recibe otra persona, la guía va a SU nombre, no al del cliente: se avisa en grande.
  const clienteMeta = ((order.shipping_meta ?? {}) as { customer?: { name?: string; phone?: string | null } | null }).customer
  const nombreCliente = clienteMeta?.name?.trim() ?? ''
  // QUIÉN RECIBE Y OCURRE (28 dic 2026, Alberto: «que el sistema sea inteligente y revise bien…»). La revisión de siempre
  // (_shared/quienRecibe): una o dos personas («A y/o B»), el nombre escrito en las referencias, el teléfono del cliente
  // puesto por error a otra persona y el Ocurre. Un Ocurre DHL no se puede hacer sin una sucursal que DHL confirme.
  const [sucursalGuia, setSucursalGuia] = useState<SucursalDhl | null>(null)
  const [confirmandoSuc, setConfirmandoSuc] = useState(false)
  const dirBase = receiverBase.address as typeof receiverBase.address & { contact?: string | null; refs?: string | null; colonia?: string | null }
  const rev = useMemo(() => revisarQuienRecibe({
    contacto: dirBase.contact ?? null, telefono: dirBase.phone ?? null, refs: dirBase.refs ?? null, line1: dirBase.line1, colonia: dirBase.colonia ?? null,
    cliente: nombreCliente, telCliente: clienteMeta?.phone ?? null, paqueteria: proveedor, sucursal: proveedor === 'dhl' ? sucursalGuia : null,
  }), [dirBase, nombreCliente, clienteMeta?.phone, proveedor, sucursalGuia])
  const ocurreDhl = rev.ocurre.es && proveedor === 'dhl' && !esTerminal(receiverBase.address)
  const bloqueaRecibe = rev.avisos.some((a) => a.nivel === 'bloquea')
  // La sucursal que Ventas eligió al vender trae su ID: se confirma con DHL en cuanto se abre la ventana.
  useEffect(() => {
    const id = rev.ocurre.sucursalId
    if (!ocurreDhl || !id || sucursalGuia) return
    let vivo = true
    setConfirmandoSuc(true)
    void buscarSucursalesDhl({ id }).then((l) => { if (vivo) setSucursalGuia(l.find((x) => x.id === id) ?? null) }).catch(() => {}).finally(() => { if (vivo) setConfirmandoSuc(false) })
    return () => { vivo = false }
  }, [ocurreDhl, rev.ocurre.sucursalId])   // eslint-disable-line react-hooks/exhaustive-deps
  // El destinatario que de verdad va en la guía: el nombre revisado y, en Ocurre DHL, la dirección de la sucursal.
  const receiver = useMemo(() => {
    const r = { ...receiverBase, name: rev.nombreGuia || receiverBase.name }
    return ocurreDhl && sucursalGuia ? { ...r, address: conSucursal(r.address, sucursalGuia) } : r
  }, [receiverBase, rev.nombreGuia, ocurreDhl, sucursalGuia])
  const recibeOtro = rev.recibeOtro && rev.personas.length < 2
  const shipperInfo = useMemo(() => shipperFromCompany(currentCompany()), [])
  // Paquete FÍSICO final: se captura en empaque. SIN defaults silenciosos (vacío
  // hasta que el operador lo mida). pieces por defecto 1 (bulto único).
  const [parcel, setParcel] = useState({ weightKg: '', lengthCm: '', widthCm: '', heightCm: '', pieces: '1' })
  // EMP-1 · empaque del catálogo: elegirlo llena las medidas (el peso final se captura siempre). "Otra medida" = a mano.
  const [empaques, setEmpaques] = useState<Empaque[] | null>(null)
  const [empaqueId, setEmpaqueId] = useState<string>('')
  useEffect(() => { let vivo = true; (async () => { const r = await listarEmpaques(); if (vivo) setEmpaques(r.ok ? r.data : []) })(); return () => { vivo = false } }, [])
  const elegirEmpaque = (id: string) => {
    setEmpaqueId(id); setRates(null)
    const e = empaques?.find((x) => x.id === id)
    if (e) setParcel((p) => ({ ...p, lengthCm: String(e.largo_cm), widthCm: String(e.ancho_cm), heightCm: String(e.alto_cm), weightKg: p.weightKg || (e.peso_kg ? String(e.peso_kg) : '') }))
    // RECETA DEL EMPAQUE (28 dic 2026): lo que normalmente lleva adentro sale PRELLENADO; quien empaca solo corrige si
    // ese pedido llevó otra cosa. Así no hay que teclear nada en los ~400 envíos del mes y el dato sigue siendo real.
    setPuestos(Object.fromEntries(Object.entries(e?.receta ?? {}).map(([k, v]) => [k, String(v)])))
  }
  // INSUMOS · los geles que puso quien empacó (por gramaje). Se descuentan junto con la caja o la hielera.
  const [geles, setGeles] = useState<Insumo[]>([])
  const [puestos, setPuestos] = useState<Record<string, string>>({})
  useEffect(() => { let vivo = true; void gelesDelCatalogo().then((g) => { if (vivo) setGeles(g) }); return () => { vivo = false } }, [])
  const descontarEmpaque = useCallback(async () => {
    const cant: Record<string, number> = {}
    for (const [k, v] of Object.entries(puestos)) if (Number(v) > 0) cant[k] = Number(v)
    const emp = empaqueId && empaqueId !== 'otro' ? empaqueId : null
    if (!emp && Object.keys(cant).length === 0) return
    await consumoDelPedido(order.id, emp, cant)   // a propósito sin mostrar error: el pedido no se detiene por esto
  }, [empaqueId, puestos, order.id])
  const [rates, setRates] = useState<RateQuote[] | null>(null)
  const [rateId, setRateId] = useState('')
  // PAQ-SIMPLE · Almacén elige el servicio de DHL (cualquiera de los permitidos, sin motivo); al cliente se le prometió una fecha.
  const prometido = resumenPaqueteria(entregaPedido, hoyLocal())
  // Estafeta (guía manual): número de guía, costo opcional y fecha estimada (de inicio, la prometida).
  const [guiaManual, setGuiaManual] = useState({ guia: '', costo: '', fecha: entregaPedido?.llega_hasta ?? '' })
  const [busy, setBusy] = useState<false | 'quote' | 'label' | 'chofer'>(false)
  const [result, setResult] = useState<(LabelResult & { sinSalida?: boolean }) | null>(null)
  // Chofer asignado: el envío queda "por despachar". Si la carga se le entrega en este momento, se despacha aquí
  // mismo (mismo paso que Despacho); si no, queda en el manifiesto. Antes el modal cerraba y el despacho se olvidaba:
  // el chofer veía "Esperando que Almacén te despache" con la carga ya en la mano.
  const [asignado, setAsignado] = useState<{ shipmentId: string; driverId: string; chofer: string } | null>(null)
  const [despachado, setDespachado] = useState(false)
  const doneChofer = asignado != null
  const [error, setError] = useState<string | null>(null)

  const pkg: LogisticsPackage = {
    weightKg: Number(parcel.weightKg), lengthCm: Number(parcel.lengthCm),
    widthCm: Number(parcel.widthCm), heightCm: Number(parcel.heightCm), pieces: Number(parcel.pieces),
  }
  const orderRef = order.external_ref ?? order.id
  // Faltantes exactos (remitente + destinatario + paquete). Bloquea si hay alguno.
  const missing = missingForShipment({ shipper: shipperInfo.config, receiver, pkg })

  const cotizar = async () => {
    setError(null)
    if (missing.length || bloqueaRecibe) return
    setBusy('quote'); setRates(null); setRateId('')
    try {
      if (manual) return
      const r0 = await quoteShipment(shipperInfo.config, receiver, pkg, orderRef, proveedor as ProveedorPaqueteria, order.id)
      const r = proveedor === 'dhl' ? sinServiciosExcluidos(r0) : r0   // PAQ-SIMPLE · ECONOMY SELECT nunca se ofrece
      setRates(r); setRateId(r[0]?.id ?? '')
    } catch (e) { setError(mensajeProveedor((e as Error).message) || 'No se pudo cotizar.') }
    setBusy(false)
  }

  const generarGuia = async () => {
    const rate = rates?.find((r) => r.id === rateId)
    if (!rate || busy || manual) return
    if (missing.length || bloqueaRecibe) return
    setBusy('label'); setError(null)
    try {
      const { label } = await createShipmentReal({
        order_id: order.id, orderRef, idempotencyKey: paquete > 0 ? `${order.id}:p${paquete}:${rate.id}` : `${order.id}:${rate.id}`,
        shipper: shipperInfo.config, receiver, pkg, rate, provider: proveedor as ProveedorPaqueteria, ...(paquete > 0 ? { paquete } : {}),
        ...(ocurreDhl && sucursalGuia ? { sucursal_dhl: sucursalGuia.id } : {}),
      })
      // DHL persiste el shipment server-side (idempotente). Solo el mock inserta en cliente.
      if (label.provider === 'mock' || !label.provider) {
        await createShipment({
          order_id: order.id, carrier: label.carrier, tracking_number: label.tracking,
          label_url: label.labelUrl, driver_id: null, estimated_delivery_at: label.estimatedDeliveryAt, status: 'in_transit', ...(paquete > 0 ? { paquete } : {}),
        })
      }
      // Guía de AMBIENTE DE PRUEBAS (DHL o T1 en sandbox): no es un envío real. El pedido NO se marca enviado (eso le manda
      // al cliente "va en camino" con un número de rastreo que no existe); se muestra la guía para la prueba y nada más.
      if (label.ambiente === 'test') {
        setResult(label)
        setError(`Guía de PRUEBAS (${label.carrier}): no es un envío real y el pedido NO se marcó como enviado. Pide a Dirección activar la paquetería en producción.`)
        setBusy(false)
        return
      }
      // ENVÍOS EXTRA · la guía de un extra no cambia el pedido (su aviso al cliente lo manda el servidor con esta guía)
      if (paquete > 0) { setResult(label); setBusy(false); return }
      void descontarEmpaque()   // INSUMOS · la caja y los geles que se usaron
      // GUÍA ANTES DE EMPACAR · todavía no está empacado: la guía queda guardada y el pedido NO se marca enviado.
      if (antesDeEmpacar) { setResult({ ...label, sinSalida: true }); setBusy(false); return }
      // GUÍA SIN SALIDA (28 dic 2026, Alberto: «cuando hago la guía en el sistema le da salida automáticamente y no debe
      // de pasar eso»). Generar la guía NO le da salida al pedido, ni antes ni después de empacar: queda «Con guía» y la
      // salida se da aparte con «Ya se lo llevó: dar salida», cuando la paquetería de verdad pasa por él. Es lo mismo que
      // ya hacía la guía a mano desde el 7 dic, así que los dos caminos se comportan igual.
      setResult({ ...label, sinSalida: true })
    } catch (e) { setError(mensajeProveedor((e as Error).message) || 'No se pudo generar la guía. El pedido NO se marcó como enviado.') }
    setBusy(false)
  }

  // PAQ-SIMPLE · Estafeta MANUAL: se registra la guía hecha en el portal de Estafeta y sigue el flujo normal (En camino).
  const guardarGuiaEstafeta = async () => {
    if (busy || bloqueaRecibe) return
    if (!manual && !fuera) return
    const g = manual ? validarGuiaManual(manual, guiaManual.guia) : validarGuiaFuera(fuera!, guiaManual.guia)
    if (!g.ok) { setError(g.error); return }
    const c = validarCostoGuia(guiaManual.costo)
    if (!c.ok) { setError(c.error); return }
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(guiaManual.fecha) ? guiaManual.fecha : entregaPedido?.llega_hasta ?? null
    setBusy('label'); setError(null)
    const base = { orderId: order.id, guia: g.guia, costo: c.costo, llegaFecha: fecha, registradoPor: sesion?.user?.name ?? null, ...(paquete > 0 ? { paquete } : {}) }
    let r = manual ? await registrarGuiaManual({ paqueteria: manual, ...base }, createShipment) : await registrarGuiaFuera({ proveedor: fuera!, paqueteria: paqT1, ...base }, createShipment)
    if (!r.ok) {   // ¿se trabó a la mitad la vez anterior? Si esa guía de este pedido ya está, se sigue con lo que faltó
      const ya = await envioYaRegistrado(order.id, g.guia, paquete)
      if (ya) r = { ok: true, shipment: ya }
    }
    const nombre = r.ok ? (r.shipment.carrier ?? nombreAMano) : nombreAMano
    if (!r.ok) { setBusy(false); setError(`No se guardó la guía de ${nombreAMano}. ${r.error}`); return }
    if (subida) void guardarEtiquetaSubida(r.shipment.id, order.id, subida.archivo, paquete)
    if (paquete === 0) void descontarEmpaque()   // INSUMOS · la caja y los geles que se usaron
    const label: LabelResult & { sinSalida?: boolean } = { provider: (manual ?? fuera) as LabelResult['provider'], carrier: nombre, service: 'guía manual', tracking: g.guia, labelUrl: '', amount: c.costo ?? 0, etaDays: 0, estimatedDeliveryAt: r.shipment.estimated_delivery_at ?? '' }
    // GUÍA SIN SALIDA (7 dic 2026, Alberto): guardar la guía NO le da salida. El pedido queda «Con guía» y la salida se da
    // aparte, con «Ya se lo llevó: dar salida», cuando la paquetería se lo lleva.
    setResult(paquete > 0 ? label : { ...label, sinSalida: true })   // ENVÍOS EXTRA · el pedido no cambia
    setBusy(false)
  }

  // `entregarYa` = «Entregar al chofer»: asigna Y da salida en el mismo toque (la carga ya está en sus manos). Sin él
  // es «sale después»: solo asigna y el despacho queda para el manifiesto, igual que antes.
  const asignarChofer = async (entregarYa = false) => {
    if (!driverId || busy) return   // AUDITORÍA · sin doble toque (la base además exige un solo envío vivo por pedido)
    const drv = getDrivers().find((d) => d.id === driverId)
    setBusy('chofer'); setError(null)
    // AUTOBÚS CON HORARIO · con autobús el envío lleva la paquetería y la marca «llevar a central» (envioDeChofer).
    const r = await createShipment(envioDeChofer(order.id, entregaPedido, driverId))
    if (!r.ok) { setBusy(false); setError(`No se asignó el chofer. ${r.error}`); return }
    recordarChofer(driverId)
    // R-62: NO marcamos el pedido "En camino" aquí (sigue en el almacén, por_despachar). El
    // chofer y el manifiesto ya lo ven por el shipment. El pedido pasa a "enviado" al DESPACHAR
    // el manifiesto (Despacho), para no falsear el Tablero mostrando en tránsito lo que sigue
    // en el estante.
    const a = { shipmentId: r.shipment.id, driverId, chofer: drv?.name ?? 'el chofer' }
    setAsignado(a)
    if (entregarYa) { await despachar(a); return }
    setBusy(false)
  }

  // Igual que Despacho: primero el envío y, solo si quedó, el pedido pasa a "enviado". Si el despacho falla, el envío
  // queda asignado («por despachar») y la pantalla lo dice con el botón para reintentar: nada se pierde.
  const despachar = async (a: { shipmentId: string; driverId: string; chofer: string }) => {
    setBusy('chofer'); setError(null)
    const d = await dispatchShipment(a.shipmentId, sesion?.user?.name ?? 'Almacén', orderRef)
    if (!d.ok) { setBusy(false); setError(`La carga NO quedó despachada. ${d.error}`); return }
    const e = await markShipped(order.id, { method: 'chofer', driver: a.chofer, driver_id: a.driverId })
    setBusy(false)
    if (!e.ok) { setError(`La carga quedó despachada, pero el pedido NO pasó a En camino. ${e.error}`); return }
    setDespachado(true)
  }
  const despacharAhora = async () => { if (asignado) await despachar(asignado) }

  // ENT-3 · Recoger en sucursal / mostrador: no hay guía ni chofer; el pedido queda "listo para recoger" (enviado) y se
  // entrega al cliente desde Seguimiento cuando pase por él.
  const listoParaRecoger = async () => {
    setBusy('chofer'); setError(null)
    const r = await markShipped(order.id, { method: 'recoge', carrier: null, tracking: null })
    setBusy(false)
    if (!r.ok) { setError(`No se marcó como listo para recoger. ${r.error}`); return }
    setDoneRecoge(true)
  }
  const f2: React.CSSProperties = { ...inputStyle }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {result ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Icon name="check" /></div>
              <h3>Guía generada</h3>
              <p>
                <b>{order.external_ref}</b> va por <b>{result.carrier} · {result.service}</b>.{result.ambiente === 'test' && <> <span className="pill p-warn" data-testid="guia-sandbox">{result.carrier} · ambiente de pruebas: no es un envío real</span></>}
                Guía <b className="mono">{result.tracking}</b>{result.estimatedDeliveryAt ? <> · entrega estimada {fmtDate(result.estimatedDeliveryAt)}</> : null}.
                {!error && result.ambiente !== 'test' && (result.sinSalida && antesDeEmpacar ? <span data-testid="guia-antes-ok"> La guía quedó <b>cargada</b>. Falta prepararlo: Blanca verá en el pedido que ya tiene guía y, ya empacado, se le da salida con «Ya se lo llevó: dar salida».</span> : result.sinSalida ? <> Quedó <b>con guía</b>; cuando se lo lleve la paquetería, dale salida con «Ya se lo llevó: dar salida».</> : <> El doctor ya la ve en su seguimiento.</>)}
              </p>
              {error && <div className="sysnote" style={{ marginTop: 10, background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }} data-testid="guia-aviso">{error}</div>}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16, flexWrap: 'wrap' }}>
                {/* GUÍA HECHA FUERA (28 nov 2026, dueño: «ese botón no me lleva a nada») · sin etiqueta del sistema no se ofrece imprimir */}
                {(esPaqManual(result.provider) && result.provider !== 'estafeta') || (!result.labelUrl && result.provider !== 'estafeta')
                  ? <>{subida && <button type="button" className="btn" onClick={() => imprimirPdf(subida.archivo)} data-testid="guia-imprimir-final"><Icon name="download" /> Imprimir guía</button>}<span className="pill p-green" data-testid="guia-manual-ok"><span className="d" /> Guía {result.carrier} registrada</span></>
                  : result.provider === 'estafeta' && !result.labelUrl
                  ? <a className="btn" href={urlRastreoEstafeta(result.tracking)} target="_blank" rel="noreferrer" data-testid="estafeta-rastreo"><Icon name="truck" /> Ver rastreo en Estafeta</a>
                  : <a className="btn" href={result.labelUrl} target="_blank" rel="noreferrer"><Icon name="download" /> Imprimir etiqueta</a>}
                <button className="btn ghost" type="button" onClick={onClose}>Listo</button>
              </div>
            </div>
          </div>
        ) : doneRecoge ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Icon name="check" /></div>
              <h3>Listo para recoger</h3>
              <p><b>{order.external_ref}</b> queda listo en sucursal. Cuando el cliente pase por él, márcalo como entregado en <b>Pedidos → Para recoger</b>.</p>
              <button className="btn" type="button" style={{ marginTop: 16 }} onClick={onClose}>Listo</button>
            </div>
          </div>
        ) : doneChofer ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Icon name="check" /></div>
              {despachado ? (
                <>
                  <h3>Carga despachada</h3>
                  <p><b>{order.external_ref}</b> salió con <b>{asignado?.chofer}</b>. Le aparece para que confirme que la recibió.</p>
                  <button className="btn" type="button" style={{ marginTop: 16 }} onClick={onClose}>Listo</button>
                </>
              ) : (
                <>
                  <h3>Chofer asignado</h3>
                  <p><b>{order.external_ref}</b> quedó <b>por despachar</b> con {asignado?.chofer}. ¿Ya le entregaste la carga? Despáchala ahora; si sale después, queda en su manifiesto de <b>Despacho</b>.</p>
                  {error && <div style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 8 }} data-testid="despachar-ahora-error">{error}</div>}
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 16 }}>
                    <button className="btn" type="button" disabled={busy === 'chofer'} onClick={() => void despacharAhora()} data-testid="despachar-ahora"><Icon name="truck" /> {busy === 'chofer' ? 'Despachando…' : 'Ya le entregué la carga: despachar'}</button>
                    <button className="btn ghost" type="button" disabled={busy === 'chofer'} onClick={onClose}>Sale después</button>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="mhead">
              <div>
                <h3>{paquete > 0 ? `Envío extra ${paquete}` : antesDeEmpacar ? 'Cargar la guía antes de empacar' : textoSiguientePaso(entregaPedido ? method : null)} · {order.external_ref}</h3>
                <div className="ms">{antesDeEmpacar ? 'La guía se guarda en el pedido; no le da salida. Se empaca después, como siempre.' : paquete > 0 ? `Guía de paquetería a ${lugarDe(receiver.address as EnvioExtra['address'])}. El envío principal no cambia.` : 'Genera la guía con la paquetería o asígnalo a un chofer propio.'}</div>
              </div>
              <button className="mclose" type="button" onClick={onClose}><Icon name="x" /></button>
            </div>
            <div className="mbody">
              {guiaCliente && <div className="sysnote" style={{ marginBottom: 12 }} data-testid="asignar-guia-cliente"><Icon name="alert" /><span>Este envío va con <b>la guía que mandó el cliente</b>. No la generes: {guiaClientePdf ? 'Ventas ya la subió; tócale abajo para usarla.' : 'pídele el PDF a Ventas y súbelo aquí (o escribe el número de guía).'}</span></div>}
              {guiaCliente && guiaClientePdf && !subida && <button type="button" className="btn sm" style={{ marginBottom: 12 }} disabled={leyendo} onClick={() => { void archivoGuiaCliente(guiaClientePdf).then((f) => { if (f) void subirGuia(f); else setError('No pude abrir el PDF que subió Ventas. Pídeselo por el chat.') }) }} data-testid="asignar-usar-guia-cliente"><Icon name="download" /> Usar la guía que subió Ventas</button>}
              {entregaPedido && (
                <div className="sysnote" style={{ marginBottom: 12, alignItems: 'flex-start' }} data-testid="asignar-entrega">
                  <Icon name="pkg" />
                  <span><b>Se vendió como:</b> {entregaPedido.texto} · {promesaDe(entregaPedido, hoyLocal())}{entregaPedido.flete ? ` · flete cobrado ${money(entregaPedido.flete)}` : ''}.
                    {method !== sugerido && <span style={{ color: 'var(--warn)' }}> Estás eligiendo otro método: el cliente espera lo prometido.</span>}</span>
                </div>
              )}
              {paquete === 0 && !antesDeEmpacar && <div className="seg" style={{ marginBottom: 16 }} data-testid="metodos-salida">
                <button type="button" className={method === 'paqueteria' ? 'active' : undefined} onClick={() => setMethod('paqueteria')}>
                  <Icon name="truck" /> Paquetería
                </button>
                <button type="button" className={method === 'chofer' ? 'active' : undefined} onClick={() => setMethod('chofer')}>
                  <Icon name="usercheck" /> Chofer propio
                </button>
                {/* 16 dic 2026 (Alberto, S785865-2): «Recoge en sucursal» solo si así se vendió (o lo lleva un asesor). En un
                    pedido de paquetería o chofer marcaba «listo para recoger» sin cambiar la entrega de la venta: Inicio lo
                    ponía en «Para recoger» y Pedidos en Estafeta. Si el cliente sí pasa, primero «Cambiar entrega u horario». */}
                {puedeRecoger && <button type="button" className={method === 'recoge' ? 'active' : undefined} onClick={() => setMethod('recoge')} data-testid="metodo-recoge">
                  <Icon name="pkg" /> Recoge en sucursal
                </button>}
              </div>}

              {method === 'recoge' ? (
                <>
                  <p style={{ fontSize: 13.5 }}>{entregaPedido?.lleva_asesor ? <>Lo lleva <b>{entregaPedido.lleva_asesor.nombre ?? 'el asesor'}</b>{entregaPedido.lleva_asesor.hora ? <> y pasa por él a las <b>{entregaPedido.lleva_asesor.hora}</b></> : null}: empácalo con los datos del destino y entrégaselo en sucursal. No se genera guía ni se asigna chofer.</> : 'El cliente pasa por su pedido: no se genera guía ni se asigna chofer.'} Al marcarlo queda <b>listo para recoger</b>.</p>
                  {error && <div style={{ fontSize: 12.5, color: 'var(--dang, #dc2626)', marginTop: 10 }}>{error}</div>}
                  <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
                    <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
                    <button className="btn" type="button" onClick={listoParaRecoger} disabled={busy !== false} data-testid="btn-listo-recoger"><Icon name="check" /> Listo para recoger</button>
                  </div>
                </>
              ) : method === 'paqueteria' && !puedeGuia ? (
                <div className="sysnote" style={{ alignItems: 'flex-start' }} data-testid="guia-de-almacen">
                  <Icon name="truck" />
                  <span><b>La guía la genera Almacén.</b> Deja la caja empacada y lista; este pedido sigue en «Por enviar» para que Alberto genere e imprima la guía.</span>
                </div>
              ) : method === 'paqueteria' ? (
                <>
                  {/* T1 · con qué se genera la guía: DHL directo o T1 Envíos (varias paqueterías en una cotización) */}
                  <div style={{ marginBottom: 12 }} data-testid="proveedor-guia">
                    <label style={labelStyle}>Generar la guía con</label>
                    <div className="seg">
                      {GUIAS_CON.map((pv) => (
                        <button key={pv} type="button" className={proveedor === pv ? 'active' : undefined} onClick={() => { setProveedor(pv); setRates(null); setError(null); setAMano(false) }} data-testid={`proveedor-${pv}`}>{pv === 'estafeta' && estafetaApi ? 'Estafeta' : NOMBRE_GUIA[pv]}</button>
                      ))}
                    </div>
                    {prometido && (
                      <div style={{ fontSize: 12.5, marginTop: 8, padding: '8px 10px', borderRadius: 10, background: 'var(--ok-bg)' }} data-testid="paqueteria-vendida">
                        <b>Se vendió: {prometido}.</b> {proveedor === 'dhl' ? 'Elige el servicio de DHL que llegue a tiempo.' : proveedor === 'estafeta' ? (estafetaPorApi ? 'Elige el servicio de Estafeta que llegue a tiempo.' : 'Haz la guía en el portal de Estafeta y regístrala aquí.') : proveedor === 't1' ? 'Haz la guía en el portal de T1 y regístrala aquí.' : manual ? `Lleva el paquete a ${PAQ_MANUALES[manual]} y registra aquí el número de guía.` : ''}
                      </div>
                    )}
                    {entregaPedido?.paqueteria && entregaPedido.paqueteria !== 'chofer' && entregaPedido.paqueteria !== proveedor && (
                      <div style={{ fontSize: 11.5, color: 'var(--warn)', marginTop: 4 }}>Se vendió con {NOMBRE_PAQUETERIA[entregaPedido.paqueteria] ?? entregaPedido.paqueteria}; estás generando con otra paquetería.</div>
                    )}
                  </div>
                  {/* Destino/Origen REALES (snapshot del pedido + config de empresa) */}
                  <div className="sysnote" style={{ marginBottom: 14, alignItems: 'flex-start' }}>
                    <Icon name="truck" />
                    <span>
                      {esTerminal(receiver.address)
                        ? <><b>Destino:</b> <span data-testid="destino-terminal">{textoTerminal(receiver.address, entregaPedido?.paqueteria)}</span>.<br /></>   /* AUTOBÚS SOLO CIUDAD · sin calle ni C.P. */
                        : <><b>Destino:</b> {receiver.name || '—'} · {receiver.address.line1 || '—'}{receiver.address.cp ? `, C.P. ${receiver.address.cp}` : ''}{receiver.address.city ? `, ${receiver.address.city}` : ''}.<br /></>}
                      {recibeOtro && <span data-testid="guia-a-nombre-de" style={{ display: 'block', margin: '2px 0 4px', color: 'var(--warn)' }}><b>La guía va a nombre de {receiver.name}</b> (quien recibe), no de {capitalizarNombre(nombreCliente)}.</span>}
                      <b>Origen:</b> {shipperInfo.config.city || '—'}{shipperInfo.config.cp ? ` (C.P. ${shipperInfo.config.cp})` : ''}.
                    </span>
                  </div>
                  {/* QUIÉN RECIBE Y OCURRE · mismo dibujo por nivel (Similitud); la sucursal en su propia caja (Región común) */}
                  {!esTerminal(receiverBase.address) && <AvisosRecibe avisos={rev.avisos.filter((a) => !(a.clave === 'otra_persona' && recibeOtro))} testId="guia-recibe" />}
                  {ocurreDhl && (
                    <div style={{ marginBottom: 14, padding: 12, border: '1px solid var(--line)', borderRadius: 14 }} data-testid="guia-ocurre">
                      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Sucursal DHL donde lo recogen (Ocurre)</div>
                      {confirmandoSuc
                        ? <div className="ms" data-testid="guia-ocurre-confirmando">Confirmando con DHL la sucursal {rev.ocurre.sucursalId}…</div>
                        : <SucursalDhlPicker cp={receiverBase.address.cp} city={receiverBase.address.city} state={receiverBase.address.state} value={sucursalGuia} onChange={(x) => { setSucursalGuia(x); setRates(null); setRateId('') }} testId="guia-suc" />}
                    </div>
                  )}

                  {(proveedor === 'dhl' || (proveedor === 'estafeta' && estafetaApi)) && (
                    <div style={{ marginBottom: 12 }}>
                      <button type="button" className="btn ghost sm" data-testid="guia-a-mano" onClick={() => { setAMano((v) => !v); setError(null); setRates(null) }}>
                        {proveedor === 'estafeta' ? (aMano ? 'Generar la guía con Estafeta desde aquí' : '¿Ya hiciste la guía en el portal de Estafeta? Regístrala a mano') : aMano ? 'Cotizar y generar con DHL desde aquí' : '¿Ya hiciste la guía en el portal de DHL? Regístrala a mano'}
                      </button>
                    </div>
                  )}
                  {manual || fuera ? (
                    <div style={{ display: 'grid', gap: 10 }} data-testid="estafeta-manual">
                      <label style={labelStyle}>Guía manual de {nombreAMano}</label>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: -6 }}>{fuera ? `Registra aquí la guía que ya hiciste en el portal de ${nombreAMano} para llevar el mismo control.` : manual === 'estafeta' ? 'Genera la guía en el portal de Estafeta con este destino y registra aquí el número.' : `Documenta el paquete en ${nombreAMano} con este destino y registra aquí el número de guía.`} El cliente la ve en su seguimiento.</div>
                      <label className="btn ghost" style={{ justifySelf: 'start', cursor: 'pointer' }} data-testid="guia-subir">
                        <Icon name="receipt" /> {leyendo ? 'Leyendo la guía…' : subida ? 'Subir otra guía (PDF)' : 'Subir la guía en PDF'}
                        <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { void subirGuia(e.target.files?.[0]); e.target.value = '' }} data-testid="guia-subir-input" />
                      </label>
                      {subida && <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => imprimirPdf(subida.archivo)} data-testid="guia-imprimir"><Icon name="download" /> Imprimir la guía otra vez</button>}
                      {subida?.leida && (() => {
                        const l = subida.leida
                        const cpPedido = receiver.address.cp
                        const otroCp = !!l.cpDestino && !!cpPedido && l.cpDestino !== cpPedido
                        const otraPaq = manual === 'estafeta' && l.paqueteria !== 'Estafeta'
                        const otroNombre = !!l.texto && !!receiver.name && !esTerminal(receiver.address) && !nombreEnGuia(l.texto, receiver.name) && !rev.personas.some((x) => nombreEnGuia(l.texto!, x))
                        return (
                          <div className="sysnote" style={{ alignItems: 'flex-start', background: otroCp || otraPaq || otroNombre ? 'var(--warn-bg, #fff7ed)' : 'var(--ok-bg)' }} data-testid="guia-detectada">
                            <Icon name={otroCp || otraPaq || otroNombre ? 'bell' : 'check'} />
                            <span>
                              <b>Detecté: {l.paqueteria} · guía {l.guia}</b>{l.servicio ? ` · ${l.servicio}` : ''}{l.pesoKg ? ` · ${l.pesoKg} kg` : ''}{l.cpDestino ? ` · C.P. ${l.cpDestino}` : ''}.
                              {otroCp && <><br /><b>Ojo:</b> la guía va al C.P. {l.cpDestino} y este pedido es para el C.P. {cpPedido}. Revisa que sea la guía correcta.</>}
                              {otraPaq && <><br /><b>Ojo:</b> esta guía es de {l.paqueteria}, no de Estafeta.</>}
                              {otroNombre && <><br /><b data-testid="guia-otro-nombre">Ojo: la guía no viene a nombre de {receiver.name}</b>, que es quien recibe. Rehazla a su nombre para que se la entreguen.</>}
                              {!otroCp && !otraPaq && !otroNombre && <><br />El PDF se guarda con la guía para volver a imprimirla.</>}
                            </span>
                          </div>
                        )
                      })()}
                      {fuera === 't1' && (
                        <input style={f2} aria-label="Paquetería de la guía de T1" placeholder="Paquetería (ej. DHL, Estafeta, FedEx) — opcional" maxLength={40}
                          value={paqT1} onChange={(e) => setPaqT1(e.target.value)} data-testid="t1-paqueteria" />
                      )}
                      <input style={f2} aria-label={`Número de guía de ${nombreAMano}`} placeholder={manual === 'estafeta' ? 'Número de guía (22 caracteres) o código de rastreo (10 dígitos)' : 'Número de guía'} maxLength={30}
                        value={guiaManual.guia} onChange={(e) => setGuiaManual({ ...guiaManual, guia: e.target.value })} data-testid="estafeta-guia" />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <label style={{ fontSize: 12, color: 'var(--ink-3)' }}>Costo (opcional)
                          <input style={{ ...f2, marginTop: 4 }} inputMode="decimal" aria-label="Costo de la guía" placeholder="$" value={guiaManual.costo} onChange={(e) => setGuiaManual({ ...guiaManual, costo: e.target.value })} data-testid="estafeta-costo" />
                        </label>
                        <label style={{ fontSize: 12, color: 'var(--ink-3)' }}>Llega (estimado)
                          <input style={{ ...f2, marginTop: 4 }} type="date" aria-label="Fecha estimada de entrega" value={guiaManual.fecha} onChange={(e) => setGuiaManual({ ...guiaManual, fecha: e.target.value })} data-testid="estafeta-fecha" />
                        </label>
                      </div>
                      {error && <div style={{ fontSize: 12.5, color: 'var(--danger)' }} data-testid="estafeta-error">{error}</div>}
                      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                        <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
                        <button className="btn" type="button" onClick={() => void guardarGuiaEstafeta()} disabled={busy === 'label' || !guiaManual.guia.trim() || bloqueaRecibe} title={bloqueaRecibe ? 'Falta confirmar la sucursal DHL del Ocurre' : undefined} data-testid="estafeta-guardar">
                          {busy === 'label' ? 'Guardando…' : <><Icon name="check" /> {antesDeEmpacar ? 'Guardar guía' : 'Guardar guía y enviar'}</>}
                        </button>
                      </div>
                    </div>
                  ) : (
                  <>
                  {missing.length > 0 && (
                    <div className="sysnote" style={{ marginBottom: 14, alignItems: 'flex-start', background: 'var(--warn-bg, #fff7ed)', border: '1px solid var(--warn, #f59e0b)' }}>
                      <Icon name="bell" />
                      <span>
                        <b>Falta información para generar la guía.</b> Captúrala antes de cotizar (no se usan valores por defecto):
                        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{missing.map((m) => <li key={m}>{m}</li>)}</ul>
                      </span>
                    </div>
                  )}

                  {(faltaEntrega.cp || faltaEntrega.phone) && (
                    <div style={{ marginBottom: 14 }} data-testid="entrega-guia">
                      <label style={labelStyle}>Datos de entrega para la guía</label>
                      <div style={{ display: 'grid', gridTemplateColumns: faltaEntrega.cp && faltaEntrega.phone ? '1fr 1.4fr' : '1fr', gap: 8 }}>
                        {faltaEntrega.cp && (
                          <input style={f2} inputMode="numeric" maxLength={5} aria-label="Código postal de entrega" placeholder="C.P. de entrega (5 dígitos)"
                            value={entrega.cp} onChange={(e) => { setEntrega({ ...entrega, cp: e.target.value.replace(/\D/g, '').slice(0, 5) }); setRates(null) }} />
                        )}
                        {faltaEntrega.phone && (
                          <input style={f2} inputMode="tel" maxLength={20} aria-label="Teléfono de entrega" placeholder="Teléfono de quien recibe (10 dígitos)"
                            value={entrega.phone} onChange={(e) => { setEntrega({ ...entrega, phone: e.target.value }); setRates(null) }} />
                        )}
                      </div>
                      {sugerenciaCp && entrega.cp !== sugerenciaCp && (
                        <button type="button" className="btn ghost sm" style={{ marginTop: 6 }} data-testid="usar-cp-sugerido"
                          onClick={() => { setEntrega({ ...entrega, cp: sugerenciaCp }); setRates(null) }}>Usar el C.P. {sugerenciaCp} que aparece en el domicilio</button>
                      )}
                      <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5 }}>El domicilio del pedido no trae estos datos por separado. Se usan solo para esta guía; no cambian el pedido.</div>
                    </div>
                  )}

                  {empaques && empaques.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <label style={labelStyle}>Empaque</label>
                      <select style={inputStyle} value={empaqueId} onChange={(e) => elegirEmpaque(e.target.value)} data-testid="empaque-select" aria-label="Empaque">
                        <option value="">Elige la hielera o caja…</option>
                        {empaques.map((e) => <option key={e.id} value={e.id}>{e.nombre} · {medidasTexto(e)}{e.nota ? ` · ${e.nota}` : ''}</option>)}
                        <option value="otro">Otra medida (a mano)</option>
                      </select>
                      <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5 }}>Al elegirlo se llenan las medidas; pesa la caja final y captura el peso.</div>
                      {geles.length > 0 && (
                        <div style={{ marginTop: 10 }} data-testid="empaque-geles">
                          <label style={labelStyle}>¿Cuántos geles le pusiste?</label>
                          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${geles.length},1fr)`, gap: 8 }}>
                            {geles.map((g) => (
                              <label key={g.id} style={{ fontSize: 11, color: 'var(--ink-3)' }}>{g.nombre.replace(/^Gel refrigerante /, '')}
                                <input style={inputStyle} inputMode="numeric" value={puestos[g.id] ?? ''} placeholder="0"
                                  onChange={(e) => setPuestos((p) => ({ ...p, [g.id]: e.target.value.replace(/[^\d]/g, '') }))}
                                  data-testid={`empaque-gel-${g.id}`} />
                              </label>
                            ))}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5 }}>Vienen puestos los que normalmente lleva esta hielera; corrige solo si este pedido llevó otra cosa. Se descuentan del almacén de empaque junto con la caja.</div>
                        </div>
                      )}
                    </div>
                  )}
                  <label style={labelStyle}>Paquete final (medido en empaque)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 8, fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 600, marginBottom: 3 }}>
                    <span>Peso (kg)</span><span>Largo (cm)</span><span>Ancho (cm)</span><span>Alto (cm)</span><span>Piezas</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 8 }}>
                    <input style={f2} type="number" min="0.1" step="0.1" aria-label="Peso en kilogramos" value={parcel.weightKg} onChange={(e) => { setParcel({ ...parcel, weightKg: e.target.value }); setRates(null) }} placeholder="kg" />
                    <input style={f2} type="number" min="1" aria-label="Largo en centímetros" value={parcel.lengthCm} onChange={(e) => { setParcel({ ...parcel, lengthCm: e.target.value }); setRates(null) }} placeholder="largo" />
                    <input style={f2} type="number" min="1" aria-label="Ancho en centímetros" value={parcel.widthCm} onChange={(e) => { setParcel({ ...parcel, widthCm: e.target.value }); setRates(null) }} placeholder="ancho" />
                    <input style={f2} type="number" min="1" aria-label="Alto en centímetros" value={parcel.heightCm} onChange={(e) => { setParcel({ ...parcel, heightCm: e.target.value }); setRates(null) }} placeholder="alto" />
                    <input style={f2} type="number" min="1" step="1" aria-label="Número de piezas" value={parcel.pieces} onChange={(e) => { setParcel({ ...parcel, pieces: e.target.value }); setRates(null) }} placeholder="piezas" />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5 }}>Peso (kg), medidas en cm (largo × ancho × alto) y número de piezas de la caja final.</div>

                  {error && <div style={{ fontSize: 12.5, color: 'var(--dang, #dc2626)', marginTop: 10 }}>{error}</div>}

                  {!rates ? (
                    <button className="btn" type="button" style={{ width: '100%', marginTop: 16 }} onClick={cotizar} disabled={busy === 'quote' || missing.length > 0 || bloqueaRecibe} title={missing.length ? 'Completa los datos faltantes' : bloqueaRecibe ? 'Falta confirmar la sucursal DHL del Ocurre' : undefined} data-testid="guia-cotizar">
                      {busy === 'quote' ? 'Cotizando…' : <><Icon name="truck" /> {estafetaPorApi ? 'Ver servicios de Estafeta' : 'Cotizar envío'}</>}
                    </button>
                  ) : (
                    <>
                      <label style={{ ...labelStyle, marginTop: 16 }}>Tarifas disponibles</label>
                      <div style={{ display: 'grid', gap: 8 }}>
                        {rates.map((r) => (
                          <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 13px', border: '1px solid ' + (rateId === r.id ? 'var(--green)' : 'var(--line)'), borderRadius: 11, cursor: 'pointer', background: rateId === r.id ? 'var(--ok-bg)' : '#fff' }}>
                            <input type="radio" name="rate" checked={rateId === r.id} onChange={() => setRateId(r.id)} />
                            <span style={{ flex: 1 }}>
                              <b>{r.carrier}</b> · {r.service}
                              {r.etaDays > 0 && <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)' }}>Entrega en {r.etaDays} {r.etaDays === 1 ? 'día' : 'días'}</span>}
                              {r.nota && <span style={{ display: 'block', fontSize: 12, color: 'var(--warn)' }} data-testid="tarifa-nota">{r.nota}</span>}
                            </span>
                            {r.sinTarifa ? <span style={{ fontSize: 12, color: 'var(--ink-3)' }} data-testid="tarifa-contrato">Tarifa de su contrato</span> : <b className="mono">{money(r.amount)}</b>}
                          </label>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
                        <button className="btn ghost" type="button" onClick={() => setRates(null)}>Recotizar</button>
                        <button className="btn" type="button" onClick={generarGuia} disabled={busy === 'label' || !rateId || bloqueaRecibe} style={busy === 'label' ? { opacity: .6 } : undefined}>
                          {busy === 'label' ? 'Generando guía…' : <><Icon name="check" /> Generar guía</>}
                        </button>
                      </div>
                    </>
                  )}
                  </>
                  )}
                </>
              ) : (
                <>
                  {esAutobusConChofer(entregaPedido) && (
                    <div className="sysnote" style={{ marginBottom: 12, alignItems: 'flex-start' }} data-testid="asignar-central">
                      <Icon name="truck" />
                      <span><b>{textoLlevarACentral(entregaPedido?.paqueteria, (orderAddress(order.shipping_meta, null) as { city?: string } | null)?.city)}.</b> El chofer lo deja en la central de autobuses de Culiacán y ahí marca «Lo dejé en la central» (con la guía si se la dan). Si no la trae, la capturas en Seguimiento.</span>
                    </div>
                  )}
                  <label style={labelStyle}>Chofer</label>
                  <select style={inputStyle} value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                    <option value="">Selecciona…</option>
                    {getDrivers().map((d) => <option key={d.id} value={d.id}>{nombreRepartidor(d)}</option>)}
                  </select>
                  {/* Un botón apagado dice qué falta; un chofer que ya vino elegido se avisa para que se revise. */}
                  <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 6 }} data-testid="chofer-pista">
                    {entregaPedido?.lleva_asesor && driverId === entregaPedido.lleva_asesor.id ? <>Lo lleva <b>{entregaPedido.lleva_asesor.nombre ?? 'el asesor'}</b>{entregaPedido.lleva_asesor.hora ? <> (pasa a las {entregaPedido.lleva_asesor.hora})</> : null}: va como su chofer. En «Mis entregas» confirma que lo recibió, lo marca entregado con evidencia y registra el cobro.</> : !driverId ? 'Elige el chofer para continuar.' : choferVinoElegido === driverId ? 'Ya viene elegido. Cámbialo si la carga va con otro chofer.' : 'Al entregarle la carga, a él le aparece para que confirme que la recibió.'}
                  </div>
                  {error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 10 }} data-testid="chofer-error">{error}</div>}
                  <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
                    <button className="btn ghost" type="button" onClick={() => void asignarChofer(false)} disabled={!driverId || !!busy} data-testid="solo-asignar">Solo asignar: sale después</button>
                    <button className="btn" type="button" onClick={() => void asignarChofer(true)} disabled={!driverId || !!busy} data-testid="entregar-chofer">
                      <Icon name="truck" /> {busy === 'chofer' ? 'Entregando…' : 'Entregar al chofer'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
