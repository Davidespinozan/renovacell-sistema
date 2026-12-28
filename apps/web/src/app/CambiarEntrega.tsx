// CAMBIAR LA ENTREGA, FECHA U HORARIO de un pedido ya levantado (3 dic 2026, Toño). El mismo selector de «Levantar pedido»:
// entrega con chofer (con su horario), recoger en sucursal o paquetería (con su fecha de salida). El servidor recalcula.
import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { money } from '../lib/format'
import { hasSupabase } from '../lib/supabase'
import { SelectorEntrega, eleccionCompleta } from './SelectorEntrega'
import { entregaDelPedido, fechaCorta, fleteDeEleccion, opcionDe, promesaDe, requiereDireccion, type EleccionEntregaServidor, type EntregaPedido, type OpcionesEntrega } from '../data/ops/entrega'
import { cambiarEntregaPedido, entregaCambiable, type ResultadoCambioEntrega } from '../data/ops/cambiarEntrega'
import { reloadOrders } from '../data/store/ordersStore'
import { destinoDeDireccion, direccionTerminal, faltantesTerminal, paqAutobus, terminalCompleta, type DestinoTerminal } from '../data/ops/terminalAutobus'   // AUTOBÚS SOLO CIUDAD
import { DestinoTerminalForm, destinoVacio } from './DestinoTerminalForm'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { agregarNota, textoGuardado, textoPorConfirmar, type TipoDetencion } from '../data/ops/notasPedido'   // ENVÍO POR DEFINIR (16 dic) · DETENIDOS (18 dic)
import { hoyNegocio, sumarDias } from '../data/periodo'
import { EnviosExtra } from '../screens/sales/EnviosExtra'   // OTROS DOMICILIOS (21 dic 2026, Alejandra)
import { COSTO_ENVIO_EXTRA, borradoresDe, costoDeExtras, esPaqueteriaExtra, extrasParaServidor, faltaEnExtras, type EnvioExtraBorrador, type PaqueteriaExtra } from '../data/ops/enviosExtra'
import { useProducts } from '../data/hooks/useProducts'
import { DomicilioClientePicker, type DomicilioElegido } from './DomicilioClientePicker'   // DOMICILIO (21 dic 2026, Alejandra)
import { DeliveryLocationPicker, type DeliveryChoice } from './DeliveryLocationPicker'
import { formatAddress, type ShippingAddress } from '../data/ops/shippingAddress'
import { cantidadVista } from '../lib/cajas'

type Props = {
  order: OrderWithItems
  className?: string
  cambiar?: typeof cambiarEntregaPedido
  selector?: React.ComponentType<React.ComponentProps<typeof SelectorEntrega>>
  /** Después de guardar (p. ej. la agenda vuelve a pedir sus datos). */
  alListo?: (mensaje: string) => void
}

export function textoCambio(r: ResultadoCambioEntrega): string {
  const e = r.entrega
  const cuando = e ? promesaDe(e) : ''
  return `${r.folio ?? 'Pedido'}: ${e?.texto ?? 'entrega cambiada'}${cuando ? ` · ${cuando}` : ''}.${r.envio !== r.envio_antes ? ` Envío ${money(r.envio_antes)} → ${money(r.envio)} · total ${money(r.total)}.` : ''}${r.estado_pago && r.estado_pago !== 'paid' && r.total > r.total_antes ? ' El cliente debe la diferencia.' : ''}`
}

/** La elección con que arranca la ventana: la opción del pedido y, si sigue vigente, su horario (o «lo lleva un asesor»). */
export function eleccionInicial(actual: EntregaPedido | null, hoy: string): EleccionEntregaServidor | null {
  if (!actual?.opcion) return null
  const h = actual.horario
  const horarioVigente = h?.fecha && h.inicio && h.fecha.slice(0, 10) >= hoy ? { horario: { fecha: h.fecha.slice(0, 10), inicio: h.inicio } } : {}
  return { opcion: actual.opcion, ...(actual.lleva_asesor ? { lleva_asesor: true, ...(actual.lleva_asesor.hora ? { lleva_asesor_hora: actual.lleva_asesor.hora } : {}) } : horarioVigente) }
}

export function BotonCambiarEntrega({ order, className = 'btn ghost sm', cambiar = cambiarEntregaPedido, selector, alListo, cargarCiudades }: Props & { cargarCiudades?: React.ComponentProps<typeof DestinoTerminalForm>['cargarCiudades'] }) {
  const [abierto, setAbierto] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  if (!entregaCambiable(order)) return null
  return (
    <>
      <button className={className} type="button" onClick={() => { setHecho(null); setAbierto(true) }} data-testid="cambiar-entrega-abrir"><Icon name="truck" style={{ width: 13, height: 13 }} /> Cambiar entrega u horario</button>
      {hecho && !alListo && <div className="sysnote" role="status" style={{ marginTop: 8, background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cambiar-entrega-hecho"><span>{hecho}</span></div>}
      {abierto && createPortal(<ModalCambiarEntrega order={order} cambiar={cambiar} selector={selector} cargarCiudades={cargarCiudades} onClose={() => setAbierto(false)}
        onHecho={(r) => { setAbierto(false); const t = textoCambio(r); if (alListo) alListo(t); else setHecho(t); reloadOrders() }} />, document.body)}
    </>
  )
}

export function ModalCambiarEntrega({ order, cambiar = cambiarEntregaPedido, selector, onClose, onHecho, cargarCiudades }: {
  order: OrderWithItems; cambiar?: typeof cambiarEntregaPedido; selector?: Props['selector']; onClose: () => void; onHecho: (r: ResultadoCambioEntrega) => void
  /** AUTOBÚS SOLO CIUDAD · ciudades sugeridas para la terminal (inyectable en pruebas). */
  cargarCiudades?: React.ComponentProps<typeof DestinoTerminalForm>['cargarCiudades']
}) {
  const Selector = selector ?? SelectorEntrega
  const actual = entregaDelPedido(order.shipping_meta)
  const subtotal = useMemo(() => order.items.reduce((s, i) => s + i.qty * Number(i.unit_price ?? 0), 0), [order])
  const piezas = useMemo(() => order.items.filter((i) => i.unit_price != null).reduce((s, i) => s + i.qty, 0), [order])
  const dom = (order.shipping_meta as { address?: { cp?: string | null; city?: string | null; state?: string | null } } | null)?.address ?? null
  // DOMICILIO (21 dic 2026, Alejandra, S303405: se levantó en mostrador sin domicilio y luego va por Estafeta; «lo puse en
  // su perfil de clienta, pero no lo toma de ahí»). Aquí se elige el domicilio (de la ficha del cliente u otro); sin
  // domicilio en el pedido, el selector ya viene abierto. Lo que se elija queda como domicilio del pedido.
  const domPedido = dom && (dom as ShippingAddress).line1 && /^\d{5}$/.test(String(dom.cp ?? '')) && (dom as { tipo?: string }).tipo !== 'terminal' ? dom as ShippingAddress : null
  const [cambiaDom, setCambiaDom] = useState(!domPedido)
  const [nuevoDom, setNuevoDom] = useState<DomicilioElegido | DeliveryChoice | null>(null)
  const domEfectivo: ShippingAddress | null = cambiaDom ? nuevoDom?.address ?? null : domPedido
  // CONSERVA EL HORARIO (28 dic 2026, Roberto, S903657: «cambié el domicilio pero no me deja confirmarlo»): la ventana
  // arrancaba solo con la opción y soltaba el horario ya apartado, así que para cambiar únicamente el domicilio había que
  // volver a elegir horario sin que nada lo dijera claro. Ahora arranca con el horario (si no ya pasó) y con «Lo llevo yo».
  const [entrega, setEntrega] = useState<EleccionEntregaServidor | null>(() => eleccionInicial(actual, hoyNegocio()))
  const [ops, setOps] = useState<OpcionesEntrega | null>(null)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const tipo = opcionDe(ops, entrega?.opcion)?.tipo ?? null
  // OTROS DOMICILIOS (21 dic 2026, Alejandra, S850175: «cuando lo ingresé no sabía direcciones, pero son 2»): aquí también
  // se agregan, cambian o quitan los envíos a otro domicilio (solo paquetería), igual que al levantar el pedido.
  const { data: productos } = useProducts()
  const [extras, setExtras] = useState<EnvioExtraBorrador[]>(() => borradoresDe(order))
  const [extrasTocados, setExtrasTocados] = useState(false)
  const carrito = useMemo(() => order.items.reduce<Record<string, number>>((m, i) => (i.product_id ? { ...m, [i.product_id]: (m[i.product_id] ?? 0) + i.qty } : m), {}), [order])
  const conExtras = tipo === 'foraneo'
  const faltaExtras = conExtras && extrasTocados && extras.length ? faltaEnExtras(carrito, extras, () => false) : null
  const flete = fleteDeEleccion(entrega, ops) + (conExtras ? costoDeExtras(extras, COSTO_ENVIO_EXTRA) : Number((order.shipping_meta as { entrega?: { extras_flete?: number } } | null)?.entrega?.extras_flete ?? 0))
  const fleteAntes = Number((order as { shipping_cost?: number | null }).shipping_cost ?? 0)
  // COMPLEMENTO (10 dic 2026, Alberto): el «-2» / «-C<n>» conserva su envío al cambiar la entrega (el servidor no recalcula).
  const complemento = (order.shipping_meta as { complemento_de?: string | null } | null)?.complemento_de ? ((order.external_ref ?? '').replace(/-(\d+|C\d+)$/, '') || 'otro pedido') : null
  // AUTOBÚS SOLO CIUDAD (4 dic 2026) · con autobús se captura (o se confirma) la terminal: ciudad, quién recoge y teléfono.
  // Arranca con la que ya tenía el pedido; si no, con la ciudad del domicilio y el nombre/teléfono del cliente.
  const [terminal, setTerminal] = useState<DestinoTerminal>(() => {
    const ya = destinoDeDireccion(dom)
    if (ya) return ya
    const c = (order.shipping_meta as { customer?: { name?: string | null; phone?: string | null } } | null)?.customer
    const a = dom as { city?: string | null; state?: string | null; phone?: string | null } | null
    return { ...destinoVacio(c?.name, a?.phone || c?.phone), ciudad: a?.city ?? '', estado: a?.state || 'Sinaloa' }
  })
  const paqBus = paqAutobus(entrega?.opcion)
  const terminalOk = !paqBus || terminalCompleta(terminal)
  const pideDom = !paqBus && requiereDireccion(tipo)
  const domOk = !pideDom || (!!domEfectivo?.line1 && /^\d{5}$/.test(String(domEfectivo.cp ?? '')))
  const listo = !!entrega?.opcion && (!hasSupabase || eleccionCompleta(entrega, ops)) && tipo !== 'mostrador' && terminalOk && domOk && !faltaExtras && motivo.trim().length >= 3
  const falta = faltaExtras ? faltaExtras : entrega?.opcion && !domOk ? 'Falta el domicilio de entrega (con calle y código postal).' : !entrega?.opcion ? 'Elige cómo se entrega.' : tipo === 'mostrador' ? 'Para que lo recoja, elige «Recoger en sucursal».' : hasSupabase && !eleccionCompleta(entrega, ops) ? 'Completa la entrega (horario o motivo).' : !terminalOk ? `Falta para la terminal: ${faltantesTerminal(terminal).join(', ')}.` : motivo.trim().length < 3 ? 'Escribe por qué se cambia.' : null
  // ENVÍO POR DEFINIR (16 dic 2026, Toño: «quisimos cambiarla y no apareció por definir»): no cambia la entrega; deja el
  // pedido detenido («No darle salida») hasta que el vendedor confirme fecha, domicilio y quién recibe.
  const [porDefinir, setPorDefinir] = useState<string | null>(null)
  // DETENIDOS (18 dic 2026, Alberto) · dos formas de detenerlo, cada una con su recordatorio para el vendedor:
  // «falta confirmar» (con fecha tentativa obligatoria) o «guardar por ahora» (sin fecha). Almacén deja de verlo.
  const [detener, setDetener] = useState<TipoDetencion | null>(null)
  const [tentativa, setTentativa] = useState('')
  const detenerListo = detener === 'guardado' || (detener === 'por_confirmar' && !!tentativa && tentativa >= hoyNegocio())
  const dejarPorDefinir = async () => {
    if (busy || !detenerListo) return
    setBusy(true); setErr(null)
    const texto = detener === 'guardado' ? textoGuardado(motivo) : textoPorConfirmar(tentativa, motivo)
    const r = await agregarNota(order.id, texto, true)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setPorDefinir(detener === 'guardado'
      ? `${order.external_ref ?? 'El pedido'} quedó guardado: Almacén ya no lo ve. Cada semana te recordamos revisarlo; cuando se mande, usa «Confirmar envío» con su fecha.`
      : `${order.external_ref ?? 'El pedido'} quedó detenido con fecha tentativa ${fechaCorta(tentativa)}: Almacén ya no lo ve. Un día antes te recordamos confirmarlo; cuando esté seguro, usa «Confirmar envío».`)
  }
  const guardar = async () => {
    if (busy || !listo || !entrega) return
    setBusy(true); setErr(null)
    const base = paqBus ? { ...entrega, terminal: direccionTerminal(terminal, paqBus) }
      : pideDom && cambiaDom && domEfectivo ? { ...entrega, address: domEfectivo } as EleccionEntregaServidor : entrega
    const r = await cambiar(order.id, conExtras && extrasTocados ? { ...base, extras: extrasParaServidor(extras) } as EleccionEntregaServidor : base, motivo)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onHecho(r.data)
  }
  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-testid="cambiar-entrega">
        <div className="mhead">
          <div><h3>Cambiar entrega · {order.external_ref}</h3><div className="ms">Cambia el tipo de entrega (chofer, recoger en sucursal o paquetería), el día, el horario o agrega otro domicilio. Se puede mientras el pedido no salga de Almacén.</div></div>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          {porDefinir ? (
            <>
              <div className="sysnote" role="status" style={{ background: 'var(--ok-bg)', color: 'var(--green-deep)' }} data-testid="cambiar-entrega-por-definir-hecho"><span>{porDefinir}</span></div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}><button className="btn" type="button" onClick={onClose}>Listo</button></div>
            </>
          ) : <>
          {actual && <div className="sysnote" style={{ marginBottom: 12 }} data-testid="cambiar-entrega-actual"><span>Ahora: <b>{actual.texto}</b>{promesaDe(actual) ? ` · ${promesaDe(actual)}` : ''}</span></div>}
          {!paqBus && (
            <div style={{ marginBottom: 12 }} data-testid="cambiar-entrega-domicilio">
              <div className="mod-lbl" style={{ marginTop: 0 }}>¿A dónde va?{tipo && !requiereDireccion(tipo) ? <span className="ms"> · no hace falta para esta entrega</span> : null}</div>
              {!cambiaDom && domPedido
                ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <span style={{ flex: 1, minWidth: 0 }} data-testid="cambiar-entrega-domicilio-actual">{formatAddress(domPedido)}</span>
                    <button type="button" className="btn ghost sm" onClick={() => { setCambiaDom(true); setErr(null) }} data-testid="cambiar-entrega-domicilio-cambiar">Cambiar domicilio</button>
                  </div>
                : order.customer_id
                  ? <DomicilioClientePicker customerId={order.customer_id} telefonoRespaldo={(order.shipping_meta as { customer?: { phone?: string | null } } | null)?.customer?.phone ?? null} onChange={(d) => { setNuevoDom(d); setErr(null) }} />
                  : order.doctor_id
                    ? <DeliveryLocationPicker doctorId={order.doctor_id} legacyBase={null} allowManage={false} onChange={(d) => { setNuevoDom(d); setErr(null) }} />
                    : <div className="ms">El pedido no tiene cliente ligado: captura el domicilio en la ficha del cliente.</div>}
            </div>
          )}
          <Selector subtotal={subtotal} cp={paqBus ? dom?.cp ?? null : domEfectivo?.cp ?? null} piezas={piezas} destino={paqBus ? { ciudad: dom?.city, estado: dom?.state } : { ciudad: domEfectivo?.city, estado: domEfectivo?.state }} value={entrega} horarioPropio={actual?.horario?.fecha && actual.horario.inicio ? { fecha: actual.horario.fecha.slice(0, 10), inicio: actual.horario.inicio } : null} onChange={(e, o) => { setEntrega(e); setOps(o); setErr(null) }} />
          {paqBus && <div style={{ marginTop: 10 }}><DestinoTerminalForm paqueteria={paqBus} value={terminal} onChange={(t) => { setTerminal(t); setErr(null) }} cargarCiudades={cargarCiudades} testId="cambiar-entrega-terminal" /></div>}
          {conExtras && (
            <div style={{ marginTop: 12 }} data-testid="cambiar-entrega-extras">
              <div className="mod-lbl" style={{ marginTop: 0 }}>¿Va a más de un domicilio?</div>
              <div className="ms">El domicilio principal es el del pedido. Si una parte va a otro lugar, agrega otro envío y di qué productos van ahí.</div>
              <EnviosExtra cart={carrito} value={extras} onChange={(v) => { setExtras(v); setExtrasTocados(true); setErr(null) }}
                paqueterias={(ops?.opciones ?? []).filter((o) => o.tipo === 'foraneo' && o.disponible && esPaqueteriaExtra(o.paqueteria)).map((o) => o.paqueteria as PaqueteriaExtra)}
                paqueteriaPrincipal={esPaqueteriaExtra(opcionDe(ops, entrega?.opcion)?.paqueteria) ? opcionDe(ops, entrega?.opcion)!.paqueteria as PaqueteriaExtra : null}
                nombreDe={(id) => productos.find((p) => p.id === id)?.name ?? 'Producto'}
                vista={(id, q) => cantidadVista(productos.find((p) => p.id === id), q)}
                {...(order.customer_id ? { customer: { id: order.customer_id, phone: (order.shipping_meta as { customer?: { phone?: string | null } } | null)?.customer?.phone ?? null } } : order.doctor_id ? { doctorId: order.doctor_id } : {})} />
            </div>
          )}
          {complemento && entrega?.opcion && <div className="mod-total" data-testid="cambiar-entrega-complemento">Envío: <b className="mono">{money(fleteAntes)}</b> <span className="ms">· es complemento de {complemento}: el envío ya va incluido y no cambia.</span></div>}
          {!complemento && flete !== fleteAntes && entrega?.opcion && <div className="mod-total" data-testid="cambiar-entrega-flete">Envío: {money(fleteAntes)} → <b className="mono">{money(flete)}</b> <span className="ms">· el total del pedido cambia; si ya estaba pagado y sube, el cliente debe la diferencia.</span></div>}
          <label className="mod-lbl" htmlFor="cambiar-entrega-motivo">¿Por qué se cambia?</label>
          <input id="cambiar-entrega-motivo" className="mod-input" value={motivo} maxLength={200} onChange={(e) => { setMotivo(e.target.value); setErr(null) }} placeholder="Ej. el doctor anda cerca y pasa a la oficina" data-testid="cambiar-entrega-motivo" />
          {err && <div className="sysnote" role="alert" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="cambiar-entrega-error"><span>{err}</span></div>}
          {!err && falta && <div className="ms" style={{ marginTop: 10 }} data-testid="cambiar-entrega-falta">{falta}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={busy || !listo} onClick={() => void guardar()} data-testid="cambiar-entrega-guardar">{busy ? 'Guardando…' : 'Guardar entrega'}</button>
          </div>
          <div className="sysnote" style={{ marginTop: 16, display: 'grid', gap: 8 }} data-testid="cambiar-entrega-por-definir">
            <span><b>¿Todavía no se manda?</b> Detén el pedido: Almacén deja de verlo hasta que lo confirmes con su fecha.</span>
            <label className="notas-pedido-check"><input type="radio" name="detener" checked={detener === 'por_confirmar'} onChange={() => setDetener('por_confirmar')} data-testid="detener-por-confirmar" />
              <span><b>Sí se manda, falta confirmar</b> (fecha, domicilio o quién recibe). Pon la fecha más probable; un día antes te recordamos.</span></label>
            {detener === 'por_confirmar' && (
              <input className="mod-input" type="date" aria-label="Fecha tentativa" value={tentativa} min={hoyNegocio()} max={sumarDias(hoyNegocio(), 90)} onChange={(e) => setTentativa(e.target.value)} data-testid="detener-tentativa" />
            )}
            <label className="notas-pedido-check"><input type="radio" name="detener" checked={detener === 'guardado'} onChange={() => setDetener('guardado')} data-testid="detener-guardado" />
              <span><b>Guardar por ahora</b>: el cliente pidió no mandarlo todavía. Sin fecha; cada semana te recordamos revisarlo.</span></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn ghost sm" type="button" disabled={busy || !detenerListo} onClick={() => void dejarPorDefinir()} data-testid="cambiar-entrega-por-definir-btn">Detener envío</button>
            </div>
          </div>
          </>}
        </div>
      </div>
    </div>
  )
}
