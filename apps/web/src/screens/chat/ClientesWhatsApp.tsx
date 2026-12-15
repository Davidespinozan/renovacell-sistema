// CLIENTES CON WHATSAPP (15 dic 2026, David: «hace falta la lista de todos los clientes con WhatsApp que tenemos para poder
// prospectar o abrir conversación en frío»). Los clientes de la cartera (Dirección: todos) con celular, con su última compra y
// cuándo se les escribió; «Escribir» abre el mismo mensaje aprobado por Meta de «Nueva conversación» y luego su chat.
import React, { useEffect, useMemo, useState } from 'react'
import { MessageCircle, Search } from 'lucide-react'
import { hasSupabase, supabase } from '../../lib/supabase'
import { capitalizarNombre } from '../../lib/nombres'
import { telefonoLegible } from '../../lib/telefono'
import { diaNegocio, diasEntre, hoyNegocio } from '../../data/periodo'
import { EscribirWhatsApp } from './EscribirWhatsApp'
import { Cargando, Vacio } from '../../app/EmptyState'
import { useRole } from '../../auth/RoleContext'
import { irAConversacion } from '../../data/store/navIntentStore'

export interface ClienteWA {
  id: string; nombre: string; telefono: string; vendedor: string | null; tiene_cuenta: boolean; pedidos: number
  ultima_compra: string | null; ultimo_escrito: string | null; ultimo_entrante: string | null; baja_promos: boolean
}
export type FiltroWA = 'todos' | 'sin_escribir' | 'sin_cuenta' | 'dormidos' | 'compraron' | 'nunca'
export const FILTROS_WA: Array<[FiltroWA, string]> = [
  ['todos', 'Todos'], ['sin_escribir', 'Nunca le hemos escrito'], ['dormidos', 'No compra hace 45 días o más'],
  ['nunca', 'Nunca ha comprado'], ['compraron', 'Ya compró'], ['sin_cuenta', 'Sin cuenta en el portal'],
]
const dias = (iso: string | null, hoy: string) => (iso ? diasEntre(diaNegocio(iso), hoy) : null)
export function enFiltroWA(c: ClienteWA, f: FiltroWA, hoy = hoyNegocio()): boolean {
  if (f === 'todos') return true
  if (f === 'sin_escribir') return !c.ultimo_escrito && !c.ultimo_entrante
  if (f === 'sin_cuenta') return !c.tiene_cuenta
  if (f === 'compraron') return c.pedidos > 0
  if (f === 'nunca') return c.pedidos === 0
  const d = dias(c.ultima_compra, hoy)
  return d != null && d >= 45
}
const hace = (iso: string | null, hoy: string): string | null => {
  const d = dias(iso, hoy)
  if (d == null) return null
  return d === 0 ? 'hoy' : d === 1 ? 'ayer' : d < 60 ? `hace ${d} días` : `hace ${Math.round(d / 30)} meses`
}

type Leer = () => Promise<{ ok: true; data: ClienteWA[] } | { ok: false; error: string }>
const leerPorDefecto: Leer = async () => {
  if (!hasSupabase) return { ok: true, data: [] }
  try {
    const { data, error } = await supabase.rpc('cc_wa_clientes_lista' as never)
    return error ? { ok: false, error: 'No se pudo cargar la lista. Intenta de nuevo.' } : { ok: true, data: (Array.isArray(data) ? data : []) as ClienteWA[] }
  } catch { return { ok: false, error: 'Sin conexión con el servidor.' } }
}

const PAGINA = 30

export function ClientesWhatsApp({ esDireccion, onConversacion, leer = leerPorDefecto }: {
  esDireccion: boolean; onConversacion: (conv: string, ventanaAbierta: boolean) => void; leer?: Leer
}) {
  const [lista, setLista] = useState<ClienteWA[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<FiltroWA>('todos')
  const [q, setQ] = useState('')
  const [ver, setVer] = useState(PAGINA)
  const [escribir, setEscribir] = useState<{ id: string; nombre: string } | null>(null)
  useEffect(() => { let vivo = true; void leer().then((r) => { if (!vivo) return; if (r.ok) setLista(r.data); else setError(r.error) }); return () => { vivo = false } }, [leer])
  useEffect(() => { setVer(PAGINA) }, [filtro, q])
  const hoy = hoyNegocio()
  const buscar = q.trim().toLowerCase()
  const filas = useMemo(() => (lista ?? []).filter((c) => enFiltroWA(c, filtro, hoy)
    && (!buscar || c.nombre.toLowerCase().includes(buscar) || c.telefono.includes(buscar.replace(/\D/g, '') || '#') || (c.vendedor ?? '').toLowerCase().includes(buscar))), [lista, filtro, hoy, buscar])

  if (error) return <div className="pc-msg" role="alert">{error}</div>
  if (!lista) return <Cargando plano />
  return (
    <div className="cwa" data-testid="clientes-whatsapp">
      <p className="cwa-intro">{esDireccion ? 'Todos los clientes con celular.' : 'Los clientes de tu cartera con celular.'} Toca «Escribir» para mandarle un mensaje aprobado por WhatsApp; cuando conteste, sigue la plática en Conversaciones.</p>
      <div className="fchips" style={{ margin: '0 0 10px' }}>
        {FILTROS_WA.map(([k, t]) => {
          const n = lista.filter((c) => enFiltroWA(c, k, hoy)).length
          return <button key={k} type="button" className={'fchip' + (filtro === k ? ' on' : '')} onClick={() => setFiltro(k)} data-testid={`cwa-filtro-${k}`}>{t} · {n}</button>
        })}
      </div>
      <span className="searchbox op-search" style={{ maxWidth: 420, marginBottom: 10 }}><Search size={15} aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre, celular o vendedor" aria-label="Buscar cliente" /></span>
      {filas.length === 0 ? <Vacio plano icono="chat" titulo="Nadie en este grupo." /> : (
        <div className="tasklist" data-testid="cwa-lista">
          {filas.slice(0, ver).map((c) => {
            const compra = hace(c.ultima_compra, hoy)
            const escrito = hace(c.ultimo_escrito, hoy)
            const entrante = hace(c.ultimo_entrante, hoy)
            return (
              <div key={c.id} className="taskrow" data-testid="cwa-fila">
                <span className="taskrow-tx">
                  <span className="taskrow-t">{capitalizarNombre(c.nombre) || 'Cliente'}{!c.tiene_cuenta && <span className="pill p-neu" style={{ marginLeft: 8 }}>Sin cuenta</span>}{c.baja_promos && <span className="pill p-warn" style={{ marginLeft: 6 }} title="Pidió no recibir promociones">No quiere promociones</span>}</span>
                  <span className="taskrow-d">
                    {telefonoLegible(c.telefono)}{esDireccion && c.vendedor ? ` · ${capitalizarNombre(c.vendedor)}` : ''}
                    {' · '}{c.pedidos > 0 ? `${c.pedidos} pedido${c.pedidos === 1 ? '' : 's'}, el último ${compra}` : 'nunca ha comprado'}
                    {entrante ? ` · nos escribió ${entrante}` : escrito ? ` · le escribimos ${escrito}` : ' · nunca le hemos escrito'}
                  </span>
                </span>
                <button type="button" className="btn sm" onClick={() => setEscribir({ id: c.id, nombre: c.nombre })} data-testid="cwa-escribir"><MessageCircle size={15} aria-hidden /> Escribir</button>
              </div>
            )
          })}
          {filas.length > ver && <button type="button" className="rh-mas" onClick={() => setVer((v) => v + PAGINA * 2)} data-testid="cwa-mas">Ver más ({filas.length - ver} restantes)</button>}
        </div>
      )}
      <EscribirWhatsApp cliente={escribir} onCerrar={() => setEscribir(null)} onListo={(conv, ventana) => { setEscribir(null); onConversacion(conv, ventana) }} />
    </div>
  )
}

/** Pestaña de Dirección en Conversaciones: al escribirle, abre su conversación en «Asignadas». */
export function ClientesWhatsAppPantalla() {
  const { role, setScreen } = useRole()
  return <div className="card"><ClientesWhatsApp esDireccion={role === 'admin'} onConversacion={(conv) => irAConversacion(setScreen, conv, { origen: 'bandeja' })} /></div>
}
