// Guías: envíos generados (paquetería con guía o chofer propio) con su estatus.
import React, { useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { ExportButton } from '../../app/ExportButton'
import { fmtDate } from '../../lib/format'
import { diaNegocio, etiquetaMes, mesDe, nombreMes } from '../../data/periodo'
import { useShipments } from '../../data/hooks/useShipments'
import { useAllOrders } from '../../data/hooks/useOrders'
import { driverName } from '../../data/mock/shipments'
import { etiquetaDeGuia } from '../../data/shipping/provider'
import { useRastreo } from '../../data/hooks/useRastreo'
import { RastreoEnvio } from '../../app/RastreoEnvio'
import { RecoleccionGuia } from '../../app/RecoleccionGuia'
import { recoleccionDe } from '../../data/shipping/recoleccion'
import { BotonRemision } from './Remision'
import { anularGuia } from '../../data/shipping/anularGuia'
import { useOpId } from '../../data/hooks/useOpId'
import { reloadShipments } from '../../data/store/shipmentsStore'
import { reloadOrders } from '../../data/store/ordersStore'
import { clienteDePedido } from '../../data/mock/profiles'
import { lugarCorto, orderAddress } from '../../data/ops/shippingAddress'
import { capitalizarNombre } from '../../lib/nombres'

function shipPill(status: string | null): { label: string; pill: string } {
  switch (status) {
    case 'assigned': return { label: 'Asignado a chofer', pill: 'p-warn' }
    case 'por_despachar': return { label: 'Por despachar', pill: 'p-warn' }
    case 'despachado': return { label: 'Despachado', pill: 'p-blue' }
    case 'in_transit': return { label: 'En camino', pill: 'p-blue' }
    case 'guia_generada': return { label: 'Guía generada · por entregar a paquetería', pill: 'p-warn' }
    case 'cancelado': return { label: 'Guía anulada', pill: 'p-neu' }
    case 'out_for_delivery': return { label: 'En reparto', pill: 'p-blue' }
    case 'incident': return { label: 'Incidencia', pill: 'p-dang' }
    case 'delivered': return { label: 'Entregado', pill: 'p-ok' }
    default: return { label: status ?? '—', pill: 'p-neu' }
  }
}

// Una guía de paquetería recién generada NO está "en camino": el paquete sigue en el local hasta que se entrega a la
// paquetería. El servidor la registra como in_transit; aquí se muestra lo que realmente pasa mientras nadie la despache.
function estadoVisible(s: { status: string | null; tracking_number?: string | null; driver_id?: string | null; dispatched_at?: string | null }): string | null {
  return s.status === 'in_transit' && s.tracking_number && !s.driver_id && !s.dispatched_at ? 'guia_generada' : s.status
}

// Número de una guía ya anulada (el servidor lo guarda como constancia; el envío ya no tiene número activo).
const guiaAnulada = (s: { provider_meta?: Record<string, unknown> | null }): string => {
  const a = (s.provider_meta ?? {}).anulada as { tracking?: unknown } | undefined
  return typeof a?.tracking === 'string' ? a.tracking : ''
}

// Anular la guía de un pedido que aún no sale del local: pide el motivo y, al confirmar el servidor, el pedido vuelve
// a "Por enviar" para generar una guía nueva.
/** 8 dic 2026 · «Corregir guía» antes de la salida: se enciende cuando esté aplicada la migración anular_guia_empacado. */
export const CORREGIR_GUIA_EMPACADO = true

export function AnularGuia({ orderId, guia, folio, anular = anularGuia, etiqueta = 'Anular guía' }: { orderId: string; guia: string; folio: string; anular?: typeof anularGuia; etiqueta?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { opId, renew } = useOpId()
  const valido = motivo.trim().length >= 3
  const confirmar = async () => {
    if (!valido || ocupado) return
    setOcupado(true); setError(null)
    const r = await anular(orderId, motivo.trim(), opId)
    setOcupado(false)
    if (r.ok) { renew(); setAbierto(false); setMotivo(''); reloadShipments(); reloadOrders() }
    else { setError(r.error); if (!r.ambiguo) renew() }   // resultado desconocido: se reintenta con la MISMA operación
  }
  if (!abierto) {
    return <div style={{ marginTop: 8 }}><button className="btn ghost sm" type="button" style={{ color: 'var(--danger)' }} onClick={() => { setAbierto(true); setError(null) }} data-testid="anular-abrir">{etiqueta}</button></div>
  }
  return (
    <div style={{ marginTop: 8, padding: '10px 12px', border: '1px solid var(--danger-line, #f3c7c7)', borderRadius: 12 }} data-testid="anular-form">
      <div style={{ fontSize: 12.5 }}>Anular la guía <b className="mono">{guia}</b>{folio ? <> del pedido <b>{folio}</b></> : null}. El pedido volverá a <b>Por enviar</b> para registrar o generar la guía correcta. Úsalo solo si el paquete sigue en el local.</div>
      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} aria-label="Motivo de la anulación" placeholder="Motivo (dirección equivocada, paquete mal medido…)"
        style={{ width: '100%', marginTop: 8, padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 11, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)' }} />
      {error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 6 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
        <button className="btn ghost sm" type="button" onClick={() => setAbierto(false)} disabled={ocupado}>No anular</button>
        <button className="btn sm" type="button" onClick={confirmar} disabled={!valido || ocupado} style={{ background: 'var(--danger)', borderColor: 'var(--danger)', ...(!valido || ocupado ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }} data-testid="anular-confirmar">{ocupado ? 'Anulando…' : 'Anular guía'}</button>
      </div>
    </div>
  )
}

// Rastreo de UNA guía: se pone al día al abrir la pantalla; si la paquetería ya entregó, el pedido se cierra y la
// lista se recarga.
function RastreoDeGuia({ orderId }: { orderId: string }) {
  const { rastreo, cargando, actualizar } = useRastreo(orderId, true, () => { reloadShipments(); reloadOrders() })
  return <RastreoEnvio rastreo={rastreo} cargando={cargando} onActualizar={actualizar} />
}

/** Guía capturada a mano (Estafeta manual, autobús, T1, o DHL hecha en su portal): sin etiqueta, recolección ni anulación por API. */
const esManual = (s: { provider_meta?: Record<string, unknown> | null }) => !!(s.provider_meta as { manual?: boolean } | null)?.manual

export function Guias() {
  const { data: shipments } = useShipments()
  const { data: orders } = useAllOrders()

  // Reimprimir la etiqueta de una guía ya generada (enlace nuevo de 1 h; no vuelve a comprar la guía).
  const [bajando, setBajando] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const descargar = async (orderId: string, shipmentId: string) => {
    if (bajando) return
    setBajando(shipmentId); setAviso(null)
    // La pestaña se abre en el clic (si se abre después de esperar, el navegador la bloquea).
    const w = window.open('', '_blank')
    try {
      const e = await etiquetaDeGuia(orderId)
      if (!e) throw new Error('sin etiqueta')
      if (w) w.location.href = e.url; else window.location.href = e.url
    } catch {
      w?.close()
      setAviso('No se pudo obtener la etiqueta de esa guía. Intenta de nuevo; si persiste, avisa a Dirección.')
    }
    setBajando(null)
  }

  // GUÍAS Y ENTREGADOS (5 dic 2026, Alberto: «esos ya se mandaron, no deberían salir ahí; que diga Guías y otro
  // Entregados, y ordenado por fecha»). Guías = lo que falta entregar, por fecha estimada (lo más próximo arriba);
  // Entregados = lo ya entregado, lo más reciente arriba.
  const [volteados, setVolteados] = useState<Set<string>>(new Set())
  const [vista, setVistaCruda] = useState<'guias' | 'entregados'>('guias')
  const setVista = (v: 'guias' | 'entregados') => { setVistaCruda(v); setVolteados(new Set()) }
  const { pendientes, entregados } = useMemo(() => {
    const t = (x: string | null | undefined) => (x ? Date.parse(x) : NaN)
    const pend = shipments.filter((s) => s.status !== 'delivered')
      .sort((a, b) => Number(a.status === 'cancelado') - Number(b.status === 'cancelado') || (t(a.estimated_delivery_at) || Infinity) - (t(b.estimated_delivery_at) || Infinity))
    const ent = shipments.filter((s) => s.status === 'delivered')
      .sort((a, b) => (t(b.delivered_at ?? b.estimated_delivery_at) || 0) - (t(a.delivered_at ?? a.estimated_delivery_at) || 0))
    return { pendientes: pend, entregados: ent }
  }, [shipments])
  const lista = vista === 'guias' ? pendientes : entregados

  const folioOf = useMemo(() => {
    const m: Record<string, string> = {}
    orders.forEach((o) => (m[o.id] = o.external_ref ?? o.id))
    return m
  }, [orders])

  // Una guía = su renglón (y debajo recolección/rastreo si aplica).
  const filaDe = (s: (typeof lista)[number]) => {
                const sp = shipPill(estadoVisible(s))
                return (
                  <React.Fragment key={s.id}>
                  <tr>
                    {/* DETALLE DEL PEDIDO (28 nov 2026, dueño): como en Preparar y Por enviar: cliente, productos y destino */}
                    <td data-label="Pedido" data-testid="guia-pedido">{(() => {
                      const o = orders.find((x) => x.id === s.order_id)
                      if (!o) return <span className="mono">{folioOf[s.order_id] ?? s.order_id}</span>
                      const d = orderAddress(o.shipping_meta, null)
                      const lugar = lugarCorto(d)
                      const nombre = clienteDePedido(o).name
                      return (<>
                        <b style={{ display: 'block' }}>{capitalizarNombre(nombre) || nombre}</b>
                        <span style={{ fontSize: 12, color: 'var(--ink-3)' }}><span className="mono">{o.external_ref}</span> · {(o.items ?? []).length} producto{(o.items ?? []).length === 1 ? '' : 's'}{lugar ? ` · ${lugar}` : ''}</span>
                      </>)
                    })()}</td>
                    <td data-label="Método">
                      {s.driver_id ? (
                        <span><Icon name="usercheck" style={{ width: 13, height: 13, display: 'inline', verticalAlign: '-2px' }} /> {driverName(s.driver_id)}</span>
                      ) : (
                        <span>{s.carrier} {s.tracking_number && <span className="lc" style={{ marginLeft: 6 }}>{s.tracking_number}</span>}{(s.provider_meta as Record<string, unknown> | null)?.ambiente === 'test' && <span className="pill p-warn" style={{ marginLeft: 6 }} data-testid="guia-sandbox">T1 · ambiente de pruebas</span>}
                          {s.status === 'cancelado' && guiaAnulada(s) && <span className="lc" style={{ marginLeft: 6, textDecoration: 'line-through', color: 'var(--ink-3)' }}>{guiaAnulada(s)}</span>}
                          {s.tracking_number && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{esManual(s) ? 'Guía capturada a mano (hecha en el portal de la paquetería).' : s.pickup_confirmation ? 'La paquetería pasará por el paquete (recolección agendada).' : 'La guía no incluye recolección: entrega el paquete en una sucursal o agenda la recolección aquí abajo.'}</span>}
                        </span>
                      )}
                    </td>
                    <td data-label={vista === 'entregados' ? 'Entregado' : 'Estimada'}>{vista === 'entregados' && s.delivered_at ? fmtDate(s.delivered_at) : s.estimated_delivery_at ? fmtDate(s.estimated_delivery_at) : '—'}</td>
                    <td data-label="Estatus"><span className={'pill ' + sp.pill}>{sp.label}</span></td>
                    <td data-label="Documentos">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch', maxWidth: 210 }}>
                      {s.label_url
                        ? <a className="btn ghost sm" href={s.label_url} target="_blank" rel="noreferrer"><Icon name="download" style={{ width: 13, height: 13 }} /> Guía</a>
                        : s.tracking_number && !s.driver_id && !esManual(s)   // guía capturada a mano: no hay etiqueta del sistema
                          ? <button className="btn ghost sm" type="button" disabled={bajando === s.id} onClick={() => void descargar(s.order_id, s.id)} data-testid="descargar-etiqueta"><Icon name="download" style={{ width: 13, height: 13 }} /> {bajando === s.id ? 'Abriendo…' : 'Descargar etiqueta'}</button>
                          : null}
                      {(() => { const o = orders.find((x) => x.id === s.order_id); return o && s.status !== 'cancelado' ? <BotonRemision order={o} envio={s} /> : null })()}
                      </div>
                    </td>
                  </tr>
                  {s.tracking_number && !s.driver_id && s.status !== 'delivered' && s.status !== 'cancelado' && !esManual(s) && (
                    <tr><td colSpan={5} style={{ paddingTop: 0 }}>
                      <RecoleccionGuia orderId={s.order_id} agendada={recoleccionDe(s)} onCambio={reloadShipments} proveedor={s.provider} />
                      {estadoVisible(s) === 'guia_generada' && !s.pickup_confirmation && <AnularGuia orderId={s.order_id} guia={s.tracking_number} folio={folioOf[s.order_id] ?? ''} />}
                      <RastreoDeGuia orderId={s.order_id} />
                    </td></tr>
                  )}
                  {/* GUÍA HECHA FUERA DEL SISTEMA (14 dic 2026, Alberto: «cambiaron unos nombres y no tengo opción»): también se
                      corrige mientras la paquetería no reporte movimiento (el servidor lo comprueba). */}
                  {s.tracking_number && !s.driver_id && (s.paquete ?? 0) === 0 && esManual(s) && estadoVisible(s) === 'guia_generada' && !s.pickup_confirmation && (
                    <tr><td colSpan={5} style={{ paddingTop: 0 }}>
                      <AnularGuia orderId={s.order_id} guia={s.tracking_number} folio={folioOf[s.order_id] ?? ''} etiqueta="Corregir o rehacer esta guía" />
                    </td></tr>
                  )}
                  </React.Fragment>
                )
  }

  // POR FECHA COMO ODOO (5 dic 2026, Alberto: «viene año, mes y día»): la lista se agrupa en Año → Mes → Día y cada
  // grupo se abre o se cierra. En «Por entregar» todo abierto; en «Entregados» solo el año y el mes más recientes.
  const voltear = (k: string) => setVolteados((v) => { const n = new Set(v); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const fechaDe = (x: (typeof lista)[number]) => (vista === 'entregados' ? x.delivered_at ?? x.estimated_delivery_at : x.estimated_delivery_at) ?? null
  const grupos = useMemo(() => agruparPorFecha(lista, fechaDe), [lista, vista])   // eslint-disable-line react-hooks/exhaustive-deps
  const abierto = (k: string, nivel: 'y' | 'm' | 'd') => {
    const porDefecto = vista === 'guias' || nivel === 'd' || (nivel === 'y' ? k === grupos[0]?.clave : k === grupos[0]?.meses[0]?.clave)
    return volteados.has(k) ? !porDefecto : porDefecto
  }
  const cabeza = (k: string, nivel: 'y' | 'm' | 'd', texto: string, n: number) => (
    <tr key={k} className={'guias-grupo guias-grupo--' + nivel} data-testid={`guias-grupo-${nivel}`}>
      <td colSpan={5}>
        <button type="button" aria-expanded={abierto(k, nivel)} onClick={() => voltear(k)} data-testid={`guias-grupo-${k}`}>
          <span className="guias-flecha" aria-hidden>{abierto(k, nivel) ? '▾' : '▸'}</span> {texto} <span className="guias-n">({n})</span>
        </button>
      </td>
    </tr>
  )
  const filasAgrupadas = grupos.flatMap((y) => [cabeza(y.clave, 'y', y.texto, y.n), ...(!abierto(y.clave, 'y') ? [] :
    y.meses.flatMap((m) => [cabeza(m.clave, 'm', m.texto, m.n), ...(!abierto(m.clave, 'm') ? [] :
      m.dias.flatMap((d) => [cabeza(d.clave, 'd', d.texto, d.envios.length), ...(!abierto(d.clave, 'd') ? [] : d.envios.map(filaDe))]))]))])

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="seg" role="group" aria-label="Qué ver" data-testid="guias-vista">
          <button type="button" className={vista === 'guias' ? 'active' : undefined} onClick={() => setVista('guias')} data-testid="guias-vista-guias">Por entregar ({pendientes.length})</button>
          <button type="button" className={vista === 'entregados' ? 'active' : undefined} onClick={() => setVista('entregados')} data-testid="guias-vista-entregados">Entregados ({entregados.length})</button>
        </div>
        <ExportButton
          name="guias"
          style={{ marginLeft: 'auto' }}
          rows={lista.map((s) => ({
            pedido: folioOf[s.order_id] ?? s.order_id,
            metodo: s.driver_id ? `Chofer propio · ${driverName(s.driver_id)}` : `${s.carrier ?? ''}${s.tracking_number ? ` · guía ${s.tracking_number}` : ''}`,
            estimada: s.estimated_delivery_at ?? '',
            estatus: shipPill(estadoVisible(s)).label,
          }))}
          columns={[
            { key: 'pedido', label: 'Pedido' },
            { key: 'metodo', label: 'Método' },
            { key: 'estimada', label: 'Estimada', format: (v) => (v ? fmtDate(v as string) : '') },
            { key: 'estatus', label: 'Estatus' },
          ]}
        />
      </div>
      {aviso && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }}><span>{aviso}</span></div>}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '8px 14px 0' }}>
          <table className="tbl-cards">
            <thead>
              <tr><th>Pedido</th><th>Método</th><th>{vista === 'entregados' ? 'Entregado' : 'Estimada'}</th><th>Estatus</th><th>Documentos</th></tr>
            </thead>
            <tbody>
              {filasAgrupadas}
              {lista.length === 0 && (
                <tr><td colSpan={5} style={{ color: 'var(--ink-3)' }}>Aún no hay envíos generados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

const mayus = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
/** Agrupa (sin cambiar el orden que ya trae) en Año → Mes → Día, con la fecha local. Sin fecha → grupo «Sin fecha». */
export function agruparPorFecha<T>(lista: T[], fecha: (x: T) => string | null | undefined) {
  type Dia = { clave: string; texto: string; envios: T[] }
  type Mes = { clave: string; texto: string; n: number; dias: Dia[] }
  type Anio = { clave: string; texto: string; n: number; meses: Mes[] }
  const anios: Anio[] = []
  for (const x of lista) {
    const iso = fecha(x); const dia = iso && !Number.isNaN(Date.parse(iso)) ? diaNegocio(iso) : null   // día en hora de Culiacán
    const ok = !!dia
    const mes = dia ? mesDe(dia) : ''
    const yk = dia ? `y${dia.slice(0, 4)}` : 'ysin'
    const mk = dia ? `m${dia.slice(0, 4)}-${Number(dia.slice(5, 7))}` : 'msin'
    const dk = dia ? `d${dia}` : 'dsin'
    const semana = dia ? new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'long', timeZone: 'UTC' }) : ''
    let y = anios.find((a) => a.clave === yk)
    if (!y) { y = { clave: yk, texto: ok ? dia!.slice(0, 4) : 'Sin fecha', n: 0, meses: [] }; anios.push(y) }
    let m = y.meses.find((a) => a.clave === mk)
    if (!m) { m = { clave: mk, texto: ok ? mayus(etiquetaMes(mes)) : 'Sin fecha', n: 0, dias: [] }; y.meses.push(m) }
    let di = m.dias.find((a) => a.clave === dk)
    if (!di) { di = { clave: dk, texto: ok ? mayus(`${semana} ${Number(dia!.slice(8, 10))} de ${nombreMes(mes).toLowerCase()}`) : 'Sin fecha', envios: [] }; m.dias.push(di) }
    di.envios.push(x); m.n++; y.n++
  }
  return anios
}
