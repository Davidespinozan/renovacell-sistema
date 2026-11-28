// ESCRIBIR A UN CLIENTE · WHATSAPP O CORREO (28 nov 2026, dueño: «debería poder contactarlos por WhatsApp o por correo,
// no solo a los que ya se comunicaron»). Un solo flujo para Dirección y Ventas: eliges al cliente de tu cartera (aunque
// nunca haya escrito) → eliges por dónde → WhatsApp (mensaje aprobado o normal si escribió en 24 h; se abre su chat) o
// correo (asunto y mensaje; sale por el buzón de correos y se ve en «Correos al cliente»).
import React, { useRef, useState } from 'react'
import { MessageCircle, Mail, Globe, Instagram, Facebook, UserPlus, Users } from 'lucide-react'
import { Hoja } from '../../app/Hoja'
import { SelectorClienteVentas } from '../pos/SelectorCliente'
import { BuscadorClientes } from '../../data/ops/buscarClientes'
import { EscribirWhatsApp } from './EscribirWhatsApp'
import { enviarCorreoCliente, canalesDeContacto, abrirConversacionCanal, type CanalesContacto } from '../../data/ops/correoCliente'
import { Prospectar } from '../pos/Prospectar'

type Paso = 'quien' | 'elegir' | 'nuevo' | 'canal' | 'wa' | 'correo'

export function EscribirACliente({ abierto, onCerrar, onConversacion, enviarCorreo = enviarCorreoCliente }: {
  abierto: boolean; onCerrar: () => void
  /** WhatsApp listo: abrir su conversación. */
  onConversacion: (conversacion: string, ventanaAbierta: boolean) => void
  enviarCorreo?: typeof enviarCorreoCliente
}) {
  const buscador = useRef<BuscadorClientes | null>(null)
  const [paso, setPaso] = useState<Paso>('quien')
  const [canales, setCanales] = useState<CanalesContacto | null>(null)
  const [abriendo, setAbriendo] = useState(false)
  const [cli, setCli] = useState<{ id: string; nombre: string } | null>(null)
  const [asunto, setAsunto] = useState('')
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const cerrar = () => { setPaso('quien'); setCanales(null); setCli(null); setAsunto(''); setTexto(''); setMsg(null); onCerrar() }
  if (!abierto) return null
  buscador.current ??= new BuscadorClientes()
  const mandar = async () => {
    if (!cli) return
    setOcupado(true); setMsg(null)
    const r = await enviarCorreo(cli.id, asunto, texto)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    setMsg({ ok: true, texto: `Correo en camino a ${r.para}. Lo ves en «Correos al cliente».` }); setAsunto(''); setTexto('')
  }
  return (
    <>
      {paso === 'quien' && (
        <Hoja abierta onCerrar={cerrar} titulo="Nueva conversación" testid="nueva-conv">
          <div style={{ display: 'grid', gap: 10 }}>
            <button type="button" className="btn" style={{ justifyContent: 'flex-start', minHeight: 56 }} onClick={() => setPaso('elegir')} data-testid="nueva-conv-guardado"><Users size={18} /> Alguien que ya está guardado <small style={{ fontWeight: 400, opacity: .85 }}>· aunque nunca haya escrito</small></button>
            <button type="button" className="btn ghost" style={{ justifyContent: 'flex-start', minHeight: 56 }} onClick={() => setPaso('nuevo')} data-testid="nueva-conv-nuevo"><UserPlus size={18} /> Contacto nuevo <small style={{ fontWeight: 400, color: 'var(--ink-3)' }}>· lo das de alta y le escribes</small></button>
          </div>
        </Hoja>
      )}
      {paso === 'nuevo' && <Prospectar abierto onCerrar={cerrar} />}
      {paso === 'elegir' && <SelectorClienteVentas buscador={buscador.current} onClose={cerrar} onPick={(c) => { if (!c) { cerrar(); return } setCli({ id: c.id, nombre: c.name }); setCanales(null); setPaso('canal'); void canalesDeContacto(c.id).then(setCanales) }} />}
      {paso === 'canal' && cli && (
        <Hoja abierta onCerrar={cerrar} titulo={`Escribir a ${cli.nombre}`} testid="escribir-canal">
          <div style={{ display: 'grid', gap: 8 }}>
            {canales == null && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Revisando por dónde se le puede escribir…</div>}
            {canales && ([
              { k: 'wa', ico: <MessageCircle size={18} />, t: 'WhatsApp', c: canales.whatsapp, si: canales.whatsapp.ventana ? 'Escribió hace menos de 24 h: le escribes normal' : 'Con un mensaje aprobado; queda en su conversación', no: 'No tiene un celular válido en su ficha' },
              { k: 'portal', ico: <Globe size={18} />, t: 'Portal de Renovacell', c: canales.portal, si: 'Le llega en su cuenta del portal', no: 'Aún no tiene cuenta en el portal' },
              { k: 'correo', ico: <Mail size={18} />, t: 'Correo', c: canales.correo, si: canales.correo.detalle ?? 'A su correo de la ficha', no: 'No tiene correo en su ficha' },
              { k: 'instagram', ico: <Instagram size={18} />, t: 'Instagram', c: canales.instagram, si: canales.instagram.ventana ? 'Escribió hace menos de 24 h' : 'Se abre su conversación; Meta solo deja contestar 24 h después de que escribe', no: 'No ha escrito por Instagram (Meta no deja escribir primero)' },
              { k: 'facebook', ico: <Facebook size={18} />, t: 'Facebook', c: canales.facebook, si: canales.facebook.ventana ? 'Escribió hace menos de 24 h' : 'Se abre su conversación; Meta solo deja contestar 24 h después de que escribe', no: 'No ha escrito por Facebook (Meta no deja escribir primero)' },
            ] as const).map((o) => (
              <button key={o.k} type="button" className={'btn ' + (o.c.ok ? 'ghost' : 'ghost')} disabled={!o.c.ok || abriendo}
                style={{ justifyContent: 'flex-start', minHeight: 56, textAlign: 'left', opacity: o.c.ok ? 1 : .55 }}
                onClick={async () => {
                  if (o.k === 'wa') { setPaso('wa'); return }
                  if (o.k === 'correo') { setPaso('correo'); return }
                  setAbriendo(true); setMsg(null)
                  const r = await abrirConversacionCanal(cli.id, o.k)
                  setAbriendo(false)
                  if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
                  cerrar(); onConversacion(r.conversacion, true)
                }} data-testid={`escribir-canal-${o.k}`}>
                {o.ico}<span style={{ display: 'grid', gap: 1 }}><b style={{ fontSize: 14 }}>{o.t}</b><small style={{ fontWeight: 400, color: 'var(--ink-3)' }}>{o.c.ok ? o.si : o.no}</small></span>
              </button>
            ))}
            {msg && !msg.ok && <div className="pc-msg" role="alert">{msg.texto}</div>}
          </div>
        </Hoja>
      )}
      {paso === 'wa' && <EscribirWhatsApp cliente={cli} onCerrar={cerrar} onListo={(conv, ventana) => { cerrar(); onConversacion(conv, ventana) }} />}
      {paso === 'correo' && cli && (
        <Hoja abierta onCerrar={cerrar} titulo={`Correo a ${cli.nombre}`} testid="escribir-correo"
          pie={<button type="button" className="btn" disabled={ocupado || asunto.trim().length < 3 || texto.trim().length < 3} onClick={() => void mandar()} data-testid="escribir-correo-enviar">{ocupado ? 'Enviando…' : 'Enviar correo'}</button>}>
          <div style={{ display: 'grid', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>Asunto<input value={asunto} maxLength={150} onChange={(e) => setAsunto(e.target.value)} placeholder="p. ej. Su cotización de Renovacell" data-testid="escribir-correo-asunto" /></label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>Mensaje<textarea value={texto} maxLength={4000} rows={7} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe tu mensaje. Le llega con su nombre en el saludo y tu nombre al final." data-testid="escribir-correo-texto" /></label>
            {msg && <div className={'pc-msg' + (msg.ok ? ' ok' : '')} role={msg.ok ? 'status' : 'alert'} data-testid="escribir-correo-msg">{msg.texto}</div>}
          </div>
        </Hoja>
      )}
    </>
  )
}
