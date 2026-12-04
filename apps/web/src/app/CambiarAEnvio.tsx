// CAMBIAR UNA VENTA DE MOSTRADOR A ENVÍO (3 dic 2026). En Caja se dejó «Se lo lleva ahora» y la venta se manda: aquí se
// elige el domicilio y la entrega (los MISMOS selectores de «Levantar pedido») y el servidor la deja lista para Almacén.
import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { money } from '../lib/format'
import { hasSupabase } from '../lib/supabase'
import { SelectorEntrega, eleccionCompleta } from './SelectorEntrega'
import { DomicilioClientePicker, type DomicilioElegido } from './DomicilioClientePicker'
import { DeliveryLocationPicker, type DeliveryChoice } from './DeliveryLocationPicker'
import { fleteDeEleccion, opcionDe, requiereDireccion, type EleccionEntregaServidor, type OpcionesEntrega } from '../data/ops/entrega'
import { cambiarVentaAEnvio, ventaCambiableAEnvio, type ResultadoAEnvio } from '../data/ops/ventaPosAEnvio'
import { reloadOrders } from '../data/store/ordersStore'
import { direccionTerminal, faltantesTerminal, paqAutobus, terminalCompleta, type DestinoTerminal } from '../data/ops/terminalAutobus'   // AUTOBÚS SOLO CIUDAD
import { DestinoTerminalForm, destinoVacio } from './DestinoTerminalForm'
import type { ShippingAddress } from '../data/ops/shippingAddress'
import type { OrderWithItems } from '../data/hooks/useOrders'

type Props = {
  order: OrderWithItems
  className?: string
  cambiar?: typeof cambiarVentaAEnvio
  /** Inyectables en pruebas (en la app se usan los de «Levantar pedido»). */
  selector?: React.ComponentType<React.ComponentProps<typeof SelectorEntrega>>
  domicilioCliente?: React.ComponentType<React.ComponentProps<typeof DomicilioClientePicker>>
  /** AUTOBÚS SOLO CIUDAD · ciudades sugeridas para la terminal (inyectable en pruebas). */
  cargarCiudades?: React.ComponentProps<typeof DestinoTerminalForm>['cargarCiudades']
}

export function BotonCambiarAEnvio({ order, className = 'btn ghost sm', cambiar = cambiarVentaAEnvio, selector, domicilioCliente, cargarCiudades }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<ResultadoAEnvio | null>(null)
  if (!ventaCambiableAEnvio(order) && !hecho) return null
  return (
    <>
      {!hecho && <button className={className} type="button" onClick={() => setAbierto(true)} data-testid="a-envio-abrir"><Icon name="truck" style={{ width: 13, height: 13 }} /> Cambiar a envío</button>}
      {hecho && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="a-envio-hecho">
        <span>Venta cambiada a envío{hecho.entrega_texto ? ` (${hecho.entrega_texto})` : ''}. Ya está en Almacén para la guía o el chofer.{hecho.envio > 0 ? ` Envío ${money(hecho.envio)} · total ${money(hecho.total_antes)} → ${money(hecho.total)}.` : ''}{hecho.estado_pago && hecho.estado_pago !== 'paid' && hecho.envio > 0 ? ' El cliente debe la diferencia.' : ''}</span>
      </div>}
      {abierto && createPortal(<Editor order={order} cambiar={cambiar} Selector={selector ?? SelectorEntrega} DomCliente={domicilioCliente ?? DomicilioClientePicker} cargarCiudades={cargarCiudades} onClose={() => setAbierto(false)} onHecho={(r) => { setAbierto(false); setHecho(r); reloadOrders() }} />, document.body)}
    </>
  )
}

function Editor({ order, cambiar, Selector, DomCliente, cargarCiudades, onClose, onHecho }: {
  order: OrderWithItems
  cambiar: typeof cambiarVentaAEnvio
  Selector: React.ComponentType<React.ComponentProps<typeof SelectorEntrega>>
  DomCliente: React.ComponentType<React.ComponentProps<typeof DomicilioClientePicker>>
  cargarCiudades?: React.ComponentProps<typeof DestinoTerminalForm>['cargarCiudades']
  onClose: () => void
  onHecho: (r: ResultadoAEnvio) => void
}) {
  const subtotal = useMemo(() => order.items.reduce((s, i) => s + i.qty * Number(i.unit_price ?? 0), 0), [order])
  const piezas = useMemo(() => order.items.reduce((s, i) => s + i.qty, 0), [order])
  const cliente = (order.shipping_meta as { customer?: { name?: string | null; phone?: string | null } } | null)?.customer
  const [dom, setDom] = useState<DomicilioElegido | DeliveryChoice | null>(null)
  const [entrega, setEntrega] = useState<EleccionEntregaServidor | null>(null)
  const [ops, setOps] = useState<OpcionesEntrega | null>(null)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // AUTOBÚS SOLO CIUDAD (4 dic 2026) · con autobús, la terminal (ciudad, quién recoge, teléfono) en lugar del domicilio.
  const [terminal, setTerminal] = useState<DestinoTerminal>(() => destinoVacio(cliente?.name, cliente?.phone))
  const paqBus = paqAutobus(entrega?.opcion)
  const domicilio: ShippingAddress | null = paqBus ? (terminalCompleta(terminal) ? direccionTerminal(terminal, paqBus) : null) : dom?.address ?? null
  const tipo = opcionDe(ops, entrega?.opcion)?.tipo ?? null
  const necesitaDom = requiereDireccion(tipo)
  const flete = fleteDeEleccion(entrega, ops)
  const listo = !!entrega?.opcion && (!hasSupabase || eleccionCompleta(entrega, ops)) && tipo !== 'mostrador' && (!necesitaDom || !!domicilio) && motivo.trim().length >= 3
  const falta = !entrega?.opcion ? 'Elige cómo se entrega.' : tipo === 'mostrador' ? 'Elige un envío o recoger en sucursal.' : paqBus && !domicilio ? `Falta para la terminal: ${faltantesTerminal(terminal).join(', ')}.` : necesitaDom && !domicilio ? 'Falta el domicilio de entrega.' : motivo.trim().length < 3 ? 'Escribe por qué se cambia.' : null

  const guardar = async () => {
    if (busy || !listo) return
    setBusy(true); setErr(null)
    const r = await cambiar(order.id, entrega, domicilio, motivo)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(r.data)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="a-envio">
        <div className="mhead">
          <div><h3>Cambiar a envío · {order.external_ref}</h3><div className="ms">Para una venta de Caja que no se llevó: el producto ya salió de inventario, así que pasa directo a Almacén para la guía, el chofer o para recoger.</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <div hidden={!!paqBus} data-testid="a-envio-domicilio">
          <div className="eyebrow">Domicilio de entrega{tipo && !necesitaDom ? <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}> · opcional para esta entrega</span> : null}</div>
          {order.customer_id
            ? <DomCliente customerId={order.customer_id} onChange={setDom} telefonoRespaldo={cliente?.phone ?? null} />
            : <DeliveryLocationPicker doctorId={order.doctor_id!} legacyBase={null} allowManage={false} onChange={setDom} />}
          </div>
          <div className="eyebrow" style={{ marginTop: 14 }}>Entrega</div>
          <Selector subtotal={subtotal} cp={domicilio?.cp ?? null} piezas={piezas} destino={{ ciudad: domicilio?.city, estado: domicilio?.state }} value={entrega} onChange={(e, o) => { setEntrega(e); setOps(o); setErr(null) }} />
          {paqBus && <div style={{ marginTop: 10 }}><DestinoTerminalForm paqueteria={paqBus} value={terminal} onChange={(t) => { setTerminal(t); setErr(null) }} cargarCiudades={cargarCiudades} testId="a-envio-terminal" /></div>}
          {flete > 0 && <div className="mod-total" data-testid="a-envio-flete">Envío: <b className="mono">{money(flete)}</b> <span className="ms">· el total pasa de {money(order.total ?? 0)} a {money((order.total ?? 0) + flete)}; si ya estaba pagada, el cliente debe la diferencia.</span></div>}
          <label className="mod-lbl" htmlFor="a-envio-motivo">¿Por qué se cambia?</label>
          <input id="a-envio-motivo" className="mod-input" value={motivo} maxLength={300} onChange={(e) => { setMotivo(e.target.value); setErr(null) }} placeholder="Ej. se quedó «Se lo lleva ahora» y va por DHL" data-testid="a-envio-motivo" />
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="a-envio-error"><span>{err}</span></div>}
          {!err && falta && <div className="ms" style={{ marginTop: 10 }} data-testid="a-envio-falta">{falta}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={busy || !listo} onClick={() => void guardar()} data-testid="a-envio-guardar">{busy ? 'Guardando…' : 'Cambiar a envío'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
