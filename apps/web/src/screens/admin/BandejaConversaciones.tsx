// BANDEJA-2 · DIRECCIÓN · Conversaciones: UNA bandeja estilo WhatsApp Web para todos los orígenes (WhatsApp, Instagram,
// Messenger, enlace de contacto, portal). Izquierda: la lista por lo que hay que hacer (Por atender · En atención · IA ·
// Todas), buscador y filtro de origen, ordenada por urgencia en el servidor (cc_bandeja_unificada). Derecha: la
// conversación abierta, con asignar / reasignar / cartera y, en canales, tomar la conversación. En el celular la lista y la
// conversación se alternan. Enlace de contacto, horario y controles de la IA viven en "Canales y horario" (no son trabajo
// del día). La autoridad sigue en la base: aquí solo se muestran y se piden acciones.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Cargando } from '../../app/EmptyState'
import { Settings2, Search, ArrowLeft, RefreshCw, MessageCirclePlus } from 'lucide-react'
import { atencion as clientePorDefecto, ETIQUETA_FUENTE, textoEstadoHorario, type BandejaUnificada, type ClienteAtencion, type FuenteConversacion, type GrupoBandeja, type ItemBandeja, type Pendientes, type Vendedor } from '../../data/ops/atencion'
import { chat as chatPorDefecto, type ClienteChat } from '../../data/ops/chat'
import { canalOperacion as canalOpPorDefecto, MOTIVO_NO_ESCRIBIR, type ClienteCanalOperacion, type ControlConversacion } from '../../data/ops/canalOperacion'
import { textoEspera, KINDS_COMERCIALES } from '../../data/ops/atencionComercial'
import { recargarAtencion } from '../../data/store/atencionStore'
import { onNuevaNotificacion } from '../../data/store/notificationsStore'
import { consumirIntento, useIntento } from '../../data/store/navIntentStore'
import { ChatCanonico, type AccionChat } from '../chat/ChatCanonico'
import { inicialesDe } from '../chat/Asesorias'
import { avatarColor } from '../../lib/format'
import { SelectorClienteVentas } from '../pos/SelectorCliente'
import { BuscadorClientes } from '../../data/ops/buscarClientes'
import { EscribirWhatsApp } from '../chat/EscribirWhatsApp'
import { usePanelCliente, accionesIneVisitante } from '../chat/PanelCliente'
import { ResultadosMensajes } from '../chat/BuscarMensajes'
import { OrigenChip } from '../chat/OrigenConversacion'
import { useIne, elegirIne } from '../../data/store/ineSeleccion'
import { BarraTomaCanal, PanelOperativoCanal } from './CanalOperacion'
import { EnlaceContacto, EnlaceContactoBotones } from '../../app/EnlaceContacto'
import { MarcoModal, ModalCambiarCartera, ModalReasignarSolicitud, nombreSolicitud, PILL_FUENTE, SelectorVendedor } from './AtencionComercial'

type Vista = GrupoBandeja | 'todas'
const VISTAS: Array<{ k: Vista; label: string; ayuda: string }> = [
  { k: 'por_atender', label: 'Por atender', ayuda: 'Piden una persona o el cliente quedó sin respuesta.' },
  { k: 'en_atencion', label: 'En atención', ayuda: 'Un vendedor o Dirección ya la está atendiendo.' },
  { k: 'ia', label: 'IA', ayuda: 'La está resolviendo el asistente.' },
  { k: 'todas', label: 'Todas', ayuda: 'Todas las conversaciones abiertas de los últimos 30 días.' },
]
const FUENTES: FuenteConversacion[] = ['whatsapp', 'instagram', 'messenger', 'enlace', 'portal']
const CANALES_META = new Set<FuenteConversacion>(['whatsapp', 'instagram', 'messenger'])

export const hace = (min: number | null | undefined): string => {   // minutos del reloj del servidor
  if (min == null) return ''
  if (min < 1) return 'ahora'
  if (min < 60) return `${min} min`
  if (min < 48 * 60) return `${Math.round(min / 60)} h`
  return `${Math.round(min / 1440)} d`
}
export const telefono = (d: string | null | undefined): string | null => {
  if (!d) return null
  const m = /^\+?521?(\d{3})(\d{3})(\d{4})$/.exec(d)
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : d
}
/** Qué está pasando con la conversación, en una línea. */
export function estadoLinea(c: ItemBandeja): { texto: string; tono: 'dang' | 'warn' | 'ok' | 'neu' } {
  if (c.grupo === 'en_atencion') return { texto: `Atiende ${c.seller_nombre ?? 'Dirección'}`, tono: 'ok' }
  if (c.grupo === 'por_atender') {
    if (c.modo === 'human_assigned' || (c.modo === 'human_requested' && c.seller_id)) return { texto: `Asignada a ${c.seller_nombre ?? 'un vendedor'} · sin iniciar`, tono: 'warn' }
    if (c.modo === 'human_requested') return { texto: `Sin asesor${c.edad_min != null ? ` · esperando ${hace(c.edad_min)}` : ''}`, tono: 'dang' }
    return { texto: `El cliente quedó sin respuesta${c.responsable_nombre ? ` · su vendedora: ${c.responsable_nombre}` : ''}`, tono: 'dang' }
  }
  // BANDEJA-RESPONSABLE · la IA la atiende, pero el cliente sí tiene vendedora (antes parecía "sin vendedor")
  return { texto: c.responsable_nombre ? `IA atendiendo · de la cartera de ${c.responsable_nombre}` : 'IA atendiendo', tono: 'neu' }
}
const COLOR: Record<string, string> = { dang: 'var(--danger)', warn: 'var(--warn)', ok: 'var(--green-deep, var(--green))', neu: 'var(--ink-3)' }

export function BandejaConversaciones({ cliente = clientePorDefecto, chat = chatPorDefecto, canalOp = canalOpPorDefecto, onHorario, intervaloMs = 20_000 }: {
  cliente?: ClienteAtencion; chat?: ClienteChat; canalOp?: ClienteCanalOperacion; onHorario?: () => void; intervaloMs?: number
}) {
  const [datos, setDatos] = useState<BandejaUnificada | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('por_atender')
  const [fuente, setFuente] = useState<FuenteConversacion | 'todas'>('todas')
  const [busca, setBusca] = useState('')
  const [abierta, setAbierta] = useState<string | null>(null)
  const [ajustes, setAjustes] = useState(false)
  const intento = useIntento('av_atencion')

  const cargar = useCallback(async () => {
    const r = await cliente.bandeja()
    if (!r.ok) { setError(r.error); return null }
    setError(null); setDatos(r.data); return r.data
  }, [cliente])
  useEffect(() => { void cargar() }, [cargar])
  useEffect(() => { const t = setInterval(() => { void cargar() }, intervaloMs); return () => clearInterval(t) }, [cargar, intervaloMs])
  useEffect(() => onNuevaNotificacion((n) => { if (n.kind && KINDS_COMERCIALES.has(n.kind)) void cargar() }), [cargar])
  // Llegada desde Inicio / campana / alerta: abre esa conversación (Dirección puede abrir cualquiera)
  useEffect(() => {
    if (!intento) return
    consumirIntento(intento.id); setAbierta(intento.conversationId)
    // «Reasignar» en Inicio hacía lo mismo que «Abrir»: había que volver a tocar Reasignar adentro. Ahora abre su ventana.
    if (intento.reasignar) setReasignar(intento.conversationId)
    const c = datos?.conversaciones.find((x) => x.conversation_id === intento.conversationId)
    if (c) setVista(c.grupo)
  }, [intento, datos])
  const alCambiar = useCallback(async () => { await cargar(); void recargarAtencion() }, [cargar])
  const [reasignar, setReasignar] = useState<string | null>(null)
  // ESCRIBIR A UN CLIENTE (28 nov 2026, como en Ventas): elegir de la cartera, mandar el mensaje aprobado y abrir su chat.
  const buscadorClientes = React.useRef<BuscadorClientes | null>(null)
  const [eligiendo, setEligiendo] = useState(false)
  const [escribirA, setEscribirA] = useState<{ id: string; nombre: string } | null>(null)
  const [avisoNav, setAvisoNav] = useState<string | null>(null)

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (datos?.conversaciones ?? []).filter((c) =>
      (vista === 'todas' || c.grupo === vista) && (fuente === 'todas' || c.contacto?.fuente === fuente) &&
      (!q || [nombreSolicitud(c), c.contacto?.detalle, c.contacto?.ultimo_texto, c.seller_nombre].some((x) => (x ?? '').toLowerCase().includes(q))))
  }, [datos, vista, fuente, busca])
  const seleccion = datos?.conversaciones.find((c) => c.conversation_id === abierta) ?? null
  const n = datos?.resumen

  return (
    <div className="bq" data-testid="bandeja-unificada" data-abierta={abierta ? 'si' : 'no'}>
      <style>{CSS}</style>
      {/* COMO EN VENTAS (28 nov 2026): UNA barra (buscar, escribir a un cliente, enlace, actualizar, canales) y la lista a
          todo lo ancho; al abrir una conversación, la lista se hace angosta y el chat ocupa el resto. */}
      <div className="bq-barra card">
        <div className="bq-busca"><Search size={15} /><input placeholder="Buscar nombre, número o mensaje" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar conversación" data-testid="bq-busca" /></div>
        <button type="button" className="btn sm" onClick={() => { buscadorClientes.current ??= new BuscadorClientes(); setEligiendo(true) }} data-testid="bq-escribir-cliente"><MessageCirclePlus size={15} aria-hidden /> Escribir a un cliente</button>
        <EnlaceContactoBotones />
        <button type="button" className="btn ghost sm" onClick={() => void cargar()} aria-label="Actualizar" title="Actualizar" data-testid="bq-actualizar"><RefreshCw size={15} /></button>
        <button type="button" className="btn ghost sm" onClick={() => setAjustes(true)} data-testid="bq-ajustes" title="Canales y horario" aria-label="Canales y horario"><Settings2 size={15} /></button>
      </div>
      {avisoNav && <div className="rc-aviso-nav" role="status" data-testid="bq-aviso">{avisoNav}</div>}
      {error && <div role="alert" className="card" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>{error}</div>}
      <div className="bq-cuerpo">
        <aside className="bq-lista card" aria-label="Conversaciones">
          {/* HERRAMIENTAS DEL VENDEDOR · la palabra también se busca DENTRO de todas las conversaciones, no solo en el último mensaje */}
          <ResultadosMensajes q={busca} onAbrir={(id) => { setBusca(''); setAbierta(id) }} />
          <div className="seg bq-vistas" role="tablist" aria-label="Qué conversaciones ver">
            {VISTAS.map((v) => (
              <button key={v.k} type="button" role="tab" aria-selected={vista === v.k} className={vista === v.k ? 'active' : undefined} onClick={() => setVista(v.k)} title={v.ayuda} data-testid={`bq-vista-${v.k}`}>
                {v.label}{n ? <span className={'bq-n' + (v.k === 'por_atender' && n.por_atender ? ' bq-n-alerta' : '')}>{n[v.k]}</span> : null}
              </button>
            ))}
          </div>
          <div className="bq-sub">
            <span>{VISTAS.find((v) => v.k === vista)?.ayuda}</span>
            <select value={fuente} onChange={(e) => setFuente(e.target.value as typeof fuente)} aria-label="Origen" data-testid="bq-fuente">
              <option value="todas">Todos los orígenes</option>
              {FUENTES.map((f) => <option key={f} value={f}>{ETIQUETA_FUENTE[f]}</option>)}
            </select>
          </div>
          {datos == null && !error && <Cargando plano filas={4} />}
          {datos && lista.length === 0 && <div className="bq-vacio" data-testid="bq-vacio">{vista === 'por_atender' ? 'Nada pendiente. Buen trabajo.' : 'No hay conversaciones aquí.'}</div>}
          <ul className="bq-items">
            {lista.map((c) => {
              const e = estadoLinea(c)
              return (
                <li key={c.conversation_id}>
                  <button type="button" className={'bq-item' + (abierta === c.conversation_id ? ' sel' : '')} onClick={() => setAbierta(c.conversation_id)} data-testid="bq-item">
                    <span className="bq-av" style={{ background: avatarColor(nombreSolicitud(c)) }} aria-hidden>{inicialesDe(nombreSolicitud(c).replace(/ · sin cuenta$/, ''))}</span>
                    <span className="bq-item-tx">
                      <span className="bq-l1">
                        <b className="bq-nombre">{nombreSolicitud(c).replace(/ · sin cuenta$/, '')}</b>
                        <span className="bq-hora">{hace(c.hace_min)}</span>
                      </span>
                      <span className="bq-texto">{c.contacto?.ultimo_texto ?? ''}</span>
                      <span className="bq-l3">
                        {telefono(c.contacto?.detalle) && <span className="bq-tel">{telefono(c.contacto?.detalle)}</span>}
                        {c.contacto && <span className={'pill ' + PILL_FUENTE[c.contacto.fuente]} data-testid="bq-fuente-pill">{ETIQUETA_FUENTE[c.contacto.fuente]}</span>}
                        <span style={{ color: COLOR[e.tono] }} data-testid="bq-estado">{e.tono === 'dang' && <span className="bq-punto" />}{e.texto}</span>
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </aside>
        {abierta && <section className="bq-panel card" aria-label="Conversación abierta">
          {abierta
            ? <Panel key={abierta} id={abierta} c={seleccion} cliente={cliente} chat={chat} canalOp={canalOp} onCambio={alCambiar} onCerrar={() => setAbierta(null)} abrirReasignar={reasignar === abierta} onReasignarAbierto={() => setReasignar(null)} />
            : null}
        </section>}
      </div>
      {eligiendo && buscadorClientes.current && (
        <SelectorClienteVentas buscador={buscadorClientes.current} onClose={() => setEligiendo(false)} onPick={(x) => { setEligiendo(false); if (x) setEscribirA({ id: x.id, nombre: x.name }) }} />
      )}
      <EscribirWhatsApp cliente={escribirA} onCerrar={() => setEscribirA(null)} onListo={(conv, ventana) => {
        setEscribirA(null); void cargar()
        setAvisoNav(ventana ? 'Te escribió en las últimas 24 horas: escríbele normal aquí.' : 'Mensaje enviado por WhatsApp. Cuando conteste, sigue la plática aquí.')
        setAbierta(conv)
      }} />
      {ajustes && <ModalAjustes cliente={cliente} canalOp={canalOp} onHorario={onHorario} onCerrar={() => setAjustes(false)} onAbrir={(id) => { setAjustes(false); setAbierta(id) }} />}
    </div>
  )
}

function Panel({ id, c, cliente, chat, canalOp, onCambio, onCerrar, abrirReasignar = false, onReasignarAbierto }: { id: string; c: ItemBandeja | null; cliente: ClienteAtencion; chat: ClienteChat; canalOp: ClienteCanalOperacion; onCambio: () => void; onCerrar: () => void; abrirReasignar?: boolean; onReasignarAbierto?: () => void }) {
  const [vendedores, setVendedores] = useState<Vendedor[]>([])
  const [sel, setSel] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [modal, setModal] = useState<'solicitud' | 'cartera' | null>(null)
  const [control, setControl] = useState<ControlConversacion | null>(null)
  useEffect(() => { void cliente.vendedores().then((r) => { if (r.ok) setVendedores(r.data) }) }, [cliente])
  const canal = !!c?.contacto && CANALES_META.has(c.contacto.fuente)
  const nombre = c ? nombreSolicitud(c) : 'Conversación'
  // Solo se ofrece «Asignar» si de verdad nadie la tiene: ni asignada ahora ni vendedora de cartera.
  const sinAsesor = !!c && !c.seller_id && !c.responsable_id && c.grupo !== 'en_atencion'
  const reasignable = !!c && (c.modo === 'human_requested' || c.modo === 'human_assigned')
  // Llegada desde «Reasignar» de Inicio: la ventana se abre sola (solo si esa conversación se puede reasignar).
  useEffect(() => { if (abrirReasignar && reasignable && c?.seller_id) { setModal('solicitud'); onReasignarAbierto?.() } }, [abrirReasignar, reasignable, c?.seller_id, onReasignarAbierto])
  const asignar = async () => {
    if (!c || !sel) return
    setMsg(null)
    const r = c.profile_id
      ? await cliente.asignar(c.profile_id, sel, null)
      : await chat.asignar(c.conversation_id, sel).then((x) => (x.ok ? { ok: true as const, data: x.data } : { ok: false as const, error: x.error.mensaje }))
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    setMsg({ ok: true, texto: `Asignada a ${vendedores.find((v) => v.id === sel)?.nombre ?? 'el vendedor'}.` }); setSel(''); onCambio()
  }
  const ine = useIne(id)   // ALTA-DESDE-CONVERSACIÓN · fotos marcadas como INE para el alta
  const pc = usePanelCliente({ conversationId: id, chat, onCambio, activo: !!c })   // CONV-WHATSAPP · Dirección hace lo mismo que ventas, también con doctores con cuenta
  const bloqueo = canal ? (control ? (control.canal && !control.puede_escribir ? (MOTIVO_NO_ESCRIBIR[control.motivo_no_escribir ?? ''] ?? 'Solo lectura.') : null) : 'Comprobando quién atiende…') : null
  const e = c ? estadoLinea(c) : null
  const espera = c ? [e?.texto, c.atencion ? textoEspera(c.atencion) : null].filter(Boolean).join(' · ') : ''
  const accionesDireccion: AccionChat[] = [
    ...(reasignable && c?.seller_id ? [{ clave: 'reasignar', etiqueta: 'Reasignar a otro vendedor', detalle: 'Pasa esta solicitud a otra persona del equipo', onElegir: () => setModal('solicitud') }] : []),
    ...(c?.profile_id && c.seller_id ? [{ clave: 'cartera', etiqueta: 'Cambiar vendedor de cartera', detalle: `Hoy: ${c.seller_nombre ?? 'sin vendedor'}`, onElegir: () => setModal('cartera') }] : []),
  ]
  return (
    <div className="bq-conv" data-testid="bq-panel">
      {/* COMO EN VENTAS (28 nov 2026, dueño: «me gusta más cómo está organizado en Ventas»): el chat va solo, con el nombre
          una vez. Reasignar y cartera van en el menú «+»; quién atiende y «Tomar conversación» en una franja dentro del chat;
          la espera en una etiqueta. Arriba solo queda «Asignar» cuando nadie la tiene (necesita elegir vendedor). */}
      {c && sinAsesor && (
        <div className="bq-conv-head" data-testid="bq-acciones">
          <span className="bq-conv-sub">Nadie atiende esta conversación.</span>
          <SelectorVendedor vendedores={vendedores} nuevos={!!c.profile_id} valor={sel} onCambio={setSel} etiqueta={c.profile_id ? 'Vendedor de cartera' : 'Vendedor para esta conversación'} />
          <button type="button" className="btn btn-primary" disabled={!sel} onClick={() => void asignar()} data-testid="bq-asignar">{c.profile_id ? 'Asignar a su cartera' : 'Asignar'}</button>
        </div>
      )}
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 13, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }} data-testid="bq-msg">{msg.texto}</div>}
      <div className="bq-chat">
        {/* EXPEDIENTE EN EL CHAT · ¿quién es?, vincular, alta verificada, acceso, cotizar, pago y recibo: dentro de la conversación. */}
        <ChatCanonico embebido asesor puedeEmpresa conversationId={id} cliente={chat} nombreCliente={nombre} telefono={c?.contacto?.detalle ?? null} bloqueoEscritura={bloqueo}
          barra={canal ? <BarraTomaCanal conversationId={id} cliente={canalOp} onControl={setControl} compacta /> : undefined}
          tira={<><OrigenChip conversationId={id} />{espera && <span className="pill p-neu bq-espera" data-testid="bq-panel-espera">{espera}</span>}{pc.tira}</>}
          acciones={[...accionesDireccion, ...pc.acciones]} hoja={pc.hoja}
          accionesAdjunto={c && !c.profile_id ? accionesIneVisitante(id, ine, (lado, a, url) => elegirIne(id, lado, a, url)) : undefined}
          etiquetaSalir="Cerrar" onSalir={onCerrar} onFin={() => { onCambio(); onCerrar() }} />
      </div>
      {modal === 'solicitud' && c && <ModalReasignarSolicitud p={c} vendedores={vendedores} carteraNombre={null} cliente={cliente} onCerrar={() => setModal(null)}
        onHecho={(texto) => { setModal(null); setMsg({ ok: true, texto }); onCambio() }} nombreVendedor={(v) => vendedores.find((x) => x.id === v)?.nombre ?? null} />}
      {modal === 'cartera' && c?.profile_id && <ModalCambiarCartera p={c} vendedores={vendedores} carteraNombre={c.seller_nombre} cliente={cliente} onCerrar={() => setModal(null)}
        onHecho={(texto) => { setModal(null); setMsg({ ok: true, texto }); onCambio() }} />}
    </div>
  )
}

function ModalAjustes({ cliente, canalOp, onHorario, onCerrar, onAbrir }: { cliente: ClienteAtencion; canalOp: ClienteCanalOperacion; onHorario?: () => void; onCerrar: () => void; onAbrir: (id: string) => void }) {
  const [pend, setPend] = useState<Pendientes | null>(null)
  useEffect(() => { void cliente.pendientes().then((r) => { if (r.ok) setPend(r.data) }) }, [cliente])
  const r = pend?.resumen
  return (
    <MarcoModal testid="bq-modal-ajustes" titulo="Canales y horario" sub="Enlace de contacto, horario de atención y controles de la IA" onCerrar={onCerrar}>
      <EnlaceContacto />
      <div className="card" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 600 }} data-testid="bq-horario">{textoEstadoHorario(r?.horario)}</div>
          {r && <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{r.vendedores_elegibles} {r.vendedores_elegibles === 1 ? 'vendedor recibe' : 'vendedores reciben'} conversaciones</div>}
        </div>
        {onHorario && <button type="button" className="btn ghost" onClick={() => { onCerrar(); onHorario() }}>Horario y alertas</button>}
      </div>
      <PanelOperativoCanal cliente={canalOp} canal="whatsapp" onAbrir={onAbrir} />
    </MarcoModal>
  )
}

// Estilos de la bandeja: dos paneles en escritorio; en el celular, lista O conversación.
const CSS = `
.bq { display: grid; gap: 12px; min-width: 0; }
.bq-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.bq-barra { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 10px 12px !important; margin-bottom: 12px; }
.bq-barra .bq-busca { flex: 1 1 280px; }
.bq-barra .btn { min-height: 38px; }
.bq-cuerpo { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; min-width: 0; }
.bq[data-abierta="si"] .bq-cuerpo { grid-template-columns: minmax(280px, 340px) minmax(0, 1fr); }
.bq[data-abierta="no"] .bq-vistas { width: auto; justify-content: flex-start; }
.bq[data-abierta="no"] .bq-vistas button { flex: none; padding: 8px 18px; }
.bq[data-abierta="no"] .bq-lista { max-height: none; position: static; }
.bq-av { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 15px; flex: none; }
.bq[data-abierta="si"] .bq-av { width: 38px; height: 38px; font-size: 13px; }
.bq-item-tx { display: grid; gap: 2px; min-width: 0; flex: 1; }
.bq-tel { color: var(--ink-3); }
.bq-l3 { flex-wrap: wrap; }
.bq-lista { padding: 10px !important; display: grid; gap: 8px; max-height: calc(100vh / var(--zoom-app, 1) - 170px); overflow: auto; position: sticky; top: 12px; }
.bq-busca { display: flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 12px; padding: 0 10px; color: var(--ink-3); background: var(--cp-surface, #fff); }
.bq-busca input { border: 0; outline: none; flex: 1; min-height: 40px; font: inherit; font-size: 14px; background: transparent; color: var(--ink); }
.bq-vistas { flex-wrap: nowrap; width: 100%; }
.bq-vistas button { display: inline-flex; gap: 5px; align-items: center; justify-content: center; flex: 1; padding: 8px 6px; }
.bq-n { font-size: 11.5px; padding: 0 6px; border-radius: 10px; background: var(--line); color: var(--ink-2); min-width: 18px; text-align: center; }
.bq-n-alerta { background: var(--danger); color: #fff; }
.bq-sub { display: flex; gap: 8px; align-items: center; justify-content: space-between; font-size: 12px; color: var(--ink-3); flex-wrap: wrap; }
.bq-sub select { padding: 6px 8px; border-radius: 10px; border: 1px solid var(--line); font: inherit; font-size: 12.5px; min-height: 34px; background: var(--cp-surface, #fff); }
.bq-items { list-style: none; margin: 0; padding: 0; display: grid; gap: 0; }
.bq-item { width: 100%; text-align: left; background: transparent; border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 12px 10px; display: flex; gap: 12px; align-items: center; cursor: pointer; color: inherit; font: inherit; }
.bq-item:hover { background: var(--cp-hover, rgba(0,0,0,.04)); }
.bq-item.sel { background: var(--green-bg, rgba(46,125,50,.10)); }
.bq-l1 { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; min-width: 0; }
.bq-nombre { font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bq-hora { font-size: 12px; color: var(--ink-3); flex-shrink: 0; }
.bq-l2 { display: flex; gap: 6px; align-items: center; min-width: 0; }
.bq-texto { font-size: 13px; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.bq-l3 { font-size: 12.5px; display: flex; align-items: center; gap: 6px; }
.bq-punto { width: 8px; height: 8px; border-radius: 50%; background: var(--danger); display: inline-block; }
.bq-vacio { color: var(--ink-3); font-size: 13.5px; padding: 16px 8px; text-align: center; }
.bq-elige { display: grid; place-content: center; justify-items: center; gap: 8px; min-height: calc(100vh / var(--zoom-app, 1) - 230px); border-radius: var(--r); background-color: #e9ede7;
  background-image: radial-gradient(rgba(0,90,13,.055) 1.1px, transparent 1.2px), radial-gradient(rgba(0,90,13,.04) 1px, transparent 1.1px); background-size: 22px 22px, 22px 22px; background-position: 0 0, 11px 11px; }
.bq-elige b { font-size: 17px; font-weight: 600; color: var(--ink); }
.bq-elige-ico { width: 60px; height: 60px; border-radius: 50%; display: grid; place-items: center; background: #fff; color: var(--green-deep); box-shadow: 0 1px 3px rgba(11,20,14,.12); }
.bq-panel { padding: 12px !important; min-width: 0; }
.bq-conv { display: grid; gap: 8px; min-width: 0; }
.bq-conv-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
.bq-conv-info { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; flex: 1; min-width: 0; }
.bq-conv-nombre { font-size: 15px; }
.bq-conv-sub { font-size: 12.5px; color: var(--ink-3); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bq-volver { display: none; }
.bq-acciones { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-left: auto; }
.bq-acciones .btn, .bq-acciones select { min-height: 36px; font-size: 13px; }
.bq-acciones label { font-size: 12px; }
.bq-head { min-height: 0; }
.bq-head .btn { min-height: 36px; }
.bq-chat { min-width: 0; }
/* El chat llena lo que queda de la ventana (sin que la página se desplace). */
@media (min-width: 901px) { .bq .rc-chat--embebido { height: calc(100vh / var(--zoom-app, 1) - 230px); min-height: 420px; } }
/* Quién atiende + «Tomar conversación», como franja delgada dentro del chat (debajo del nombre). */
.rc-barra:has(.bq-toma) { overflow: visible; padding: 6px 12px; }
.bq-toma { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; width: 100%; }
.bq-toma [data-testid="toma-explica"] { flex: 1; min-width: 160px; font-size: 12.5px; color: var(--ink-3); }
.rc-barra .bq-toma .btn-primary { min-height: 34px !important; padding: 0 14px; border-radius: var(--pill); background: var(--green-deep); border-color: var(--green-deep); color: var(--cp-surface); }
.bq-espera { font-weight: 500; }
@media (max-width: 900px) {
  .bq-cuerpo { grid-template-columns: minmax(0, 1fr); }
  .bq-lista { position: static; max-height: none; }
  .bq[data-abierta="si"] .bq-lista { display: none; }
  .bq[data-abierta="no"] .bq-panel { display: none; }
  .bq-volver { display: inline-flex; }
}
`
