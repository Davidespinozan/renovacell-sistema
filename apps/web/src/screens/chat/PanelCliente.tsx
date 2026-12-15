// VINCULAR-CLIENTE → EXPEDIENTE EN EL CHAT · el cliente de la conversación se trabaja DENTRO del chat (Bandeja de Dirección
// y Conversaciones del vendedor), no en un panel aparte: una franja bajo el encabezado dice quién es; el menú «+» del
// redactor ofrece lo que se puede hacer (vincular, darla de alta verificada, mandarle su acceso, cotizar, levantar pedido,
// registrar su pago, mandarle el recibo) y cada acción abre su hoja sobre el redactor con el hilo a la vista. Las fotos del
// hilo alimentan las hojas («Usar como INE» → alta, «Usar como comprobante» → pago). Todo lo decide el servidor.
import { ProgramarSalida } from '../../app/ProgramarSalida'
import { EtiquetasCliente } from './EtiquetasCliente'   // ETIQUETAS EN LA FICHA   // SALIDA PROGRAMADA
import { confirmar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link2, Search, UserCheck, KeyRound, UserPlus, FileText, ShoppingBag, Banknote, Receipt, Contact, Send } from 'lucide-react'
import { expediente as expedientePorDefecto, ETIQUETA_MOTIVO, textoVinculo, type ClienteExpediente, type FichaConversacion, type SugerenciaCliente } from '../../data/ops/expediente'
import { BuscadorClientes, type ClienteBusqueda } from '../../data/ops/buscarClientes'
import { crearInvitacion } from '../../data/ops/invitacion'
import { capitalizarNombre, primerNombre } from '../../lib/nombres'
import { fmtDate } from '../../lib/format'
import type { ClienteChat } from '../../data/ops/chat'
import { currentUserId } from '../../lib/supabase'
import { useIne, olvidarIne, olvidarComprobante, marcarVinculada, type UsoFoto } from '../../data/store/ineSeleccion'
import { abrirHoja, cerrarHoja, useHoja } from '../../data/store/hojaChat'
import { pagosConversacion, estadoPedidoPago, textoRecibo, type ClientePagos, type MetodoPago, type PedidoCliente } from '../../data/ops/pagoConversacion'
import { BotonCotizacionPDF } from '../../app/CotizacionPDF'
import { cotizaciones as cotPorDefecto, estadoVisible, textoCotizacion, type ClienteCotizaciones, type Cotizacion } from '../../data/ops/cotizaciones'
import { NuevaCotizacion } from '../sales/NuevaCotizacion'
import { NuevoPedido } from '../sales/NuevoPedido'
import { useRoleOpcional } from '../../auth/RoleContext'
import { HojaMarco, type PiezasChat } from './HojaChat'
import { PerfilComercialEditor } from '../../app/PerfilComercialEditor'
import { ESTADOS_SEGUIMIENTO, ETIQUETA_ESTADO, PLAZOS, cuandoRetomar, enDias, seguimientos as segPorDefecto, type ClienteSeguimientos, type EstadoSeguimiento, type Seguimiento } from '../../data/ops/seguimientos'
import { ClipboardList, Eye, Trash2 } from 'lucide-react'
import { eliminarConversacion } from '../../data/ops/expediente'   // ELIMINAR CONVERSACIÓN (2 nov 2026)
import { interesReciente as interesPorDefecto, resumenInteres, type InteresReciente } from '../../data/ops/actividadCatalogo'   // IA-VENDEDORA
import type { AccionChat } from './ChatCanonico'
import { useSolicitudVerificacion } from './SolicitudVerificacion'   // VERIFICACIÓN POR WHATSAPP
import { MapPin, LocateFixed, ArrowRightLeft } from 'lucide-react'
import { SUCURSAL, sucursalDe, coordsDeTexto, textoUbicacion, type Ubicacion } from '../../../../../supabase/functions/_shared/ubicacion'
import { resumenPaqueteria, verConfigEntrega } from '../../data/ops/entrega'   // SUCURSAL · la vigente sale de Configuración   // UBICACIÓN EN EL CHAT

const money = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`
const iniciales = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?'
// ACCESO EDITABLE (28 nov 2026, Roberto: en una conversación ya empezada salía «Hola X…» como si fuera el primer contacto).
// El texto se puede cambiar antes de mandarlo; [enlace] marca dónde va el enlace (si lo borran, se agrega al final).
export const MARCA_ENLACE = '[enlace]'
export const textoAcceso = (nombre: string, enlace: string = MARCA_ENLACE) => `${primerNombre(nombre) || nombre}, te dejo tu acceso al portal de Renovacell. Como ya eres cliente, tu cuenta queda verificada: ahí ves precios, haces pedidos y sigues hablando conmigo. Crea tu contraseña aquí: ${enlace}`
export function conEnlace(texto: string, enlace: string): string {
  const t = texto.trim()
  return t.includes(MARCA_ENLACE) ? t.split(MARCA_ENLACE).join(enlace) : `${t}\n${enlace}`
}

interface Props {
  conversationId: string
  cot?: ClienteCotizaciones
  pagos?: ClientePagos
  chat?: ClienteChat              // para mandar acceso, cotización y recibo dentro de la misma conversación
  onCambio?: () => void           // la conversación pudo pasar a otro vendedor
  cliente?: ClienteExpediente
  buscador?: BuscadorClientes
  activo?: boolean                // false: esta conversación no se trabaja aquí (p. ej. doctor con cuenta en la Bandeja)
  seg?: ClienteSeguimientos       // HERRAMIENTAS DEL VENDEDOR · seguimientos (inyectable en pruebas)
  interes?: typeof interesPorDefecto   // IA-VENDEDORA · lo que buscó y miró en el catálogo (inyectable en pruebas)
}

/** Franja, acciones y hojas del cliente de esta conversación, para montarlas en el chat. */
export function usePanelCliente({ conversationId, chat, onCambio, cliente = expedientePorDefecto, buscador, cot = cotPorDefecto, pagos = pagosConversacion, activo = true, seg: segCli = segPorDefecto, interes: leerInteres = interesPorDefecto }: Props): PiezasChat {
  const [ficha, setFicha] = useState<FichaConversacion | null>(null)
  const [sug, setSug] = useState<SugerenciaCliente[]>([])
  const [q, setQ] = useState('')
  const [res, setRes] = useState<ClienteBusqueda[] | null>(null)
  const [estadoBusqueda, setEstadoBusqueda] = useState<string | null>(null)
  const [guardarNumero, setGuardarNumero] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [form, setForm] = useState({ nombre: '', cedula: '', email: '', ciudad: '' })
  const [revisado, setRevisado] = useState(false)
  const ine = useIne(conversationId)
  const tiraVerificacion = useSolicitudVerificacion(conversationId, undefined, onCambio)   // VERIFICACIÓN POR WHATSAPP · antes de cualquier return
  const hojaAbierta = useHoja(conversationId)
  const hoja = hojaAbierta?.startsWith('pc:') ? hojaAbierta : null
  const abrir = useCallback((k: string) => { setMsg(null); abrirHoja(conversationId, k) }, [conversationId])
  const cerrar = useCallback(() => { setMsg(null); cerrarHoja(conversationId) }, [conversationId])
  // COTIZACIONES · las del cliente, para cotizar, reenviar, convertir en pedido o cancelar desde aquí.
  const user = useRoleOpcional()?.user ?? null
  const esDireccion = useRoleOpcional()?.role === 'admin'   // ELIMINAR CONVERSACIÓN · solo Dirección
  const [elim, setElim] = useState({ motivo: '', olvidar: true, seguro: false })
  const [cots, setCots] = useState<Cotizacion[]>([])
  const [modal, setModal] = useState<null | 'cotizar' | 'pedido' | { convertir: Cotizacion } | { editar: Cotizacion }>(null)   // editar: mismo flujo que Inicio (5 dic)
  const cargarCots = useCallback(async (customer?: string) => { if (!customer) { setCots([]); return } const r = await cot.deCliente(customer); setCots(r.ok ? r.data : []) }, [cot])
  // PAGO-DESDE-CONVERSACIÓN · sus pedidos: registrar el pago con la foto del comprobante y mandarle el recibo.
  const [pedidos, setPedidos] = useState<PedidoCliente[]>([])
  const [pago, setPago] = useState<{ orderId: string; folio: string | null; monto: string; metodo: MetodoPago; ref: string; opId: string } | null>(null)
  const cargarPedidos = useCallback(async () => { const r = await pagos.pedidos(conversationId); setPedidos(r.ok ? r.data : []) }, [pagos, conversationId])
  // SEGUIMIENTOS · en qué quedó con este cliente y cuándo retomarlo.
  const [seg, setSeg] = useState<Seguimiento | null>(null)
  // UBICACIÓN EN EL CHAT (pedido de Alejandra) · la sucursal, la ubicación actual del dispositivo o un enlace de Google Maps.
  // PASAR CONVERSACIÓN · a otro vendedor (p. ej. ya es cliente de él), con motivo.
  const [pase, setPase] = useState<{ lista: Array<{ id: string; nombre: string }> | null; a: string; motivo: string }>({ lista: null, a: '', motivo: '' })
  const [sucursal, setSucursal] = useState<Ubicacion>(SUCURSAL)
  useEffect(() => { if (hoja !== 'pc:ubicacion') return; let vivo = true; void verConfigEntrega().then((r) => { if (vivo && r.ok) setSucursal(sucursalDe(r.data.recoge_lugar)) }); return () => { vivo = false } }, [hoja])
  const [ubic, setUbic] = useState({ enlace: '', nombre: '', direccion: '', lat: null as number | null, lng: null as number | null, buscando: false })
  const [segForm, setSegForm] = useState<{ estado: EstadoSeguimiento | null; nota: string; recordar: string }>({ estado: null, nota: '', recordar: enDias(3) })
  const cargarSeg = useCallback(async (customer?: string | null) => { const r = await segCli.de(customer ?? null, conversationId); setSeg(r.ok ? r.data : null) }, [segCli, conversationId])
  const [interes, setInteres] = useState<InteresReciente[]>([])
  const bus = useMemo(() => buscador ?? new BuscadorClientes(), [buscador])
  useEffect(() => () => bus.limpiar(), [bus])

  const cargar = useCallback(async () => {
    const f = await cliente.ficha(conversationId)
    if (!f.ok) { setFicha(null); setMsg({ ok: false, texto: f.mensaje }); return }
    setFicha(f.data)
    marcarVinculada(conversationId, !!(f.data.vinculado && f.data.es_tuyo))
    if (f.data.vinculado && f.data.es_tuyo) { void cargarCots(f.data.customer_id); void cargarPedidos() } else setPedidos([])
    if (f.data.vinculado && f.data.customer_id) void leerInteres(f.data.customer_id).then(setInteres); else setInteres([])
    if (!(f.data.con_cuenta && !f.data.vinculado)) void cargarSeg(f.data.vinculado ? f.data.customer_id : null)
    if (!f.data.vinculado && !f.data.con_cuenta) {
      const s = await cliente.sugerencias(conversationId)
      setSug(s.ok ? s.data : [])
    }
  }, [cliente, conversationId, cargarCots, cargarPedidos, cargarSeg, leerInteres])
  useEffect(() => { setFicha(null); setMsg(null); setRes(null); setQ(''); setPago(null); setRevisado(false); if (activo) void cargar() }, [cargar, activo])

  const porCobrar = pedidos.filter((p) => p.saldo > 0 && !p.en_revision)
  const conRecibo = pedidos.filter((p) => p.ultimo_pago)
  const abrirPago = (p: PedidoCliente) => { setPago({ orderId: p.id, folio: p.folio, monto: String(p.saldo), metodo: 'transferencia', ref: '', opId: crypto.randomUUID() }); abrir('pc:pago') }
  // Abierta desde una foto («Usar como comprobante»): si solo hay un pedido por cobrar, ya va elegido.
  useEffect(() => {
    if (hoja === 'pc:pago' && !pago && porCobrar.length === 1) {
      const p = porCobrar[0]
      setPago({ orderId: p.id, folio: p.folio, monto: String(p.saldo), metodo: 'transferencia', ref: '', opId: crypto.randomUUID() })
    }
  }, [hoja, pago, porCobrar])

  const vincular = async (id: string, nombre: string) => {
    setOcupado(true); setMsg(null)
    const r = await cliente.vincular(conversationId, id, guardarNumero)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    cerrarHoja(conversationId); setRes(null); setQ('')
    setMsg({ ok: true, texto: textoVinculo(r.data, capitalizarNombre(nombre)) })
    // Si pasó a OTRO vendedor, quien vinculó ya no la trabaja: se queda el aviso (sin releer una ficha que ya no es suya).
    if (r.data.reasignada && r.data.vendedor && r.data.vendedor !== currentUserId()) { setFicha({ vinculado: false, con_cuenta: false, traspasada: true }); onCambio?.(); return }
    if (r.data.reasignada) onCambio?.()
    await cargar()
  }
  const desvincular = async () => {
    if (!(await confirmar('¿Quitar el vínculo con esta ficha? La conversación sigue igual.'))) return
    setOcupado(true)
    const r = await cliente.desvincular(conversationId)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    cerrar(); await cargar()
  }
  const buscar = async () => {
    setEstadoBusqueda(null)
    const r = await bus.buscar(q)
    if (r.estado === 'ok') { setRes(r.clientes); return }
    setRes(null)
    setEstadoBusqueda(r.estado === 'entrada_invalida' ? 'Escribe al menos 3 letras del nombre o los últimos 4 dígitos del teléfono.'
      : r.estado === 'cuota_excedida' ? 'Llegaste al límite de búsquedas por ahora. Intenta en un momento.' : 'No se pudo buscar. Intenta de nuevo.')
  }
  const darDeAlta = async () => {
    setOcupado(true); setMsg(null)
    const r = await cliente.alta(conversationId, { ...form })   // SIN-INE (23 nov 2026): ya no se piden fotos de la INE
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    olvidarIne(conversationId); cerrarHoja(conversationId); setRevisado(false); setForm({ nombre: '', cedula: '', email: '', ciudad: '' })
    setMsg({ ok: true, texto: `${capitalizarNombre(r.data.nombre)} quedó dada de alta y verificada. Ya le puedes mandar su acceso al portal desde «+».` })
    await cargar()
  }
  const reenviarCot = async (c: Cotizacion) => {
    if (!chat) return
    setOcupado(true); setMsg(null)
    const e = await chat.enviar(conversationId, textoCotizacion(c, primerNombre(capitalizarNombre(ficha?.nombre ?? '')) || undefined))
    if (e.ok) await cot.enviar(c.id, 'chat')
    setOcupado(false)
    setMsg(e.ok ? { ok: true, texto: `Le reenviaste la cotización ${c.folio}.` } : { ok: false, texto: e.error.mensaje })
    void cargarCots(ficha?.customer_id)
  }
  const cancelarCot = async (c: Cotizacion) => {
    if (!(await confirmar(`¿Cancelar la cotización ${c.folio}?`))) return
    const r = await cot.cancelar(c.id)
    setMsg(r.ok ? { ok: true, texto: `Cotización ${c.folio} cancelada.` } : { ok: false, texto: r.mensaje })
    void cargarCots(ficha?.customer_id)
  }
  const reportarPago = async () => {
    if (!pago || !ine.comprobante) return
    const monto = Number(pago.monto.replace(/[$,\s]/g, ''))
    if (!(monto > 0)) { setMsg({ ok: false, texto: 'Escribe el monto que pagó.' }); return }
    setOcupado(true); setMsg(null)
    const r = await pagos.reportar({ orderId: pago.orderId, adjuntoId: ine.comprobante, amount: monto, method: pago.metodo, reference: pago.ref.trim(), opId: pago.opId })
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    olvidarComprobante(conversationId); cerrarHoja(conversationId)
    setMsg({ ok: true, texto: `Pago de ${money(monto)} reportado para ${pago.folio ?? 'el pedido'}. Dirección lo valida y entonces le mandas su recibo desde «+».` })
    setPago(null)
    void cargarPedidos()
  }
  const mandarRecibo = async (p: PedidoCliente) => {
    const texto = textoRecibo(p, primerNombre(capitalizarNombre(ficha?.nombre ?? '')) || undefined)
    if (!chat || !texto) return
    setOcupado(true); setMsg(null)
    const r = await chat.enviar(conversationId, texto)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error.mensaje }); return }
    cerrarHoja(conversationId)
    setMsg({ ok: true, texto: `Le mandaste el recibo de ${p.folio ?? 'su pedido'}.` })
  }
  const guardarSeg = async () => {
    if (!segForm.estado) { setMsg({ ok: false, texto: 'Elige en qué quedó.' }); return }
    setOcupado(true); setMsg(null)
    const r = await segCli.guardar({ customer: ficha?.vinculado ? ficha.customer_id ?? null : null, conv: conversationId, estado: segForm.estado, nota: segForm.nota.trim(), recordar: segForm.recordar })
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    setSeg(r.data); cerrarHoja(conversationId)
    setMsg({ ok: true, texto: `Seguimiento guardado: ${ETIQUETA_ESTADO[r.data.estado]} · ${cuandoRetomar(r.data.recordar_el).texto}. Te aviso ese día.` })
  }
  const segHecho = async () => {
    if (!seg) return
    setOcupado(true); const r = await segCli.hecho(seg.id); setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    setSeg(null); cerrarHoja(conversationId); setMsg({ ok: true, texto: 'Seguimiento marcado como hecho.' })
  }
  const [textoAccesoEd, setTextoAccesoEd] = useState<string | null>(null)
  const mandarAcceso = async () => {
    if (!ficha?.customer_id || !chat) return
    const nombre = capitalizarNombre(ficha.nombre ?? '')
    const plantilla = (textoAccesoEd ?? textoAcceso(nombre)).trim()
    if (plantilla.replace(MARCA_ENLACE, '').trim().length < 3) { setMsg({ ok: false, texto: 'Escribe el mensaje que acompaña al enlace.' }); return }
    setOcupado(true); setMsg(null)
    const inv = await crearInvitacion(ficha.customer_id)
    if (!inv.ok) { setOcupado(false); setMsg({ ok: false, texto: inv.mensaje }); return }
    const r = await chat.enviar(conversationId, conEnlace(plantilla, inv.data.enlace))
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: `Se creó la invitación, pero no se pudo enviar por aquí: ${r.error.mensaje}` }); return }
    cerrarHoja(conversationId); setTextoAccesoEd(null)
    setMsg({ ok: true, texto: 'Le mandaste su acceso al portal. Cuando cree su contraseña, su cuenta queda ligada a esta ficha.' })
    await cargar()
  }

  const mandarUbicacion = async (u: Ubicacion | string) => {
    if (!chat) return
    setOcupado(true); setMsg(null)
    const r = await chat.enviar(conversationId, typeof u === 'string' ? u : textoUbicacion(u))
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error.mensaje }); return }
    cerrarHoja(conversationId)
    setUbic({ enlace: '', nombre: '', direccion: '', lat: null, lng: null, buscando: false })
    setMsg({ ok: true, texto: 'Le mandaste la ubicación.' })
  }
  const miUbicacion = () => {
    if (!('geolocation' in navigator)) { setMsg({ ok: false, texto: 'Este dispositivo no da su ubicación. Pega un enlace de Google Maps.' }); return }
    setUbic((u) => ({ ...u, buscando: true })); setMsg(null)
    navigator.geolocation.getCurrentPosition(
      (p) => setUbic((u) => ({ ...u, buscando: false, enlace: '', lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, nombre: u.nombre || 'Mi ubicación' })),
      () => { setUbic((u) => ({ ...u, buscando: false })); setMsg({ ok: false, texto: 'No se pudo obtener tu ubicación (revisa el permiso de ubicación del navegador).' }) },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    )
  }
  const mandarUbicacionCapturada = () => {
    const c = ubic.lat != null && ubic.lng != null ? { lat: ubic.lat, lng: ubic.lng } : coordsDeTexto(ubic.enlace)
    const nombre = ubic.nombre.trim() || 'Ubicación'
    if (c) { void mandarUbicacion({ nombre, direccion: ubic.direccion.trim(), lat: c.lat, lng: c.lng }); return }
    const url = ubic.enlace.trim()
    // enlace corto (maps.app.goo.gl) u otro sin coordenadas: sale como texto con su enlace (WhatsApp muestra la vista previa)
    if (/^https:\/\/\S+$/.test(url)) { void mandarUbicacion([`📍 ${nombre}`, ubic.direccion.trim(), url].filter(Boolean).join('\n')); return }
    setMsg({ ok: false, texto: 'Pega un enlace de Google Maps (o coordenadas como 24.80, -107.39) o usa tu ubicación actual.' })
  }

  const abrirPase = async () => {
    setPase({ lista: null, a: '', motivo: ficha?.vinculado && ficha.vendedor_nombre && !ficha.es_tuyo ? `Ya es cliente de ${ficha.vendedor_nombre}` : '' })
    abrir('pc:pasar')
    const r = await cliente.vendedoresTraspaso()
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); setPase((p) => ({ ...p, lista: [] })); return }
    // si ya es cliente de alguien de la lista, se sugiere esa persona
    const sugerido = ficha?.vinculado && ficha.vendedor ? r.data.find((v) => v.id === ficha.vendedor)?.id ?? '' : ''
    setPase((p) => ({ ...p, lista: r.data, a: p.a || sugerido }))
  }
  const pasar = async () => {
    if (!pase.a || !pase.motivo.trim()) return
    setOcupado(true); setMsg(null)
    const r = await cliente.pasar(conversationId, pase.a, pase.motivo.trim())
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.mensaje }); return }
    cerrarHoja(conversationId)
    const quien = r.data.vendedor_nombre ?? pase.lista?.find((v) => v.id === pase.a)?.nombre ?? 'otro vendedor'
    setMsg({ ok: true, texto: `Le pasaste la conversación a ${quien}. Ya le llegó el aviso.` })
    setFicha({ vinculado: false, con_cuenta: false, traspasada: true }); onCambio?.()
  }

  const vacio: PiezasChat = { tira: null, hoja: null, acciones: [] }
  // PANTALLA DIVIDIDA · estado (antes de cualquier salida temprana: los hooks siempre en el mismo orden)
  const [verChat, setVerChat] = useState(false)
  useEffect(() => { setVerChat(false) }, [modal])
  useEffect(() => {
    if (!modal) return
    document.body.classList.add('rc-acoplado')
    return () => document.body.classList.remove('rc-acoplado')
  }, [modal])
  if (!activo || !ficha) return { ...vacio, tira: activo && msg && !msg.ok ? <div className="pc-tira-msg" role="alert">{msg.texto}</div> : null }
  if (!ficha.vinculado && ficha.con_cuenta) return vacio   // doctor con cuenta y sin ficha: lo atiende la verificación
  const aviso = msg && <div className={'pc-msg' + (msg.ok ? ' ok' : '')} role={msg.ok ? 'status' : 'alert'} data-testid="pc-msg">{msg.texto}</div>
  if (ficha.traspasada) return { ...vacio, tira: <div className="pc-tira-msg">{aviso}</div> }

  const nombre = capitalizarNombre(ficha.nombre ?? '')
  const debe = pedidos.reduce((s, p) => s + Math.max(0, p.saldo), 0)
  const enRevision = pedidos.some((p) => p.en_revision)

  // ── Franja: quién es ─────────────────────────────────────────────────────────────────────────────────
  const tiraFicha = ficha.vinculado ? (
    <button type="button" className="pc-tira" onClick={() => (hoja === 'pc:ficha' ? cerrar() : abrir('pc:ficha'))} aria-expanded={hoja === 'pc:ficha'} data-testid="pc-tira">
      <span className="pc-av pc-av--ok pc-av--sm" aria-hidden>{iniciales(nombre)}</span>
      <span className="pc-tira-tx">
        <b>{nombre}</b>
        <small>{[ficha.es_tuyo ? 'Tu cliente' : ficha.vendedor_nombre ? `Cliente de ${ficha.vendedor_nombre}` : 'Sin vendedor',
          ficha.es_tuyo ? `${ficha.pedidos ?? 0} ${ficha.pedidos === 1 ? 'pedido' : 'pedidos'}` : null,
          debe > 0 ? `debe ${money(debe)}` : null, enRevision ? 'pago en revisión' : null].filter(Boolean).join(' · ')}</small>
      </span>
      <span className={'pill ' + (ficha.tiene_cuenta ? 'p-ok' : 'p-neu')}>{ficha.tiene_cuenta ? 'Con cuenta' : 'Sin cuenta'}</span>
    </button>
  ) : (
    <button type="button" className="pc-tira pc-tira--quien" onClick={() => (hoja === 'pc:quien' ? cerrar() : abrir('pc:quien'))} aria-expanded={hoja === 'pc:quien'} data-testid="pc-tira">
      <span className="pc-av pc-av--sm" aria-hidden><Link2 size={16} /></span>
      <span className="pc-tira-tx">
        <b>¿Quién es?</b>
        <small>{sug[0] ? `Puede ser ${capitalizarNombre(sug[0].nombre)} (${ETIQUETA_MOTIVO[sug[0].motivo].toLowerCase()})` : 'Sin ficha: vincúlala a su cliente o dala de alta'}</small>
      </span>
      <span className="pc-tira-cta">Vincular</span>
    </button>
  )
  // CONV-WHATSAPP · las ventanas (cotizar / levantar pedido) van al <body>: dentro de la tira del chat quedaban DEBAJO del
  // encabezado verde (la tira es su propia capa) y encajonadas en el chat en vez de cubrir la pantalla.
  // PANTALLA DIVIDIDA (15 nov 2026, equipo: "que se divida la pantalla entre cotización o levantar pedido y chat y se pueda
  // interactuar entre las dos"). En escritorio la ventana va a la derecha y el chat sigue usable a la izquierda; en el
  // celular, «Ver chat» la esconde SIN perder lo armado y una píldora la regresa.
  const tituloModal = modal === 'cotizar' || (typeof modal === 'object' && modal && 'editar' in modal) ? 'la cotización' : 'el pedido'
  const convertir = typeof modal === 'object' && modal && 'convertir' in modal ? modal.convertir : null
  const editarCot = typeof modal === 'object' && modal && 'editar' in modal ? modal.editar : null
  const modales = modal && typeof document !== 'undefined' ? createPortal(<>
    {modal === 'cotizar' && ficha.customer_id && (
      <NuevaCotizacion acoplado oculto={verChat} customer={{ id: ficha.customer_id, name: ficha.nombre ?? '', email: ficha.email }} conversationId={conversationId} chat={chat} cliente={cot}
        onClose={() => { setModal(null); void cargarCots(ficha.customer_id) }} />
    )}
    {editarCot && ficha.customer_id && (
      <NuevaCotizacion acoplado oculto={verChat} customer={{ id: ficha.customer_id, name: ficha.nombre ?? '', email: ficha.email }} conversationId={conversationId} chat={chat} cliente={cot}
        initialCart={Object.fromEntries(editarCot.lineas.map((l) => [l.product_id, l.qty]))} reemplaza={{ id: editarCot.id, folio: editarCot.folio }}
        onClose={() => { setModal(null); void cargarCots(ficha.customer_id) }} onCreada={() => void cargarCots(ficha.customer_id)} />
    )}
    {(modal === 'pedido' || convertir) && ficha.customer_id && (
      <NuevoPedido acoplado oculto={verChat} customer={{ id: ficha.customer_id, name: ficha.nombre ?? '', phone: ficha.telefono ?? null }} placedBy={user?.name ?? 'Ventas'}
        initialCart={convertir ? Object.fromEntries(convertir.lineas.map((l) => [l.product_id, l.qty])) : undefined} borradorDe={convertir?.id}
        onClose={() => { setModal(null); void cargar() }}
        onCreado={(pedido) => { if (convertir && pedido) void cot.convertida(convertir.id, pedido.id).then(() => cargarCots(ficha.customer_id)) }} />
    )}
    {!verChat
      ? <button type="button" className="acoplado-ver-chat" onClick={() => setVerChat(true)} data-testid="ver-chat">Ver chat</button>
      : <button type="button" className="acoplado-volver" onClick={() => setVerChat(false)} data-testid="volver-a-modal">Volver a {tituloModal}</button>}
  </>, document.body) : null
  const segCuando = seg ? cuandoRetomar(seg.recordar_el) : null
  const tiraSeg = seg && segCuando ? (
    <button type="button" className={`pc-seg pc-seg--${segCuando.tono}`} onClick={() => abrir('pc:seguimiento')} data-testid="pc-seguimiento-tira">
      <ClipboardList size={14} aria-hidden /> <b>{ETIQUETA_ESTADO[seg.estado]}</b> · {segCuando.texto}{seg.nota ? <span> · {seg.nota}</span> : null}
    </button>
  ) : null
  // IA-VENDEDORA · lo que el cliente estuvo buscando o mirando en el catálogo: pie para ofrecerle algo concreto.
  const tiraInteres = interes.length ? (
    <div className="pc-interes" data-testid="pc-interes"><Eye size={14} aria-hidden /> <span>En el catálogo: {resumenInteres(interes)}</span></div>
  ) : null
  // CONV-WHATSAPP · "te la confirmo como pedido": la cotización vigente queda A LA VISTA con su botón (antes solo dentro de la ficha).
  const vigentes = ficha.es_tuyo ? cots.filter((c) => estadoVisible(c) === 'vigente') : []
  const tiraCot = vigentes.length ? (
    <button type="button" className="pc-tira" onClick={() => (vigentes.length === 1 ? setModal({ convertir: vigentes[0] }) : abrir('pc:ficha'))} data-testid="pc-tira-cotizacion">
      <span className="pc-av pc-av--sm" aria-hidden><FileText size={16} /></span>
      <span className="pc-tira-tx"><b>{vigentes.length === 1 ? `Cotización ${vigentes[0].folio} · ${money(vigentes[0].total)}` : `${vigentes.length} cotizaciones vigentes`}</b><small>¿Te la confirmó? Conviértela en pedido con un toque</small></span>
      <span className="pc-tira-cta">Hacer pedido</span>
    </button>
  ) : null
  const tira = <>{tiraVerificacion}{tiraFicha}{tiraCot}{tiraSeg}{tiraInteres}{!hoja && aviso}{modales}</>

  // ── Menú «+»: lo que se puede hacer con este cliente ────────────────────────────────────────────────
  const acciones: AccionChat[] = []
  if (!ficha.vinculado) {
    acciones.push({ clave: 'vincular', etiqueta: 'Vincular a un cliente', detalle: 'Ya es cliente: búscala y liga esta conversación a su ficha', icono: <Link2 size={18} />, onElegir: () => abrir('pc:quien') })
    acciones.push({ clave: 'alta', etiqueta: 'Verificar y dar de alta', detalle: 'Cliente nuevo: su cédula', icono: <UserPlus size={18} />, onElegir: () => abrir('pc:alta') })
  } else if (ficha.es_tuyo) {
    if (!ficha.tiene_cuenta && chat) acciones.push({ clave: 'acceso', etiqueta: ficha.invitacion_vigente ? 'Reenviar acceso al portal' : 'Mandar acceso al portal', detalle: 'Le llega aquí un enlace para crear su contraseña', icono: <KeyRound size={18} />, onElegir: () => abrir('pc:acceso') })
    acciones.push({ clave: 'cotizar', etiqueta: 'Cotizar', detalle: 'Arma la cotización y mándasela por este chat', icono: <FileText size={18} />, onElegir: () => setModal('cotizar') })
    if (vigentes.length) acciones.push({ clave: 'convertir', etiqueta: vigentes.length === 1 ? `Convertir ${vigentes[0].folio} en pedido` : 'Convertir una cotización en pedido', detalle: 'Cuando el cliente te la confirma', icono: <ShoppingBag size={18} />,
      onElegir: () => (vigentes.length === 1 ? setModal({ convertir: vigentes[0] }) : abrir('pc:ficha')) })
    acciones.push({ clave: 'pedido', etiqueta: 'Levantar pedido', icono: <ShoppingBag size={18} />, onElegir: () => setModal('pedido') })
    if (porCobrar.length) acciones.push({ clave: 'pago', etiqueta: 'Registrar pago', detalle: 'Con la foto del comprobante que te mandó', icono: <Banknote size={18} />, onElegir: () => { if (porCobrar.length === 1) abrirPago(porCobrar[0]); else { setPago(null); abrir('pc:pago') } } })
    if (conRecibo.length && chat) acciones.push({ clave: 'recibo', etiqueta: 'Mandar recibo', detalle: 'Del pago que ya validó Dirección', icono: <Receipt size={18} />, onElegir: () => abrir('pc:recibo') })
    acciones.push({ clave: 'ficha', etiqueta: 'Ver su ficha', detalle: 'Datos, pedidos y cotizaciones', icono: <Contact size={18} />, onElegir: () => abrir('pc:ficha') })
  } else acciones.push({ clave: 'ficha', etiqueta: 'Ver su ficha', icono: <Contact size={18} />, onElegir: () => abrir('pc:ficha') })

  acciones.push({ clave: 'pasar', etiqueta: 'Pasar a otro vendedor', detalle: 'Si ya es cliente de alguien más o le toca a otra persona', icono: <ArrowRightLeft size={18} />, onElegir: () => void abrirPase() })
  if (chat) acciones.push({ clave: 'ubicacion', etiqueta: 'Mandar ubicación', detalle: 'La sucursal, donde estás o un enlace de Google Maps', icono: <MapPin size={18} />, onElegir: () => abrir('pc:ubicacion') })
  acciones.push({ clave: 'seguimiento', etiqueta: seg ? 'Actualizar seguimiento' : 'Dejar seguimiento', detalle: 'En qué quedó y cuándo retomarlo (te aviso ese día)', icono: <ClipboardList size={18} />,
    onElegir: () => { setSegForm({ estado: seg?.estado ?? null, nota: seg?.nota ?? '', recordar: seg && seg.recordar_el >= enDias(0) ? seg.recordar_el : enDias(3) }); abrir('pc:seguimiento') } })
  if (esDireccion) acciones.push({ clave: 'eliminar', etiqueta: 'Eliminar conversación', detalle: 'Pruebas, spam o duplicados (queda respaldo y constancia)', icono: <Trash2 size={18} />, onElegir: () => { setElim({ motivo: '', olvidar: true, seguro: false }); abrir('pc:eliminar') } })

  // ── Hojas ───────────────────────────────────────────────────────────────────────────────────────────
  const Fila = ({ id, nombre: n, sub, extra }: { id: string; nombre: string; sub: string; extra?: React.ReactNode }) => (
    <li className="pc-cand">
      <span className="pc-av" aria-hidden>{iniciales(capitalizarNombre(n))}</span>
      <span className="pc-cand-tx"><b>{capitalizarNombre(n)}</b><small>{sub}</small>{extra}</span>
      <button type="button" className="btn sm" disabled={ocupado} onClick={() => void vincular(id, n)} data-testid="pc-vincular">Es este cliente</button>
    </li>
  )
  const subFicha = [ficha.ciudad, ficha.vendedor_nombre ? `Vendedor: ${ficha.vendedor_nombre}` : 'Sin vendedor', ficha.por === 'personal' ? 'vinculada por el equipo' : null].filter(Boolean).join(' · ')
  // FICHA AL LADO DEL CHAT (15 dic 2026, David: «como en Fukuroll»): el mismo contenido de «Ver su ficha», fijo a la derecha en pantalla ancha.
  const contenidoFicha = (conAviso: boolean) => (<>
      {ficha.es_tuyo && ficha.customer_id && <PerfilComercialEditor customerId={ficha.customer_id} compacto />}
      {ficha.es_tuyo && ficha.customer_id && <EtiquetasCliente customerId={ficha.customer_id} />}
      {ficha.es_tuyo && (
        <div className="pc-datos">
          {ficha.telefono && <a href={`tel:${ficha.telefono}`}>{ficha.telefono}</a>}
          {ficha.email && <a href={`mailto:${ficha.email}`}>{ficha.email}</a>}
          <span>{ficha.tiene_cuenta ? 'Con cuenta en el portal' : 'Sin cuenta en el portal'}</span>
        </div>
      )}
      {ficha.es_tuyo && pedidos.length > 0 && (
        <div className="pc-cots pc-pedidos" data-testid="pc-pedidos">
          <small className="pc-sec">Pedidos</small>
          {pedidos.slice(0, 5).map((p) => {
            const e = estadoPedidoPago(p)
            return (
              <div key={p.id} className="pc-cot">
                <b>{p.folio ?? '—'}</b><span>{money(p.total)}</span>
                <span className={'pill p-' + e.tono}>{e.texto}</span>
                {p.entrega && resumenPaqueteria(p.entrega) && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }} data-testid="pc-pedido-paqueteria">{resumenPaqueteria(p.entrega)}</span>}{/* PAQ-SIMPLE */}
                <span className="pc-cot-acc">
                  {p.saldo > 0 && !p.en_revision && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => abrirPago(p)} data-testid="pc-reportar-pago">Registrar pago</button>}
                  {p.ultimo_pago && chat && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => void mandarRecibo(p)}>Mandar recibo</button>}
                  {['draft', 'pending_payment', 'paid', 'picking'].includes(p.estado) && <ProgramarSalida orderId={p.id} folio={p.folio} entrega={p.entrega ?? null} onListo={() => void cargarPedidos()} />}
                </span>
              </div>
            )
          })}
        </div>
      )}
      {ficha.es_tuyo && cots.length > 0 && (
        <div className="pc-cots" data-testid="pc-cotizaciones">
          <small className="pc-sec">Cotizaciones</small>
          {cots.slice(0, 4).map((c) => {
            const e = estadoVisible(c)
            return (
              <div key={c.id} className="pc-cot">
                <b>{c.folio}</b><span>{money(c.total)}</span>
                <span className={'pill ' + (e === 'vigente' ? 'p-ok' : e === 'convertida' ? 'p-neu' : 'p-warn')}>{e === 'vigente' ? `Vigente al ${fmtDate(c.vigente_hasta)}` : e === 'convertida' ? 'Ya es pedido' : e === 'vencida' ? 'Vencida' : 'Cancelada'}</span>
                {e === 'vigente' && (
                  <span className="pc-cot-acc">
                    {chat && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => void reenviarCot(c)}>Reenviar</button>}
                    <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => setModal({ editar: c })} data-testid="pc-editar-cot">Editar</button>
                    <BotonCotizacionPDF cot={c} cliente={ficha?.nombre} />
                    <button type="button" className="btn sm" disabled={ocupado} onClick={() => setModal({ convertir: c })} data-testid="pc-convertir">Convertir en pedido</button>
                    <button type="button" className="btn ghost sm" onClick={() => void cancelarCot(c)} aria-label={`Cancelar ${c.folio}`}>Cancelar</button>
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
      {conAviso && aviso}
      {ficha.por === 'personal' && (
        <div className="pc-acciones">
          <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => abrir('pc:quien')}>Cambiar de cliente</button>
          <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => void desvincular()} data-testid="pc-desvincular">Quitar vínculo</button>
        </div>
      )}
  </>)
  let cuerpo: React.ReactNode = null
  if (hoja === 'pc:quien') cuerpo = (
    <HojaMarco titulo={ficha.vinculado ? 'Cambiar de cliente' : '¿Quién es?'} sub="Vincúlala a su ficha y todo queda en su expediente." onCerrar={cerrar} testid="pc-hoja-quien">
      {sug.length > 0 && (
        <ul className="pc-lista" data-testid="pc-sugerencias">
          {sug.map((s) => (
            <Fila key={s.customer_id} id={s.customer_id} nombre={s.nombre}
              sub={[s.ciudad, s.telefono, s.tu_cartera ? 'Tu cliente' : s.vendedor ? `Cliente de ${s.vendedor}` : 'Sin vendedor', s.tiene_cuenta ? 'con cuenta' : null].filter(Boolean).join(' · ')}
              extra={<span className="pc-motivo"><UserCheck size={12} aria-hidden /> {ETIQUETA_MOTIVO[s.motivo]}</span>} />
          ))}
        </ul>
      )}
      <form className="pc-buscar" onSubmit={(e) => { e.preventDefault(); void buscar() }}>
        <span className="searchbox"><Search size={15} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o últimos 4 dígitos" aria-label="Buscar cliente" data-testid="pc-q" /></span>
        <button type="submit" className="btn ghost sm" disabled={!q.trim()}>Buscar</button>
      </form>
      {estadoBusqueda && <div className="pc-nota">{estadoBusqueda}</div>}
      {res && (res.length === 0
        ? <div className="pc-nota">Sin coincidencias. Si es cliente nuevo, dala de alta.</div>
        : <ul className="pc-lista" data-testid="pc-resultados">{res.map((c) => <Fila key={c.customer_id} id={c.customer_id} nombre={c.nombre} sub={c.telefono_mascara ?? 'sin teléfono'} />)}</ul>)}
      <label className="pc-check"><input type="checkbox" checked={guardarNumero} onChange={(e) => setGuardarNumero(e.target.checked)} /> Guardar en su ficha el número desde el que escribe</label>
      {!ficha.vinculado && <button type="button" className="btn ghost sm pc-alta-btn" onClick={() => abrir('pc:alta')} data-testid="pc-alta-abrir"><UserPlus size={14} /> No es cliente todavía: verificarla y darla de alta</button>}
      {aviso}
    </HojaMarco>
  )
  else if (hoja === 'pc:alta' && !ficha.vinculado) cuerpo = (
    <HojaMarco titulo="Verificar y dar de alta" sub="Pídele su nombre y su cédula profesional por este chat." onCerrar={cerrar} testid="pc-hoja-alta">
      <form className="pc-form" onSubmit={(e) => { e.preventDefault(); void darDeAlta() }} data-testid="pc-alta">
        <input className="pc-campo" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Nombre completo" aria-label="Nombre completo" required />
        <input className="pc-campo" value={form.cedula} onChange={(e) => setForm({ ...form, cedula: e.target.value })} placeholder="Cédula profesional" inputMode="numeric" aria-label="Cédula profesional" required />
        <input className="pc-campo" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Correo (para su acceso)" aria-label="Correo" />
        <input className="pc-campo" value={form.ciudad} onChange={(e) => setForm({ ...form, ciudad: e.target.value })} placeholder="Ciudad" aria-label="Ciudad" />
        <label className="pc-check"><input type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} data-testid="pc-alta-revisado" /> Revisé su cédula: es quien dice ser</label>
        {aviso}
        <div className="pc-acciones">
          <button type="submit" className="btn" disabled={ocupado || !revisado || !form.nombre.trim() || !form.cedula.trim()} data-testid="pc-alta-guardar">Dar de alta verificada</button>
        </div>
      </form>
    </HojaMarco>
  )
  else if (hoja === 'pc:acceso' && ficha.vinculado) cuerpo = (
    <HojaMarco titulo={ficha.invitacion_vigente ? 'Reenviar acceso al portal' : 'Mandar acceso al portal'} sub={`Confirma que hablas con ${nombre}: su cuenta queda verificada y ligada a esta ficha.`} onCerrar={cerrar} testid="pc-hoja-acceso">
      <label style={{ fontSize: 12.5, color: 'var(--ink-3)' }} htmlFor="pc-acceso-texto">Lo que le llega (puedes cambiarlo; <b>{MARCA_ENLACE}</b> es donde va el enlace)</label>
      <textarea id="pc-acceso-texto" className="pc-campo" rows={5} style={{ resize: 'vertical', lineHeight: 1.45 }} value={textoAccesoEd ?? textoAcceso(nombre)}
        onChange={(e) => setTextoAccesoEd(e.target.value)} data-testid="pc-acceso-texto" />
      {aviso}
      <div className="pc-acciones"><button type="button" className="btn" disabled={ocupado} onClick={() => void mandarAcceso()} data-testid="pc-acceso"><Send size={15} /> Mandar por este chat</button></div>
    </HojaMarco>
  )
  else if (hoja === 'pc:pago' && ficha.vinculado) cuerpo = (
    <HojaMarco titulo={`Registrar pago${pago?.folio ? ` · ${pago.folio}` : ''}`} sub="Queda en revisión; Dirección lo valida con la foto del comprobante." onCerrar={() => { setPago(null); cerrar() }} testid="pc-hoja-pago">
      {!pago ? (
        porCobrar.length === 0 ? <div className="pc-nota">No tiene pedidos por cobrar.</div> : (
          <ul className="pc-lista">
            <li className="pc-nota">¿De qué pedido es el pago?</li>
            {porCobrar.map((p) => (
              <li key={p.id} className="pc-cand">
                <span className="pc-cand-tx"><b>{p.folio ?? '—'} · {money(p.total)}</b><small>{fmtDate(p.fecha)} · debe {money(p.saldo)}</small></span>
                <button type="button" className="btn sm" onClick={() => abrirPago(p)} data-testid="pc-pago-pedido">Es este</button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <form className="pc-form" onSubmit={(e) => { e.preventDefault(); void reportarPago() }} data-testid="pc-pago">
          <div className="pc-fotos">
            <span className={'pc-foto pc-foto--ancha' + (ine.comprobante ? ' ok' : '')}>
              {ine.url?.comprobante ? <img src={ine.url.comprobante} alt="Comprobante" /> : <Receipt size={16} aria-hidden />}
              <small>{ine.comprobante ? 'Comprobante ✓' : 'Toca «Usar como comprobante» debajo de su foto en el chat'}</small>
            </span>
          </div>
          <input className="pc-campo" value={pago.monto} onChange={(e) => setPago({ ...pago, monto: e.target.value })} inputMode="decimal" placeholder="Monto" aria-label="Monto" required />
          <select className="pc-campo" value={pago.metodo} onChange={(e) => setPago({ ...pago, metodo: e.target.value as MetodoPago })} aria-label="Forma de pago">
            <option value="transferencia">Transferencia o depósito</option><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta (terminal)</option><option value="otro">Otro</option>
          </select>
          <input className="pc-campo" value={pago.ref} onChange={(e) => setPago({ ...pago, ref: e.target.value })} placeholder="Referencia o clave de rastreo (opcional)" aria-label="Referencia" maxLength={80} />
          {aviso}
          <div className="pc-acciones">
            {porCobrar.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setPago(null)}>Otro pedido</button>}
            <button type="submit" className="btn" disabled={ocupado || !ine.comprobante} data-testid="pc-pago-enviar">Reportar a Dirección</button>
          </div>
        </form>
      )}
    </HojaMarco>
  )
  else if (hoja === 'pc:recibo' && ficha.vinculado) cuerpo = (
    <HojaMarco titulo="Mandar recibo" sub="Le llega por este chat con el monto, la fecha y cómo quedó su pedido." onCerrar={cerrar} testid="pc-hoja-recibo">
      <ul className="pc-lista">
        {conRecibo.map((p) => (
          <li key={p.id} className="pc-cand">
            <span className="pc-cand-tx"><b>{p.folio ?? '—'} · {money(p.ultimo_pago!.monto)}</b><small>{estadoPedidoPago(p).texto} · pago del {fmtDate(p.ultimo_pago!.fecha)}</small></span>
            <button type="button" className="btn sm" disabled={ocupado} onClick={() => void mandarRecibo(p)} data-testid="pc-recibo">Mandar</button>
          </li>
        ))}
      </ul>
      {aviso}
    </HojaMarco>
  )
  else if (hoja === 'pc:eliminar' && esDireccion) cuerpo = (
    <HojaMarco titulo="Eliminar conversación" sub="Se borran todos sus mensajes y avisos. Queda una copia de respaldo y la constancia de quién la eliminó y por qué." onCerrar={cerrar} testid="pc-hoja-eliminar">
      <textarea className="pc-campo" rows={2} maxLength={300} value={elim.motivo} onChange={(e) => setElim({ ...elim, motivo: e.target.value })} placeholder="¿Por qué se elimina? (prueba, spam, duplicada…)" aria-label="Motivo" data-testid="elim-motivo" />
      <label className="pc-nota" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={elim.olvidar} onChange={(e) => setElim({ ...elim, olvidar: e.target.checked })} data-testid="elim-olvidar" />
        <span>Olvidar también este contacto (pruebas o spam): si vuelve a escribir, entra como contacto nuevo.</span>
      </label>
      <label className="pc-nota" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={elim.seguro} onChange={(e) => setElim({ ...elim, seguro: e.target.checked })} data-testid="elim-seguro" />
        <span>Entiendo que la conversación desaparece para todo el equipo.</span>
      </label>
      {aviso}
      <div className="pc-acciones">
        <button type="button" className="btn" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} disabled={ocupado || elim.motivo.trim().length < 3 || !elim.seguro}
          onClick={async () => { setOcupado(true); const r = await eliminarConversacion(conversationId, elim.motivo.trim(), elim.olvidar); setOcupado(false)
            if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
            cerrarHoja(conversationId); setMsg({ ok: true, texto: 'Conversación eliminada.' }); onCambio?.() }}
          data-testid="elim-confirmar"><Trash2 size={15} /> Eliminar</button>
      </div>
    </HojaMarco>
  )
  else if (hoja === 'pc:pasar') cuerpo = (
    <HojaMarco titulo="Pasar a otro vendedor" sub="Le llega el aviso y la conversación queda con esa persona para que la inicie. Su cartera no cambia." onCerrar={cerrar} testid="pc-hoja-pasar">
      {pase.lista === null ? <div className="pc-nota">Cargando vendedores…</div> : pase.lista.length === 0 ? <div className="pc-nota">No hay otro vendedor que pueda atender ahora.</div> : (
        <form className="pc-form" onSubmit={(e) => { e.preventDefault(); void pasar() }} data-testid="pasar-form">
          <div className="pc-chips" role="radiogroup" aria-label="A quién se la pasas">
            {pase.lista.map((v) => <button key={v.id} type="button" role="radio" aria-checked={pase.a === v.id} className={'pc-chip' + (pase.a === v.id ? ' on' : '')} onClick={() => setPase({ ...pase, a: v.id })} data-testid={`pasar-a-${v.id}`}>{v.nombre}</button>)}
          </div>
          <input className="pc-campo" value={pase.motivo} onChange={(e) => setPase({ ...pase, motivo: e.target.value })} maxLength={200} placeholder="¿Por qué? (p. ej. ya es cliente de Roberto)" aria-label="Motivo" data-testid="pasar-motivo" />
          {aviso}
          <div className="pc-acciones">
            <button type="submit" className="btn" disabled={ocupado || !pase.a || !pase.motivo.trim()} data-testid="pasar-confirmar">Pasar conversación</button>
          </div>
        </form>
      )}
      {pase.lista?.length === 0 && aviso}
    </HojaMarco>
  )
  else if (hoja === 'pc:ubicacion' && chat) {
    const lista = ubic.lat != null && ubic.lng != null ? { lat: ubic.lat, lng: ubic.lng } : coordsDeTexto(ubic.enlace)
    cuerpo = (
    <HojaMarco titulo="Mandar ubicación" sub="Por WhatsApp le llega como ubicación en el mapa; en el portal, con su enlace a Google Maps." onCerrar={cerrar} testid="pc-hoja-ubicacion">
      <ul className="pc-lista">
        <li className="pc-cand">
          <span className="pc-av" aria-hidden><MapPin size={16} /></span>
          <span className="pc-cand-tx"><b>{sucursal.nombre}</b><small>{sucursal.direccion}</small></span>
          <button type="button" className="btn sm" disabled={ocupado} onClick={() => void mandarUbicacion(sucursal)} data-testid="ubic-sucursal">Mandar</button>
        </li>
      </ul>
      <div className="pc-nota">U otra ubicación:</div>
      <div className="pc-acciones">
        <button type="button" className="btn ghost sm" disabled={ocupado || ubic.buscando} onClick={miUbicacion} data-testid="ubic-actual"><LocateFixed size={15} aria-hidden /> {ubic.buscando ? 'Buscando…' : 'Usar mi ubicación actual'}</button>
      </div>
      <form className="pc-form" onSubmit={(e) => { e.preventDefault(); mandarUbicacionCapturada() }} data-testid="ubic-form">
        {ubic.lat == null && <input className="pc-campo" value={ubic.enlace} onChange={(e) => setUbic({ ...ubic, enlace: e.target.value })} placeholder="Pega un enlace de Google Maps o coordenadas" aria-label="Enlace de Google Maps o coordenadas" data-testid="ubic-enlace" />}
        {lista && <div className="pc-nota" data-testid="ubic-lista">Ubicación lista: {lista.lat}, {lista.lng}{ubic.lat != null && <> · <button type="button" className="rc-link" onClick={() => setUbic({ ...ubic, lat: null, lng: null })}>quitar</button></>}</div>}
        <input className="pc-campo" value={ubic.nombre} onChange={(e) => setUbic({ ...ubic, nombre: e.target.value })} maxLength={100} placeholder="Nombre del lugar (opcional)" aria-label="Nombre del lugar" data-testid="ubic-nombre" />
        <input className="pc-campo" value={ubic.direccion} onChange={(e) => setUbic({ ...ubic, direccion: e.target.value })} maxLength={300} placeholder="Dirección o referencia (opcional)" aria-label="Dirección o referencia" data-testid="ubic-direccion" />
        {aviso}
        <div className="pc-acciones">
          <button type="submit" className="btn" disabled={ocupado || (!lista && !ubic.enlace.trim())} data-testid="ubic-mandar"><Send size={15} aria-hidden /> Mandar ubicación</button>
        </div>
      </form>
    </HojaMarco>
  ) }
  else if (hoja === 'pc:seguimiento') cuerpo = (
    <HojaMarco titulo="Seguimiento" sub="En qué quedó la plática y cuándo retomarla. Ese día te llega un aviso y aparece en Pendientes." onCerrar={cerrar} testid="pc-hoja-seguimiento">
      {seg && <div className="pc-nota">Vigente: <b>{ETIQUETA_ESTADO[seg.estado]}</b> · {cuandoRetomar(seg.recordar_el).texto}{seg.nota ? ` · ${seg.nota}` : ''}</div>}
      <div className="pc-chips" role="group" aria-label="En qué quedó">
        {ESTADOS_SEGUIMIENTO.map((e) => <button key={e.clave} type="button" className={'pc-chip' + (segForm.estado === e.clave ? ' on' : '')} aria-pressed={segForm.estado === e.clave} onClick={() => setSegForm({ ...segForm, estado: e.clave })} data-testid={`seg-estado-${e.clave}`}>{e.etiqueta}</button>)}
      </div>
      <textarea className="pc-campo" rows={2} maxLength={500} value={segForm.nota} onChange={(e) => setSegForm({ ...segForm, nota: e.target.value })} placeholder="Nota (opcional): qué le prometiste, qué le interesa…" aria-label="Nota del seguimiento" />
      <div className="pc-chips" role="group" aria-label="Cuándo retomar">
        {PLAZOS.map((p) => <button key={p.dias} type="button" className={'pc-chip' + (segForm.recordar === enDias(p.dias) ? ' on' : '')} onClick={() => setSegForm({ ...segForm, recordar: enDias(p.dias) })} data-testid={`seg-plazo-${p.dias}`}>{p.etiqueta}</button>)}
        <input type="date" className="pc-campo pc-fecha" min={enDias(0)} value={segForm.recordar} onChange={(e) => e.target.value && setSegForm({ ...segForm, recordar: e.target.value })} aria-label="Fecha para retomar" />
      </div>
      {aviso}
      <div className="pc-acciones">
        {seg && <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => void segHecho()} data-testid="seg-hecho">Ya quedó (hecho)</button>}
        <button type="button" className="btn" disabled={ocupado || !segForm.estado} onClick={() => void guardarSeg()} data-testid="seg-guardar">Guardar seguimiento</button>
      </div>
    </HojaMarco>
  )
  else if (hoja === 'pc:ficha' && ficha.vinculado) cuerpo = (
    <HojaMarco titulo={nombre} sub={subFicha} onCerrar={cerrar} testid="pc-hoja-ficha">
      {contenidoFicha(true)}
    </HojaMarco>
  )
  const lado = (
    <aside className="pc-lado" aria-label="Ficha del cliente" data-testid="pc-lado">
      {ficha.vinculado ? <>
        <div className="pc-lado-h">
          <span className="pc-av pc-av--ok" aria-hidden>{iniciales(nombre)}</span>
          <div><b>{nombre}</b><small>{subFicha}</small></div>
        </div>
        {ficha.es_tuyo && (
          <div className="pc-lado-acc">
            <button type="button" className="btn sm" onClick={() => setModal('pedido')} data-testid="pc-lado-pedido"><ShoppingBag size={15} aria-hidden /> Levantar pedido</button>
            <button type="button" className="btn ghost sm" onClick={() => setModal('cotizar')} data-testid="pc-lado-cotizar"><FileText size={15} aria-hidden /> Cotizar</button>
          </div>
        )}
        {!ficha.es_tuyo && <p className="pc-lado-nota">{ficha.vendedor_nombre ? `Es cliente de ${ficha.vendedor_nombre}: sus pedidos y cotizaciones los ve su vendedora.` : 'Sin vendedor asignado.'}</p>}
        {contenidoFicha(false)}
        {ficha.es_tuyo && pedidos.length === 0 && cots.length === 0 && <p className="pc-lado-nota">Todavía no tiene pedidos ni cotizaciones.</p>}
      </> : <>
        <div className="pc-lado-h">
          <span className="pc-av" aria-hidden><Link2 size={16} /></span>
          <div><b>¿Quién es?</b><small>Esta conversación aún no está ligada a un cliente.</small></div>
        </div>
        {sug[0] && <p className="pc-lado-nota">Puede ser <b>{capitalizarNombre(sug[0].nombre)}</b> ({ETIQUETA_MOTIVO[sug[0].motivo].toLowerCase()}).</p>}
        <div className="pc-lado-acc">
          <button type="button" className="btn sm" onClick={() => abrir('pc:quien')} data-testid="pc-lado-vincular"><Link2 size={15} aria-hidden /> Vincular a un cliente</button>
          <button type="button" className="btn ghost sm" onClick={() => abrir('pc:alta')}><UserPlus size={15} aria-hidden /> Dar de alta</button>
        </div>
      </>}
    </aside>
  )
  return { tira, hoja: cuerpo, acciones, lado }
}

/** Vista suelta (sin chat): franja, acciones como botones y la hoja abierta. La usan las pruebas. */
export function PanelCliente(props: Props) {
  const p = usePanelCliente(props)
  if (!p.tira && !p.hoja && p.acciones.length === 0) return null
  return (
    <section className="pc" data-testid="panel-cliente">
      {p.tira}
      {p.acciones.length > 0 && <div className="pc-acciones">{p.acciones.map((a) => <button key={a.clave} type="button" className="btn ghost sm" onClick={a.onElegir} data-testid={`accion-${a.clave}`}>{a.etiqueta}</button>)}</div>}
      {p.hoja}
    </section>
  )
}

/** Debajo de cada foto que mandó quien escribe: sin ficha, marcarla como su INE (abre el alta); ya ligada a su ficha,
 *  como comprobante de pago (abre el registro del pago). La foto ya marcada se señala. */
export function accionesIneVisitante(conversationId: string, sel: { frente?: string; reverso?: string; comprobante?: string; vinculada?: boolean }, elegir: (lado: UsoFoto, id: string, url?: string | null) => void) {
  const usar = (lado: UsoFoto, a: { id: string; url?: string | null }) => { elegir(lado, a.id, a.url); abrirHoja(conversationId, lado === 'comprobante' ? 'pc:pago' : 'pc:alta') }
  return (m: { actor: string; adjunto?: { id: string; uso?: string | null; url?: string | null } | null }) => (m.actor === 'visitor' && m.adjunto && sel.vinculada ? (
    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} data-testid="acciones-comprobante">
      <button type="button" className={'btn ghost sm' + (sel.comprobante === m.adjunto.id ? ' on' : '')} onClick={() => usar('comprobante', m.adjunto!)}>
        {sel.comprobante === m.adjunto.id ? 'Comprobante ✓' : 'Usar como comprobante de pago'}
      </button>
    </span>
  ) : null)   // SIN-INE (23 nov 2026): las fotos ya no se marcan como INE
}
