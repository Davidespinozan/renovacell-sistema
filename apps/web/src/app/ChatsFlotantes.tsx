// CHATS EN BURBUJA (18 dic 2026, Toño: «ponme también los chats del grupo y las conversaciones con los clientes para que
// cuando esté en pláticas con ellos no se cierre la ventana de los chats cuando estemos resolviendo temas de las ventas; a
// lo mejor que me salgan en burbuja como la IA»). Una burbuja junto a la del asistente abre una ventana flotante con dos
// pestañas: Equipo (el mismo chat del equipo) y Clientes (las mismas conversaciones con clientes). Vive fuera de #content:
// moverse por el sistema NO la cierra ni pierde el chat abierto; «Cerrar» solo la esconde (sigue montada).
import React, { Suspense, useEffect, useState } from 'react'
import { MessagesSquare, X } from 'lucide-react'
import { useRole } from '../auth/RoleContext'
import { getRole } from './roles'
import { FEATURES } from './config'
import { lazyPantalla } from './lazyPantalla'
import { currentUserId } from '../lib/supabase'
import { useNoLeidosEquipo } from '../data/store/chatLeido'
import { EnBarra, LUGAR_CHATS } from './EnBarra'   // 18 dic 2026 (Alberto): el botón va en la barra de arriba, no flotando

const ChatEquipo = lazyPantalla(() => import('../screens/hub/Chat').then((m) => m.Chat))
const ChatsClientes = lazyPantalla(() => import('../screens/chat/Asesorias').then((m) => m.AsesoriasPantalla))

export type PestanaChats = 'equipo' | 'clientes'
/** Roles que platican con clientes (Dirección y Ventas). Los demás solo ven el chat del equipo. */
export const CON_CLIENTES: ReadonlySet<string> = new Set(['admin', 'pos'])
export const EVENTO_ABRIR_CHATS = 'rc:abrir-chats'

export function ChatsFlotantes() {
  const { role, user } = useRole()
  const [abierto, setAbierto] = useState(false)
  const [visto, setVisto] = useState<Record<PestanaChats, boolean>>({ equipo: false, clientes: false })
  const conClientes = !!role && CON_CLIENTES.has(role)
  const [pestana, setPestana] = useState<PestanaChats>(conClientes ? 'clientes' : 'equipo')
  const esEquipo = !!role && getRole(role).isStaff && role !== 'doctor'
  const sinLeer = useNoLeidosEquipo(esEquipo ? currentUserId() : null)
  useEffect(() => {
    const abrir = (e: Event) => { const p = (e as CustomEvent<PestanaChats | undefined>).detail; if (p) setPestana(p); setAbierto(true) }
    window.addEventListener(EVENTO_ABRIR_CHATS, abrir)
    return () => window.removeEventListener(EVENTO_ABRIR_CHATS, abrir)
  }, [])
  // Cada pestaña se monta la primera vez que se ve y desde ahí se queda montada (no pierde el chat abierto).
  useEffect(() => { if (abierto) setVisto((v) => (v[pestana] ? v : { ...v, [pestana]: true })) }, [abierto, pestana])
  if (!user || !esEquipo || !FEATURES.comunicacionInterna) return null

  return (<>
    {/* En la barra el botón se queda siempre (no se mueven los íconos); tocarlo con la ventana abierta la cierra. */}
    {(<EnBarra lugar={LUGAR_CHATS}>
      <button type="button" className={'cf-lanzador' + (abierto ? ' on' : '')} onClick={() => setAbierto((v) => !v)} aria-expanded={abierto} aria-label="Chats" title="Chats del equipo y con clientes" data-testid="cf-abrir">
        <MessagesSquare size={24} aria-hidden />
        {sinLeer > 0 && <span className="cf-n" data-testid="cf-sin-leer">{sinLeer > 99 ? '99+' : sinLeer}</span>}
      </button>
    </EnBarra>)}
    <section className="cf-panel" role="dialog" aria-label="Chats" hidden={!abierto} data-testid="cf-panel">
      <header className="cf-head">
        <div className="cf-tabs" role="tablist" aria-label="Chats">
          {conClientes && <button type="button" role="tab" aria-selected={pestana === 'clientes'} className={pestana === 'clientes' ? 'on' : undefined} onClick={() => setPestana('clientes')} data-testid="cf-tab-clientes">Clientes</button>}
          <button type="button" role="tab" aria-selected={pestana === 'equipo'} className={pestana === 'equipo' ? 'on' : undefined} onClick={() => setPestana('equipo')} data-testid="cf-tab-equipo">
            Equipo{sinLeer > 0 && <span className="cf-n cf-n--tab">{sinLeer > 99 ? '99+' : sinLeer}</span>}
          </button>
        </div>
        <button type="button" className="cf-cerrar" onClick={() => setAbierto(false)} aria-label="Cerrar" title="Cerrar (el chat sigue donde lo dejaste)" data-testid="cf-cerrar"><X size={18} /></button>
      </header>
      <div className="cf-cuerpo">
        <Suspense fallback={<div className="cf-cargando">Cargando…</div>}>
          {conClientes && visto.clientes && <div className="cf-vista cf-vista--clientes" hidden={pestana !== 'clientes'} data-testid="cf-clientes"><ChatsClientes /></div>}
          {visto.equipo && <div className="cf-vista cf-vista--equipo" hidden={pestana !== 'equipo'} data-testid="cf-equipo"><ChatEquipo /></div>}
        </Suspense>
      </div>
    </section>
  </>)
}
