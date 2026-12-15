// SEC-C4-B4 · "Clientes" para VENTAS: sin precargar el directorio.
//   · Todos      = buscador seguro (servicio B2 → buscar_clientes_pos): búsqueda EXPLÍCITA (Enter o botón), hasta 6
//                  resultados, solo nombre y ••••últimos 4. Descubrir una cuenta NO da acceso a su expediente.
//   · Mi cartera = asignaciones VIGENTES que devuelve el servidor (cc_mi_cartera). El filtro es local y solo sobre
//                  esas cuentas. Nunca por teléfono, correo ni vendedor histórico de Odoo.
//   · La cartera histórica (Odoo) no se muestra a Ventas (ocultar la pestaña NO es un control de seguridad: el
//     control real es del servidor).
// Abrir una cuenta pasa SIEMPRE por la ficha 360 (RPC autorizada): si el servidor la niega, se ve el aviso y nada más.
import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import { Vacio, Cargando } from './EmptyState'
import { initials, avatarColor } from '../lib/format'
import { useRole } from '../auth/RoleContext'
import { BuscadorClientes, mensajeBusqueda, plegar, validarBusqueda, type ClienteBusqueda, type EstadoBusqueda } from '../data/ops/buscarClientes'
import { cartera as carteraPorDefecto, type ClienteCartera } from '../data/ops/cartera'
import { FiltroSegmento, MarcaSegmento, contarSegmentos, filtrarSegmento, segmentoDe, type Segmento } from './SegmentoClientes'
import { InvitarCliente } from './InvitarCliente'
import { Hoja } from './Hoja'
import type { ClienteC360 } from '../data/ops/customer360'
import { Customer360Page } from './Customer360'
import { NuevoPedido } from '../screens/sales/NuevoPedido'

type Vista = 'all' | 'cartera'
type Busqueda =
  | { fase: 'inicial' }
  | { fase: 'buscando'; q: string }
  | { fase: 'resultados'; q: string; clientes: ClienteBusqueda[] }
  | { fase: 'aviso'; q: string; estado: Exclude<EstadoBusqueda, 'ok' | 'cancelada'> }
interface FilaCartera { clave: string; customer_id: string | null; nombre: string; portal: boolean; verificado: boolean }
type Cartera = { fase: 'cargando' } | { fase: 'lista'; filas: FilaCartera[] } | { fase: 'error'; mensaje: string }
interface Abierto { id: string; nombre: string }

const peligro = { background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }
const tenue = { fontSize: 12.5, color: 'var(--ink-3)' }

export function DirectorioVentas({ title, conCartera, clienteCartera = carteraPorDefecto, buscador: buscadorInyectado, cliente360, vistaInicial, accion }: {
  vistaInicial?: Vista
  /** 15 dic 2026: botón de la pantalla (p. ej. «Nuevo cliente») en la misma fila que «Mi cartera · Buscar en todos». */
  accion?: React.ReactNode
  title: string
  conCartera: boolean
  clienteCartera?: ClienteCartera
  buscador?: BuscadorClientes          // inyectable en pruebas; por defecto uno propio de la pantalla
  cliente360?: ClienteC360
}) {
  const { user, setScreen, logout } = useRole()
  const propio = useRef<BuscadorClientes | null>(null)
  if (!buscadorInyectado && !propio.current) propio.current = new BuscadorClientes()
  const buscador = buscadorInyectado ?? (propio.current as BuscadorClientes)

  const [vista, setVista] = useState<Vista>(vistaInicial ?? (conCartera ? 'cartera' : 'all'))   // UX MODERNO · el vendedor abre en SU cartera, ya listada
  const [texto, setTexto] = useState('')
  const [busqueda, setBusqueda] = useState<Busqueda>({ fase: 'inicial' })
  const [miCartera, setMiCartera] = useState<Cartera>({ fase: 'cargando' })
  const [filtro, setFiltro] = useState('')
  const [segmento, setSegmento] = useState<Segmento>('todos')   // SEG-CLI
  const [invitando, setInvitando] = useState<{ id: string; nombre: string; clave: string } | null>(null)   // INVITAR desde la cartera
  const [invitados, setInvitados] = useState<Set<string>>(() => new Set())
  const [abierto, setAbierto] = useState<Abierto | null>(null)
  const [pedido, setPedido] = useState<Abierto | null>(null)
  const vivo = useRef(true)
  const turno = useRef(0)

  // Al salir de la pantalla: nada en curso ni en memoria (la caché nunca toca el almacenamiento del navegador).
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; buscador.cancelar(); propio.current?.limpiar() } }, [buscador])

  const cargarCartera = useCallback(async () => {
    const mio = ++turno.current
    setMiCartera({ fase: 'cargando' })
    const r = await clienteCartera.miCartera()
    if (!vivo.current || mio !== turno.current) return
    if (!r.ok) { setMiCartera({ fase: 'error', mensaje: r.error }); return }
    // Del contrato se usa identificador, nombre y su segmento (SEG-CLI · portal / verificado).
    setMiCartera({ fase: 'lista', filas: r.data.map((a) => ({ clave: a.customer_id ?? `p:${a.profile_id}`, customer_id: a.customer_id ?? null, nombre: a.nombre, portal: a.portal ?? !!a.profile_id, verificado: !!a.verificado })) })
  }, [clienteCartera])
  // La cartera se pide solo al entrar a su pestaña (y al refrescar); "Todos" no consulta nada por sí sola.
  const carteraPedida = useRef(false)
  useEffect(() => { if (vista === 'cartera' && !carteraPedida.current) { carteraPedida.current = true; void cargarCartera() } }, [vista, cargarCartera])

  const buscar = async (q: string) => {
    if (!validarBusqueda(q).ok) { buscador.cancelar(); setBusqueda({ fase: 'aviso', q, estado: 'entrada_invalida' }); return }   // sin llamada
    setBusqueda({ fase: 'buscando', q })
    const r = await buscador.buscar(q)
    if (!vivo.current) return
    if (r.estado === 'cancelada') { setBusqueda((b) => (b.fase === 'buscando' && b.q === q ? { fase: 'inicial' } : b)); return }
    setBusqueda(r.estado === 'ok' ? { fase: 'resultados', q, clientes: r.clientes } : { fase: 'aviso', q, estado: r.estado })
  }
  const enviar = (e: FormEvent) => { e.preventDefault(); if (busqueda.fase !== 'buscando') void buscar(texto) }

  const filasCartera = useMemo(() => {
    if (miCartera.fase !== 'lista') return []
    const f = plegar(filtro.trim())
    const porNombre = f ? miCartera.filas.filter((c) => plegar(c.nombre).includes(f)) : miCartera.filas
    return filtrarSegmento(porNombre, segmento, (c) => c)
  }, [miCartera, filtro, segmento])
  const conteoSeg = useMemo(() => contarSegmentos(miCartera.fase === 'lista' ? miCartera.filas : [], (c) => c), [miCartera])

  if (abierto) {
    return (
      <>
        {/* Encabezado provisional: SOLO el nombre ya visible en la lista. El resto lo decide la RPC autorizada. */}
        <Customer360Page
          customerId={abierto.id}
          inicial={{ nombre: abierto.nombre }}
          onBack={() => setAbierto(null)}
          canOrder
          onOrder={() => setPedido(abierto)}
          onAsesorias={() => setScreen('asesorias')}
          {...(cliente360 ? { cliente: cliente360 } : {})}
        />
        {/* El pedido recibe identificador y nombre; el servidor sella el resto de la cuenta. */}
        {pedido && <NuevoPedido customer={{ id: pedido.id, name: pedido.nombre, phone: null }} placedBy={`${user?.name ?? 'Ventas'} (Ventas)`} onClose={() => setPedido(null)} />}
      </>
    )
  }

  return (
    <div className="grid" style={{ gap: 16 }} data-testid="directorio-ventas">
      <Hoja abierta={!!invitando} onCerrar={() => setInvitando(null)} titulo={invitando ? `Invitar a ${invitando.nombre}` : ''} testid="cartera-invitar-hoja">
        {invitando && <>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--ink-3)' }}>Ya es cliente verificado: con este enlace crea su contraseña y entra a su portal con sus precios, pedidos y envíos.</p>
          <InvitarCliente key={invitando.id} customerId={invitando.id} auto onGenerada={() => setInvitados((s) => new Set(s).add(invitando.clave))} />
        </>}
      </Hoja>
      <div className="eyebrow crumb">{title} · Directorio comercial</div>

      {(conCartera || accion) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {conCartera && <div className="seg">
            {([['cartera', 'Mi cartera'], ['all', 'Buscar en todos']] as const).map(([k, lbl]) => (
              <button key={k} type="button" className={vista === k ? 'active' : undefined} aria-pressed={vista === k} onClick={() => setVista(k)} data-testid={`vista-${k}`}
                title={k === 'cartera' ? 'Clientes asignados a ti por Dirección (asignación vigente)' : undefined}>{lbl}</button>
            ))}
          </div>}
          {accion && <span style={{ marginLeft: 'auto' }}>{accion}</span>}
        </div>
      )}

      {vista === 'all' && (
        <>
          <form onSubmit={enviar} style={{ display: 'flex', gap: 8 }} data-testid="dv-form">
            <label className="searchbox op-search">
              <Search aria-hidden />
              <input value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Buscar cliente" maxLength={80}
                placeholder="Nombre o últimos 4 del teléfono" />
            </label>
            <button className="btn" type="submit" disabled={busqueda.fase === 'buscando'} data-testid="dv-buscar">Buscar</button>
          </form>
          <div style={{ display: 'grid', gap: 10 }} aria-live="polite" data-testid="dv-resultados">
            {busqueda.fase === 'inicial' && (
              <Vacio icono="search" data-testid="dv-inicial" titulo="Busca una cuenta por nombre o por los últimos 4 dígitos de su teléfono."
                pista="Escribe y presiona Buscar o Enter. Verás hasta 6 coincidencias con nombre y teléfono enmascarado. Tus clientes asignados están en Mi cartera." />
            )}
            {busqueda.fase === 'buscando' && <Cargando etiqueta={`Buscando «${busqueda.q.trim()}»…`} />}
            {busqueda.fase === 'resultados' && busqueda.clientes.length === 0 && (
              <Vacio icono="search" data-testid="dv-vacio" titulo={<>Ninguna cuenta coincide con “{busqueda.q.trim()}”.</>} />
            )}
            {busqueda.fase === 'resultados' && busqueda.clientes.length > 0 && (
              <>
                <div style={tenue}>Resultados de «{busqueda.q.trim()}». Si no aparece, escribe más del nombre.</div>
                {/* Resultados y cartera: una tarjeta-lista con divisores, no una tarjeta alta por cliente. */}
                <div className="card op-lista">
                {busqueda.clientes.map((c) => (
                  <button key={c.customer_id} type="button" className="op-fila" onClick={() => setAbierto({ id: c.customer_id, nombre: c.nombre })} data-testid="dv-resultado">
                    <div className="avatar" style={{ background: avatarColor(c.nombre || '?') }}>{initials(c.nombre || '?')}</div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600 }}>{c.nombre}</div>
                      <div style={tenue}>{c.telefono_mascara ? `Tel. ${c.telefono_mascara}` : 'Sin teléfono registrado'}</div>
                    </div>
                  </button>
                ))}
                </div>
              </>
            )}
            {busqueda.fase === 'aviso' && (
              <div className="sysnote" role="alert" data-testid={`dv-aviso-${busqueda.estado}`} style={{ ...(busqueda.estado === 'entrada_invalida' ? {} : peligro), display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 180 }}>{mensajeBusqueda(busqueda.estado)}</span>
                {(busqueda.estado === 'error_red' || busqueda.estado === 'error_servidor') && (
                  <button className="btn ghost sm" type="button" onClick={() => void buscar(busqueda.q)} data-testid="dv-reintentar">Reintentar</button>
                )}
                {busqueda.estado === 'no_autenticado' && <button className="btn ghost sm" type="button" onClick={logout} data-testid="dv-relogin">Iniciar sesión</button>}
              </div>
            )}
          </div>
        </>
      )}

      {vista === 'cartera' && (
        <>
          <div style={{ display: 'flex', gap: 8 }}>
            <label className="searchbox op-search">
              <Search aria-hidden />
              <input value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar mi cartera" placeholder="Buscar en mi cartera…" />
            </label>
            <button className="btn ghost" type="button" onClick={() => void cargarCartera()} disabled={miCartera.fase === 'cargando'} data-testid="cartera-refrescar">Actualizar</button>
          </div>
          {miCartera.fase === 'lista' && miCartera.filas.length > 0 && <FiltroSegmento valor={segmento} onChange={setSegmento} conteo={conteoSeg} />}
          {miCartera.fase === 'cargando' ? (
            <Cargando etiqueta="Cargando tu cartera…" />
          ) : miCartera.fase === 'error' ? (
            <div className="sysnote" style={peligro} role="alert" data-testid="cartera-error"><span>{miCartera.mensaje}</span></div>
          ) : miCartera.filas.length === 0 ? (
            <Vacio icono="usercheck" data-testid="cartera-vacia" titulo="No tienes clientes asignados." pista="Dirección asigna la cartera. Mientras tanto puedes ubicar una cuenta en Todos." />
          ) : filasCartera.length === 0 ? (
            <Vacio icono="search" titulo={filtro ? <>Ninguno coincide con “{filtro}”.</> : 'Ningún cliente de tu cartera está en este grupo.'} accion={<button type="button" className="btn ghost sm" onClick={() => { setFiltro(''); setSegmento('todos') }}>Ver todos</button>} />
          ) : (
            <div className="card op-lista">
            {filasCartera.map((c) => (
              <div key={c.clave} className="op-fila-env">
              <button type="button" className="op-fila" style={c.customer_id ? undefined : { cursor: 'default', opacity: 0.7 }} disabled={!c.customer_id}
                onClick={() => { if (c.customer_id) setAbierto({ id: c.customer_id, nombre: c.nombre }) }} data-testid="cartera-fila">
                <div className="avatar" style={{ background: avatarColor(c.nombre || '?') }}>{initials(c.nombre || '?')}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{c.nombre}</div>
                  {!c.customer_id && <div style={tenue}>Aún sin cuenta comercial: no tiene ficha que abrir.</div>}
                </div>
                {invitados.has(c.clave) ? <span className="pill p-ok" style={{ whiteSpace: 'nowrap' }} data-testid="marca-invitado">Invitado</span> : <MarcaSegmento datos={c} />}
              </button>
              {/* INVITAR (23 nov 2026, dueño: «eso lo harán los vendedores»): el cliente verificado sin portal se invita desde la lista */}
              {c.customer_id && segmentoDe(c) === 'por_invitar' && !invitados.has(c.clave) && (
                <button type="button" className="btn sm" onClick={() => setInvitando({ id: c.customer_id!, nombre: c.nombre, clave: c.clave })} data-testid="cartera-invitar">Invitar</button>
              )}
              </div>
            ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
