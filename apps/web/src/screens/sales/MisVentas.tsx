// MIS VENTAS (23 nov 2026, pedido de Roberto): el vendedor veía en Inicio "Vendido este mes" y "Por cobrar" pero no
// los pedidos que forman esas cifras. Esta pantalla los lista con LA MISMA regla que CifrasVendedor (RoleHome): pedidos
// que el vendedor ya puede ver (RLS = su cartera), sin cancelados ni borradores; "este mes" = mes del negocio;
// "por cobrar" = sin pagar ni reembolsar. Tocar un pedido muestra sus productos.
// SOLO LO SUYO (3 dic 2026, caso Elfego: «está asignado a mí, pero le aparece a Roberto»): para el vendedor la lista
// principal son los pedidos ACREDITADOS a él (vendedorDe, la misma regla que el Panel de Inicio y Metas y comisiones),
// no todo lo que la base le deja ver. Lo que capturó para otro vendedor no desaparece: va aparte, rotulado
// «Capturadas por ti para otro vendedor», y no suma a su total. Dirección (y sin sesión) ve todo como antes.
import { PaquetesDelPedido } from '../../app/PaquetesDelPedido'
import { extrasDe } from '../../data/ops/enviosExtra'
import { BotonFacturar } from '../admin/FacturarDesdeVenta'   // FACTURAR DESDE LA VENTA (10 dic 2026)
import React, { useMemo, useState } from 'react'
import { useRoleOpcional } from '../../auth/RoleContext'
import { vendedorDe } from '../../data/comisiones'
import { currentUserId } from '../../lib/supabase'
import { BotonNotaVenta } from '../../app/NotaVenta'
import { NotasDelPedido } from '../../app/NotasDelPedido'
import { ResumenVenta } from '../../app/ResumenVenta'
import { AvisosDelPedido } from '../../app/AvisosDelPedido'
import { BotonModificarPedido } from '../../app/ModificarPedido'
import { BotonCambiarRecibe } from '../../app/CambiarRecibe'   // 14 dic · Roberto: otro nombre para recoger
import { BotonCambiarEntrega } from '../../app/CambiarEntrega'
import { SolicitarCancelacion } from '../../app/Cancelacion'
import { loCobraChofer } from '../../data/ops/porConfirmar'
import { descuentoDelPedido } from '../../data/ops/descuentos'   // DESCUENTOS (8 dic 2026)
import { solicitudDe, useSolicitudesCancelacion } from '../../data/ops/cancelacionSolicitud'
import { capitalizarNombre } from '../../lib/nombres'
import { BotonCambioProducto, TrazaCambios } from '../../app/CambiosPedido'   // CAMBIO DE PRODUCTO (10 dic 2026)
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { clienteDePedido } from '../../data/mock/profiles'
import { diaNegocio, hoyNegocio } from '../../data/periodo'
import { statusView, seSurteSinPago } from '../doctor/orderStatus'
import { etapaSeguimiento, fechaHora, useSeguimiento } from '../../data/ops/seguimientoVenta'   // TRAZABILIDAD (26 nov)
import { Cargando, Vacio } from '../../app/EmptyState'
import { tomarFiltro } from '../../data/store/filtroInicial'
import { fmtDate, money } from '../../lib/format'

export type FiltroVentas = 'mes' | 'cobrar' | 'todos'

// Filtro con el que se abre la pantalla (lo fijan las cifras de Inicio antes de navegar).
let filtroInicial: FiltroVentas = 'mes'
export function abrirMisVentas(setScreen: (k: string) => void, filtro: FiltroVentas) {
  filtroInicial = filtro
  setScreen('mis_ventas')
}

const vivo = (o: OrderWithItems) => o.status !== 'cancelled' && o.status !== 'draft'
const porCobrar = (o: OrderWithItems) => o.payment_status !== 'paid' && o.payment_status !== 'refunded'

export function filtrarVentas(pedidos: OrderWithItems[], filtro: FiltroVentas, mes: string): OrderWithItems[] {
  const vivos = pedidos.filter(vivo)
  if (filtro === 'mes') return vivos.filter((o) => diaNegocio(o.created_at).startsWith(mes))
  if (filtro === 'cobrar') return vivos.filter(porCobrar)
  return vivos
}

// ¿De quién es cada pedido para ESTE vendedor? `mias` = acreditadas a él (vendedorDe: seller_profile_id → su correo,
// seller → correo, corrección de Dirección); `capturadas` = las capturó él (placed_by_id) pero se acreditan a otro o a
// nadie. Lo demás que la base le deja ver no es venta suya y no se lista.
export interface Yo { id: string | null; email: string }
type MetaVenta = { placed_by_id?: string | null }
export function esMiVenta(o: OrderWithItems, yo: Yo): boolean {
  const email = yo.email.trim().toLowerCase()
  if (!email) return false
  return (vendedorDe(o, [{ id: yo.id ?? undefined, email, name: '' }]) ?? '').toLowerCase() === email
}
export function separarVentas(pedidos: OrderWithItems[], yo: Yo): { mias: OrderWithItems[]; capturadas: OrderWithItems[] } {
  const mias: OrderWithItems[] = []
  const capturadas: OrderWithItems[] = []
  pedidos.forEach((o) => {
    if (esMiVenta(o, yo)) mias.push(o)
    else if (yo.id && ((o.shipping_meta ?? {}) as MetaVenta).placed_by_id === yo.id) capturadas.push(o)
  })
  return { mias, capturadas }
}
/** A quién se le acredita una venta capturada para otro (correo del vendedor o «sin vendedor»). */
export const acreditadaA = (o: OrderWithItems): string => vendedorDe(o, []) ?? 'sin vendedor'

// BUSCADOR (27 nov 2026, «sistema sencillo por rol») · antes había que recorrer la tabla para encontrar un pedido. Se busca
// por cliente o folio, sin acentos ni mayúsculas, y en TODAS las ventas (no solo en el filtro elegido).
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function buscarVentas(pedidos: OrderWithItems[], texto: string): OrderWithItems[] {
  const q = sinAcentos(texto.trim())
  if (!q) return pedidos
  return pedidos.filter((o) => sinAcentos(o.external_ref ?? '').includes(q) || sinAcentos(clienteDePedido(o).name ?? '').includes(q))
}

function etiquetaPago(o: OrderWithItems): { label: string; pill: string } {
  if (o.payment_status === 'paid') return { label: 'Pagado', pill: 'p-ok' }
  if (o.payment_status === 'refunded') return { label: 'Reembolsado', pill: 'p-neu' }
  if (descuentoDelPedido(o.shipping_meta)?.estado === 'pendiente') return { label: 'Descuento por aprobar', pill: 'p-warn' }
  if (loCobraChofer(o)) return { label: 'Paga al recibir · lo cobra el chofer', pill: 'p-neu' }
  return { label: 'Por cobrar', pill: 'p-warn' }
}

const FILTROS: Array<{ k: FiltroVentas; label: string }> = [
  { k: 'mes', label: 'Este mes' },
  { k: 'cobrar', label: 'Por cobrar' },
  { k: 'todos', label: 'Todos' },
]

export function MisVentas() {
  const { data: pedidos, loading } = useAllOrders()
  const { data: productos } = useProducts()
  // ROBOTSITO (10 dic 2026): «Abrir la venta S123» llega como 'buscar:S123': abre Mis ventas ya filtrada a ese folio.
  const [llegada] = useState(() => { const f = tomarFiltro('mis_ventas'); return f?.startsWith('buscar:') ? f.slice(7) : '' })
  const [filtro, setFiltro] = useState<FiltroVentas>(llegada ? 'todos' : filtroInicial)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [buscar, setBuscar] = useState(llegada)
  const mes = hoyNegocio().slice(0, 7)

  const nombreProducto = useMemo(() => {
    const m: Record<string, string> = {}
    productos.forEach((p) => { m[p.id] = p.name })
    return m
  }, [productos])

  // Vendedor (incluido el jefe de ventas: aquí son SUS ventas; lo del equipo está en «Ventas del equipo»): solo lo
  // acreditado a él + aparte lo que capturó para otro. Dirección y cualquier otro rol: todo lo visible, como antes.
  const sesion = useRoleOpcional()
  const email = sesion?.role === 'pos' ? (sesion.user?.email ?? '') : ''
  const uid = email ? currentUserId() : null
  const { mias, capturadas } = useMemo(
    () => (email ? separarVentas(pedidos, { id: uid, email }) : { mias: pedidos, capturadas: [] as OrderWithItems[] }),
    [pedidos, email, uid])

  const buscando = buscar.trim() !== ''
  const lista = useMemo(() => buscarVentas(filtrarVentas(mias, buscando ? 'todos' : filtro, mes), buscar), [mias, filtro, mes, buscar, buscando])
  const listaCapturadas = useMemo(() => buscarVentas(filtrarVentas(capturadas, buscando ? 'todos' : filtro, mes), buscar), [capturadas, filtro, mes, buscar, buscando])
  const seg = useSeguimiento([...lista, ...listaCapturadas].map((o) => o.id))
  const total = lista.reduce((s, o) => s + Number(o.total ?? 0), 0)
  const tabla = { seg, nombreProducto, abierto, setAbierto }

  const cambiar = (k: FiltroVentas) => { filtroInicial = k; setFiltro(k); setAbierto(null) }

  return (
    <div className="grid" style={{ gap: 16 }} data-testid="mis-ventas">
      <input type="search" className="np-buscar" value={buscar} onChange={(e) => { setBuscar(e.target.value); setAbierto(null) }} placeholder="Buscar por cliente o folio" aria-label="Buscar en mis ventas" data-testid="mis-ventas-buscar" />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {FILTROS.map((f) => (
          <button key={f.k} type="button" className={`btn sm ${!buscando && filtro === f.k ? '' : 'ghost'}`} onClick={() => { setBuscar(''); cambiar(f.k) }} aria-pressed={!buscando && filtro === f.k} data-testid={`mis-ventas-${f.k}`}>
            {f.label}
          </button>
        ))}
        <span style={{ marginLeft: 'auto', color: 'var(--ink-2)' }} data-testid="mis-ventas-total">
          {lista.length} pedido{lista.length === 1 ? '' : 's'} · <b>{money(total)}</b>
        </span>
      </div>

      {loading ? <Cargando etiqueta="Cargando tus ventas…" /> : lista.length === 0 ? (
        <Vacio icono="bag" titulo={buscando ? `Ningún pedido coincide con «${buscar.trim()}».` : filtro === 'cobrar' ? 'No tienes pedidos por cobrar.' : filtro === 'mes' ? 'Aún no tienes ventas este mes.' : 'Aún no tienes ventas.'} />
      ) : (
        <TablaVentas lista={lista} {...tabla} />
      )}

      {!loading && listaCapturadas.length > 0 && (
        <section className="grid" style={{ gap: 8 }} aria-label="Capturadas por ti para otro vendedor" data-testid="mis-ventas-capturadas">
          <div>
            <b>Capturadas por ti para otro vendedor</b>
            <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>
              Las levantaste tú, pero la venta es del vendedor del cliente: no cuentan en tus ventas ni en tu comisión.
              {' '}{listaCapturadas.length} pedido{listaCapturadas.length === 1 ? '' : 's'}.
            </div>
          </div>
          <TablaVentas lista={listaCapturadas} {...tabla} capturadas />
        </section>
      )}
    </div>
  )
}

function TablaVentas({ lista, seg, nombreProducto, abierto, setAbierto, capturadas = false }: {
  lista: OrderWithItems[]
  seg: ReturnType<typeof useSeguimiento>
  nombreProducto: Record<string, string>
  abierto: string | null
  setAbierto: (id: string | null) => void
  capturadas?: boolean
}) {
  return (
        <div className="card" style={{ padding: '6px 14px 14px' }}>
          <table className="tbl-cards">
            <thead><tr><th>Fecha</th><th>Pedido</th><th>Cliente</th><th>Total</th><th>Pago</th><th>Dónde va</th></tr></thead>
            <tbody>
              {lista.map((o) => {
                const pago = etiquetaPago(o)
                const st = statusView(o.status, { liberado: seSurteSinPago(o) })
                const s = seg[o.id]
                const et = s ? etapaSeguimiento({ status: o.status, payment_method: o.payment_method, shipping_meta: o.shipping_meta, seguimiento: s }) : null
                const abiertoEste = abierto === o.id
                return (
                  <React.Fragment key={o.id}>
                    <tr className="clickrow" tabIndex={0} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() } }} onClick={() => setAbierto(abiertoEste ? null : o.id)} aria-expanded={abiertoEste} data-testid={capturadas ? 'mis-ventas-fila-capturada' : 'mis-ventas-fila'}>
                      <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.created_at)}</td>
                      <td data-label="Pedido" className="mono">{o.external_ref ?? o.id.slice(0, 8)}</td>
                      <td data-label="Cliente">{capitalizarNombre(clienteDePedido(o).name) || '—'}{capturadas && <small style={{ display: 'block', color: 'var(--ink-3)' }} data-testid="mis-ventas-acreditada">venta de {acreditadaA(o)}</small>}</td>
                      <td data-label="Total" className="mono"><b>{money(Number(o.total ?? 0))}</b></td>
                      <td data-label="Pago"><span className={`pill ${pago.pill}`}>{pago.label}</span></td>
                      <td data-label="Dónde va" data-testid="mis-ventas-seguimiento"><span className={`pill ${et?.pill ?? st.pill}`}>{et?.texto ?? st.label}</span></td>
                    </tr>
                    {abiertoEste && (
                      <tr data-testid="mis-ventas-detalle">
                        <td colSpan={6} data-label="">
                          <div style={{ display: 'grid', gap: 4, padding: '4px 0 8px', fontSize: 13 }}>
                            {/* NOTA DE VENTA: el comprobante para el cliente, con el QR para pedir su factura */}
                            <div style={{ justifySelf: 'start', marginBottom: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}><BotonFacturar order={o} /><BotonModificarPedido order={o} /><BotonCambiarEntrega order={o} /><BotonCambiarRecibe order={o} /><BotonCambioProducto order={o} nombreProducto={nombreProducto} /><BotonNotaVenta order={o} /><CancelarDesdeMisVentas o={o} /></div>
                            <ResumenVenta o={o} />
                            <PaquetesDelPedido o={o} />
                            <TrazaCambios orderId={o.id} />
                            <NotasDelPedido orderId={o.id} />
                            <AvisosDelPedido orderId={o.id} />
                            <div className="resumen-venta-tit">Productos</div>
                            {o.items.map((it) => (
                              <div key={it.id} style={{ display: 'flex', gap: 8 }}>
                                <span style={{ flex: 1 }}>{(it.product_id && nombreProducto[it.product_id]) || 'Producto'}</span>
                                <span className="mono">{it.qty} × {money(Number(it.unit_price ?? 0))}</span>
                                <span className="mono" style={{ minWidth: 90, textAlign: 'right' }}>{money(it.qty * Number(it.unit_price ?? 0))}</span>
                              </div>
                            ))}
                            {s && (s.empacado_at || s.salio_at || s.entregado_at) && (
                              <div style={{ color: 'var(--ink-2)', marginBottom: 4 }} data-testid="mis-ventas-traza">
                                {s.empacado_at && <div>✓ Empacado: {fechaHora(s.empacado_at)}</div>}
                                {s.salio_at && <div>✓ Salió del almacén: {fechaHora(s.salio_at)}{s.chofer ? ` · chofer ${s.chofer}` : ''}{s.guia && !extrasDe(o).length ? ` · guía ${s.guia}` : extrasDe(o).length ? ' · cada paquete con su guía (arriba)' : ''}</div>}
                                {s.entregado_at && <div>✓ Entregado: {fechaHora(s.entregado_at)}{s.recibio ? ` · recibió ${s.recibio}` : ''}{s.sin_ubicacion ? ` · sin ubicación: «${s.sin_ubicacion}»` : ''}</div>}
                              </div>
                            )}
                            {Number(o.shipping_cost ?? 0) > 0 && (
                              <div style={{ display: 'flex', gap: 8, color: 'var(--ink-3)' }}>
                                <span style={{ flex: 1 }}>Envío</span>
                                <span className="mono" style={{ minWidth: 90, textAlign: 'right' }}>{money(Number(o.shipping_cost))}</span>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
  )
}

// CANCELAR DESDE MIS VENTAS (7 dic 2026, Roberto: «¿de dónde puedo cancelar un pedido?»). Antes solo estaba en la ficha
// del cliente. Mismas reglas: solo pedidos que aún no salen; Ventas la solicita y la decide Dirección.
const CANCELABLE = new Set(['draft', 'pending_payment', 'paid', 'picking', 'packed'])
function CancelarDesdeMisVentas({ o }: { o: OrderWithItems }) {
  const solicitudes = useSolicitudesCancelacion()
  if (!CANCELABLE.has(o.status ?? '')) return null
  if (solicitudDe(solicitudes, o.id)) return <span className="pill p-dang" data-testid="mv-cancelacion-solicitada">Cancelación solicitada</span>
  return <SolicitarCancelacion orderId={o.id} folio={o.external_ref ?? o.id} className="btn ghost sm" />
}
