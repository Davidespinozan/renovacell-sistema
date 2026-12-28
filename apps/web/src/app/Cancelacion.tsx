// CANCELACIÓN · piezas compartidas: "Solicitar cancelación" (vendedor, almacén, empaque, facturación), el aviso de una
// solicitud pendiente sobre el pedido (con Aprobar / Rechazar para Dirección) y la lista de pendientes de Dirección.
// La autoridad es el servidor (solicitar_cancelacion / resolver_solicitud_cancelacion / cancelar_pedido).
import React, { useState } from 'react'
import { Icon } from './icons'
import { fmtDate, money } from '../lib/format'
import { ROL_SOLICITA, resolverSolicitud, retirarSolicitud, revivirPedido, solicitarCancelacion, useSolicitudesCancelacion, type SolicitudCancelacion } from '../data/ops/cancelacionSolicitud'
import { currentUserId } from '../lib/supabase'
import { useAllOrders } from '../data/hooks/useOrders'
import { useProducts } from '../data/hooks/useProducts'
import { clienteDePedido } from '../data/mock/profiles'
import { capitalizarNombre } from '../lib/nombres'
import { PreguntaRecaptura, MARCA_RECAPTURA } from './PagoPorAplicar'   // 15 dic 2026
import { useOrderMoney } from '../data/hooks/useMoney'

const campo: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
const MOTIVOS = ['El cliente ya no lo quiere', 'Pedido duplicado', 'Producto dañado o faltante', 'Error de captura']

export function SolicitarCancelacion({ orderId, folio, className = 'btn ghost sm' }: { orderId: string; folio: string; className?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recaptura, setRecaptura] = useState<boolean | null>(null)
  const cobrado = Number(useOrderMoney().byOrder[orderId]?.cobrado_neto ?? 0)
  const falta = cobrado > 0.009 && recaptura === null
  const enviar = async () => {
    if (ocupado || motivo.trim().length < 5 || falta) return
    setOcupado(true); setError(null)
    const r = await solicitarCancelacion(orderId, motivo.trim() + (recaptura ? MARCA_RECAPTURA : ''))
    setOcupado(false)
    if (!r.ok) { setError(r.mensaje); return }
    setAbierto(false); setMotivo('')
  }
  return (
    <>
      <button type="button" className={className} style={{ color: 'var(--danger)' }} onClick={() => setAbierto(true)} data-testid="btn-solicitar-cancelacion">Solicitar cancelación</button>
      {abierto && (
        <div className="overlay" onClick={() => setAbierto(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="mhead"><div><h3>Solicitar cancelación</h3><div className="ms">Pedido {folio} · la decide Dirección</div></div>
              <button className="mclose" type="button" onClick={() => setAbierto(false)}><Icon name="x" /></button></div>
            <div className="mbody">
              <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>Mientras Dirección decide, el pedido no se puede enviar.</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '12px 0 2px' }}>
                {MOTIVOS.map((m) => <button key={m} type="button" className={'fchip' + (motivo === m ? ' on' : '')} onClick={() => setMotivo(m)}>{m}</button>)}
              </div>
              <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={500} placeholder="Motivo de la cancelación" aria-label="Motivo de la cancelación" style={{ ...campo, resize: 'vertical' }} data-testid="motivo-cancelacion" />
              <PreguntaRecaptura cobrado={cobrado} folio={folio} valor={recaptura} onCambio={setRecaptura} />
              {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 8 }}>{error}</div>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
                <button type="button" className="btn ghost" onClick={() => setAbierto(false)}>Cancelar</button>
                <button type="button" className="btn" disabled={ocupado || motivo.trim().length < 5 || falta} onClick={() => void enviar()} data-testid="enviar-solicitud-cancelacion">{ocupado ? 'Enviando…' : 'Enviar a Dirección'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

/** Franja sobre el pedido: "Cancelación solicitada por …". Dirección la resuelve ahí mismo. */
export function AvisoCancelacion({ solicitud, esDireccion }: { solicitud: SolicitudCancelacion; esDireccion: boolean }) {
  const mia = !!solicitud.requested_by && solicitud.requested_by === currentUserId()
  const [rechazando, setRechazando] = useState(false)
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const resolver = async (aprobar: boolean) => {
    if (ocupado) return
    setOcupado(true); setError(null)
    const r = await resolverSolicitud(solicitud.id, aprobar, aprobar ? null : nota)
    setOcupado(false)
    if (!r.ok) setError(r.mensaje)
  }
  return (
    <div className="sysnote" role="status" data-testid="aviso-cancelacion" style={{ display: 'block', background: 'var(--danger-bg)', borderColor: 'transparent', color: 'var(--ink)', marginTop: 10 }}>
      <div><b>Cancelación solicitada por {solicitud.solicitante_nombre ? `${solicitud.solicitante_nombre} (${ROL_SOLICITA[solicitud.requester_role] ?? solicitud.requester_role})` : ROL_SOLICITA[solicitud.requester_role] ?? solicitud.requester_role}</b> · {fmtDate(solicitud.created_at)}</div>
      <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}><b>Motivo:</b> {solicitud.reason}</div>
      {esDireccion ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
          <button type="button" className="btn sm" style={{ background: 'var(--danger)' }} disabled={ocupado} onClick={() => void resolver(true)} data-testid="aprobar-cancelacion">Aprobar y cancelar</button>
          {!rechazando ? <button type="button" className="btn ghost sm" onClick={() => setRechazando(true)} data-testid="rechazar-cancelacion">No cancelar</button> : (<>
            <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Por qué no se cancela" aria-label="Por qué no se cancela" style={{ ...campo, marginTop: 0, width: 'auto', flex: 1, minWidth: 180, padding: '7px 10px' }} />
            <button type="button" className="btn ghost sm" disabled={ocupado || !nota.trim()} onClick={() => void resolver(false)} data-testid="confirmar-rechazo-cancelacion">Confirmar</button>
          </>)}
        </div>
      ) : <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>Dirección decide. Mientras, no se envía.</div>}
      {/* RETIRAR LA PROPIA (28 dic 2026, David) · se arrepintió antes de que Dirección decidiera. Mientras la solicitud
          esté viva el pedido no se puede enviar, así que quien la pidió la quita él mismo y Dirección se entera. */}
      {mia && <RetirarSolicitud solicitud={solicitud} />}
      {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 6 }}>{error}</div>}
    </div>
  )
}

/** Dirección: las solicitudes por resolver, arriba de Ventas (cada una con su pedido). */
export function SolicitudesCancelacionPendientes() {
  const lista = useSolicitudesCancelacion()
  const { data: orders } = useAllOrders()
  const { data: products } = useProducts()
  const nombreProd = (id: string | null) => products.find((p) => p.id === id)?.name ?? 'Producto'
  if (lista.length === 0) return null
  return (
    <div className="card" data-testid="solicitudes-cancelacion">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <b>Cancelaciones por decidir</b><span className="pill p-dang">{lista.length}</span>
      </div>
      {lista.map((s) => {
        const o = orders.find((x) => x.id === s.order_id)
        return (
          <div key={s.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 10 }}>
            {/* DE QUIÉN ES (7 dic 2026, Toño: «no me aparece información de esa cancelación, de quién es o por qué»). */}
            <div style={{ fontSize: 13.5 }} data-testid="cancelacion-pedido">
              <span className="mono"><b>{o?.external_ref ?? 'Pedido'}</b></span>
              {o ? <> · {capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name}</> : null}
              {o?.total != null ? <span style={{ color: 'var(--ink-3)' }}> · {money(Number(o.total))} · {o.payment_status === 'paid' ? 'ya pagado (hay que devolverle el dinero)' : o.payment_status === 'parcial' ? 'con abono (hay que devolverlo)' : 'sin pagar'} · pedido el {fmtDate(o.created_at)}</span> : null}
            </div>
            {o && o.items.length > 0 && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }} data-testid="cancelacion-productos">{o.items.map((it) => `${it.qty} × ${nombreProd(it.product_id)}`).join(' · ')}</div>}
            <AvisoCancelacion solicitud={s} esDireccion />
          </div>
        )
      })}
    </div>
  )
}

/** Quien pidió la cancelación la retira: el pedido se descongela y sigue su curso. */
function RetirarSolicitud({ solicitud }: { solicitud: SolicitudCancelacion }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const retirar = async () => {
    if (ocupado) return
    setOcupado(true); setError(null)
    const r = await retirarSolicitud(solicitud.id, motivo)
    setOcupado(false)
    if (!r.ok) { setError(r.mensaje); return }
    setAbierto(false)
  }
  if (!abierto) {
    return (
      <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setAbierto(true)} data-testid="retirar-cancelacion">
        Ya no la cancelo
      </button>
    )
  }
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>El pedido sigue su curso y Dirección se entera de que la quitaste.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
        <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} placeholder="Por qué ya no (opcional)" aria-label="Por qué ya no se cancela"
          style={{ ...campo, marginTop: 0, width: 'auto', flex: 1, minWidth: 180, padding: '7px 10px' }} data-testid="motivo-retiro" />
        <button type="button" className="btn sm" disabled={ocupado} onClick={() => void retirar()} data-testid="confirmar-retiro">{ocupado ? 'Quitando…' : 'Quitar la solicitud'}</button>
        <button type="button" className="btn ghost sm" onClick={() => setAbierto(false)}>Mejor no</button>
      </div>
      {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 6 }}>{error}</div>}
    </div>
  )
}

// REVIVIR UN PEDIDO CANCELADO (28 dic 2026, David: «necesito que los vendedores puedan resolver el anular una
// cancelación»). El servidor decide qué se puede revivir: lo que se canceló ANTES de empacar y sin reembolso vuelve
// solo al estado en que estaba. Lo que ya estaba empacado no, porque la mercancía volvió al almacén.
const ESTADO_REVIVIDO: Record<string, string> = {
  draft: 'borrador', pending_payment: 'pendiente de pago', paid: 'pagado', picking: 'en surtido', packed: 'empacado',
}
export function RevivirPedido({ orderId, folio, status, className = 'btn ghost sm' }: { orderId: string; folio: string; status: string | null | undefined; className?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [listo, setListo] = useState<{ estado: string; factura: boolean } | null>(null)
  if (status !== 'cancelled') return null
  const revivir = async () => {
    if (ocupado || motivo.trim().length < 5) return
    setOcupado(true); setError(null)
    const r = await revivirPedido(orderId, motivo.trim())
    setOcupado(false)
    if (!r.ok) { setError(r.mensaje); return }
    setListo({ estado: ESTADO_REVIVIDO[r.data.estado] ?? r.data.estado, factura: r.data.factura_cancelada })
  }
  return (
    <>
      <button type="button" className={className} onClick={() => { setAbierto(true); setListo(null); setError(null) }} data-testid="btn-revivir-pedido">Revivir pedido</button>
      {abierto && (
        <div className="overlay" onClick={() => setAbierto(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="mhead"><div><h3>Revivir el pedido</h3><div className="ms">{folio} · se deshace la cancelación</div></div>
              <button className="mclose" type="button" onClick={() => setAbierto(false)}><Icon name="x" /></button></div>
            <div className="mbody">
              {listo ? (
                <div data-testid="revivir-listo">
                  <div style={{ fontSize: 13.5 }}>Listo: <b>{folio}</b> volvió a <b>{listo.estado}</b>, tal como estaba antes de cancelarse.</div>
                  {listo.factura && <div style={{ fontSize: 12.5, color: 'var(--warn, #b45309)', marginTop: 8 }}>Su factura se había cancelado: hay que volver a timbrarla.</div>}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                    <button type="button" className="btn" onClick={() => setAbierto(false)}>Entendido</button>
                  </div>
                </div>
              ) : (<>
                <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>El pedido vuelve al estado en el que estaba antes de cancelarse, con su mismo folio. Dirección se entera.</div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>Si ya estaba empacado cuando se canceló, o si ya se le devolvió el dinero, no se puede: hay que levantarlo de nuevo.</div>
                <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={500} placeholder="Por qué se revive" aria-label="Por qué se revive el pedido" style={{ ...campo, resize: 'vertical' }} data-testid="motivo-revivir" />
                {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 8 }}>{error}</div>}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
                  <button type="button" className="btn ghost" onClick={() => setAbierto(false)}>Cancelar</button>
                  <button type="button" className="btn" disabled={ocupado || motivo.trim().length < 5} onClick={() => void revivir()} data-testid="confirmar-revivir">{ocupado ? 'Reviviendo…' : 'Revivir pedido'}</button>
                </div>
              </>)}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
