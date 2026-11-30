// ENT-2 · Domicilio de entrega de un CLIENTE COMERCIAL al levantar un pedido: los que ya tiene guardados (Cliente 360),
// otro solo para este pedido, o uno nuevo que se guarda en su expediente (cliente_ubicacion_guardar, con su autoridad:
// Dirección o el vendedor de su cartera). Reporta el snapshot elegido (autoritativo en el pedido) y el id si es guardado.
import React, { useEffect, useState } from 'react'
import { Icon } from './icons'
import { AddressPicker } from './AddressPicker'
import { LocationForm, EMPTY_LOCATION, isLocationValid } from './LocationForm'
import { listLocationsForCustomer, type LocationFields } from '../data/store/doctorLocationsStore'
import { cliente360 as clientePorDefecto, telefonoPrincipal } from '../data/ops/customer360'
import { locationToShippingAddress, summarizeLocation, type DoctorLocation } from '../data/ops/doctorLocation'
import { esTelefonoEntregaValido, faltantesDeEntrega, isAddressDeliverable, type ShippingAddress } from '../data/ops/shippingAddress'

export interface DomicilioElegido { address: ShippingAddress | null; locationId?: string }
type Modo = 'guardado' | 'otro' | 'nuevo'

const DATOS = ['name', 'line1', 'exterior_number', 'interior_number', 'neighborhood', 'postal_code', 'city', 'state', 'country', 'reference_notes', 'contact_name', 'contact_phone'] as const
const datosDe = (f: LocationFields, tipo = 'OTRO') => ({ ...Object.fromEntries(DATOS.map((k) => [k, (f as Record<string, unknown>)[k] ?? null])), tipo })
const camposDe = (l: DoctorLocation): LocationFields => ({
  name: l.name, line1: l.line1, exterior_number: l.exterior_number, interior_number: l.interior_number, neighborhood: l.neighborhood,
  postal_code: l.postal_code, city: l.city, state: l.state, country: l.country, reference_notes: l.reference_notes,
  contact_name: l.contact_name, contact_phone: l.contact_phone,
})

export function DomicilioClientePicker({ customerId, onChange, listar = listLocationsForCustomer, cliente = clientePorDefecto, telefonoRespaldo }: {
  customerId: string
  /** PEDIDO-TELÉFONO (23 nov 2026) · si el domicilio no trae teléfono de quien recibe, se usa el del cliente. */
  telefonoRespaldo?: string | null
  onChange: (d: DomicilioElegido | null) => void
  listar?: typeof listLocationsForCustomer
  cliente?: typeof clientePorDefecto
}) {
  const [lista, setLista] = useState<DoctorLocation[] | null>(null)
  const [modo, setModo] = useState<Modo | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [otro, setOtro] = useState<ShippingAddress | null>(null)
  const [form, setForm] = useState<LocationFields>(EMPTY_LOCATION)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Corregir un domicilio guardado (calle, C.P., teléfono…) sin salir del pedido: se guarda en el expediente del cliente.
  const [editando, setEditando] = useState<DoctorLocation | null>(null)
  const [formEd, setFormEd] = useState<LocationFields>(EMPTY_LOCATION)
  // PEDIDO-TELÉFONO (23 nov 2026, Toño · Body Fillers): el cliente tenía su WhatsApp principal pero el domicilio no traía
  // «teléfono de quien recibe» y el pedido quedaba bloqueado. Respaldo: el teléfono principal de su ficha.
  const [telFicha, setTelFicha] = useState<string | null>(telefonoRespaldo ?? null)
  useEffect(() => {
    if (telefonoRespaldo && esTelefonoEntregaValido(telefonoRespaldo)) { setTelFicha(telefonoRespaldo); return }
    let vivo = true
    if (typeof cliente.leer !== 'function') return
    void Promise.resolve(cliente.leer(customerId)).then((r) => { if (vivo && r?.ok) setTelFicha(telefonoPrincipal(r.data)?.numero ?? null) }).catch(() => {})
    return () => { vivo = false }
  }, [customerId, telefonoRespaldo, cliente])
  const conTelefono = (a: ShippingAddress | null): ShippingAddress | null =>
    a && !esTelefonoEntregaValido(a.phone) && telFicha && esTelefonoEntregaValido(telFicha) ? { ...a, phone: telFicha } : a

  const cargar = async () => {
    const l = (await listar(customerId)).filter((x) => x.active)
    setLista(l)
    return l
  }
  useEffect(() => {
    let vivo = true
    ;(async () => {
      const l = await cargar()
      if (!vivo) return
      // Preselección: el predeterminado si lo hay; una sola → esa; varias sin predeterminado → se elige a mano.
      const def = l.find((x) => x.is_default) ?? (l.length === 1 ? l[0] : null)
      if (def) { setModo('guardado'); setSel(def.id) } else if (l.length === 0) setModo('otro')
    })()
    return () => { vivo = false }
  }, [customerId])   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (modo === 'guardado') {
      const loc = lista?.find((x) => x.id === sel)
      const a = loc ? conTelefono(locationToShippingAddress(loc)) : null
      onChange(loc && a && isAddressDeliverable(a) ? { address: a, locationId: loc.id } : null)
    } else if (modo === 'otro') onChange(isAddressDeliverable(otro) ? { address: otro } : null)
    else onChange(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo, sel, otro, lista, telFicha])

  const guardarNuevo = async () => {
    if (!isLocationValid(form) || guardando) return
    setGuardando(true); setError(null)
    const r = await cliente.guardarDomicilio(customerId, null, datosDe(form), (lista?.length ?? 0) === 0)
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    const l = await cargar()
    const id = (r.data as { id?: string } | null)?.id ?? l[l.length - 1]?.id ?? null
    setModo('guardado'); setSel(id); setForm(EMPTY_LOCATION)
  }

  const guardarCorreccion = async () => {
    if (!editando || !isLocationValid(formEd) || guardando) return
    setGuardando(true); setError(null)
    const r = await cliente.guardarDomicilio(customerId, editando.id, { ...datosDe(formEd, editando.tipo || 'OTRO'), municipio: editando.municipio ?? null })
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    await cargar()
    setModo('guardado'); setSel(editando.id); setEditando(null)
  }

  if (lista === null) return <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Cargando domicilios…</div>
  return (
    <div data-testid="domicilio-cliente">
      {error && <div role="alert" className="ms" style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}
      {lista.length > 1 && modo === null && <div style={{ fontSize: 12.5, color: 'var(--warn)', marginBottom: 8 }}>El cliente tiene varios domicilios: elige a cuál se entrega.</div>}
      <div style={{ display: 'grid', gap: 8 }}>
        {lista.map((loc) => {
          const on = modo === 'guardado' && sel === loc.id
          const a = conTelefono(locationToShippingAddress(loc))
          return (
            <label key={loc.id} className="addr-opt" data-testid={`domicilio-${loc.id}`} style={opt(on)} onClick={() => { setModo('guardado'); setSel(loc.id) }}>
              <input type="radio" checked={on} onChange={() => { setModo('guardado'); setSel(loc.id) }} />
              <span style={{ flex: 1 }}>
                <b style={{ display: 'block', fontSize: 13 }}>{loc.name}{loc.is_default && <span className="pill" style={{ background: 'var(--ok-bg, #EAF4EC)', color: 'var(--green-deep)', marginLeft: 6 }}>Principal</span>}</b>
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{summarizeLocation(loc)}</span>
                {on && !isAddressDeliverable(a) && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--warn, #b45309)', marginTop: 3 }} data-testid="domicilio-incompleto">Le falta: {faltantesDeEntrega(a).join(', ')}. Tócalo en «Corregir» o usa otra dirección.</span>}
              </span>
              {on && <button type="button" className="btn ghost sm" data-testid={`domicilio-corregir-${loc.id}`}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setError(null); setFormEd(camposDe(loc)); setEditando(loc) }}>Corregir</button>}
              {on && <Icon name="check" style={{ width: 15, height: 15, color: 'var(--green-deep)' }} />}
            </label>
          )
        })}
        <label className="addr-opt" style={opt(modo === 'otro')} onClick={() => setModo('otro')} data-testid="domicilio-otro">
          <input type="radio" checked={modo === 'otro'} onChange={() => setModo('otro')} />
          <b style={{ fontSize: 13 }}>Otra dirección (solo este pedido)</b>
        </label>
        <label className="addr-opt" style={opt(modo === 'nuevo')} onClick={() => setModo('nuevo')} data-testid="domicilio-nuevo">
          <input type="radio" checked={modo === 'nuevo'} onChange={() => setModo('nuevo')} />
          <b style={{ fontSize: 13 }}>Agregar un domicilio al cliente</b>
        </label>
      </div>
      {editando && (
        <div style={{ marginTop: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }} data-testid="domicilio-correccion">
          <div style={{ fontSize: 13, fontWeight: 700 }}>Corregir «{editando.name}»</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>Se guarda en la ficha del cliente y se usa en este pedido.</div>
          <LocationForm value={formEd} onChange={setFormEd} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn sm" type="button" onClick={guardarCorreccion} disabled={!isLocationValid(formEd) || guardando} style={(!isLocationValid(formEd) || guardando) ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} data-testid="domicilio-correccion-guardar">
              <Icon name="check" /> {guardando ? 'Guardando…' : 'Guardar corrección'}
            </button>
            <button className="btn ghost sm" type="button" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {modo === 'otro' && <div style={{ marginTop: 10 }}><AddressPicker base={null} value={otro} onChange={setOtro} /></div>}
      {modo === 'nuevo' && (
        <div style={{ marginTop: 10 }}>
          <LocationForm value={form} onChange={setForm} />
          <button className="btn ghost sm" type="button" onClick={guardarNuevo} disabled={!isLocationValid(form) || guardando} style={{ marginTop: 10, ...((!isLocationValid(form) || guardando) ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }} data-testid="domicilio-guardar">
            <Icon name="check" /> {guardando ? 'Guardando…' : 'Guardar en el cliente y usarlo'}
          </button>
        </div>
      )}
    </div>
  )
}

function opt(on: boolean): React.CSSProperties {
  return { display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', border: '1px solid ' + (on ? 'var(--green-deep)' : 'var(--line)'), borderRadius: 11, background: on ? 'var(--ok-bg, #EAF4EC)' : '#fff', cursor: 'pointer', fontFamily: 'inherit' }
}
