// ASISTENTE DEL EQUIPO (6 nov 2026) · botón flotante «Pregúntale al sistema» para el personal (no doctores). Abre un panel donde
// cualquiera pregunta cómo se usa el sistema o qué pasó con un cliente, una conversación o un pedido. SOLO CONSULTA: la Edge
// `asistente-equipo` responde con los permisos de quien pregunta.
// 10 dic 2026 (David): burbuja abajo a la derecha (ya no en el encabezado), scroll arreglado e HISTORIAL: cada plática se
// guarda en la base (ia_eq_consultas.conversacion) y cada quien ve y retoma solo las suyas.
import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { EnBarra, LUGAR_ASISTENTE } from './EnBarra'   // 18 dic 2026 (Alberto): el botón va en la barra de arriba, no flotando
import { Send, X, History, SquarePen, ChevronRight } from 'lucide-react'
/** 10 dic 2026 · el robotsito de Renovacell (Higgsfield, opción 5 elegida por David) en lugar de las estrellitas. */
const ROBOT = '/brand/robot-asistente.png'
import { supabase, currentUserId } from '../lib/supabase'
import { useRole } from '../auth/RoleContext'
import { hoyNegocio } from '../data/periodo'
import { getSnapshotAll } from '../data/store/ordersStore'
import { pedirFiltro } from '../data/store/filtroInicial'
import type { OrderWithItems } from '../data/hooks/useOrders'
const VentanaFactura = lazy(() => import('../screens/admin/FacturarDesdeVenta').then((m) => ({ default: m.VentanaFactura })))

export type Invocar = (fn: string, opts: { body: Record<string, unknown> }) => Promise<{ data: unknown; error: unknown }>
const invocarPorDefecto: Invocar = (fn, opts) => supabase.functions.invoke(fn, opts) as unknown as Promise<{ data: unknown; error: unknown }>
/** FASE 3 (10 dic 2026): botón que el robot deja preparado. Solo abre la ventana normal; la acción la hace la persona. */
export interface BotonAsistente { tipo: 'abrir_venta' | 'abrir_factura'; folio: string }
interface Msg { rol: 'persona' | 'asistente'; texto: string; error?: boolean; botones?: BotonAsistente[] }
const botonesValidos = (v: unknown): BotonAsistente[] => (Array.isArray(v) ? v : [])
  .filter((b): b is BotonAsistente => !!b && (b.tipo === 'abrir_venta' || b.tipo === 'abrir_factura') && typeof b.folio === 'string' && /^[A-Z0-9-]{2,20}$/.test(b.folio)).slice(0, 3)
export const textoBoton = (b: BotonAsistente) => (b.tipo === 'abrir_factura' ? `Abrir la factura de ${b.folio}` : `Abrir la venta ${b.folio}`)

/** FASE 2 (10 dic 2026): al entrar, el robot avisa lo urgente del día (una vez por día). Mismas consultas que usa al responder. */
export interface AvisoDia { tema: string; total: number; texto: string; pregunta: string }
export type LeerPendientes = (rol: string) => Promise<AvisoDia[]>
type TemaAviso = { tema: string; uno: string; varios: string; pregunta: string }
const T = (tema: string, uno: string, varios: string, pregunta: string): TemaAviso => ({ tema, uno, varios, pregunta })
export const TEMAS_AVISO: Record<string, TemaAviso[]> = {
  admin: [T('por_validar', 'pago por validar', 'pagos por validar', '¿Qué pagos faltan por validar?'), T('por_facturar', 'venta por facturar', 'ventas por facturar', '¿Qué ventas faltan por facturar este mes?'), T('por_surtir', 'pedido por surtir', 'pedidos por surtir', '¿Qué pedidos faltan por surtir?')],
  pos: [T('por_facturar', 'venta tuya por facturar', 'ventas tuyas por facturar', '¿Qué ventas mías faltan por facturar?'), T('por_cobrar', 'venta tuya por cobrar', 'ventas tuyas por cobrar', '¿Qué ventas mías faltan por cobrar?')],
  warehouse: [T('por_surtir', 'pedido por surtir', 'pedidos por surtir', '¿Qué pedidos faltan por surtir?'), T('por_enviar', 'pedido empacado por enviar', 'pedidos empacados por enviar', '¿Qué pedidos empacados faltan por enviar?')],
  packing: [T('por_surtir', 'pedido por surtir', 'pedidos por surtir', '¿Qué pedidos faltan por surtir?'), T('por_enviar', 'pedido empacado por enviar', 'pedidos empacados por enviar', '¿Qué pedidos empacados faltan por enviar?')],
}
type RpcSuelta = { rpc: (fn: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }
const leerPendientesPorDefecto: LeerPendientes = async (rol) => {
  const r = await Promise.all((TEMAS_AVISO[rol] ?? []).map(async (t) => {
    const { data, error } = await (supabase as unknown as RpcSuelta).rpc('ia_eq_operacion', { p_tema: t.tema })
    const total = error ? 0 : Number((data as { total?: number } | null)?.total ?? 0)
    return { tema: t.tema, total, texto: `${total} ${total === 1 ? t.uno : t.varios}`, pregunta: t.pregunta }
  }))
  return r.filter((a) => a.total > 0)
}
export interface Platica { id: string; titulo: string; at: string; msgs: Msg[] }
export type LeerHistorial = () => Promise<Platica[]>
interface FilaConsulta { conversacion: string | null; pregunta: string; respuesta: string | null; error: string | null; created_at: string }
/** Agrupa las preguntas guardadas en pláticas (la más reciente primero); cada plática en orden de tiempo. */
export function agruparPlaticas(filas: FilaConsulta[]): Platica[] {
  const por = new Map<string, FilaConsulta[]>()
  for (const f of filas) { if (!f.conversacion) continue; const l = por.get(f.conversacion) ?? []; l.push(f); por.set(f.conversacion, l) }
  return [...por.entries()].map(([id, l]) => {
    const orden = [...l].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    const msgs: Msg[] = orden.flatMap((f) => [{ rol: 'persona' as const, texto: f.pregunta }, ...(f.respuesta ? [{ rol: 'asistente' as const, texto: f.respuesta, error: !!f.error }] : [])])
    return { id, titulo: orden[0].pregunta, at: orden[orden.length - 1].created_at, msgs }
  }).sort((a, b) => (a.at < b.at ? 1 : -1))
}
const leerPorDefecto: LeerHistorial = async () => {
  const { data: u } = await supabase.auth.getUser()
  if (!u?.user) return []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).from('ia_eq_consultas').select('conversacion, pregunta, respuesta, error, created_at')
    .eq('profile_id', u.user.id).not('conversacion', 'is', null).order('created_at', { ascending: false }).limit(400)
  return agruparPlaticas((data ?? []) as unknown as FilaConsulta[])
}
const nuevoId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16).padStart(8, '0').slice(-8)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`)
const cuando = (iso: string) => { try { return new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) } catch { return '' } }
const EJEMPLOS = ['¿Cómo paso una conversación a otro vendedor?', '¿De quién es cliente la Dra. Vea?', '¿Por qué esta conversación le tocó a Alejandra?', '¿Dónde pongo el aviso de la sucursal?']
export const ROLES_EQUIPO = ['admin', 'pos', 'warehouse', 'packing', 'driver']
/** CALIDAD VISUAL · en celular el asistente se abre desde la barra de abajo (no flota sobre el contenido). */
export const EVENTO_ABRIR = 'rc:abrir-asistente'
export const abrirAsistente = () => { window.dispatchEvent(new Event(EVENTO_ABRIR)) }

/** **negritas** y listas «- » (lo único que pide el asistente). Sin HTML crudo. */
export function textoRico(t: string): React.ReactNode {
  const linea = (s: string, k: number) => <React.Fragment key={k}>{s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (/^\*\*[^*]+\*\*$/.test(p) ? <b key={i}>{p.slice(2, -2)}</b> : p))}</React.Fragment>
  const bloques: React.ReactNode[] = []; let lista: string[] = []
  const cerrarLista = () => { if (lista.length) { bloques.push(<ul key={bloques.length}>{lista.map((x, i) => <li key={i}>{linea(x, i)}</li>)}</ul>); lista = [] } }
  for (const l of t.split('\n')) {
    if (/^\s*[-•]\s+/.test(l)) { lista.push(l.replace(/^\s*[-•]\s+/, '')); continue }
    cerrarLista()
    if (l.trim()) bloques.push(<p key={bloques.length}>{linea(l, 0)}</p>)
  }
  cerrarLista()
  return bloques
}

export function mensajeError(e: unknown): string {
  const ctx = (e as { context?: { status?: number } } | null)?.context
  if (ctx?.status === 429) return 'Hiciste muchas preguntas seguidas. Espera un rato e intenta de nuevo.'
  if (ctx?.status === 501) return 'El asistente todavía no está configurado.'
  return 'No pude responder ahora. Intenta de nuevo.'
}

export function AsistenteEquipo({ invocar = invocarPorDefecto, pantalla, leerHistorial = leerPorDefecto, rol, uid, nombre, leerPendientes = leerPendientesPorDefecto, abrirBoton }: {
  invocar?: Invocar; pantalla?: string | null; leerHistorial?: LeerHistorial
  rol?: string; uid?: string | null; nombre?: string; leerPendientes?: LeerPendientes; abrirBoton?: (b: BotonAsistente) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const [avisos, setAvisos] = useState<AvisoDia[]>([])
  const [burbuja, setBurbuja] = useState(false)
  const claveAviso = `ae-aviso:${uid ?? 'yo'}:${hoyNegocio()}`
  useEffect(() => {
    if (!rol || !TEMAS_AVISO[rol]) return
    let vivo = true
    leerPendientes(rol).then((a) => { if (!vivo) return; setAvisos(a); try { if (a.length && !localStorage.getItem(claveAviso)) setBurbuja(true) } catch { /* sin almacenamiento */ } }, () => {})
    return () => { vivo = false }
  }, [rol, uid])   // eslint-disable-line react-hooks/exhaustive-deps
  const cerrarBurbuja = () => { setBurbuja(false); try { localStorage.setItem(claveAviso, '1') } catch { /* sin almacenamiento */ } }
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [conv, setConv] = useState<string>(nuevoId)
  const [verHistorial, setVerHistorial] = useState(false)
  const [platicas, setPlaticas] = useState<Platica[] | null>(null)
  const abrirHistorial = async () => { setVerHistorial(true); setPlaticas(null); setPlaticas(await leerHistorial().catch(() => [])) }
  const nueva = () => { setMsgs([]); setConv(nuevoId()); setVerHistorial(false) }
  const retomar = (p: Platica) => { setMsgs(p.msgs); setConv(p.id); setVerHistorial(false) }
  const [texto, setTexto] = useState(''); const [pensando, setPensando] = useState(false)
  const fin = useRef<HTMLDivElement | null>(null); const campo = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => { fin.current?.scrollIntoView?.({ block: 'end' }) }, [msgs, pensando])
  useEffect(() => { if (abierto) { campo.current?.focus(); if (burbuja) cerrarBurbuja() } }, [abierto])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const abrir = () => setAbierto(true); window.addEventListener(EVENTO_ABRIR, abrir); return () => window.removeEventListener(EVENTO_ABRIR, abrir) }, [])
  const preguntar = async (q: string) => {
    const pregunta = q.trim(); if (!pregunta || pensando) return
    const historial = msgs.filter((m) => !m.error).map(({ rol, texto: t }) => ({ rol, texto: t }))
    setMsgs((m) => [...m, { rol: 'persona', texto: pregunta }]); setTexto(''); setPensando(true)
    const { data, error } = await invocar('asistente-equipo', { body: { pregunta, historial, pantalla: pantalla ?? null, conversacion: conv } })
    setPensando(false)
    const d = data as { ok?: boolean; respuesta?: string; botones?: unknown } | null
    if (error || !d?.respuesta) { setMsgs((m) => [...m, { rol: 'asistente', texto: mensajeError(error), error: true }]); return }
    const botones = abrirBoton ? botonesValidos(d.botones) : []
    setMsgs((m) => [...m, { rol: 'asistente', texto: d.respuesta!, error: d.ok === false, ...(botones.length ? { botones } : {}) }])
  }
  const preguntarAviso = (a: AvisoDia) => { setAbierto(true); setVerHistorial(false); void preguntar(a.pregunta) }
  if (!abierto) return (<>
    {burbuja && avisos.length > 0 && (
      <div className="ae-aviso" role="status" data-testid="ae-aviso">
        <button type="button" className="ae-aviso-x" onClick={cerrarBurbuja} aria-label="Cerrar aviso"><X size={14} /></button>
        <b>{nombre ? `Hola, ${nombre}.` : 'Hola.'} Para hoy:</b>
        {avisos.map((a) => <button key={a.tema} type="button" className="ae-aviso-item" onClick={() => { cerrarBurbuja(); preguntarAviso(a) }} data-testid="ae-aviso-item">{a.texto}<ChevronRight size={14} aria-hidden /></button>)}
      </div>
    )}
    <EnBarra lugar={LUGAR_ASISTENTE}><button type="button" className="ae-lanzador" onClick={() => setAbierto(true)} aria-label="Pregúntale al sistema" title="Pregúntale al sistema" data-testid="ae-abrir"><img src={ROBOT} alt="" className="ae-robot" draggable={false} />{avisos.length > 0 && <span className="ae-punto" aria-hidden />}</button></EnBarra>
  </>)
  return (<>
    <EnBarra lugar={LUGAR_ASISTENTE}><button type="button" className="ae-lanzador on" onClick={() => setAbierto(false)} aria-expanded="true" aria-label="Cerrar «Pregúntale al sistema»" title="Cerrar" data-testid="ae-cerrar-barra"><img src={ROBOT} alt="" className="ae-robot" draggable={false} /></button></EnBarra>
    <section className="ae-panel" role="dialog" aria-label="Pregúntale al sistema" data-testid="ae-panel" onKeyDown={(e) => { if (e.key === 'Escape') setAbierto(false) }}>
      <header className="ae-head">
        <span><img src={ROBOT} alt="" className="ae-robot-mini" /> <b>Pregúntale al sistema</b></span>
        <span className="ae-acciones">
          <button type="button" className={'ae-ico' + (verHistorial ? ' on' : '')} onClick={() => (verHistorial ? setVerHistorial(false) : void abrirHistorial())} aria-label="Historial" title="Historial" data-testid="ae-historial"><History size={18} /></button>
          <button type="button" className="ae-ico" onClick={nueva} aria-label="Nueva plática" title="Nueva plática" data-testid="ae-nueva"><SquarePen size={17} /></button>
          <button type="button" className="ae-ico" onClick={() => setAbierto(false)} aria-label="Cerrar" title="Cerrar" data-testid="ae-cerrar"><X size={18} /></button>
        </span>
      </header>
      {verHistorial ? (
        <div className="ae-hilo ae-historial" data-testid="ae-lista-historial">
          <div className="ae-hist-tit">Tus pláticas anteriores</div>
          {platicas === null && <div className="ae-vacio"><p>Cargando…</p></div>}
          {platicas?.length === 0 && <div className="ae-vacio"><p>Todavía no tienes pláticas guardadas. Lo que preguntes desde hoy queda aquí.</p></div>}
          {platicas?.map((p) => (
            <button key={p.id} type="button" className={'ae-hist' + (p.id === conv ? ' on' : '')} onClick={() => retomar(p)} data-testid="ae-platica">
              <span className="ae-hist-q">{p.titulo}</span>
              <span className="ae-hist-m">{cuando(p.at)} · {Math.ceil(p.msgs.length / 2)} {p.msgs.length > 2 ? 'preguntas' : 'pregunta'}</span>
              <ChevronRight size={16} aria-hidden className="ae-hist-ir" />
            </button>
          ))}
        </div>
      ) : (<>
      <div className="ae-hilo" aria-live="polite">
        {msgs.length === 0 && (
          <div className="ae-vacio">
            <p>Pregunta cómo se hace algo, qué pasó con un cliente o un pedido, o cómo va el día (ventas, existencias, pendientes). Yo no cambio nada: si hace falta, te dejo el botón para abrir la venta o la factura. Veo lo mismo que tú puedes ver.</p>
            {avisos.length > 0 && <div className="ae-hoy"><div className="ae-hist-tit">Lo de hoy</div>{avisos.map((a) => <button key={a.tema} type="button" className="ae-ejemplo ae-ejemplo--hoy" onClick={() => void preguntar(a.pregunta)} data-testid="ae-hoy">{a.texto}</button>)}</div>}
            {EJEMPLOS.map((x) => <button key={x} type="button" className="ae-ejemplo" onClick={() => void preguntar(x)} data-testid="ae-ejemplo">{x}</button>)}
          </div>
        )}
        {msgs.map((m, i) => <React.Fragment key={i}>
          <div className={`ae-msg ae-msg--${m.rol}${m.error ? ' ae-msg--error' : ''}`} data-testid={`ae-msg-${m.rol}`}>{m.rol === 'asistente' ? textoRico(m.texto) : m.texto}</div>
          {m.botones && abrirBoton && <div className="ae-botones">{m.botones.map((b) => <button key={b.tipo + b.folio} type="button" className="ae-boton" data-testid="ae-boton" onClick={() => { abrirBoton(b); setAbierto(false) }}>{textoBoton(b)}<ChevronRight size={15} aria-hidden /></button>)}</div>}
        </React.Fragment>)}
        {pensando && <div className="ae-msg ae-msg--asistente ae-pensando" data-testid="ae-pensando">Buscando…</div>}
        <div ref={fin} />
      </div>
      <form className="ae-form" onSubmit={(e) => { e.preventDefault(); void preguntar(texto) }}>
        <textarea ref={campo} rows={2} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe tu pregunta…" aria-label="Tu pregunta" data-testid="ae-texto"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void preguntar(texto) } }} />
        <button type="submit" className="ae-enviar" disabled={pensando || !texto.trim()} aria-label="Preguntar" data-testid="ae-enviar"><Send size={17} /></button>
      </form>
      </>)}
    </section>
  </>)
}

/** Solo personal con sesión. */
export function AsistenteEquipoPuerta() {
  const { role, user, screen, setScreen } = useRole()
  const [factura, setFactura] = useState<OrderWithItems | null>(null)
  if (!user || !role || !ROLES_EQUIPO.includes(role)) return null
  // Abre la ventana normal de esa venta o factura en la pantalla que le toca a cada rol; ahí se hace la acción.
  const abrirBoton = (b: BotonAsistente) => {
    const o = getSnapshotAll().find((x) => (x.external_ref ?? '').toUpperCase() === b.folio)
    if (b.tipo === 'abrir_factura' && o && (role === 'admin' || role === 'pos')) { setFactura(o); return }
    if (role === 'admin') { if (o) pedirFiltro('av_ventas', 'pedido:' + o.id); setScreen('av_ventas'); return }
    if (role === 'pos') { pedirFiltro('mis_ventas', 'buscar:' + b.folio); setScreen('mis_ventas'); return }
    if (role === 'warehouse' || role === 'packing') { if (o) pedirFiltro('seguimiento', 'pedido:' + o.id); setScreen('seguimiento') }
  }
  const nombre = (user.name ?? '').trim().split(/\s+/)[0] ?? ''
  return (<>
    <AsistenteEquipo pantalla={screen} rol={role} uid={currentUserId()} nombre={nombre} abrirBoton={role === 'driver' ? undefined : abrirBoton} />
    {factura && <Suspense fallback={null}><VentanaFactura order={factura} onClose={() => setFactura(null)} /></Suspense>}
  </>)
}
