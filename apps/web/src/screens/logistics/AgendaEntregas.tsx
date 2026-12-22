// ENT-H · HORARIOS DE ENTREGA LOCAL: la agenda que ven Dirección, Almacén/Empaque y Chofer. Por día, cada horario de media
// hora con la entrega que lo ocupa (pedido, cliente, dirección, teléfono, estado y chofer) o "libre". Dirección y Almacén
// pueden mover una entrega a otro horario con motivo (queda en el pedido y en la bitácora). Los datos salen SIEMPRE del
// servidor (entrega_horarios_agenda / entrega_horario_reprogramar); aquí no se calcula ninguna disponibilidad.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../app/icons'
import { PageHead } from '../../app/PageHead'
import { Vacio } from '../../app/EmptyState'
import { HorarioEntregaPicker } from '../../app/HorarioEntregaPicker'
import { DomicilioClientePicker } from '../../app/DomicilioClientePicker'   // 21 dic · Toño S182512: cambió el domicilio
import type { ShippingAddress } from '../../data/ops/shippingAddress'
import { BotonCambiarEntrega } from '../../app/CambiarEntrega'   // 3 dic · Toño: «además de cambiar horario, cambiar entrega»
import { useRole } from '../../auth/RoleContext'
import { money } from '../../lib/format'
import { capitalizarNombre } from '../../lib/nombres'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { asegurarDinero } from '../../data/store/moneyStore'
import { reloadOrders } from '../../data/store/ordersStore'
import { statusView } from '../doctor/orderStatus'
import { useShipments } from '../../data/hooks/useShipments'
import { useProducts } from '../../data/hooks/useProducts'
import { envioVigente, cantidadQueSale, isSurtible } from '../../data/ops/seguimiento'
import { SurtirModal } from '../warehouse/Surtido'   // 4 dic 2026 · Alberto: «que me deje prepararlos desde aquí»
import { cantidadVista } from '../../lib/cajas'
import { signedProofUrl } from '../../lib/uploads'
import { hoyNegocio, sumarDias } from '../../data/periodo'
import { paqAutobus } from '../../data/ops/terminalAutobus'   // AUTOBÚS CON HORARIO
import { agendaEntregasLocales, textoLlevarACentral, NOMBRE_PAQUETERIA, fechaCorta, reprogramarHorarioEntrega, cambiarDomicilioEnRuta, type AgendaEntregas as Agenda, type DiaAgenda, type HorarioElegido, type PedidoAgendado, type SlotAgenda } from '../../data/ops/entrega'

// Pedido de la agenda que aún no está en la lista de pedidos: se relee la lista (como mucho una vez por minuto).
let pedidosPedidosEn = 0
const pedirPedidos = () => { const t = Date.now(); if (t - pedidosPedidosEn > 60_000) { pedidosPedidosEn = t; reloadOrders() } }

// Día de negocio y aritmética de fechas: SIEMPRE por data/periodo.ts (zona del negocio, nunca el reloj del dispositivo ni UTC).
const hoyLocal = () => hoyNegocio()
const ESTADO_PEDIDO: Record<string, string> = { pending_payment: 'Por pagar', draft: 'Borrador', paid: 'Pagado', picking: 'Preparando', packed: 'Empacado', shipped: 'En camino', delivered: 'Entregado', fulfilled: 'Entregado', cancelled: 'Cancelado' }
const ESTADO_ENVIO: Record<string, string> = { por_despachar: 'Por despachar', despachado: 'Despachado', out_for_delivery: 'En reparto', delivered: 'Entregado', incident: 'Incidencia', cancelado: 'Cancelado' }

/** Agenda de entregas locales desde el servidor para un rango; `recargar` vuelve a pedirla. */
export function useAgendaEntregas(desde: string, hasta: string, cargar = agendaEntregasLocales) {
  const [data, setData] = useState<Agenda | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const vivo = useRef(true); const n = useRef(0)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  const recargar = useCallback(async () => {
    const k = ++n.current
    setCargando(true)
    const r = await cargar(desde, hasta)
    if (!vivo.current || k !== n.current) return
    setCargando(false)
    if (!r.ok) { setError(r.error); return }
    setError(null); setData(r.data)
  }, [desde, hasta, cargar])
  useEffect(() => { void recargar() }, [recargar])
  return { data, error, cargando, recargar }
}

/** AUTOBÚS CON HORARIO (4 dic 2026) · paquetería de autobús del pedido (el chofer lo lleva a la central), o null. */
export function autobusDe(p: Pick<PedidoAgendado, 'paqueteria' | 'direccion'>) {
  return paqAutobus(p.paqueteria) ?? (p.direccion?.tipo === 'terminal' ? paqAutobus(p.direccion.paqueteria) : null)
}

function direccionCorta(p: PedidoAgendado): string {
  const d = p.direccion
  if (!d) return 'Sin dirección en el pedido'
  const t = (x?: string) => (x && x === x.toUpperCase() ? capitalizarNombre(x) : x)   // las direcciones de Odoo llegan en MAYÚSCULAS
  return [t(d.line1), t(d.colonia), d.cp ? `C.P. ${d.cp}` : null, t(d.city)].filter(Boolean).join(', ')
}

// Teléfono legible para marcar: 10 dígitos de México como "667 123 4567" (quita +52/52 delante); otro largo, tal cual.
function telLegible(t: string): string {
  const d = t.replace(/\D/g, '')
  const diez = d.length === 12 && d.startsWith('52') ? d.slice(2) : d
  return diez.length === 10 ? `${diez.slice(0, 3)} ${diez.slice(3, 6)} ${diez.slice(6)}` : t
}

// No hay ícono de teléfono en app/icons (no es de esta pantalla); trazo propio con el mismo grosor.
const IcoTel = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />
  </svg>
)

const IcoUbic = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
  </svg>
)

type Bloque = { tipo: 'slot'; slot: SlotAgenda } | { tipo: 'libres'; slots: SlotAgenda[] }
/** Junta los horarios libres consecutivos en un solo bloque: la agenda muestra lo ocupado, no 16 filas de "libre". */
function agrupar(slots: SlotAgenda[]): Bloque[] {
  const out: Bloque[] = []
  for (const s of slots) {
    const prev = out[out.length - 1]
    if (s.pedidos.length > 0) out.push({ tipo: 'slot', slot: s })
    else if (prev && prev.tipo === 'libres') prev.slots.push(s)
    else out.push({ tipo: 'libres', slots: [s] })
  }
  return out
}

function Reprogramar({ pedido, actual, onListo, onCancelar, reprogramar = reprogramarHorarioEntrega, cargarHorarios, customerId, telefono, cambiarDomicilio = cambiarDomicilioEnRuta }: {
  pedido: PedidoAgendado; actual: HorarioElegido; onListo: (msg: string) => void; onCancelar: () => void
  reprogramar?: typeof reprogramarHorarioEntrega; cargarHorarios?: React.ComponentProps<typeof HorarioEntregaPicker>['cargar']
  /** DOMICILIO EN RUTA (21 dic 2026, Toño · S182512): con cliente, también se le cambia el domicilio (solo entrega local). */
  customerId?: string | null; telefono?: string | null; cambiarDomicilio?: typeof cambiarDomicilioEnRuta
}) {
  const [h, setH] = useState<HorarioElegido | null>(null)
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [cambiaDom, setCambiaDom] = useState(false)
  const [dom, setDom] = useState<ShippingAddress | null>(null)
  const domOk = !cambiaDom || (!!dom?.line1 && /^\d{5}$/.test(String(dom?.cp ?? '')))
  const puede = (!!h || (cambiaDom && !!dom)) && domOk && motivo.trim().length >= 3 && !ocupado
  const enviar = async () => {
    if (!puede) return
    setOcupado(true); setError(null)
    if (cambiaDom && dom) {
      const d = await cambiarDomicilio(pedido.order_id, dom, motivo.trim())
      if (!d.ok) { setOcupado(false); setError(d.error); return }
    }
    if (!h) { setOcupado(false); reloadOrders(); onListo(`${pedido.folio ?? 'Pedido'}: domicilio cambiado a ${dom?.line1 ?? ''}. Sigue en el mismo horario.`); return }
    const r = await reprogramar(pedido.order_id, h, motivo.trim())
    setOcupado(false)
    if (!r.ok) { setError(cambiaDom ? `El domicilio ya se cambió, pero el horario no: ${r.error}` : r.error); return }
    reloadOrders()
    onListo(`${pedido.folio ?? 'Pedido'} ahora se entrega el ${fechaCorta(r.data.horario.fecha)} a las ${r.data.horario.inicio}${cambiaDom && dom ? ` en ${dom.line1}` : ''}.`)
  }
  const central = autobusDe(pedido) != null
  return (
    <div style={{ marginTop: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface-2, #fafafa)', display: 'grid', gap: 10 }} data-testid={`reprogramar-${pedido.order_id}`}>
      <div className="eyebrow" style={{ margin: 0 }}>Cambiar el horario de {pedido.folio ?? 'este pedido'}</div>
      <HorarioEntregaPicker value={h} onChange={setH} excluir={actual} cargar={cargarHorarios} compacto central={central} />
      {customerId && !central && (
        <div style={{ display: 'grid', gap: 8 }} data-testid="reprogramar-domicilio">
          <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={cambiaDom} onChange={(e) => { setCambiaDom(e.target.checked); setDom(null); setError(null) }} data-testid="reprogramar-cambia-domicilio" />
            ¿Cambió el domicilio? (aunque el chofer ya lo traiga)
          </label>
          {cambiaDom && <DomicilioClientePicker customerId={customerId} telefonoRespaldo={telefono ?? null} onChange={(d) => { setDom(d?.address ?? null); setError(null) }} />}
          {cambiaDom && !domOk && dom && <div className="ms" style={{ color: 'var(--danger)' }}>Falta calle y código postal de 5 dígitos.</div>}
        </div>
      )}
      <label style={{ fontSize: 12.5 }}>Motivo del cambio
        <input type="text" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="p. ej. el cliente pidió más tarde" style={{ marginLeft: 8, width: 'min(100%, 340px)' }} data-testid="reprogramar-motivo" />
      </label>
      {error && <div role="alert" className="ms" style={{ color: 'var(--danger)' }} data-testid="reprogramar-error">{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost sm" onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn sm" disabled={!puede} style={!puede ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={enviar} data-testid="reprogramar-confirmar"><Icon name="check" /> {ocupado ? 'Guardando…' : h ? 'Mover entrega' : 'Guardar domicilio'}</button>
      </div>
    </div>
  )
}

function Slot({ dia, slot, puedeReprogramar, abierto, onAbrir, onCerrar, onListo, reprogramar, cargarHorarios }: {
  dia: DiaAgenda; slot: SlotAgenda; puedeReprogramar: boolean; abierto: string | null; onAbrir: (orderId: string) => void; onCerrar: () => void; onListo: (msg: string) => void
  reprogramar?: typeof reprogramarHorarioEntrega; cargarHorarios?: React.ComponentProps<typeof HorarioEntregaPicker>['cargar']
}) {
  // MÁS DETALLE (28 nov 2026, dueño: «igual que Guías»): cliente arriba; folio, productos, total y vendedora; el paso con
  // las mismas palabras que Preparar; y el aviso que importa: sin pago NO llega a Preparar.
  const { data: pedidos } = useAllOrders()
  const { byOrder: dinero } = useOrderMoney()
  // PEDIDO RECIÉN HECHO (5 dic 2026, S479529): la agenda se lee aparte; si trae un pedido que la pantalla aún no tiene
  // (ni su cobro), se piden al servidor en vez de decir «Sin pagar» (estaba liberado: paga al recibir).
  useEffect(() => {
    const ids = slot.pedidos.map((p) => p.order_id)
    asegurarDinero(ids)
    if (ids.some((id) => !pedidos.some((o) => o.id === id))) pedirPedidos()
  }, [slot.pedidos, pedidos])
  // EVIDENCIA Y QUÉ SE ENTREGÓ (4 dic 2026): «no me sale la evidencia de entrega ni qué le entregó, solo dice 1 producto».
  const { data: envios } = useShipments()
  const { data: productos } = useProducts()
  const { role } = useRole()
  const puedePreparar = role === 'admin' || role === 'warehouse' || role === 'packing'
  const [preparar, setPreparar] = useState<(typeof pedidos)[number] | null>(null)
  const [errPrueba, setErrPrueba] = useState<string | null>(null)
  const verPrueba = async (path: string | null | undefined) => {
    setErrPrueba(null)
    const url = await signedProofUrl(path ?? null)
    if (url) window.open(url, '_blank', 'noopener'); else setErrPrueba('No se pudo abrir la evidencia de entrega.')
  }
  const libre = slot.pedidos.length === 0
  const lleno = slot.pedidos.length >= slot.cupo
  // Los libres llegan agrupados (agrupar); la píldora solo marca ocupación, con mayúscula inicial.
  return (
    <div className="ag-slot" data-testid={`agenda-${dia.fecha}-${slot.inicio}`}>
      <div className="ag-hora">
        <b className="mono">{slot.inicio}</b><span className="mono">{slot.fin}</span>
        {!libre && slot.cupo > 1 && <span className={'pill ' + (lleno ? 'p-ok' : 'p-warn')}>{slot.pedidos.length}/{slot.cupo}</span>}
      </div>
      <div className="ag-entregas">
        {libre && <span className="ag-nadie">Nadie agendado.</span>}
        {slot.pedidos.map((p) => {
          const o = pedidos.find((x) => x.id === p.order_id)
          const liberado = dinero[p.order_id]?.liberado ?? p.pagado
          const sv = p.estado_pedido ? statusView(p.estado_pedido as never, { liberado }) : null
          const ep = sv?.label ?? ESTADO_PEDIDO[p.estado_pedido ?? ''] ?? p.estado_pedido ?? ''
          const vivo = !['cancelled', 'delivered', 'fulfilled', 'shipped'].includes(p.estado_pedido ?? '')
          const esperaPago = vivo && !liberado
          const entregado = ['delivered', 'fulfilled'].includes(p.estado_pedido ?? '') || p.envio_estado === 'delivered'
          const nItems = o?.items?.length ?? null
          const vendedora = (o?.shipping_meta as { seller?: string } | null)?.seller
          const ee = p.envio_estado ? ESTADO_ENVIO[p.envio_estado] ?? p.envio_estado : null
          const mismo = ee != null && ee === ep
          const dir = direccionCorta(p)
          const bus = autobusDe(p)   // AUTOBÚS CON HORARIO · el chofer lo lleva a la central de autobuses de Culiacán
          const mapa = bus ? `Central de autobuses ${NOMBRE_PAQUETERIA[bus]} Culiacán` : dir
          const envio = envioVigente(envios, p.order_id)
          const lineas = (o?.items ?? []).map((it) => { const prod = productos.find((x) => x.id === it.product_id); const q = cantidadQueSale(o!, it); return q > 0 ? `${cantidadVista(prod as never, q)} ${prod?.name ?? 'Producto'}` : null }).filter(Boolean) as string[]
          return (
          <div key={p.order_id} className={'ag-card' + (esperaPago ? ' is-sinpago' : '') + (entregado ? ' is-hecha' : '') + (p.estado_pedido === 'cancelled' ? ' is-cancel' : '')} data-testid={`agenda-pedido-${p.order_id}`}>
            <div className="ag-card-main">
              <div className="ag-card-top">
                <b className="ag-cliente">{capitalizarNombre(p.cliente) || p.cliente}</b>
                <span className={'pill ' + (p.estado_pedido === 'cancelled' ? 'p-dang' : sv?.pill ?? 'p-neu')} data-testid={`agenda-paso-${p.order_id}`}>{ep}{mismo && p.chofer ? ` · ${p.chofer}` : ''}</span>
                {ee && !mismo && <span className="pill p-neu">{ee}{p.chofer ? ` · ${p.chofer}` : ''}</span>}
                {!ee && vivo && !esperaPago && <span className="pill p-warn">Sin chofer</span>}
              </div>
              <div className="ag-meta">
                <span className="mono">{p.folio ?? '—'}</span>{lineas.length ? '' : nItems != null ? ` · ${nItems} producto${nItems === 1 ? '' : 's'}` : ''}{p.total != null ? ` · ${money(Number(p.total))}` : ''}{vendedora ? ` · vendió ${capitalizarNombre(vendedora)}` : ''}{p.flete ? ` · flete ${money(p.flete)}` : ''}
              </div>
              {lineas.length > 0 && <div className="ag-meta" data-testid={`agenda-productos-${p.order_id}`}>{entregado ? 'Se entregó: ' : 'Lleva: '}<b style={{ fontWeight: 600, color: 'var(--ink-2, inherit)' }}>{lineas.join(' · ')}</b></div>}
              {entregado && envio && (envio.received_by || envio.proof_image_url) && (
                <div className="ag-meta" data-testid={`agenda-evidencia-${p.order_id}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {envio.received_by && <span>Recibió: <b style={{ fontWeight: 600 }}>{envio.received_by}</b>{envio.delivered_at ? ` · ${new Date(envio.delivered_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mazatlan' })}` : ''}</span>}
                  {envio.proof_image_url && <button type="button" className="btn ghost sm" onClick={() => void verPrueba(envio.proof_image_url)} data-testid={`agenda-ver-prueba-${p.order_id}`}><Icon name="image" /> Ver evidencia</button>}
                </div>
              )}
              {errPrueba && entregado && <div className="ag-aviso" role="alert">{errPrueba}</div>}
              {bus && <div className="ag-meta" data-testid={`agenda-central-${p.order_id}`}><b style={{ fontWeight: 600, color: 'var(--ink-2, inherit)' }}>{textoLlevarACentral(bus, p.direccion?.city)}</b>{p.direccion?.recibe ? ` · recoge ${p.direccion.recibe}` : ''}</div>}
              <div className="ag-dir"><IcoUbic /> <span>{dir}{p.direccion?.refs ? <em> · Ref.: {p.direccion.refs}</em> : null}</span></div>
              {esperaPago && (
                <div className="ag-aviso" data-testid={`agenda-sin-pago-${p.order_id}`}>
                  <b>Sin pagar:</b> no aparece en «Preparar» hasta que Ventas confirme el pago o Dirección le dé crédito.{vendedora ? ` Avísale a ${capitalizarNombre(vendedora)}.` : ''}
                </div>
              )}
            </div>
            <div className="ag-acc">
              {p.telefono ? <a href={`tel:${p.telefono}`} className="btn ghost sm" aria-label={`Llamar al ${telLegible(p.telefono)}`}><IcoTel /> {telLegible(p.telefono)}</a> : <span className="ag-nadie">Sin teléfono</span>}
              {p.direccion && <a className="btn ghost sm" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapa)}`} target="_blank" rel="noreferrer" data-testid={`agenda-mapa-${p.order_id}`}><IcoUbic /> Mapa</a>}
              {puedePreparar && o && isSurtible(o, { liberado }) && (
                <button type="button" className="btn sm" onClick={() => setPreparar(o)} data-testid={`agenda-preparar-${p.order_id}`}><Icon name="check" /> Preparar</button>
              )}
              {puedeReprogramar && p.estado_pedido !== 'cancelled' && p.estado_pedido !== 'delivered' && abierto !== p.order_id && (
                <button type="button" className="btn ghost sm" onClick={() => onAbrir(p.order_id)} data-testid={`agenda-cambiar-${p.order_id}`}><Icon name="clock" /> Cambiar horario</button>
              )}
              {puedeReprogramar && o && abierto !== p.order_id && <BotonCambiarEntrega order={o} alListo={onListo} />}
            </div>
            {abierto === p.order_id && <div className="ag-repro"><Reprogramar pedido={p} actual={{ fecha: dia.fecha, inicio: slot.inicio }} onListo={onListo} onCancelar={onCerrar} reprogramar={reprogramar} cargarHorarios={cargarHorarios} customerId={(o as { customer_id?: string | null } | undefined)?.customer_id ?? null} telefono={p.telefono ?? null} /></div>}
          </div>
          )
        })}
      </div>
      {preparar && <SurtirModal order={preparar} productsById={Object.fromEntries(productos.map((x) => [x.id, x]))} onClose={() => setPreparar(null)} />}
    </div>
  )
}

/** Resumen del día de un vistazo: cuántas, cuántas ya entregadas, sin pagar y sin chofer. */
function ResumenDia({ dia }: { dia: DiaAgenda }) {
  const { byOrder: dinero } = useOrderMoney()
  const ps = dia.slots.flatMap((s) => s.pedidos).filter((p) => p.estado_pedido !== 'cancelled')
  const hechas = ps.filter((p) => ['delivered', 'fulfilled'].includes(p.estado_pedido ?? '') || p.envio_estado === 'delivered').length
  const vivos = ps.filter((p) => !['delivered', 'fulfilled', 'shipped'].includes(p.estado_pedido ?? ''))
  const sinPago = vivos.filter((p) => !(dinero[p.order_id]?.liberado ?? p.pagado)).length
  const sinChofer = vivos.filter((p) => (dinero[p.order_id]?.liberado ?? p.pagado) && !p.envio_estado).length
  if (ps.length === 0) return <span className="ag-res-vacio">Sin entregas este día</span>
  return (
    <div className="ag-res" data-testid="agenda-resumen">
      <span><b>{ps.length}</b> entrega{ps.length === 1 ? '' : 's'}</span>
      <span className="is-ok"><b>{hechas}</b> entregada{hechas === 1 ? '' : 's'}</span>
      {sinPago > 0 && <span className="is-warn"><b>{sinPago}</b> sin pagar</span>}
      {sinChofer > 0 && <span className="is-warn"><b>{sinChofer}</b> sin chofer</span>}
    </div>
  )
}

export function AgendaEntregas({ cargar = agendaEntregasLocales, reprogramar = reprogramarHorarioEntrega, cargarHorarios, sinTitulo = false }: {
  cargar?: typeof agendaEntregasLocales; reprogramar?: typeof reprogramarHorarioEntrega
  cargarHorarios?: React.ComponentProps<typeof HorarioEntregaPicker>['cargar']; sinTitulo?: boolean
}) {
  const { role } = useRole()
  const puedeReprogramar = role === 'admin' || role === 'warehouse'
  const hoy = hoyLocal()
  const [desde, setDesde] = useState(hoy)
  const hasta = useMemo(() => sumarDias(desde, 6), [desde])
  const { data, error, cargando, recargar } = useAgendaEntregas(desde, hasta, cargar)
  const [diaSel, setDiaSel] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const dias = data?.dias ?? []
  const dia = dias.find((d) => d.fecha === diaSel) ?? dias.find((d) => d.fecha === hoy) ?? dias[0] ?? null
  const totalSemana = dias.reduce((s, d) => s + d.entregas, 0)
  const avisar = (msg: string) => { setToast(msg); setAbierto(null); void recargar(); window.setTimeout(() => setToast(null), 4000) }

  return (
    <div className="grid" style={{ gap: 14 }} data-testid="agenda-entregas">
      {!sinTitulo && <PageHead title="Horarios de entrega">{puedeReprogramar ? 'Las entregas locales de cada día, por horario (también lo que el chofer lleva a la central de autobuses). Si hace falta, mueve una a otro horario o cambia cómo se entrega (recoger en sucursal o paquetería).' : 'Las entregas locales de cada día, por horario, tal como se le prometieron al cliente.'}</PageHead>}
      <div className="ag-barra">
        <button type="button" className="btn ghost sm" onClick={() => { setDesde(sumarDias(desde, -7)); setDiaSel(null) }} aria-label="Semana anterior" data-testid="agenda-prev"><Icon name="chevronLeft" /></button>
        <b>{fechaCorta(desde)} – {fechaCorta(hasta)}</b>
        <button type="button" className="btn ghost sm" onClick={() => { setDesde(sumarDias(desde, 7)); setDiaSel(null) }} aria-label="Semana siguiente" data-testid="agenda-next"><Icon name="chevronRight" /></button>
        {desde !== hoy && <button type="button" className="btn ghost sm" onClick={() => { setDesde(hoy); setDiaSel(null) }} data-testid="agenda-hoy">Hoy</button>}
        <span className="ag-barra-total" data-testid="agenda-total">{cargando && !data ? 'Cargando…' : `${totalSemana} entrega${totalSemana === 1 ? '' : 's'} esta semana`}</span>
        <button type="button" className="btn ghost sm" onClick={() => void recargar()} data-testid="agenda-actualizar">Actualizar</button>
      </div>
      {error && <div role="alert" className="card" style={{ color: 'var(--danger)', fontSize: 13 }} data-testid="agenda-error">{error}</div>}
      {toast && <div role="status" className="sysnote" data-testid="agenda-toast">{toast}</div>}
      {data && dias.length === 0 && <Vacio icono="clock" titulo="No hay días de entrega en esta semana." pista="Los días de salida del chofer se configuran en la regla de entrega." />}
      {dias.length > 0 && dia && (
        <>
          <div role="tablist" aria-label="Día" className="ag-dias">
            {dias.map((d) => {
              const on = d.fecha === dia.fecha
              return (
                <button key={d.fecha} type="button" role="tab" aria-selected={on} className={'ag-dia' + (on ? ' is-on' : '') + (d.entregas === 0 ? ' is-vacio' : '')} onClick={() => { setDiaSel(d.fecha); setAbierto(null) }} data-testid={`agenda-dia-${d.fecha}`}>
                  <span className="ag-dia-n">{d.hoy ? 'Hoy' : fechaCorta(d.fecha).split(' ')[0].slice(0, 3)}</span>
                  <span className="ag-dia-f">{d.fecha.slice(8, 10)}/{d.fecha.slice(5, 7)}</span>
                  <span className="ag-dia-c">{d.entregas === 0 ? 'sin entregas' : `${d.entregas} entrega${d.entregas === 1 ? '' : 's'}`}</span>
                </button>
              )
            })}
          </div>
          <div className="card ag-panel" data-testid={`agenda-dia-panel-${dia.fecha}`}>
            <div className="ag-panel-h">
              <h4>{dia.hoy ? 'Hoy · ' : ''}{fechaCorta(dia.fecha)}</h4>
              <ResumenDia dia={dia} />
            </div>
            {dia.slots.length === 0 && <div className="ag-nadie">Ese día no hay horarios configurados.</div>}
            <div className="ag-linea">
              {agrupar(dia.slots).map((b) => b.tipo === 'slot' ? (
                <Slot key={b.slot.inicio} dia={dia} slot={b.slot} puedeReprogramar={puedeReprogramar} abierto={abierto} onAbrir={setAbierto} onCerrar={() => setAbierto(null)} onListo={avisar} reprogramar={reprogramar} cargarHorarios={cargarHorarios} />
              ) : (
                <div key={b.slots[0].inicio} className="ag-libres" data-testid={`agenda-libres-${dia.fecha}-${b.slots[0].inicio}`}>
                  <span className="mono">{b.slots[0].inicio}–{b.slots[b.slots.length - 1].fin}</span>
                  <span>{b.slots.length === 1 ? 'Horario libre' : `${b.slots.length} horarios libres`}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
