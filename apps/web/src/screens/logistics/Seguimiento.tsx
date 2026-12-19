// SEGUIMIENTO (admin + staff de logística): todos los envíos —propios y
// paquetería— con su estatus, y DETECCIÓN DE ATORADOS (vencidos o surtidos sin
// salir). Es la vista para cazar el pedido que se atoró (caso S12840).
import React, { useEffect, useMemo, useState } from 'react'
import { escucharFiltro, tomarFiltro, verFiltro } from '../../data/store/filtroInicial'
import { avisar, pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { useRastreo } from '../../data/hooks/useRastreo'
import { RastreoEnvio } from '../../app/RastreoEnvio'
import { reloadShipments } from '../../data/store/shipmentsStore'
import { reloadOrders } from '../../data/store/ordersStore'
import { Icon } from '../../app/icons'
import { Vacio } from '../../app/EmptyState'
import { ExportButton } from '../../app/ExportButton'
import { fmtDate } from '../../lib/format'
import { signedProofUrl } from '../../lib/uploads'
import { entregar } from '../../data/ops/entregar'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useShipments } from '../../data/hooks/useShipments'
import { useProducts } from '../../data/hooks/useProducts'
import { useDoctors } from '../../data/hooks/useDoctors'
import { useRole } from '../../auth/RoleContext'
import { driverName, getDrivers, nombreRepartidor } from '../../data/mock/shipments'
import { clienteDePedido, deliveryOf } from '../../data/mock/profiles'
import { diagnoseShipment, envioVigente, esRecoge } from '../../data/ops/seguimiento'
import { ETAPAS, ETIQUETA_ETAPA, ETIQUETA_MEDIO, MEDIOS, agruparPorPaqueteria, grupoPaqueteria, contar, diagnosticoEnAlmacen, esperaEnAlmacen, etapaDe, medioDe, metodoPrometido, type EtapaEnvio, type MedioEnvio } from '../../data/ops/seguimientoVista'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { hoyNegocio } from '../../data/periodo'
import { entregarRecoge } from '../../data/store/ordersStore'
import { nombreSugerido } from '../../data/ops/rutaChofer'   // 1 dic · «Lo recogió <cliente>» en un toque
import type { Shipment } from '../../data/types'
import { cantidadVista } from '../../lib/cajas'
import { capitalizarNombre } from '../../lib/nombres'
import { formatAddress, orderAddress } from '../../data/ops/shippingAddress'
import { NotasDelPedido } from '../../app/NotasDelPedido'   // FICHA (19 dic)
import { useTeam } from '../../data/hooks/useTeam'
import { esEnvioACentral } from '../../data/ops/autobusCentral'   // AUTOBÚS CON HORARIO · el chofer lo lleva a la central
import { GuiaCentral } from '../driver/DejarEnCentral'
import { cantidadQueSale } from '../../data/ops/seguimiento'
import { BotonDeshacerEntrega } from '../packing/DeshacerEntrega'   // DESHACER ENTREGA (5 dic)
import { deshacible } from '../../data/ops/deshacerEntrega'
import { BotonCobertura } from '../../app/CoberturaCP'
import { FiltroPaqueteria } from '../../app/FiltroPaqueteria'   // COBERTURA POR C.P. (8 dic)
import { PERIODOS_ENTREGADOS, dentroDe, fechaEntregaDe, horaDe, porDiaDeEntrega, quienRecibio, rangoEntregados, type PeriodoEntregados } from '../../data/ops/entregados'   // ORDEN (18 dic)
import { diasTarde, llegadaDe, porDiaDeLlegada, salidaDe } from '../../data/ops/ordenEnCamino'   // ORDEN (18 dic)

interface Row {
  order: OrderWithItems
  shipment: Shipment | undefined
  stuck: boolean
  reason: string
  statusLabel: string
  statusPill: string
  medio: MedioEnvio | null      // por dónde viaja: paquetería, chofer o lo recogen
  etapa: EtapaEnvio             // en qué va: por preparar → preparado → en camino → entregado
  salida?: string | null        // solo «por preparar»: cuándo sale (o cuándo debió salir)
}

/**
 * `embebido`: cuando la lista vive dentro de otra pantalla (Inicio del vendedor, sección "en camino"), la sección
 * anfitriona ya trae su título: se ocultan el eyebrow propio y el Exportar (deshabilitado sin filas, solo ruido), y
 * sin pedidos se muestra un vacío compacto en lugar de nada. Por omisión, la pantalla completa de siempre.
 */
// SOLO LO QUE YA SALIÓ (2 dic 2026, Alberto: «hay una pestaña En camino adentro de otra que se llama En camino»).
// Dentro de Pedidos → En camino, Seguimiento solo muestra lo que ya salió y abre en «Sin confirmar entrega».
const ETIQUETA_DENTRO_CAMINO: Partial<Record<EtapaEnvio, string>> = { en_camino: 'Sin confirmar entrega', entregado: 'Entregados' }
/** Clave de orden de un renglón (texto que se ordena de menor a mayor). */
function clavaOrden(r: Row): string {
  const salio = r.shipment?.dispatched_at ?? r.shipment?.created_at ?? r.order.created_at
  if (r.etapa === 'entregado') { const t = fechaEntregaDe(r.order, r.shipment); return 'z' + String(9e15 - new Date(t).getTime()).padStart(16, '0') }
  return (r.etapa === 'en_camino' ? 'b' : 'a') + salio
}

/** Cómo se lee la lista: el historial de entregados (por día de entrega) o lo que va en camino (por cuándo debe llegar). */
type Vista = 'entregados' | 'camino' | null
const salidaIso = (r: Row) => r.shipment?.dispatched_at ?? r.shipment?.created_at ?? r.order.created_at

export function Seguimiento({ embebido = false, soloEtapas }: { embebido?: boolean; soloEtapas?: EtapaEnvio[] } = {}) {
  const { data: orders } = useAllOrders()
  const { data: shipments, resolveIncident, regresarAlAlmacen, cambiarChofer } = useShipments()
  const { data: products } = useProducts()
  const { data: doctors } = useDoctors()
  const { role, user } = useRole()
  const puedeAlmacen = role === 'admin' || role === 'warehouse' || role === 'packing'
  const [cambioDe, setCambioDe] = useState<string | null>(null)
  // TRAZABILIDAD COMPLETA (27 nov 2026, dueño: «¿por qué en Envíos nada más se ven las entregas locales? ¿no hay manera
  // de ver trazabilidad de envíos foráneos?»). La lista solo traía pedidos YA preparados: los foráneos pagados que
  // seguían en Almacén sin guía no existían aquí. Ahora entran también los que esperan en Almacén, y se filtra por
  // dónde viajan y en qué van. La vista embebida del vendedor («en camino») queda como estaba.
  const { byOrder } = useOrderMoney()
  const corte = useCorteEntrega()
  const hoy = hoyNegocio()
  const [medio, setMedio] = useState<MedioEnvio | 'todos'>('todos')
  const [etapa, setEtapa] = useState<EtapaEnvio | 'todas'>(soloEtapas?.[0] ?? 'todas')
  const etapasChips = soloEtapas ?? ETAPAS
  // BUSCADOR (7 dic 2026, Alberto): un pedido encontrado arriba llega como «pedido:<id>» y se muestra SOLO ese.
  // 19 dic 2026: el estado inicial solo MIRA el pedido pedido (verFiltro); se gasta en un efecto. Antes lo gastaba el
  // inicializador y, si React lo ejecutaba dos veces, la ficha no se abría.
  const [solo, setSolo] = useState<string | null>(() => { if (embebido) return null; const f = verFiltro('seguimiento'); return f?.startsWith('pedido:') ? f.slice(7) : null })
  useEffect(() => { if (!embebido) tomarFiltro('seguimiento') }, [embebido])
  useEffect(() => (embebido ? undefined : escucharFiltro('seguimiento', (f) => { tomarFiltro('seguimiento'); if (f.startsWith('pedido:')) setSolo(f.slice(7)) })), [embebido])
  const soloEtapasClave = soloEtapas?.join(',') ?? ''
  const soloEntregados = soloEtapasClave === 'entregado'
  const vista: Vista = embebido ? null : soloEntregados ? 'entregados' : soloEtapasClave === 'en_camino' ? 'camino' : null
  // PERIODO DE ENTREGADOS (18 dic 2026): eran 404 en una sola lista. De entrada, los últimos 7 días; se recuerda.
  const [periodo, setPeriodo] = useState<PeriodoEntregados>(() => { try { return (localStorage.getItem('rc_entregados_periodo') as PeriodoEntregados | null) ?? 'semana' } catch { return 'semana' } })
  const elegirPeriodo = (p: PeriodoEntregados) => { setPeriodo(p); try { localStorage.setItem('rc_entregados_periodo', p) } catch { /* sin almacenamiento */ } }
  const etiquetaEtapa = (e: EtapaEnvio) => (soloEtapas ? ETIQUETA_DENTRO_CAMINO[e] : undefined) ?? ETIQUETA_ETAPA[e]
  // BLOQUE1 · el pedido regresó (rechazado, no estaba…): vuelve a Surtido para asignar otro chofer.
  const regresar = async (shipmentId: string, folio: string) => {
    const motivo = await pedirTexto(`¿Por qué regresó ${folio} al almacén? (vuelve a Surtido para asignarle chofer de nuevo)`)
    if (!motivo || !motivo.trim()) return
    const r = await regresarAlAlmacen(shipmentId, motivo.trim(), folio)
    if (r.ok) void avisar(`${folio} regresó al almacén. Asígnale chofer de nuevo en Surtido.`)
  }
  const cambiar = async (shipmentId: string, driverId: string, folio: string) => {
    setCambioDe(null)
    if (!driverId) return
    const r = await cambiarChofer(shipmentId, driverId, folio)
    if (r.ok) void avisar(`Listo: ${folio} ahora lo lleva ${driverName(driverId)}.`)
  }

  // Vendedor: solo pedidos de SU cartera (doctor.meta.owner). Otros roles: todos.
  const ownerByDoctor = useMemo(() => {
    const m: Record<string, string> = {}
    doctors.forEach((d) => { const o = (d.meta as Record<string, unknown>)?.owner as string; if (o) m[d.id] = o })
    return m
  }, [doctors])
  // AUDITORÍA (19 nov 2026) · la base ya le entrega al vendedor SOLO los pedidos de su cartera (RLS); el filtro por
  // doctor.meta.owner dejaba la lista siempre vacía (los pedidos son de cliente, sin doctor). Se conserva la firma.
  const inCartera = (o: OrderWithItems) => role !== 'pos' || !!o || !!ownerByDoctor

  const incidents = useMemo(
    () => shipments
      .filter((s) => s.incident && !s.incident.resolved && s.status !== 'delivered' && s.status !== 'cancelado')   // AUDITORÍA · lo entregado o cancelado ya no se «reintenta»
      .map((s) => ({ shipment: s, order: orders.find((o) => o.id === s.order_id) }))
      .filter(({ order }) => (order ? inCartera(order) : role !== 'pos')),
    [shipments, orders, role, user, ownerByDoctor],
  )

  const prodName = useMemo(() => {
    const m: Record<string, string> = {}
    products.forEach((p) => (m[p.id] = p.name))
    return m
  }, [products])

  const rows = useMemo(() => {
    const noEsPos = (o: OrderWithItems) => (o.shipping_meta as { channel?: string } | null)?.channel !== 'pos'   // POS no es envío
    const inFlight = orders.filter((o) => ['packed', 'shipped', 'delivered'].includes(o.status ?? '') && noEsPos(o) && inCartera(o))
    const enCurso = inFlight
      .map((o): Row => {
        const shipment = envioVigente(shipments, o.id)
        // 18 dic 2026 (Alberto): si su guía ya dice «entregado» va con los entregados aunque el pedido no se haya cerrado.
        const base = { order: o, shipment, medio: medioDe(o, shipment), etapa: shipment?.status === 'delivered' ? 'entregado' as const : etapaDe(o) }
        // REVISIÓN 19 nov · la vendedora ve el pedido pero no su envío (permisos): sin envío legible no se inventa
        // «sin asignar · N días detenido»; se muestra el estado del pedido.
        if (role === 'pos' && !shipment && o.status !== 'delivered') return { ...base, stuck: false, reason: '', statusLabel: o.status === 'shipped' ? 'En camino' : 'Preparando envío', statusPill: 'p-neu' }
        return { ...base, ...diagnoseShipment(o, shipment) }
      })
    // Los que ya le tocan a Almacén y siguen sin prepararse (pagados o con crédito): sin ellos, un foráneo sin guía no existía aquí.
    const enAlmacen = embebido ? [] : orders
      .filter((o) => noEsPos(o) && inCartera(o) && esperaEnAlmacen(o, byOrder[o.id]))
      .map((o): Row => ({ order: o, shipment: undefined, medio: medioDe(o, undefined), etapa: 'por_preparar', ...diagnosticoEnAlmacen(o, hoy, corte) }))
    return [...enAlmacen, ...enCurso]
      .filter((r) => !soloEtapas || soloEtapas.includes(r.etapa))
      // ORDEN CLARO (18 dic 2026, Alberto): atrasados primero; lo que va en camino, del que salió hace más tiempo al más
      // reciente; lo entregado, lo último entregado arriba; lo que no ha salido, del pedido más viejo al más nuevo.
      .sort((a, b) => Number(b.stuck) - Number(a.stuck) || clavaOrden(a).localeCompare(clavaOrden(b)))
  }, [orders, shipments, role, user, ownerByDoctor, byOrder, hoy, corte, embebido, soloEtapasClave])
  const cuenta = useMemo(() => contar(rows, medio), [rows, medio])
  const rangoE = vista === 'entregados' ? rangoEntregados(periodo, hoy) : null
  const visiblesBase = embebido ? rows : solo ? rows.filter((r) => r.order.id === solo) : rows.filter((r) => (medio === 'todos' || r.medio === medio) && (etapa === 'todas' || r.etapa === etapa)
    && (vista !== 'entregados' || dentroDe(fechaEntregaDe(r.order, r.shipment), rangoE)))
  // 8 dic 2026 · botones por paquetería (como Preparar): Todos · DHL · Estafeta · Chofer propio · ETN…
  const [paqFiltro, setPaqFiltro] = useState('todos')
  const rangoGrupo = (n: string) => n === 'DHL' ? 0 : n === 'Estafeta' ? 1 : n === 'Chofer propio' ? 2 : n === 'Lo recogen' ? 8 : n === 'Sin paquetería todavía' ? 9 : 3
  const medioFila = (r: Row) => { const nombre = grupoPaqueteria(r.order, r.shipment, r.medio); return { nombre, rango: rangoGrupo(nombre) } }
  const visibles = paqFiltro === 'todos' || solo ? visiblesBase : visiblesBase.filter((r) => medioFila(r).nombre === paqFiltro)
  const pedidoSolo = solo ? orders.find((o) => o.id === solo) ?? null : null
  // Lo que sigue en Almacén se avisa aparte de los «atorados»: así el número de atorados es el MISMO que ven en Inicio y en
  // el Tablero (preparados sin salir o con entrega vencida), y lo que Almacén no ha preparado tiene su propio aviso.
  const delMedio = rows.filter((r) => medio === 'todos' || r.medio === medio)
  const enAlmacenN = delMedio.filter((r) => r.etapa === 'por_preparar').length
  const pasadosN = delMedio.filter((r) => r.etapa === 'por_preparar' && r.stuck).length
  const sinGuia = delMedio.filter((r) => r.etapa === 'por_preparar' && r.medio === 'paqueteria').length
  const stuckCount = (embebido ? rows : delMedio).filter((r) => r.stuck && r.etapa !== 'por_preparar').length


  return (
    <div className="grid seg-lista" style={{ gap: 10 }}>
      {/* 15 dic 2026 (David: «roba mucho espacio»): filtros, cobertura y exportar en UNA fila; sin el título repetido
          (la pestaña ya dice Seguimiento). */}
      {!embebido && (
        <div className="seg-filtros seg-barra" data-testid="seg-filtros">
          <div className="hoy-filtros" role="group" aria-label="En qué va">
            {/* BOTONES CON LÓGICA (5 dic 2026): una sola fila de filtros. «Por dónde viaja» es un selector compacto al inicio. */}
            {/* 18 dic 2026: en En camino y Entregados la paquetería ya está en los botones de abajo; este selector decía lo mismo. */}
            {vista === 'entregados' && PERIODOS_ENTREGADOS.map((p) => (
              <button key={p.k} type="button" className={'fchip' + (periodo === p.k ? ' on' : '')} aria-pressed={periodo === p.k} onClick={() => elegirPeriodo(p.k)} data-testid={`seg-periodo-${p.k}`}>{p.t}</button>
            ))}
            {!vista && <label className={'fsel' + (medio !== 'todos' ? ' on' : '')}>
              <select value={medio} onChange={(e) => setMedio(e.target.value as typeof medio)} data-testid="seg-medio" aria-label="Por dónde viaja">
                <option value="todos">Viaja por: todos ({rows.length})</option>
                {MEDIOS.map((m) => <option key={m} value={m}>{ETIQUETA_MEDIO[m]} ({cuenta.porMedio[m]})</option>)}
              </select>
            </label>}
            {/* 4 dic 2026 (Alberto): con «Chofer local» + «Sin confirmar entrega» en 0 no veía nada y no sabía cómo quitarlo. */}
            {/* 18 dic 2026: con una sola etapa en la pestaña, «Todos» y esa etapa decían lo mismo dos veces; no se muestran. */}
            {etapasChips.length > 1 && <button type="button" className={'fchip' + (etapa === 'todas' ? ' on' : '')} aria-pressed={etapa === 'todas'} onClick={() => setEtapa('todas')} data-testid="seg-etapa-todas">Todos <b>{etapasChips.reduce((n, e) => n + (cuenta.porEtapa[e] ?? 0), 0)}</b></button>}
            {etapasChips.length > 1 && etapasChips.map((e) => (
              <button key={e} type="button" className={'fchip' + (etapa === e ? ' on' : '')} aria-pressed={etapa === e} onClick={() => setEtapa(etapa === e ? 'todas' : e)} data-testid={`seg-etapa-${e}`}>{etiquetaEtapa(e)} <b>{cuenta.porEtapa[e]}</b></button>
            ))}
          </div>
          <div className="seg-barra-der">{vista !== 'entregados' && <BotonCobertura />}
          <ExportButton
          name="seguimiento-envios"
          style={{}}
          rows={(vista === 'entregados' ? visiblesBase : rows).map((r) => {
            const client = clienteDePedido(r.order)
            const method = r.shipment
              ? r.shipment.driver_id ? `Chofer propio · ${driverName(r.shipment.driver_id)}` : `${r.shipment.carrier}${r.shipment.tracking_number ? ` · guía ${r.shipment.tracking_number}` : ''}`
              : metodoPrometido(r.order)
            return {
              folio: r.order.external_ref, viaja: r.medio ? ETIQUETA_MEDIO[r.medio] : '', estatus: r.statusLabel, detenido: r.stuck ? 'Sí' : 'No', motivo: r.reason || (r.salida ?? ''),
              cliente: client?.name ?? '', metodo: method,
              productos: r.order.items.filter((it) => cantidadQueSale(r.order, it) > 0).map((it) => prodName[it.product_id ?? ''] ?? 'Producto').join(', '),   // 16 dic: sin lo que pasó al complemento
              estimada: r.shipment?.estimated_delivery_at ?? '',
              entregado: r.etapa === 'entregado' ? fechaEntregaDe(r.order, r.shipment) : '', recibio: r.etapa === 'entregado' ? quienRecibio(r.order, r.shipment) ?? '' : '',
            }
          })}
          columns={[
            { key: 'folio', label: 'Folio' },
            { key: 'viaja', label: 'Viaja por' },
            { key: 'estatus', label: 'Estatus' },
            { key: 'detenido', label: 'Detenido' },
            { key: 'motivo', label: 'Motivo' },
            { key: 'cliente', label: 'Cliente' },
            { key: 'metodo', label: 'Método de envío' },
            { key: 'productos', label: 'Productos' },
            { key: 'estimada', label: 'Entrega estimada', format: (v) => (v ? fmtDate(v as string) : '') },
            ...(vista === 'entregados' ? [{ key: 'entregado', label: 'Entregado el', format: (v: unknown) => (v ? `${fmtDate(v as string)} ${horaDe(v as string)}` : '') }, { key: 'recibio', label: 'Recibió' }] : []),
          ]}
        />
          </div>
        </div>
      )}

      {!embebido && enAlmacenN > 0 && (etapa === 'todas' || etapa === 'por_preparar') && (
        <div className="sysnote" data-testid="seg-en-almacen" style={pasadosN > 0 ? { background: 'var(--warn-bg)', borderColor: 'var(--warn-line)', color: 'var(--warn)' } : undefined}>
          <Icon name="truck" />
          <span>
            <b>{enAlmacenN} {enAlmacenN === 1 ? 'pedido sigue' : 'pedidos siguen'} en Almacén sin preparar</b>{pasadosN > 0 ? ` · ${pasadosN} ya ${pasadosN === 1 ? 'pasó' : 'pasaron'} su fecha de salida` : ''}.
            {sinGuia > 0 && <> {sinGuia === 1 ? '1 va por paquetería y aún no tiene guía' : `${sinGuia} van por paquetería y aún no tienen guía`}: el rastreo aparece aquí en cuanto Almacén la registra.</>}
          </span>
        </div>
      )}

      {/* UN SOLO AVISO (28 nov 2026, dueño: «esta sección no se ve lo suficientemente bien»): los atrasados en una línea;
          el detalle va en cada renglón. */}
      {incidents.length > 0 && (
        <div className="card" style={{ borderLeft: '4px solid var(--danger)' }}>
          <div className="eyebrow">Incidencias de entrega ({incidents.length})</div>
          {incidents.map(({ shipment, order }) => {
            const folio = order?.external_ref ?? shipment.order_id
            return (
              <div key={shipment.id} className="lrow">
                <div>
                  <div className="nm mono">{folio}</div>
                  <div className="lt">{shipment.incident!.type}{shipment.incident!.note ? ` · ${shipment.incident!.note}` : ''}</div>
                </div>
                <div className="seg-inc-acciones">
                  <button className="btn sm" type="button" onClick={() => resolveIncident(shipment.id, folio)}>
                    <Icon name="check" /> Reintentar
                  </button>
                  {puedeAlmacen && shipment.driver_id && (cambioDe === shipment.id ? (
                    <select className="seg-chofer" autoFocus defaultValue="" aria-label="Nuevo chofer" onChange={(e) => void cambiar(shipment.id, e.target.value, folio)} onBlur={() => setCambioDe(null)}>
                      <option value="" disabled>Elegir chofer…</option>
                      {getDrivers().filter((d) => d.id !== shipment.driver_id).map((d) => <option key={d.id} value={d.id}>{nombreRepartidor(d)}</option>)}
                    </select>
                  ) : (
                    <button className="btn ghost sm" type="button" onClick={() => setCambioDe(shipment.id)} data-testid="cambiar-chofer">Cambiar chofer</button>
                  ))}
                  {puedeAlmacen && shipment.driver_id && (
                    <button className="btn ghost sm" type="button" onClick={() => void regresar(shipment.id, folio)} data-testid="regreso-almacen">Regresó al almacén</button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {embebido && rows.length === 0 && (
        <div className="op-vacio"><Vacio plano icono="truck" titulo="Sin pedidos en camino" data-testid="seguimiento-vacio" /></div>
      )}

      {/* 18 dic 2026: sin nada que mostrar, la pestaña quedaba en blanco con solo los botones de arriba. */}
      {!embebido && !solo && rows.length === 0 && (
        <div className="op-vacio"><Vacio plano icono="truck" data-testid="seg-vacio"
          titulo={vista === 'camino' ? 'Nada en camino' : vista === 'entregados' ? 'Todavía no hay entregas' : 'Sin envíos'}
          pista={vista === 'camino' ? 'Aquí aparece cada paquete en cuanto sale del almacén, ordenado por el día en que debe llegar.' : undefined} /></div>
      )}

      {solo && (
        <div className="sysnote" style={{ alignItems: 'center' }} data-testid="seg-solo">
          <Icon name="search" />
          <span>{visibles.length ? <>Mostrando solo el pedido <b>{pedidoSolo?.external_ref ?? ''}</b>.</> : pedidoSolo
            ? <>El pedido <b>{pedidoSolo.external_ref}</b> {pedidoSolo.status === 'cancelled' ? 'está cancelado' : 'todavía no le toca a Almacén (espera pago o autorización de Ventas)'}.</>
            : 'No encontré ese pedido.'}</span>
          <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setSolo(null)} data-testid="seg-solo-todos">Ver todos</button>
        </div>
      )}

      {!solo && !embebido && rows.length > 0 && visibles.length === 0 && !(vista === 'entregados' && visiblesBase.length === 0) && (
        <div className="op-vacio"><Vacio plano icono="truck" titulo="Nada con ese filtro" data-testid="seg-filtro-vacio"
          pista={etapa !== 'todas' ? `No hay pedidos en «${etiquetaEtapa(etapa)}»${medio !== 'todos' ? ` de ${ETIQUETA_MEDIO[medio].toLowerCase()}` : ''}.` : undefined}
          accion={<button type="button" className="btn sm" onClick={() => setEtapa('todas')} data-testid="seg-ver-todos">Ver todos{medio !== 'todos' ? ` los de ${ETIQUETA_MEDIO[medio].toLowerCase()}` : ''}</button>} /></div>
      )}

      {((!solo && !embebido && visiblesBase.length > 0) || stuckCount > 0) && (
        <div className="seg-barra seg-barra--paq">
          {!solo && !embebido && visiblesBase.length > 0 && <FiltroPaqueteria items={visiblesBase} medioDe={medioFila} valor={paqFiltro} onCambio={setPaqFiltro} testid="seg-paq"
            fijos={[{ nombre: 'DHL', rango: 0 }, { nombre: 'Estafeta', rango: 1 }, { nombre: 'Chofer propio', rango: 2 }]} />}
          {/* UN SOLO AVISO (28 nov 2026): los atrasados en una línea; el detalle va en cada renglón. */}
          {stuckCount > 0 && vista !== 'camino' && <span className="seg-atrasados"><Icon name="truck" /><span><b>{stuckCount} {stuckCount === 1 ? 'atrasado' : 'atrasados'}</b> · van primero en su paquetería, marcados en rojo</span></span>}
        </div>
      )}
      {/* 8 dic 2026 · David: organizados por paquetería (DHL, Estafeta, ETN, autobús, chofer propio…). */}
      {/* ENTREGADOS POR DÍA (18 dic 2026, Alberto): el historial se lee por fecha de entrega (lo último arriba); la paquetería
          sigue en los botones de arriba. Lo demás, por paquetería. */}
      {/* EN CAMINO (18 dic 2026): por cuándo debe llegar, lo que ya debió llegar arriba y en rojo. */}
      {(solo ? [{ titulo: '', filas: visibles, tarde: false }]
        : vista === 'entregados' ? porDiaDeEntrega(visibles, (r) => fechaEntregaDe(r.order, r.shipment), hoy).map((g) => ({ ...g, tarde: false }))
        : vista === 'camino' ? porDiaDeLlegada(visibles, (r) => llegadaDe(r.order, r.shipment), salidaIso, hoy)
        : agruparPorPaqueteria(visibles, (r) => grupoPaqueteria(r.order, r.shipment, r.medio)).map((g) => ({ ...g, tarde: false }))).map((g) => (
        <React.Fragment key={g.titulo || 'solo'}>
          {g.titulo && <div className={'eyebrow seg-grupo' + (g.tarde ? ' seg-grupo--tarde' : '')} data-testid={`seg-grupo-${g.titulo}`}>{g.titulo} <span className={'pill ' + (g.tarde ? 'p-dang' : 'p-neu')}>{g.filas.length}</span></div>}
          {g.filas.map((r) => <ShipmentRow key={r.order.id} row={r} prodName={prodName} vista={vista} hoy={hoy} ficha={!!solo} />)}
        </React.Fragment>
      ))}
      {vista === 'entregados' && !solo && visiblesBase.length === 0 && rows.length > 0 && (
        <div className="op-vacio"><Vacio plano icono="truck" titulo={`Nada entregado ${periodo === 'hoy' ? 'hoy' : 'en este periodo'}`} data-testid="seg-periodo-vacio"
          accion={periodo !== 'todo' ? <button type="button" className="btn sm" onClick={() => elegirPeriodo(periodo === 'hoy' ? 'semana' : 'todo')}>{periodo === 'hoy' ? 'Ver los últimos 7 días' : 'Ver todo'}</button> : undefined} /></div>
      )}
    </div>
  )
}

function ShipmentRow({ row, prodName, vista = null, hoy, ficha = false }: { row: Row; prodName: Record<string, string>; vista?: Vista; hoy?: string; ficha?: boolean }) {
  const { data: products } = useProducts()   // CAJAS-MEDIOS: para leer media caja en cajas
  const { order, shipment, stuck, reason, statusLabel, statusPill } = row
  const { role } = useRole()
  const { cambiarChofer } = useShipments()
  const { data: equipo } = useTeam()
  // Quién lo vendió, por nombre (si no está en el equipo cargado, el nombre del correo).
  const vendedorVisible = (o: OrderWithItems) => {
    const m = (o.shipping_meta ?? {}) as { seller?: string | null; seller_profile_id?: string | null }
    const u = equipo.find((x) => (m.seller_profile_id && x.id === m.seller_profile_id) || (m.seller && x.email === m.seller))
    if (u?.name) return capitalizarNombre(u.name.split(' ')[0]) || u.name
    return m.seller ? capitalizarNombre(m.seller.split('@')[0].split(/[._]/)[0]) : null
  }
  // BLOQUE1 · cambiar el chofer de una entrega viva (el chofer no vino, se reparte la ruta…).
  const cambiable = (role === 'admin' || role === 'warehouse' || role === 'packing') && !!shipment?.driver_id
    && ['por_despachar', 'despachado', 'out_for_delivery', 'incident'].includes(shipment.status ?? '')
  const [cambiando, setCambiando] = useState(false)
  const client = clienteDePedido(order)
  const deliv = deliveryOf(order) // dirección de ENTREGA del pedido (respaldo al perfil)
  const items = order.items.filter((it) => it.unit_price != null)
  const recoge = esRecoge(order)
  const [verDetalle, setVerDetalle] = useState(false)
  const nombreProd = (id: string | null | undefined) => prodName[id ?? ''] ?? 'Producto'
  const resumenProductos = items.length === 0 ? 'sin productos' : items.length === 1
    ? `${nombreProd(items[0].product_id)} ×${cantidadVista(products.find((p) => p.id === items[0].product_id), items[0].qty)}`
    : `${nombreProd(items[0].product_id)} y ${items.length - 1} más`
  const dOrden = orderAddress(order.shipping_meta, null)
  const destinoCorto = recoge ? 'Recoge en sucursal' : [dOrden?.city, dOrden?.state].filter(Boolean).map((x) => (x === x!.toUpperCase() ? capitalizarNombre(x!) : x)).join(', ') || 'sin dirección'
  // AUTOBÚS CON HORARIO (4 dic 2026) · el chofer lo lleva a la central; luego viaja en autobús con su guía.
  const central = esEnvioACentral(shipment)
  const puedeGuiaCentral = central && (role === 'admin' || role === 'warehouse' || role === 'packing')
    && ['despachado', 'out_for_delivery', 'incident', 'in_transit'].includes(shipment?.status ?? '')
  const method = shipment
    ? central
      ? shipment.status === 'in_transit'
        ? `${shipment.carrier ?? 'Autobús'} · en camino por autobús${shipment.tracking_number ? ` · guía ${shipment.tracking_number}` : ' · sin guía'}`
        : `Chofer ${driverName(shipment.driver_id)} → central ${shipment.carrier ?? 'de autobuses'}`
      : shipment.driver_id
      ? `Chofer propio · ${driverName(shipment.driver_id)}`
      : `${shipment.carrier}${shipment.tracking_number ? ` · guía ${shipment.tracking_number}` : ''}`
    : recoge ? 'Recoge en sucursal' : metodoPrometido(order)
  // Recoge en sucursal: se cierra aquí cuando el cliente pasa por su pedido (no hay chofer ni guía que lo cierren).
  const puedeEntregarRecoge = recoge && !shipment && order.status === 'shipped'
  const recogioYa = (order.shipping_meta as { recogio?: string } | null)?.recogio
  const [recogeAbierto, setRecogeAbierto] = useState(false)
  const [recogio, setRecogio] = useState('')
  const [entregandoRecoge, setEntregandoRecoge] = useState(false)
  const confirmarRecoge = async () => {
    if (!recogio.trim()) return
    setEntregandoRecoge(true)
    const r = await entregarRecoge(order.id, recogio.trim())
    setEntregandoRecoge(false)
    if (r.ok) setRecogeAbierto(false)
  }

  // PAQ-A · Envío por paquetería: su estado lo reporta la paquetería. Se pone al día al abrir; si ya entregó, el
  // pedido se cierra solo. El cierre manual queda solo como respaldo (cuando la paquetería no lo refleja).
  const tieneGuia = !!shipment && !shipment.driver_id && !!shipment.tracking_number
  const { rastreo, cargando: consultando, actualizar: actualizarRastreo } = useRastreo(order.id, tieneGuia && shipment?.status !== 'delivered', () => { reloadShipments(); reloadOrders() })
  const [recibio, setRecibio] = useState('')
  const [marcando, setMarcando] = useState(false)
  // Paquetería (envío sin chofer, en tránsito): staff cierra la entrega — antes no había
  // forma y quedaban "enviados" para siempre. confirmar_entrega autoriza a admin/almacén.
  // 4 dic 2026 · Alberto: «que los pedidos del chofer también los pueda marcar yo como entregados». Almacén/Dirección
  // cierran también los del chofer (el servidor ya lo permite al personal), p. ej. si el chofer no pudo marcarlo.
  const porChofer = !!shipment?.driver_id
  const puedeCerrarPaqueteria = !!shipment && shipment.status !== 'delivered' && shipment.status !== 'cancelado' && order.status === 'shipped'
  // Prueba de entrega visible (recall/disputa): antes la foto se guardaba y nadie la veía.
  const tienePrueba = !!shipment && shipment.status === 'delivered' && !!shipment.proof_image_url
  const abrirPrueba = async () => {
    const url = await signedProofUrl(shipment?.proof_image_url ?? null)
    if (url) window.open(url, '_blank', 'noopener')
    else void avisar('No se pudo abrir la evidencia de entrega.')
  }
  // 8 dic 2026 · David: en la CENTRAL DE AUTOBUSES nuestro trabajo termina al dejarlo; quién lo recoge en la terminal
  // es tema del cliente → un toque, sin pedir nombre.
  const textoCentral = `Dejado en la central de autobuses${shipment?.tracking_number ? ` · guía ${shipment.tracking_number}` : ''}`
  const cerrarPaqueteria = async (nombre?: string) => {
    const quien = (nombre ?? recibio).trim()
    if (!shipment || !quien) return
    const r = await entregar(shipment.id, order.id, null, quien)
    // Si no quedó, el formulario sigue abierto con lo capturado; el motivo aparece
    // en la franja de avisos.
    if (r.ok) setMarcando(false)
  }

  // El botón de cierre manual va en la línea del rastreo (paquetería con guía, sin formulario abierto).
  const cierreEnLinea = puedeCerrarPaqueteria && !central && !marcando && !tienePrueba && (tieneGuia ? !porChofer : true)
  const botonCierre = <button className="btn ghost sm" type="button" onClick={() => setMarcando(true)} data-testid="seg-marcar-entregado" title={porChofer ? 'Márcalo si el chofer ya lo entregó y no lo marcó en su celular.' : 'Úsalo solo si la paquetería ya entregó al cliente y el sistema no lo refleja: normalmente se cierra solo con el rastreo.'}><Icon name="check" /> {porChofer ? 'Marcar entregado' : 'Cerrar entrega manualmente'}</button>
  // Lo de abajo (central de autobuses, recoger en sucursal, cerrar la entrega) es igual en el renglón y en la ficha.
  const fichaAbajo = () => (
    <>
      {puedeGuiaCentral && shipment && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }} data-testid="seg-central">
          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{shipment.status === 'in_transit' ? 'Quedó en la central de autobuses.' : 'El chofer lo lleva a la central de autobuses.'}</span>
          <GuiaCentral shipmentId={shipment.id} status={shipment.status} guiaActual={shipment.tracking_number} folio={order.external_ref ?? 'Pedido'}
            onListo={(t) => { void avisar(t); reloadShipments() }} />
        </div>
      )}

      {(puedeEntregarRecoge || (recoge && recogioYa && vista !== 'entregados')) && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }} data-testid="recoge-cierre">
          {recogioYa && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Recogió: {recogioYa}</span>}
          {puedeEntregarRecoge && (recogeAbierto ? (
            <>
              <input value={recogio} onChange={(e) => setRecogio(e.target.value)} placeholder="¿Quién lo recogió?" aria-label="Quién lo recogió" autoComplete="off" name={`recogio-${order.id}`} data-testid="recoge-quien"
                style={{ flex: 1, minWidth: 200, padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, outline: 'none', backgroundColor: 'var(--cp-surface)' }} />
              <button className="btn sm" type="button" disabled={!recogio.trim() || entregandoRecoge} style={!recogio.trim() ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => void confirmarRecoge()} data-testid="recoge-confirmar"><Icon name="check" /> {entregandoRecoge ? 'Guardando…' : 'Confirmar entrega'}</button>
              <button className="btn ghost sm" type="button" onClick={() => setRecogeAbierto(false)}>Cancelar</button>
              {!recogio.trim() && nombreSugerido(client.name) && <button className="btn ghost sm" type="button" onClick={() => setRecogio(nombreSugerido(client.name)!)} data-testid="recoge-sugerido">Lo recogió {nombreSugerido(client.name)}</button>}
            </>
          ) : (
            <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => setRecogeAbierto(true)} data-testid="recoge-entregar"><Icon name="check" /> Entregado al cliente</button>
          ))}
        </div>
      )}

      {((tienePrueba && vista !== 'entregados') || (puedeCerrarPaqueteria && !cierreEnLinea)) && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          {tienePrueba && (
            <button className="btn ghost sm" type="button" onClick={abrirPrueba}><Icon name="image" /> Ver prueba de entrega</button>
          )}
          {shipment?.status === 'delivered' && shipment.received_by && (
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Recibió: {shipment.received_by}</span>
          )}
          {puedeCerrarPaqueteria && central ? (
            <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => void cerrarPaqueteria(textoCentral)} data-testid="seg-central-entregado"><Icon name="check" /> Ya quedó en la central: marcar entregado</button>
          ) : puedeCerrarPaqueteria && (marcando ? (
            <>
              <input value={recibio} onChange={(e) => setRecibio(e.target.value)} autoComplete="off" placeholder={porChofer ? '¿Quién recibió el pedido?' : '¿Quién recibió el paquete? (acuse de la paquetería)'}
                style={{ flex: 1, minWidth: 200, padding: '8px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, outline: 'none', backgroundColor: 'var(--cp-surface)' }} />
              <button className="btn sm" type="button" disabled={!recibio.trim()} style={!recibio.trim() ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => void cerrarPaqueteria()}><Icon name="check" /> Confirmar entrega</button>
              <button className="btn ghost sm" type="button" onClick={() => setMarcando(false)}>Cancelar</button>
            </>
          ) : (
            <button className="btn ghost sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => setMarcando(true)} data-testid="seg-marcar-entregado" title={porChofer ? 'Márcalo si el chofer ya lo entregó y no lo marcó en su celular.' : 'Úsalo solo si la paquetería ya entregó al cliente y el sistema no lo refleja: normalmente se cierra solo con el rastreo.'}><Icon name="check" /> {porChofer ? 'Marcar entregado' : 'Cerrar entrega al cliente manualmente'}</button>
          ))}
        </div>
      )}
    </>
  )
  // FICHA DEL PEDIDO (19 dic 2026, Alberto: «cuando busco un pedido me manda a esto… le falta información y acomodo»).
  // Desde el buscador, el pedido se abre completo: arriba lo urgente con sus botones, el avance, la entrega (con
  // referencias y quién recibe), lo que va en el paquete (sin precios), el rastreo y las notas. Sin teléfono ni costos.
  if (ficha) {
    const dir = orderAddress(order.shipping_meta, null)
    const llega = llegadaDe(order, shipment)
    const tarde = order.status === 'shipped' && llega ? diasTarde(llega, hoy ?? '') : 0
    const entregadoEl = ['delivered', 'fulfilled'].includes(order.status ?? '') || shipment?.status === 'delivered' ? fechaEntregaDe(order, shipment) : null
    const preparado = ['packed', 'shipped', 'delivered', 'fulfilled'].includes(order.status ?? '')
    const salio = ['shipped', 'delivered', 'fulfilled'].includes(order.status ?? '')
    const vendio = vendedorVisible(order)
    const pasos: Array<{ t: string; f?: string | null; hecho: boolean; mal?: boolean }> = recoge
      ? [{ t: 'Pedido', f: order.created_at, hecho: true }, { t: 'Preparado', hecho: preparado }, { t: 'Listo para recoger', hecho: salio },
        { t: 'Lo recogió', f: entregadoEl, hecho: !!entregadoEl }]
      : [{ t: 'Pedido', f: order.created_at, hecho: true }, { t: 'Preparado', hecho: preparado },
        { t: shipment?.driver_id ? 'Con el chofer' : 'Guía', f: shipment?.created_at ?? null, hecho: !!shipment },
        { t: 'En camino', f: salio ? (shipment?.dispatched_at ?? shipment?.created_at ?? null) : null, hecho: salio, mal: !entregadoEl && (stuck || tarde > 0) },
        { t: 'Entregado', f: entregadoEl, hecho: !!entregadoEl }]
    const actual = pasos.findIndex((x) => !x.hecho)
    const lineas = order.items.filter((it) => cantidadQueSale(order, it) > 0)
    const aviso = !entregadoEl && (tarde > 0 || stuck)
    return (
      <div className="card seg-ficha" data-testid={`seg-fila-${order.external_ref ?? order.id}`} data-medio={row.medio ?? ''} data-etapa={row.etapa}>
        <div className="seg-ficha-cab">
          <div>
            <h2 className="seg-ficha-nombre" data-testid="seg-ficha-nombre">{capitalizarNombre(client.name)}{client.clinic ? <span> · {client.clinic}</span> : null}</h2>
            <div className="seg-ficha-sub"><span className="mono">{order.external_ref}</span> · pedido el {fmtDate(order.created_at)}{vendio ? ` · vendió ${vendio}` : ''}</div>
          </div>
          <span className={'pill ' + (aviso ? 'p-dang' : statusPill)} data-testid="seg-ficha-estado"><span className="d" /> {statusLabel}{tarde > 0 ? ` · ${tarde} ${tarde === 1 ? 'día' : 'días'} tarde` : ''}</span>
        </div>

        {(aviso || (tieneGuia && shipment?.status !== 'delivered') || cierreEnLinea || deshacible(order, role)) && (
          <div className={'seg-ficha-aviso' + (aviso ? ' is-mal' : '')} data-testid="seg-ficha-aviso">
            {aviso && <span className="seg-ficha-aviso-t"><Icon name="alert" /> {tarde > 0 ? <>Debía llegar el {fmtDate(`${llega}T12:00:00`)}{reason ? ` · ${reason}` : ''}</> : reason}</span>}
            <span className="seg-ficha-acc">
              {tieneGuia && shipment?.status !== 'delivered' && <button className="btn ghost sm" type="button" onClick={actualizarRastreo} disabled={consultando} data-testid="rastreo-actualizar"><Icon name="clock" /> {consultando ? 'Consultando…' : 'Actualizar rastreo'}</button>}
              {cierreEnLinea && botonCierre}
              {deshacible(order, role) && entregadoEl && Date.now() - new Date(entregadoEl).getTime() < 7 * 864e5 && <span data-testid="seg-deshacer"><BotonDeshacerEntrega orderId={order.id} folio={order.external_ref ?? 'Pedido'} /></span>}
            </span>
          </div>
        )}

        <ol className="seg-avance" aria-label="Avance del pedido" data-testid="seg-avance">
          {pasos.map((x, i) => (
            <li key={x.t} className={x.hecho ? 'is-hecho' : i === actual ? (x.mal || pasos[i - 1]?.mal ? 'is-mal' : 'is-actual') : x.mal ? 'is-mal' : ''} aria-current={i === actual ? 'step' : undefined}>
              <span className="seg-avance-t">{x.t}</span>
              <span className="seg-avance-f">{x.f ? fmtDate(x.f) : x.t === 'Entregado' && llega && !x.hecho ? `debía ${fmtDate(`${llega}T12:00:00`)}` : ''}</span>
            </li>
          ))}
        </ol>

        <div className="seg-ficha-grid">
          <section className="seg-ficha-caja" data-testid="seg-ficha-entrega">
            <h3><Icon name="home" /> Entrega</h3>
            <dl>
              {recoge ? <><dt>Cómo</dt><dd>Recoge en sucursal</dd></> : <><dt>Dirección</dt><dd>{dir ? formatAddress(dir) : deliv.addr || 'Sin dirección'}</dd></>}
              {!recoge && dir?.refs && <><dt>Referencias</dt><dd data-testid="seg-ficha-refs">{dir.refs}</dd></>}
              {(dir?.contact || quienRecibio(order, shipment)) && <><dt>{entregadoEl ? 'Recibió' : 'Recibe'}</dt><dd>{entregadoEl ? quienRecibio(order, shipment) ?? dir?.contact : dir?.contact}</dd></>}
              <dt>Se va por</dt><dd>{method}</dd>
            </dl>
            {cambiable && (cambiando ? (
              <select className="seg-chofer" autoFocus defaultValue="" aria-label="Nuevo chofer" onBlur={() => setCambiando(false)}
                onChange={(e) => { const v = e.target.value; setCambiando(false); if (v) void cambiarChofer(shipment!.id, v, order.external_ref ?? 'el pedido').then((r) => { if (r.ok) void avisar(`Ahora lo lleva ${driverName(v)}.`) }) }}>
                <option value="" disabled>Elegir chofer…</option>
                {getDrivers().filter((d) => d.id !== shipment!.driver_id).map((d) => <option key={d.id} value={d.id}>{nombreRepartidor(d)}</option>)}
              </select>
            ) : <button className="rc-link" type="button" onClick={() => setCambiando(true)} data-testid="fila-cambiar-chofer">Cambiar chofer</button>)}
          </section>
          <section className="seg-ficha-caja" data-testid="seg-ficha-productos">
            <h3><Icon name="pkg" /> Lo que va en el paquete</h3>
            <ul className="seg-ficha-prod">
              {lineas.map((it) => <li key={it.id ?? it.product_id}><span>{nombreProd(it.product_id)}</span><b>×{cantidadVista(products.find((p) => p.id === it.product_id), cantidadQueSale(order, it))}</b></li>)}
            </ul>
          </section>
        </div>

        {tieneGuia && <section className="seg-ficha-caja" data-testid="seg-ficha-rastreo"><h3><Icon name="truck" /> Rastreo de la paquetería</h3><RastreoEnvio rastreo={rastreo} cargando={consultando} /></section>}
        <div className="seg-ficha-notas"><NotasDelPedido orderId={order.id} /></div>
        {fichaAbajo()}
      </div>
    )
  }
  return (
    <div className="card seg-card" style={{ padding: '10px 14px', ...(stuck ? { borderLeft: '4px solid var(--danger)' } : {}) }} data-testid={`seg-fila-${order.external_ref ?? order.id}`} data-medio={row.medio ?? ''} data-etapa={row.etapa}>
      {/* RENGLÓN COMPACTO (28 nov 2026, «como Guías»): cliente arriba; folio, productos, destino y cómo va debajo. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 14.5 }}>{capitalizarNombre(client.name)}{client.clinic ? <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}> · {client.clinic}</span> : null}</b>
        {/* 18 dic 2026: dentro de En camino / Entregados la etiqueta «En camino» / «Entregado» se repetía en cada renglón. */}
        {!vista && <span className={'pill ' + statusPill}><span className="d" /> {statusLabel}</span>}
        {stuck && vista !== 'camino' && <span className="pill p-dang">Atrasado</span>}
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap' }} data-testid="seg-cuando">
          {/* LA FECHA QUE ORDENA (18 dic 2026, Alberto): entregados dicen cuándo se entregaron; en camino, cuándo salieron. */}
          {vista === 'entregados' ? `Entregado a las ${horaDe(fechaEntregaDe(order, shipment))}`
            : vista === 'camino' ? (() => {
                const s = salidaDe(shipment); const tarde = diasTarde(llegadaDe(order, shipment), hoy ?? '')
                const base = s.dia ? `${s.esGuia ? (shipment?.driver_id ? 'Asignado el' : 'Guía del') : 'Salió el'} ${fmtDate(`${s.dia}T12:00:00`)}` : ''
                return tarde ? <>{base}{base ? ' · ' : ''}<b style={{ color: 'var(--danger)' }}>debía llegar el {fmtDate(`${llegadaDe(order, shipment)}T12:00:00`)} · {tarde} {tarde === 1 ? 'día' : 'días'} tarde</b></> : base
              })()
            : row.etapa === 'entregado' ? `Entregado el ${fmtDate(fechaEntregaDe(order, shipment))}`
            : row.etapa === 'en_camino' && shipment ? `Salió el ${fmtDate(shipment.dispatched_at ?? shipment.created_at)}${shipment.estimated_delivery_at ? ` · llega aprox. ${fmtDate(shipment.estimated_delivery_at)}` : ''}`
            : shipment?.estimated_delivery_at ? `Llega aprox. ${fmtDate(shipment.estimated_delivery_at)}` : `Pedido el ${fmtDate(order.created_at)}`}
        </span>
        {/* 15 dic 2026 (David: «demasiado alargado»): los botones arriba a la derecha, no en un renglón aparte. */}
        {tieneGuia && shipment?.status !== 'delivered' && <button className="btn ghost sm" type="button" onClick={actualizarRastreo} disabled={consultando} data-testid="rastreo-actualizar" title="Consultar ahora a la paquetería"><Icon name="clock" /> {consultando ? 'Consultando…' : 'Actualizar rastreo'}</button>}
        {cierreEnLinea && botonCierre}
        {/* 18 dic 2026: el servidor solo deshace entregas de los últimos 7 días; en las más viejas el botón solo daba error. */}
        {deshacible(order, role) && Date.now() - new Date(fechaEntregaDe(order, shipment)).getTime() < 7 * 864e5 && <span title="¿Lo marcaste entregado por error?" data-testid="seg-deshacer"><BotonDeshacerEntrega orderId={order.id} folio={order.external_ref ?? 'Pedido'} /></span>}
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 3, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <span className="mono">{order.external_ref}</span>
        <span>· {resumenProductos}</span>
        <span>· {destinoCorto}</span>
        <span>· {method}
          {cambiable && (cambiando ? (
            <select className="seg-chofer" autoFocus defaultValue="" aria-label="Nuevo chofer" onBlur={() => setCambiando(false)}
              onChange={(e) => { const v = e.target.value; setCambiando(false); if (v) void cambiarChofer(shipment!.id, v, order.external_ref ?? 'el pedido').then((r) => { if (r.ok) void avisar(`Ahora lo lleva ${driverName(v)}.`) }) }}>
              <option value="" disabled>Elegir chofer…</option>
              {getDrivers().filter((d) => d.id !== shipment!.driver_id).map((d) => <option key={d.id} value={d.id}>{nombreRepartidor(d)}</option>)}
            </select>
          ) : <> · <button className="rc-link" type="button" onClick={() => setCambiando(true)} data-testid="fila-cambiar-chofer">Cambiar</button></>)}
        </span>
        {row.etapa === 'por_preparar' && row.salida && !stuck && <span data-testid="seg-salida">· {row.salida}</span>}
        {vista === 'entregados' && quienRecibio(order, shipment) && <span data-testid="seg-recibio">· {recoge ? 'Lo recogió' : 'Recibió'} {quienRecibio(order, shipment)}</span>}
        {vista === 'entregados' && tienePrueba && <button type="button" className="rc-link" onClick={abrirPrueba} data-testid="seg-prueba">ver prueba</button>}
        <button type="button" className="rc-link" onClick={() => setVerDetalle((v) => !v)} data-testid="seg-ver-detalle">{verDetalle ? 'ocultar detalle' : 'ver detalle'}</button>
        {tieneGuia && (rastreo || consultando) && <span className="seg-sep" aria-hidden>|</span>}
        {tieneGuia && <RastreoEnvio enLinea rastreo={rastreo} cargando={consultando} />}
        {stuck && vista !== 'camino' && !(tieneGuia && rastreo?.retraso) && <span style={{ color: 'var(--danger)', fontWeight: 600 }} data-testid="seg-motivo">· {reason}</span>}
      </div>
      {verDetalle && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10, fontSize: 12.5, marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
          <div><div className="lt" style={{ color: 'var(--ink-3)', fontSize: 11 }}>Dirección</div>{recoge ? 'Recoge en sucursal' : deliv.addr}</div>
          <div><div className="lt" style={{ color: 'var(--ink-3)', fontSize: 11 }}>Productos</div>{items.map((it) => `${prodName[it.product_id ?? ''] ?? 'Producto'} ×${cantidadVista(products.find((p) => p.id === it.product_id), it.qty)}`).join(', ')}</div>
        </div>
      )}


      {fichaAbajo()}
    </div>
  )
}
