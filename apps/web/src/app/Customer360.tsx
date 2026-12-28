// CUSTOMER 360 (C360-F2B → C360-F3) — superficie administrativa del cliente, de PÁGINA completa.
// Lee del servidor (`cliente_360`, redacción por rol) y edita SOLO con comandos (cliente_*); la cartera se
// asigna con los comandos de CC-7. Pestañas solo con datos canónicos para el rol; divulgación progresiva.
// Lo profesional/verificación se muestra (sin evidencia biométrica); solo la cédula se captura aquí (ver CedulaEditor).
import { PerfilComercialEditor } from './PerfilComercialEditor'
import { InvitarCliente } from './InvitarCliente'
import { DescuentosClienteEditor } from './DescuentosClienteEditor'   // DESCUENTOS (8 dic 2026)
import { PrecioClienteEditor } from './PrecioClienteEditor'   // PRECIO PÚBLICO (14 dic 2026)
import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Mail, Phone, MapPin, UserCheck, UserX, IdCard, Building2, ShoppingBag, Receipt, FileText, Clock, MessageCircle, ShieldCheck, X } from 'lucide-react'
import { initials, avatarColor, money, fmtDate, fmtDateHora } from '../lib/format'
import { useCustomer360 } from '../data/hooks/useCustomer360'
import { downloadCfdi, obtenerCfdiPdf } from '../data/ops/cfdiDownload'
import { useAllOrders } from '../data/hooks/useOrders'
// En diferido, como en Bandeja y en el asistente: la ficha no carga Facturación hasta que alguien abre una factura.
const VentanaFactura = lazy(() => import('../screens/admin/FacturarDesdeVenta').then((m) => ({ default: m.VentanaFactura })))
import {
  cliente360 as clientePorDefecto, pestanasDe, ETIQUETA_PESTANA, ETIQUETA_EVENTO, telefonoPrincipal, domicilioPredeterminado, perfilFiscalPredeterminado,
  estadoVerificacion, lineaDomicilio, type Cliente360, type ClienteC360, type Pestana, type Factura360,
} from '../data/ops/customer360'
import { atencion as atencionPorDefecto, type ClienteAtencion, type Vendedor } from '../data/ops/atencion'
import { chat as chatPorDefecto, ETIQUETA_MODO, type ModoConversacion } from '../data/ops/chat'
import { HistorialConversacion, type CacheSesion, type LectorSesiones } from '../screens/chat/HistorialSesiones'   // Chat V2-C3
import { TelefonosEditor, DomiciliosEditor, PerfilesFiscalesEditor, ContactoEditor, NotasPanel } from './Cliente360Editores'
import { AvisoCancelacion, SolicitarCancelacion } from './Cancelacion'
import { useRole } from '../auth/RoleContext'
import { CancelOrderModal } from './CancelOrderModal'
import { statusView } from '../screens/doctor/orderStatus'   // CALIDAD VISUAL · estado del pedido en español (antes salía 'delivered')
import type { OrderStatus } from '../data/types'
import { solicitudDe, useSolicitudesCancelacion } from '../data/ops/cancelacionSolicitud'
import { capturarCedula as capturarCedulaPorDefecto } from '../data/ops/verificacion'
import { cedulaCanonica, MENSAJE_CEDULA } from '../../../../supabase/functions/_shared/cedula'   // CÉDULA ÚNICA

function Section({ icon, title, aside, children }: { icon: React.ReactNode; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ color: 'var(--ink-3)', display: 'inline-flex' }}>{icon}</span>
        <div className="eyebrow" style={{ margin: 0 }}>{title}</div>
        {aside && <span style={{ marginLeft: 'auto' }}>{aside}</span>}
      </div>
      {children}
    </section>
  )
}
const Empty = ({ children }: { children: React.ReactNode }) => <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{children}</div>
function Field({ label, value, note }: { label: string; value: string | null | undefined; note?: string | null }) {
  const v = (value ?? '').toString().trim()
  return (
    <div style={{ display: 'flex', gap: 10, padding: '5px 0', alignItems: 'baseline', minWidth: 0 }}>
      <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-3)', minWidth: 116 }}>{label}</span>
      <span style={{ fontSize: 13.5, flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{v || <span style={{ color: 'var(--ink-3)' }}>—</span>}{v && note && <span style={{ fontSize: 11, color: 'var(--ink-3)' }}> · {note}</span>}</span>
    </div>
  )
}
const grid2: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0 18px' }
const ESTADO_PAGO: Record<string, string> = { pagado: 'Pagado', pendiente: 'Pendiente', parcial: 'Parcial', credito: 'A crédito', liberado: 'Liberado' }

// FICHA DEL CLIENTE V2 (2 dic 2026, dueño: «toda la ficha de clientes es un UX muy inferior»). Antes: 10 pestañas, datos
// sueltos y texto técnico. Ahora: encabezado con lo clave y UNA acción principal; las tarjetas de números de Dirección;
// a la izquierda la ficha rápida (solo lectura, con «Editar» que lleva a «Datos del cliente»); a la derecha 5 pestañas:
// Historial (todo en una línea de tiempo), Pedidos, Pagos y facturas, Conversación y Datos del cliente (los editores
// de siempre, a todo lo ancho). Los comandos y permisos son los mismos; solo cambia cómo se ve.
type VistaC360 = 'historial' | 'pedidos' | 'dinero' | 'conversacion' | 'datos'
const ETIQUETA_VISTA: Record<VistaC360, string> = { historial: 'Historial', pedidos: 'Pedidos', dinero: 'Pagos y facturas', conversacion: 'Conversación', datos: 'Datos del cliente' }
type CapturarCedula = (profile: string, cedula: string) => Promise<{ ok: true } | { ok: false; mensaje: string }>
export function Customer360Page({ customerId, onBack, canOrder = false, onOrder, onAsesorias, cliente = clientePorDefecto, atencion = atencionPorDefecto, inicial, lectorChat = chatPorDefecto, capturarCedula = capturarCedulaPorDefecto }: {
  customerId: string; inicial?: { nombre: string; email?: string | null; portal?: boolean }; onBack: () => void; canOrder?: boolean; onOrder?: () => void; onAsesorias?: () => void; cliente?: ClienteC360; atencion?: ClienteAtencion; lectorChat?: LectorSesiones
  capturarCedula?: CapturarCedula   // cédula de un cliente CON cuenta del portal aún sin verificar (inyectable en pruebas)
}) {
  const { data, loading, error, recargar } = useCustomer360(customerId, cliente)
  const [vista, setVista] = useState<VistaC360>('historial')
  const [ir, setIr] = useState<string | null>(null)   // sección de «Datos del cliente» a la que llevar
  const vistas = useMemo<VistaC360[]>(() => (data ? ['historial', 'pedidos', ...(data.pagos || data.facturas.length ? ['dinero' as const] : []), ...(data.comercial ? ['conversacion' as const] : []), 'datos'] : []), [data])
  const editar = (seccion: string) => { setVista('datos'); setIr(seccion) }
  useEffect(() => {
    if (vista !== 'datos' || !ir) return
    const t = setTimeout(() => { document.getElementById(`c360-${ir}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setIr(null) }, 30)
    return () => clearTimeout(t)
  }, [vista, ir])
  const tel = data ? telefonoPrincipal(data) : null
  const saldo = data ? data.pedidos.reduce((s, p) => s + Math.max(0, Number(p.saldo ?? 0)), 0) : 0
  return (
    <div className="grid c360" style={{ gap: 16 }} data-testid="cliente-360">
      <button type="button" className="c360-volver" onClick={onBack} data-testid="c360-volver"><ChevronLeft size={16} /> Directorio</button>
      <div className="c360-cab">
        {data && (
          <>
            <div className="avatar" style={{ background: avatarColor(data.resumen.nombre || '?') }}>{initials(data.resumen.nombre || '?')}</div>
            <div className="c360-id">
              <h2 className="c360-nombre">{data.resumen.nombre}</h2>
              <div className="c360-chips">
                <span className={'pill ' + (data.resumen.portal.tiene ? 'p-ok' : 'p-neu')} style={{ display: 'inline-flex', gap: 5 }}>{data.resumen.portal.tiene ? <UserCheck size={12} /> : <UserX size={12} />} {data.resumen.portal.tiene ? 'Con portal' : 'Sin portal'}</span>
                {data.resumen.portal.tiene && <span className={'pill ' + (data.resumen.portal.verificado ? 'p-ok' : 'p-warn')}>{estadoVerificacion(data).label}</span>}
                {!data.resumen.activo && <span className="pill p-dang">Dado de baja</span>}
              </div>
              <div className="c360-linea">
                {tel && <span><Phone size={13} /> {tel.numero}</span>}
                <span><Mail size={13} /> {data.contacto.email || <button type="button" className="c360-falta" onClick={() => editar('contacto')}>Agregar correo</button>}</span>
                <span><Building2 size={13} /> {data.resumen.vendedor?.nombre ?? 'Sin vendedor'}</span>
              </div>
            </div>
            <div className="c360-acciones">
              {canOrder && onOrder && data.resumen.activo && <button type="button" className="btn" onClick={onOrder}>Levantar pedido</button>}
              {!data.resumen.portal.tiene && data.resumen.activo && (data.rol === 'direccion' || data.rol === 'vendedor') && <span className="c360-secundario"><InvitarCliente customerId={data.customer_id} /></span>}
              {data.permisos.estado && <EstadoCliente customerId={data.customer_id} activo={data.resumen.activo} cliente={cliente} onCambio={recargar} />}
            </div>
          </>
        )}
        {!data && inicial && (
          // Encabezado provisional con lo que ya trae el directorio (sin backend o mientras carga el servidor).
          <>
            <div className="avatar" style={{ background: avatarColor(inicial.nombre || '?') }}>{initials(inicial.nombre || '?')}</div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>{inicial.nombre}</h2>
              {inicial.email && <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{inicial.email}</div>}
              {inicial.portal !== undefined && <span className={'pill ' + (inicial.portal ? 'p-ok' : 'p-neu')} style={{ display: 'inline-flex', gap: 5, marginTop: 2 }}>{inicial.portal ? <UserCheck size={12} /> : <UserX size={12} />} {inicial.portal ? 'Con acceso al portal' : 'Sin acceso al portal'}</span>}
            </div>
          </>
        )}
      </div>
      {loading && !data && <div className="card"><Empty>Cargando ficha…</Empty></div>}
      {error && <div role="alert" className="card" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>{error}</div>}
      {data && (
        <>
          <section className="pd-kpis" aria-label="El cliente en números" data-testid="c360-kpis">
            <button type="button" className="pd-kpi" onClick={() => setVista('pedidos')}><span className="pd-kpi-t">Pedidos</span><b className="pd-kpi-v">{data.resumen_pedidos.n}</b><span className="pd-kpi-p">{data.resumen_pedidos.ultimo ? `el último el ${fmtDate(data.resumen_pedidos.ultimo)}` : 'todavía no compra'}</span></button>
            <button type="button" className="pd-kpi" onClick={() => setVista('pedidos')}><span className="pd-kpi-t">Ha comprado</span><b className="pd-kpi-v">{money(data.resumen_pedidos.total)}</b><span className="pd-kpi-p">{data.resumen_pedidos.n ? `promedio ${money(data.resumen_pedidos.total / data.resumen_pedidos.n)} por pedido` : '—'}</span></button>
            <button type="button" className={'pd-kpi' + (saldo > 0 ? ' pd-kpi--warn' : '')} onClick={() => setVista(vistas.includes('dinero') ? 'dinero' : 'pedidos')}><span className="pd-kpi-t">Por cobrar</span><b className="pd-kpi-v">{money(saldo)}</b><span className="pd-kpi-p">{saldo > 0 ? `${data.pedidos.filter((p) => Number(p.saldo ?? 0) > 0).length} pedido(s) con saldo` : 'al corriente'}</span></button>
            <button type="button" className="pd-kpi" onClick={() => setVista(vistas.includes('dinero') ? 'dinero' : 'pedidos')}><span className="pd-kpi-t">Facturas</span><b className="pd-kpi-v">{data.facturas.length}</b><span className="pd-kpi-p">{perfilFiscalPredeterminado(data) ? `factura a ${perfilFiscalPredeterminado(data)!.rfc}` : 'sin datos fiscales'}</span></button>
          </section>
          <div className="c360-cuerpo">
            <aside className="c360-ficha" aria-label="Ficha rápida">
              <FichaRapida d={data} editar={editar} />
            </aside>
            <div className="c360-main">
              <div className="seg c360-tabs" role="tablist" aria-label="Secciones de la ficha">
                {vistas.map((t) => <button key={t} type="button" role="tab" aria-selected={vista === t} className={vista === t ? 'active' : undefined} onClick={() => setVista(t)} data-testid={`tab-${t}`}>{ETIQUETA_VISTA[t]}</button>)}
              </div>
              <div className="card c360-panel">
                {vista === 'historial' && <Historial d={data} />}
                {vista === 'pedidos' && <Pedidos d={data} />}
                {vista === 'dinero' && <><Pagos d={data} /><Facturas d={data} /></>}
                {vista === 'conversacion' && <Conversacion d={data} onAsesorias={onAsesorias} lector={lectorChat} />}
                {vista === 'datos' && <DatosCliente d={data} cliente={cliente} atencion={atencion} recargar={recargar} capturarCedula={capturarCedula} />}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// Ficha rápida (columna izquierda): lo que se consulta a diario, de un vistazo. Cada bloque lleva a editarlo.
function FichaRapida({ d, editar }: { d: Cliente360; editar: (s: string) => void }) {
  const dom = domicilioPredeterminado(d); const fis = perfilFiscalPredeterminado(d)
  const bloque = (id: string, titulo: string, cuerpo: React.ReactNode, extra?: string) => (
    <div className="c360-bloque" key={id}>
      <div className="c360-bloque-h"><span>{titulo}</span>{extra && <small>{extra}</small>}<button type="button" className="rh-link" onClick={() => editar(id)} data-testid={`c360-editar-${id}`}>Editar</button></div>
      {cuerpo}
    </div>
  )
  const vacio = (t: string) => <div className="c360-vacio">{t}</div>
  return (
    <div className="card c360-ficha-card">
      {bloque('contacto', 'Contacto', <>
        {d.contacto.telefonos.length ? d.contacto.telefonos.slice(0, 3).map((t) => <div key={t.id} className="c360-dato"><Phone size={13} /> {t.numero}{t.es_principal && d.contacto.telefonos.length > 1 ? <small> · principal</small> : null}</div>) : vacio('Sin teléfono')}
        <div className="c360-dato"><Mail size={13} /> {d.contacto.email ?? <span className="c360-vacio">Sin correo</span>}</div>
        {(d.contacto.ciudad || d.contacto.pais) && <div className="c360-dato"><MapPin size={13} /> {[d.contacto.ciudad, d.contacto.pais].filter(Boolean).join(', ')}</div>}
      </>)}
      {bloque('domicilios', 'Entrega', dom ? <div className="c360-dato">{lineaDomicilio(dom)}</div> : vacio('Sin domicilio de entrega'), d.domicilios.lista.length > 1 ? `${d.domicilios.lista.length} domicilios` : undefined)}
      {bloque('facturacion', 'Facturación', fis ? <div className="c360-dato"><b>{fis.rfc}</b>{fis.razon_social ? ` · ${fis.razon_social}` : ` · ${fis.alias}`}</div> : vacio('Sin datos fiscales'), d.facturacion.length > 1 ? `${d.facturacion.length} perfiles` : undefined)}
      {d.comercial && bloque('vendedor', 'Vendedor', <div className="c360-dato">{d.resumen.vendedor?.nombre ?? <span className="c360-vacio">Sin vendedor</span>}{d.resumen.vendedor?.desde ? <small> · desde {fmtDate(d.resumen.vendedor.desde)}</small> : null}</div>)}
      {bloque('profesional', 'Profesional', <>
        <div className="c360-dato">{d.resumen.cedula || d.profesional?.cedula ? <>Cédula <b>{d.resumen.cedula ?? d.profesional?.cedula}</b></> : <span className="c360-vacio">Sin cédula</span>}</div>
        {d.profesional?.especialidad && <div className="c360-dato">{d.profesional.especialidad}</div>}
      </>)}
      {d.contacto.notas && bloque('notas', 'Notas internas', d.contacto.notas.length ? <div className="c360-dato c360-nota">“{d.contacto.notas[d.contacto.notas.length - 1].texto}”</div> : vacio('Sin notas'), d.contacto.notas.length > 1 ? `${d.contacto.notas.length} notas` : undefined)}
    </div>
  )
}

// Datos del cliente: los editores de siempre, a todo lo ancho y en orden.
function DatosCliente({ d, cliente, atencion, recargar, capturarCedula }: { d: Cliente360; cliente: ClienteC360; atencion: ClienteAtencion; recargar: () => Promise<void>; capturarCedula: CapturarCedula }) {
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div id="c360-contacto" className="grid" style={{ gap: 14 }}><Contacto d={d} cliente={cliente} recargar={recargar} /></div>
      <div id="c360-domicilios">
        <Section icon={<MapPin size={15} />} title="Domicilios">
          <DomiciliosEditor customerId={d.customer_id} lista={d.domicilios.lista} archivados={d.domicilios.archivados} alta={d.domicilios.alta} editable={d.permisos.domicilios} puedeAdoptar={d.permisos.adoptar_alta} cliente={cliente} onCambio={recargar} />
        </Section>
      </div>
      <div id="c360-facturacion">
        <Section icon={<FileText size={15} />} title="Datos de facturación">
          <PerfilesFiscalesEditor customerId={d.customer_id} perfiles={d.facturacion} editable={d.permisos.fiscal} cliente={cliente} onCambio={recargar} />
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8 }}>Cambiar estos datos no cambia los pedidos ni las facturas que ya se hicieron.</div>
        </Section>
      </div>
      {(d.rol === 'direccion' || d.rol === 'vendedor') && (
        <div id="c360-descuentos">
          <Section icon={<Receipt size={15} />} title="Descuentos">
            <DescuentosClienteEditor customerId={d.customer_id} dir={d.rol === 'direccion'} />
          </Section>
        </div>
      )}
      {(d.rol === 'direccion' || d.rol === 'vendedor') && (
        <div id="c360-precios">
          <Section icon={<Receipt size={15} />} title="Precios">
            <PrecioClienteEditor customerId={d.customer_id} dir={d.rol === 'direccion'} />
          </Section>
        </div>
      )}
      <div id="c360-profesional">
        <Section icon={<IdCard size={15} />} title="Profesional">
          <CedulaEditor d={d} cliente={cliente} recargar={recargar} capturarCedula={capturarCedula} />
          <PerfilComercialEditor customerId={d.customer_id} />
          {d.profesional && <div style={grid2}>
            <Field label="Especialidad" value={d.profesional.especialidad} />
            <Field label="Organización" value={d.profesional.organizacion} />
            <Field label="Verificación" value={estadoVerificacion(d).label} />
            <Field label="Último acceso" value={d.profesional.ultimo_acceso ? new Date(d.profesional.ultimo_acceso).toLocaleString('es-MX') : null} />
          </div>}
        </Section>
      </div>
      {d.comercial && <div id="c360-vendedor" className="grid" style={{ gap: 14 }}><Comercial d={d} atencion={atencion} cliente={cliente} recargar={recargar} /></div>}
    </div>
  )
}

// CÉDULA EN LA FICHA (3 dic 2026, «no nos está permitiendo editar el apartado de cédula»). Antes la ficha solo la
// mostraba. Ahora se captura aquí con el comando que toca a cada caso (el servidor decide quién puede):
//   · sin cuenta del portal          → cliente_cedula_guardar (Dirección o su vendedor asignado)
//   · con cuenta, aún sin verificar  → doctor_capturar_cedula (quien puede verificarlo)
//   · con cuenta ya verificada       → solo lectura: su cédula ya quedó revisada.
function CedulaEditor({ d, cliente, recargar, capturarCedula }: { d: Cliente360; cliente: ClienteC360; recargar: () => Promise<void>; capturarCedula: CapturarCedula }) {
  const actual = d.resumen.cedula ?? d.profesional?.cedula ?? null
  const portal = d.resumen.portal
  const [abierto, setAbierto] = useState(false); const [valor, setValor] = useState(''); const [msg, setMsg] = useState<string | null>(null); const [ocupado, setOcupado] = useState(false)
  const puede = d.rol === 'direccion' || d.rol === 'vendedor'
  // Por qué no se puede editar aquí (si aplica), en palabras simples.
  const bloqueo = portal.tiene && portal.verificado ? 'Este cliente ya está verificado: su cédula ya no se cambia.'
    : puede && portal.tiene && !portal.profile_id ? 'Este cliente tiene cuenta del portal: captura su cédula desde su conversación o pídeselo a Dirección.'
    : null
  const guardar = async () => {
    if (ocupado) return
    const ced = cedulaCanonica(valor)
    if (!ced) { setMsg(MENSAJE_CEDULA); return }
    setOcupado(true); setMsg(null)
    let error: string | null = null
    if (portal.tiene) {
      const r = await capturarCedula(portal.profile_id as string, ced)
      if (!r.ok) error = r.mensaje
    } else {
      const r = await cliente.guardarCedula(d.customer_id, ced)
      if (!r.ok) error = r.error
    }
    setOcupado(false)
    if (error) { setMsg(error); return }
    setAbierto(false); setValor(''); await recargar()
  }
  return (
    <div style={{ marginBottom: 10 }} data-testid="cedula-editor">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-3)', minWidth: 116 }}>Cédula</span>
        <span style={{ fontSize: 13.5 }} data-testid="cedula-actual">{actual || <span style={{ color: 'var(--ink-3)' }}>Sin cédula</span>}</span>
        {puede && !bloqueo && !abierto && <button type="button" className="btn ghost sm" onClick={() => { setValor(actual ?? ''); setMsg(null); setAbierto(true) }} data-testid="cedula-editar">{actual ? 'Cambiar cédula' : 'Agregar cédula'}</button>}
      </div>
      {bloqueo && <div style={{ fontSize: 12, color: 'var(--ink-3)' }} data-testid="cedula-nota">{bloqueo}</div>}
      {abierto && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }} data-testid="cedula-form">
          <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="numeric" maxLength={12} placeholder="5 a 8 dígitos" aria-label="Cédula profesional" style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--line)', minHeight: 36 }} />
          <button type="button" className="btn sm" disabled={ocupado || !valor.trim()} onClick={() => void guardar()} data-testid="cedula-guardar">{ocupado ? 'Guardando…' : 'Guardar'}</button>
          <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => { setAbierto(false); setValor(''); setMsg(null) }}>Cancelar</button>
        </div>
      )}
      {msg && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 4 }}>{msg}</div>}
    </div>
  )
}

// Historial: pedidos, pagos, facturas y cambios del cliente en UNA línea de tiempo, de lo más nuevo a lo más viejo.
function Historial({ d }: { d: Cliente360 }) {
  type Item = { at: string; icono: React.ReactNode; titulo: React.ReactNode; detalle?: string | null; tono?: string }
  const items: Item[] = [
    ...d.pedidos.map((p) => ({ at: p.fecha, icono: <ShoppingBag size={14} />, titulo: <>Pedido <span className="mono">{p.folio ?? ''}</span> · {money(p.total ?? 0)}</>, detalle: [statusView(p.estado as OrderStatus | null).label, Number(p.saldo ?? 0) > 0 ? `falta cobrar ${money(Number(p.saldo))}` : null].filter((x) => x && x !== '—').join(' · '), tono: 'pedido' })),
    ...(d.pagos ?? []).filter((p) => p.fecha).map((p) => ({ at: p.fecha as string, icono: <Receipt size={14} />, titulo: <>{p.direccion === 'out' ? 'Reembolso' : 'Pago'} de {money(p.monto)}{p.pedido ? <> · <span className="mono">{p.pedido}</span></> : null}</>, detalle: p.metodo ? METODO_PAGO[p.metodo] ?? p.metodo : null, tono: p.direccion === 'out' ? 'reembolso' : 'pago' })),
    ...d.facturas.map((f) => ({ at: f.fecha, icono: <FileText size={14} />, titulo: <>Factura {[f.serie, f.folio].filter(Boolean).join('-') || ''} · {f.total != null ? money(f.total) : ''}</>, detalle: [f.estado === 'timbrado' ? 'timbrada' : f.estado, f.pedido ? `pedido ${f.pedido}` : null].filter(Boolean).join(' · '), tono: 'factura' })),
    ...(d.actividad ?? []).filter((e) => e.tipo !== 'pedido_creado').map((e) => ({ at: e.at, icono: <Clock size={14} />, titulo: ETIQUETA_EVENTO[e.tipo] ?? e.tipo.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), detalle: e.actor ?? null, tono: 'evento' })),
  ].filter((x) => x.at).sort((a, b) => (a.at < b.at ? 1 : -1))
  if (!items.length) return <Empty>Todavía no hay movimientos con este cliente.</Empty>
  return (
    <ol className="c360-tl" data-testid="c360-historial-lista">
      {items.map((x, i) => (
        <li key={i} className={'c360-tl-item c360-tl--' + x.tono}>
          <span className="c360-tl-ic" aria-hidden>{x.icono}</span>
          <div className="c360-tl-tx"><div className="c360-tl-t">{x.titulo}</div>{x.detalle && <div className="c360-tl-d">{x.detalle}</div>}</div>
          <time className="c360-tl-f">{fmtDateHora(x.at)}</time>
        </li>
      ))}
    </ol>
  )
}
const ESTADO_FACTURA: Record<string, string> = { timbrado: 'Timbrada', cancelado: 'Cancelada', pendiente: 'Por timbrar', fallido: 'No se emitió', en_proceso: 'En proceso' }
const METODO_PAGO: Record<string, string> = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia', deposito: 'Depósito', cybersource: 'Tarjeta en línea', stripe: 'Tarjeta en línea' }

function Resumen({ d, irA }: { d: Cliente360; irA: (t: Pestana) => void }) {
  const tel = telefonoPrincipal(d); const dom = domicilioPredeterminado(d); const fis = perfilFiscalPredeterminado(d); const conv = d.comercial?.conversacion
  return (
    <>
      <div className="grid sigs" style={{ gap: 10 }}>
        <div className="card sig"><div className="chip"><ShoppingBag size={16} /></div><div className="v">{d.resumen_pedidos.n}</div><div className="k">Pedidos</div></div>
        <div className="card sig"><div className="chip"><Receipt size={16} /></div><div className="v">{money(d.resumen_pedidos.total)}</div><div className="k">Total pedido</div></div>
        <div className="card sig"><div className="chip"><Clock size={16} /></div><div className="v" style={{ fontSize: 15 }}>{d.resumen_pedidos.ultimo ? fmtDate(d.resumen_pedidos.ultimo) : '—'}</div><div className="k">Último pedido</div></div>
      </div>
      <div style={grid2}>
        <Field label="Correo" value={d.contacto.email} />
        {d.resumen.cedula && <Field label="Cédula profesional" value={d.resumen.cedula} />}
        <Field label="Teléfono" value={tel?.numero ?? null} note={tel ? undefined : null} />
        <Field label="Entrega" value={dom ? `${dom.name} · ${lineaDomicilio(dom)}` : null} />
        <Field label="Facturación" value={fis ? `${fis.alias} · ${fis.rfc}` : (d.facturacion.length ? `${d.facturacion.length} perfil(es)` : null)} />
        <Field label="Vendedor" value={d.resumen.vendedor?.nombre ?? null} note={d.resumen.vendedor && !d.resumen.vendedor.elegible ? 'ya no puede atender' : null} />
        <Field label="Origen" value={d.resumen.origen} />
        {d.resumen.vendedor_historico && <Field label="Vendedor (importación)" value={d.resumen.vendedor_historico} note="referencia histórica, no es el vendedor actual" />}
        {conv && <Field label="Conversación" value={`${ETIQUETA_MODO[conv.modo as ModoConversacion] ?? conv.modo}${conv.asesor ? ` · ${conv.asesor}` : ''}`} />}
        {d.comercial?.carrito && <Field label="Carrito" value={`${d.comercial.carrito.n_items} producto(s)`} />}
      </div>
      {/* HERRAMIENTAS DEL VENDEDOR · doctor o clínica y su especialidad (solo lo ve quien la puede editar) */}
      <PerfilComercialEditor customerId={d.customer_id} />
      {d.profesional && (
        <Section icon={<IdCard size={15} />} title="Profesional y verificación" aside={<ShieldCheck size={14} />}>
          <div style={grid2}>
            <Field label="Cédula" value={d.profesional.cedula} />
            <Field label="Especialidad" value={d.profesional.especialidad} />
            <Field label="Organización" value={d.profesional.organizacion} />
            <Field label="Verificación" value={estadoVerificacion(d).label} />
            <Field label="Último acceso" value={d.profesional.ultimo_acceso ? new Date(d.profesional.ultimo_acceso).toLocaleString('es-MX') : null} />
          </div>
        </Section>
      )}
      {d.actividad && d.actividad.length > 0 && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Reciente: {d.actividad.slice(0, 3).map((e) => `${ETIQUETA_EVENTO[e.tipo] ?? e.tipo} (${fmtDate(e.at)})`).join(' · ')} <button type="button" className="btn ghost sm" onClick={() => irA('actividad')}>Ver actividad</button></div>
      )}
    </>
  )
}

function Contacto({ d, cliente, recargar }: { d: Cliente360; cliente: ClienteC360; recargar: () => Promise<void> }) {
  const [editando, setEditando] = React.useState(false)
  const props = { customerId: d.customer_id, permitidos: d.permisos.contacto, valores: { full_name: d.resumen.nombre, email: d.contacto.email, city: d.contacto.ciudad, country: d.contacto.pais }, cliente, onCambio: recargar }
  return (
    <>
      <Section icon={<Mail size={15} />} title="Datos de contacto" aside={<ContactoEditor {...props} soloBoton abierto={editando} onAbrir={() => setEditando(true)} />}>
        {editando ? <ContactoEditor {...props} abierto onCerrar={() => setEditando(false)} /> : <div style={grid2}>
          <Field label="Correo" value={d.contacto.email} />
          {d.contacto.email_portal && d.contacto.email_portal !== d.contacto.email && <Field label="Correo del portal" value={d.contacto.email_portal} note="acceso; se cambia en la cuenta" />}
          <Field label="Ciudad" value={d.contacto.ciudad} />
          <Field label="País" value={d.contacto.pais} />
          {d.contacto.alta?.telefono && !d.contacto.telefonos.some((t) => t.numero.replace(/\D/g, '').endsWith((d.contacto.alta?.telefono ?? '').replace(/\D/g, '').slice(-10))) && <Field label="Tel. del registro" value={d.contacto.alta.telefono} note="no registrado como teléfono" />}
        </div>}
      </Section>
      <Section icon={<Phone size={15} />} title="Teléfonos">
        <TelefonosEditor customerId={d.customer_id} telefonos={d.contacto.telefonos} editable={d.permisos.telefonos} cliente={cliente} onCambio={recargar} />
      </Section>
      {d.contacto.notas && (
        <Section icon={<FileText size={15} />} title="Notas internas">
          <NotasPanel customerId={d.customer_id} notas={d.contacto.notas} legada={d.contacto.nota_legada} editable={d.permisos.notas} cliente={cliente} onCambio={recargar} />
        </Section>
      )}
    </>
  )
}

function Comercial({ d, atencion, cliente, recargar }: { d: Cliente360; atencion: ClienteAtencion; cliente: ClienteC360; recargar: () => Promise<void> }) {
  const c = d.comercial!
  const [vendedores, setVendedores] = useState<Vendedor[] | null>(null)
  const [sel, setSel] = useState(''); const [motivo, setMotivo] = useState(''); const [msg, setMsg] = useState<string | null>(null); const [ocupado, setOcupado] = useState(false)
  useEffect(() => { if (d.permisos.cartera) void atencion.vendedores().then((r) => r.ok && setVendedores(r.data)) }, [d.permisos.cartera, atencion])
  // CARTERA-CLIENTES · Dirección asigna vendedor a CUALQUIER cliente, tenga o no cuenta (el servidor decide dónde vive).
  const guardar = async (vendedor: string | null) => {
    if (ocupado) return
    setOcupado(true); setMsg(null)
    const a = await cliente.asignarVendedor(d.customer_id, vendedor, motivo.trim() || null)
    setOcupado(false)
    if (!a.ok) { setMsg(a.error); return }
    setSel(''); setMotivo(''); await recargar()
  }
  const actual = d.resumen.vendedor
  const elegibles = (vendedores ?? []).filter((v) => v.elegible_nuevos)
  // Se listan TODOS los vendedores activos; los que aún no pueden recibir clientes aparecen deshabilitados con el porqué.
  const faltan = (v: Vendedor): string => [!v.conversaciones && '"Atender conversaciones"', !v.nuevos_clientes && '"Recibir clientes nuevos"'].filter(Boolean).join(' y ')
  const todos = (vendedores ?? []).filter((v) => v.activo && v.id !== actual?.id)
  return (
    <>
      <Section icon={<Building2 size={15} />} title="Vendedor">
        <Field label="Actual" value={actual?.nombre ?? 'Sin vendedor asignado'} note={actual?.desde ? `desde ${fmtDate(actual.desde)}${actual.elegible ? '' : ' · ya no puede atender'}` : null} />
        {d.permisos.cartera && vendedores && (elegibles.length === 0
          ? <div className="sysnote" style={{ marginTop: 6 }} data-testid="sin-vendedores">Ningún vendedor puede recibir clientes todavía. En <b>Equipo</b>, edita al vendedor y actívale "Atender conversaciones" y "Recibir clientes nuevos".</div>
          : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }} data-testid="cartera-asignar">
            <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--line)', minHeight: 36 }} aria-label="Vendedor">
              <option value="">{actual ? 'Cambiar a…' : 'Asignar a…'}</option>
              {todos.map((v) => <option key={v.id} value={v.id} disabled={!v.elegible_nuevos}>{v.elegible_nuevos ? v.nombre : `${v.nombre} · en Equipo actívale ${faltan(v)}`}</option>)}
            </select>
            {actual && <input placeholder="Motivo del cambio" aria-label="Motivo del cambio de vendedor" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--line)', minHeight: 36 }} />}
            <button type="button" className="btn sm" disabled={!sel || ocupado || (!!actual && !motivo.trim())} onClick={() => void guardar(sel)} data-testid="btn-asignar-vendedor">{actual ? 'Cambiar vendedor' : 'Asignar vendedor'}</button>
            {actual && <button type="button" className="btn ghost sm" disabled={ocupado || !motivo.trim()} title={motivo.trim() ? undefined : 'Escribe el motivo para quitarlo'} onClick={() => void guardar(null)} data-testid="btn-quitar-vendedor">Quitar vendedor</button>}
          </div>
        ))}
        {d.permisos.cartera && vendedores && elegibles.length > 0 && todos.some((v) => !v.elegible_nuevos) && (
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }} data-testid="vendedores-sin-permiso">Los vendedores en gris aún no pueden recibir clientes: en <b>Equipo</b>, edítalos y activa los permisos que se indican.</div>
        )}
        {msg && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5 }}>{msg}</div>}
        {c.historial && c.historial.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', color: 'var(--ink-3)' }}>Historial de asignación</div>
            {c.historial.map((h, i) => <div key={i} style={{ fontSize: 12.5, padding: '3px 0' }}>{fmtDate(h.at)} · {h.anterior ?? '—'} → {h.nuevo ?? 'sin vendedor'}{h.motivo ? ` · ${h.motivo}` : ''}</div>)}
          </div>
        )}
      </Section>
      <Section icon={<UserCheck size={15} />} title="Atribución (marketing)">
        <div style={grid2}>
          <Field label="Origen" value={c.atribucion.origen} />
          <Field label="Referido por" value={c.atribucion.referido?.vendedor ?? null} note="atribución; no es el vendedor actual" />
          <Field label="Prospecto" value={c.atribucion.prospecto ? [c.atribucion.prospecto.fuente, c.atribucion.prospecto.estado].filter(Boolean).join(' · ') : null} />
        </div>
      </Section>
    </>
  )
}

// CALIDAD VISUAL · en celular cada fila es un renglón de lista (tbl-cards): la 1ª columna es el título y `valor` (el monto)
// va a la derecha; `estado` va junto al título. En escritorio sigue siendo tabla.
function Tabla({ cols, filas, vacio, valor, estado }: { cols: string[]; filas: React.ReactNode[][]; vacio: string; valor?: number; estado?: number }) {
  if (filas.length === 0) return <Empty>{vacio}</Empty>
  return (
    <div className="c360-tabla">
      <table className="tbl-cards">
        <thead><tr>{cols.map((c, j) => <th key={c || j} className={j === valor ? 'num' : undefined}>{c}</th>)}</tr></thead>
        <tbody>{filas.map((f, i) => <tr key={i}>{f.map((v, j) => <td key={j} data-label={j > 0 && cols[j] ? cols[j] : undefined} data-rol={j === valor ? 'valor' : j === estado ? 'estado' : undefined} className={j === valor ? 'num' : undefined}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}
function EstadoPedido({ estado }: { estado: string | null }) {
  const v = statusView(estado as OrderStatus | null)
  return v.label === '—' ? <>{estado ?? '—'}</> : <span className={'pill ' + v.pill}>{v.label}</span>
}
// CANCELACIÓN · en los pedidos que aún no salen: Dirección cancela directo; Ventas la solicita.
const CANCELABLE = new Set(['draft', 'pending_payment', 'paid', 'picking', 'packed'])
function Pedidos({ d }: { d: Cliente360 }) {
  const { role } = useRole()
  const solicitudes = useSolicitudesCancelacion()
  const [cancelando, setCancelando] = useState<{ id: string; folio: string } | null>(null)
  const puede = role === 'admin' || role === 'pos'
  const accion = (p: Cliente360['pedidos'][number]): React.ReactNode => {
    if (!puede || !CANCELABLE.has(p.estado ?? '')) return null
    const sol = solicitudDe(solicitudes, p.id)
    if (sol) return role === 'admin' ? <AvisoCancelacion key="c" solicitud={sol} esDireccion /> : <span key="c" className="pill p-dang">Cancelación solicitada</span>
    return role === 'admin'
      ? <button key="c" type="button" className="btn ghost sm" style={{ color: 'var(--danger)' }} onClick={() => setCancelando({ id: p.id, folio: p.folio ?? p.id })}>Cancelar</button>
      : <SolicitarCancelacion key="c" orderId={p.id} folio={p.folio ?? p.id} />
  }
  return (
    <Section icon={<ShoppingBag size={15} />} title="Pedidos">
      <Tabla cols={puede ? ['Folio', 'Fecha', 'Estado', 'Total', 'Pago', 'Saldo', ''] : ['Folio', 'Fecha', 'Estado', 'Total', 'Pago', 'Saldo']} valor={3} estado={2} vacio="Sin pedidos." filas={d.pedidos.map((p) => [<span key="f" className="mono">{p.folio ?? '—'}</span>, fmtDate(p.fecha), <EstadoPedido key="e" estado={p.estado} />, money(p.total ?? 0), ESTADO_PAGO[p.estado_pago ?? ''] ?? p.estado_pago ?? '—', p.saldo != null ? money(p.saldo) : '—', ...(puede ? [accion(p)] : [])])} />
      {cancelando && <CancelOrderModal orderId={cancelando.id} folio={cancelando.folio} requireReason actor="Administración" onClose={() => setCancelando(null)} />}
    </Section>
  )
}
const Pagos = ({ d }: { d: Cliente360 }) => (
  <>
    <Section icon={<Receipt size={15} />} title="Pagos">
      <Tabla cols={['Pedido', 'Fecha', 'Tipo', 'Forma de pago', 'Monto']} valor={4} vacio="Sin pagos registrados." filas={(d.pagos ?? []).map((p) => [p.pedido ?? '—', p.fecha ? fmtDate(p.fecha) : '—', p.direccion === 'in' ? 'Pago' : p.direccion === 'out' ? 'Reembolso' : p.direccion, p.metodo ? METODO_PAGO[p.metodo] ?? p.metodo : '—', money(p.monto)])} />
    </Section>
    {(d.pagos_reportados ?? []).length > 0 && (
      <Section icon={<Clock size={15} />} title="Pagos reportados por el cliente">
        <Tabla cols={['Pedido', 'Fecha', 'Método', 'Monto', 'Estado']} valor={3} estado={4} vacio="" filas={(d.pagos_reportados ?? []).map((p) => [p.pedido ?? '—', p.fecha ? fmtDate(p.fecha) : '—', p.metodo ?? '—', money(p.monto), p.estado])} />
      </Section>
    )}
  </>
)
// VER LA FACTURA (7 dic 2026, Claudia: «se ven las facturas pero direccionar para poder verlas»): cada factura
// timbrada o cancelada abre su PDF; también el XML. Las que no se timbraron no tienen documento.
// LA MISMA VENTANA DE FACTURACIÓN (28 dic 2026, David: «quiero que funcione igual de bien que en facturación»). No se
// copia nada: se monta `VentanaFactura`, que es la ventana de Facturación (ver, descargar PDF y XML, mandar por correo,
// cancelar, corregir), con las mismas reglas del servidor. Se monta solo al tocar el botón, para no cargar los pedidos
// en cada ficha que se abre. Si ese pedido no está a la mano (otro rol, pedido viejo), queda el visor del PDF.
function FacturaCompleta({ orderId, onFalta, onClose }: { orderId: string; onFalta: () => void; onClose: () => void }) {
  const { data: pedidos, loading } = useAllOrders()
  const order = pedidos.find((o) => o.id === orderId)
  useEffect(() => { if (!loading && !order) onFalta() }, [loading, order, onFalta])
  if (!order) return null
  return <Suspense fallback={null}><VentanaFactura order={order} onClose={onClose} /></Suspense>
}

function AbrirFactura({ f, folio }: { f: Factura360; folio?: string | null }) {
  const [bajando, setBajando] = useState<'pdf' | 'xml' | null>(null)
  // VER LA FACTURA AQUÍ MISMO (28 dic 2026, David: «en clientes no me permite descargar la factura y dentro de
  // facturación sí»). En Facturación la factura se ABRE en un visor y desde ahí se descarga; aquí solo se disparaba
  // una descarga de archivo, que en el celular muchas veces no hace nada visible y parece que el botón no sirve.
  // Ahora es el mismo visor: se ve, se abre en otra pestaña y se descarga, y si el servidor la rechaza se dice por qué.
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [ventana, setVentana] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl) }, [pdfUrl])
  if (!f.order_id || !f.uuid || (f.estado !== 'timbrado' && f.estado !== 'cancelado')) return <span className="c360-sin-doc">—</span>
  const bajar = async (fmt: 'pdf' | 'xml') => { setBajando(fmt); try { const ok = await downloadCfdi(f.order_id!, fmt, f.doc_id ?? undefined); if (!ok) setError('No se pudo bajar el archivo. Ábrela con «Ver PDF» y descárgala desde ahí.') } finally { setBajando(null) } }
  const ver = async () => {
    setBajando('pdf'); setError(null)
    try {
      const b = await obtenerCfdiPdf(f.order_id!, f.doc_id ?? undefined)
      if (b) setPdfUrl(URL.createObjectURL(b)); else setError('No se pudo abrir la factura. Vuelve a intentar en un momento.')
    } finally { setBajando(null) }
  }
  const nombre = [f.serie, f.folio].filter(Boolean).join('-') || folio || 'factura'
  return (
    <span className="c360-factura-docs">
      <button type="button" className="btn ghost sm" onClick={() => { setError(null); setVentana(true) }} data-testid="c360-factura-abrir">Ver factura</button>
      {ventana && <FacturaCompleta orderId={f.order_id} onClose={() => setVentana(false)}
        onFalta={() => { setVentana(false); void ver() }} />}
      <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void ver()} data-testid="c360-factura-pdf">{bajando === 'pdf' ? 'Abriendo…' : 'Ver PDF'}</button>
      <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void bajar('xml')}>{bajando === 'xml' ? '…' : 'XML'}</button>
      {error && <span className="c360-sin-doc" role="alert" data-testid="c360-factura-error">{error}</span>}
      {pdfUrl && (
        <div className="overlay fact-visor-fondo" onClick={(e) => { e.stopPropagation(); setPdfUrl(null) }} data-testid="c360-visor">
          <div className="modal fact-visor" onClick={(e) => e.stopPropagation()}>
            <div className="mhead">
              <div><h3>Factura {nombre}</h3><div className="ms">{f.pedido ? `Pedido ${f.pedido}` : ''}</div></div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <a className="btn ghost sm" href={pdfUrl} target="_blank" rel="noreferrer">Abrir en otra pestaña</a>
                <button className="btn ghost sm" type="button" disabled={!!bajando} onClick={() => void bajar('pdf')} data-testid="c360-visor-bajar">Descargar</button>
                <button className="mclose" type="button" onClick={() => setPdfUrl(null)} aria-label="Cerrar"><X size={16} /></button>
              </div>
            </div>
            <iframe className="fact-visor-pdf" src={pdfUrl} title={`Factura ${nombre}`} />
          </div>
        </div>
      )}
    </span>
  )
}
const Facturas = ({ d }: { d: Cliente360 }) => (
  <Section icon={<FileText size={15} />} title="Facturas">
    <Tabla cols={['Factura', 'Pedido', 'Estado', 'Total', 'Fecha', '']} valor={3} estado={2} vacio="Sin facturas." filas={d.facturas.map((f) => [<span key="f" className="mono">{[f.serie, f.folio].filter(Boolean).join('-') || '—'}</span>, f.pedido ?? '—', <span key="e" className={'pill ' + (f.estado === 'timbrado' ? 'p-ok' : f.estado === 'cancelado' ? 'p-dang' : 'p-neu')}>{ESTADO_FACTURA[f.estado] ?? f.estado}</span>, f.total != null ? money(f.total) : '—', fmtDate(f.fecha), <AbrirFactura key="a" f={f} />])} />
  </Section>
)
function Conversacion({ d, onAsesorias, lector }: { d: Cliente360; onAsesorias?: () => void; lector: LectorSesiones }) {
  const c = d.comercial?.conversacion
  // Chat V2-C3 · historial de sesiones de SOLO LECTURA (la autoridad —cartera/Dirección— la decide el servidor).
  const [verHist, setVerHist] = useState(false)
  const [cache] = useState(() => new Map<string, CacheSesion>())
  return (
    <Section icon={<MessageCircle size={15} />} title="Conversación">
      {!c ? <Empty>Este cliente aún no ha conversado con Renovacell.</Empty> : (
        <div style={grid2}>
          <Field label="Estado" value={`${ETIQUETA_MODO[c.modo as ModoConversacion] ?? c.modo}${c.estado === 'cerrada' ? ' · cerrada' : ''}`} />
          <Field label="Asesor" value={c.asesor} />
          <Field label="Último mensaje" value={c.ultimo_mensaje_at ? new Date(c.ultimo_mensaje_at).toLocaleString('es-MX') : null} />
          <Field label="Origen" value={c.origen === 'carrito' ? 'Activó un carrito' : c.origen === 'manual' ? 'Pidió asesor' : null} />
        </div>
      )}
      {c && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {!verHist && <button type="button" className="btn sm" style={{ minHeight: 44 }} onClick={() => setVerHist(true)} data-testid="c360-historial">Ver historial</button>}
          {onAsesorias && <button type="button" className="btn ghost sm" style={{ minHeight: 44 }} onClick={onAsesorias} data-testid="c360-asesorias">Abrir en Asesorías</button>}
        </div>
      )}
      {c && verHist && (
        <div className="rc-chat rc-hist-c360" data-testid="c360-historial-panel">
          <HistorialConversacion conversationId={c.id} lector={lector} visor="personal" nombreCliente={d.resumen.nombre} cache={cache}
            onActual={() => setVerHist(false)} etiquetaVolver="Cerrar historial" etiquetaFin="Cerrar historial" />
        </div>
      )}
    </Section>
  )
}
const Actividad = ({ d }: { d: Cliente360 }) => (
  <Section icon={<Clock size={15} />} title="Actividad">
    {(d.actividad ?? []).length === 0 ? <Empty>Sin actividad registrada.</Empty> : (d.actividad ?? []).map((e, i) => (
      <div key={i} style={{ fontSize: 12.5, padding: '5px 0', borderBottom: '1px solid var(--line)', display: 'flex', gap: 10 }}>
        <span style={{ color: 'var(--ink-3)', minWidth: 130 }}>{new Date(e.at).toLocaleString('es-MX')}</span>
        <span style={{ flex: 1 }}>{ETIQUETA_EVENTO[e.tipo] ?? e.tipo}{e.actor ? ` · ${e.actor}` : ''}</span>
      </div>
    ))}
  </Section>
)

// CARTERA-CLIENTES · Dirección da de baja o reactiva al cliente. La baja exige motivo y no borra nada.
function EstadoCliente({ customerId, activo, cliente, onCambio }: { customerId: string; activo: boolean; cliente: ClienteC360; onCambio: () => Promise<void> }) {
  const [abierto, setAbierto] = useState(false); const [motivo, setMotivo] = useState(''); const [msg, setMsg] = useState<string | null>(null); const [ocupado, setOcupado] = useState(false)
  const guardar = async (nuevo: boolean) => {
    if (ocupado) return
    setOcupado(true); setMsg(null)
    const r = await cliente.guardarEstado(customerId, nuevo, motivo.trim() || null)
    setOcupado(false)
    if (!r.ok) { setMsg(r.error); return }
    setAbierto(false); setMotivo(''); await onCambio()
  }
  if (activo && !abierto) return <button type="button" className="btn ghost sm" style={{ color: 'var(--danger)' }} onClick={() => setAbierto(true)} data-testid="btn-dar-baja">Dar de baja</button>
  if (!activo) return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <button type="button" className="btn sm" disabled={ocupado} onClick={() => void guardar(true)} data-testid="btn-reactivar">Reactivar cliente</button>
      {msg && <span role="alert" style={{ color: 'var(--danger)', fontSize: 12 }}>{msg}</span>}
    </span>
  )
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} data-testid="form-baja">
      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} placeholder="Motivo de la baja" aria-label="Motivo de la baja" style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--line)', minHeight: 34 }} />
      <button type="button" className="btn sm" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} disabled={ocupado || !motivo.trim()} onClick={() => void guardar(false)} data-testid="btn-confirmar-baja">Dar de baja</button>
      <button type="button" className="btn ghost sm" onClick={() => { setAbierto(false); setMotivo(''); setMsg(null) }}>Cancelar</button>
      {msg && <span role="alert" style={{ color: 'var(--danger)', fontSize: 12 }}>{msg}</span>}
    </span>
  )
}
