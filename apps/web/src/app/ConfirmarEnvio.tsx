// PEDIDOS DETENIDOS (18 dic 2026, Alberto: «que no me los muestre hasta que el vendedor defina la fecha y lo libere, y una
// vez liberado, que se haga con la fecha que él marcó»). Un solo paso para Ventas o Dirección: confirma la fecha de
// salida (y que el domicilio y quién recibe están bien) y en ese mismo momento se cierran las notas «No darle salida».
// Desde ahí Almacén ve el pedido como cualquier otro, con la fecha que puso el vendedor; le llega un aviso.
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { esAutobusConChofer, entregaDelPedido, fechaCorta, programarSalida, type EntregaPedido, type HorarioElegido } from '../data/ops/entrega'
import { hoyNegocio, sumarDias } from '../data/periodo'
import { HorarioEntregaPicker } from './HorarioEntregaPicker'
import { estaDetenido, liberarPedido, puedeLiberar, recordatorioDetenido, useNotasAbiertas } from '../data/ops/notasPedido'
import { formatAddress, orderAddress } from '../data/ops/shippingAddress'
import { entregaDemo, getSnapshotAll, reloadOrders } from '../data/store/ordersStore'
import { notify } from '../data/store/notificationsStore'
import { hasSupabase } from '../lib/supabase'
import { useRoleOpcional } from '../auth/RoleContext'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { extrasDe, lugarDe } from '../data/ops/enviosExtra'   // OTROS DOMICILIOS (21 dic 2026)

type Programar = typeof programarSalida

/** Sin servidor (demo) la fecha se guarda en memoria para poder probar el flujo completo. */
const programarDemo: Programar = async (orderId, fecha, horario) => {
  const o = getSnapshotAll().find((x) => x.id === orderId)
  const e = (entregaDelPedido(o?.shipping_meta) ?? { tipo: 'foraneo', texto: 'Envío' }) as EntregaPedido
  const llega = e.tipo === 'local' ? fecha : sumarDias(fecha, 1)
  const nueva = { ...e, salida: fecha, programada: true, horario: horario ?? null, llega_desde: llega, llega_hasta: llega } as EntregaPedido
  entregaDemo(orderId, nueva as unknown as Record<string, unknown>)
  return { ok: true, entrega: nueva }
}

export function BotonConfirmarEnvio({ order, className = 'btn sm', onListo, programar }: {
  order: OrderWithItems; className?: string; onListo?: (texto: string) => void; programar?: Programar
}) {
  const role = useRoleOpcional()?.role
  const [abierto, setAbierto] = useState(false)
  if (!puedeLiberar(role)) return null
  return (
    <>
      <button type="button" className={className} onClick={() => setAbierto(true)} data-testid="confirmar-envio-abrir"><Icon name="check" style={{ width: 13, height: 13 }} /> Confirmar envío</button>
      {abierto && createPortal(<ModalConfirmarEnvio order={order} programar={programar} onClose={() => setAbierto(false)} onListo={(t) => { setAbierto(false); onListo?.(t) }} />, document.body)}
    </>
  )
}

export function ModalConfirmarEnvio({ order, onClose, onListo, programar }: {
  order: OrderWithItems; onClose: () => void; onListo: (texto: string) => void; programar?: Programar
}) {
  const user = useRoleOpcional()?.user
  const entrega = entregaDelPedido(order.shipping_meta)
  const dir = orderAddress(order.shipping_meta, null)
  const recibe = dir?.contact?.trim() || dir?.recibe?.trim() || (order.shipping_meta as { customer?: { name?: string } } | null)?.customer?.name || '—'
  const [fecha, setFecha] = useState('')
  const [horario, setHorario] = useState<HorarioElegido | null>(null)
  const [datosOk, setDatosOk] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const chofer = !!entrega && ((entrega.tipo === 'local' && entrega.paqueteria === 'chofer') || esAutobusConChofer(entrega))
  const recoge = entrega?.tipo === 'recoge'
  // Ya empacado: el servidor no le cambia la salida; solo se libera y Almacén lo manda en su siguiente salida.
  const empacado = order.status === 'packed'
  const listo = datosOk && (empacado || (!!fecha && (!chofer || !!horario)))
  const falta = empacado ? (!datosOk ? 'Confirma que el domicilio y quién recibe están bien.' : null) : !fecha ? 'Elige la fecha en que sale.' : chofer && !horario ? 'Elige el horario.' : !datosOk ? 'Confirma que el domicilio y quién recibe están bien.' : null

  const guardar = async () => {
    if (!listo || ocupado) return
    setOcupado(true); setError(null)
    const fn = programar ?? (hasSupabase ? programarSalida : programarDemo)
    const r = empacado ? { ok: true as const, entrega: entrega ?? ({ texto: '' } as EntregaPedido) } : await fn(order.id, fecha, chofer ? horario : null, 'Envío confirmado por el vendedor')
    if (!r.ok) { setOcupado(false); setError(r.error); return }
    const l = await liberarPedido(order.id)
    setOcupado(false)
    if (!l.ok) { setError(l.error); return }
    const folio = order.external_ref ?? 'Pedido'
    const como = r.entrega.texto ? ` · ${r.entrega.texto}` : ''
    const cuando = empacado ? 'ya está empacado, sale en la siguiente salida' : `sale el ${fechaCorta(fecha)}`
    notify({ text: `${folio} liberado por ${user?.name ?? 'Ventas'} · ${cuando}${como}`, roles: ['warehouse', 'packing'] })
    reloadOrders()
    onListo(`${folio} quedó liberado: ${cuando}${como}. Almacén ya lo ve.`)
  }

  return (
    <div className="overlay" onClick={ocupado ? undefined : onClose}>
      <div className="modal" role="dialog" aria-label="Confirmar envío" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }} data-testid="confirmar-envio">
        <div className="mhead">
          <div>
            <h3>Confirmar envío · {order.external_ref}</h3>
            <div className="ms">Al confirmar, el pedido deja de estar detenido y le llega a Almacén con la fecha que elijas.</div>
          </div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <div className="sysnote" style={{ alignItems: 'flex-start', marginBottom: 12 }} data-testid="confirmar-envio-datos">
            <span>
              <b>{entrega?.texto ?? 'Entrega'}</b><br />
              {recoge ? 'Lo recoge en sucursal.' : dir ? formatAddress(dir) : <span style={{ color: 'var(--warn)' }}>Sin domicilio en el pedido</span>}<br />
              Recibe: <b>{recibe}</b>
              {extrasDe(order).map((x) => <React.Fragment key={x.paquete}><br />Otro envío {x.paquete}: {lugarDe(x.address)}{x.contacto ? ` · recibe ${x.contacto}` : ''}</React.Fragment>)}
            </span>
          </div>
          {empacado ? <div className="ms" data-testid="confirmar-envio-empacado">Ya está empacado: al confirmarlo, Almacén lo manda en su siguiente salida.</div> : <>
          <label className="mod-lbl" htmlFor="confirmar-envio-fecha">¿Qué día sale?</label>
          <input id="confirmar-envio-fecha" className="mod-input" type="date" value={fecha} min={hoyNegocio()} max={sumarDias(hoyNegocio(), 90)}
            onChange={(e) => { setFecha(e.target.value); setHorario(null); setError(null) }} data-testid="confirmar-envio-fecha" />
          </>}
          {!empacado && chofer && fecha && (
            <div style={{ marginTop: 10 }}>
              <div className="eyebrow" style={{ margin: '0 0 6px' }}>{entrega && esAutobusConChofer(entrega) ? 'Horario del chofer a la central' : 'Horario de entrega'}</div>
              <HorarioEntregaPicker value={horario} onChange={setHorario} compacto desde={fecha} central={!!entrega && esAutobusConChofer(entrega)} />
            </div>
          )}
          <label className="notas-pedido-check" style={{ marginTop: 14 }}>
            <input type="checkbox" checked={datosOk} onChange={(e) => setDatosOk(e.target.checked)} data-testid="confirmar-envio-datos-ok" />
            <span>Ya confirmé con el cliente el <b>domicilio</b> y <b>quién recibe</b>. Si algo cambió o va a más de un domicilio, cancela y corrígelo con «Cambiar entrega u horario».</span>
          </label>
          {error && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="confirmar-envio-error"><span>{error}</span></div>}
          {!error && falta && <div className="ms" style={{ marginTop: 10 }} data-testid="confirmar-envio-falta">{falta}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={ocupado}>Cancelar</button>
            <button className="btn" type="button" disabled={!listo || ocupado} onClick={() => void guardar()} data-testid="confirmar-envio-guardar">{ocupado ? 'Guardando…' : 'Confirmar y liberar'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Franja dentro de la venta (Ventas / Dirección): el pedido está detenido, por qué, su recordatorio y «Confirmar envío». */
export function AvisoDetenido({ order }: { order: OrderWithItems }) {
  const notas = useNotasAbiertas()
  const role = useRoleOpcional()?.role
  const [hecho, setHecho] = useState<string | null>(null)
  const r = notas[order.id]
  if (hecho) return <div className="sysnote" role="status" style={{ marginBottom: 12, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="detenido-liberado"><span>{hecho}</span></div>
  if (!puedeLiberar(role) || !estaDetenido(r, order.status) || !r) return null
  const rec = recordatorioDetenido(r, hoyNegocio())
  const titulo = r.detencion === 'guardado' ? 'Guardado por ahora' : r.detencion === 'por_confirmar' ? 'Envío por confirmar' : 'Detenido: no darle salida'
  return (
    <div className={'detenido-franja' + (rec?.nivel === 'vencido' ? ' detenido-franja--vencido' : '')} data-testid="detenido-franja">
      <div className="detenido-franja-tx">
        <b>{titulo}</b>
        <span>{r.detencion === 'por_confirmar' && r.tentativa ? `Fecha tentativa: ${fechaCorta(r.tentativa)}. ` : ''}Almacén no lo ve hasta que confirmes el envío con su fecha.</span>
        {rec && <span className="detenido-franja-rec" data-testid="detenido-recordatorio">{rec.texto}</span>}
      </div>
      <BotonConfirmarEnvio order={order} onListo={setHecho} />
    </div>
  )
}
