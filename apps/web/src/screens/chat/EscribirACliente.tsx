// ESCRIBIR A UN CLIENTE · WHATSAPP O CORREO (28 nov 2026, dueño: «debería poder contactarlos por WhatsApp o por correo,
// no solo a los que ya se comunicaron»). Un solo flujo para Dirección y Ventas: eliges al cliente de tu cartera (aunque
// nunca haya escrito) → eliges por dónde → WhatsApp (mensaje aprobado o normal si escribió en 24 h; se abre su chat) o
// correo (asunto y mensaje; sale por el buzón de correos y se ve en «Correos al cliente»).
import React, { useRef, useState } from 'react'
import { MessageCircle, Mail } from 'lucide-react'
import { Hoja } from '../../app/Hoja'
import { SelectorClienteVentas } from '../pos/SelectorCliente'
import { BuscadorClientes } from '../../data/ops/buscarClientes'
import { EscribirWhatsApp } from './EscribirWhatsApp'
import { enviarCorreoCliente } from '../../data/ops/correoCliente'

type Paso = 'elegir' | 'canal' | 'wa' | 'correo'

export function EscribirACliente({ abierto, onCerrar, onConversacion, enviarCorreo = enviarCorreoCliente }: {
  abierto: boolean; onCerrar: () => void
  /** WhatsApp listo: abrir su conversación. */
  onConversacion: (conversacion: string, ventanaAbierta: boolean) => void
  enviarCorreo?: typeof enviarCorreoCliente
}) {
  const buscador = useRef<BuscadorClientes | null>(null)
  const [paso, setPaso] = useState<Paso>('elegir')
  const [cli, setCli] = useState<{ id: string; nombre: string } | null>(null)
  const [asunto, setAsunto] = useState('')
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const cerrar = () => { setPaso('elegir'); setCli(null); setAsunto(''); setTexto(''); setMsg(null); onCerrar() }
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
      {paso === 'elegir' && <SelectorClienteVentas buscador={buscador.current} onClose={cerrar} onPick={(c) => { if (!c) { cerrar(); return } setCli({ id: c.id, nombre: c.name }); setPaso('canal') }} />}
      {paso === 'canal' && cli && (
        <Hoja abierta onCerrar={cerrar} titulo={`Escribir a ${cli.nombre}`} testid="escribir-canal">
          <div style={{ display: 'grid', gap: 10 }}>
            <button type="button" className="btn" style={{ justifyContent: 'flex-start', minHeight: 52 }} onClick={() => setPaso('wa')} data-testid="escribir-canal-wa"><MessageCircle size={18} /> Por WhatsApp <small style={{ fontWeight: 400, opacity: .85 }}>· queda en su conversación</small></button>
            <button type="button" className="btn ghost" style={{ justifyContent: 'flex-start', minHeight: 52 }} onClick={() => setPaso('correo')} data-testid="escribir-canal-correo"><Mail size={18} /> Por correo <small style={{ fontWeight: 400, color: 'var(--ink-3)' }}>· a su correo de la ficha</small></button>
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
