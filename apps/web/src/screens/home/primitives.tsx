// CHV2-B · Primitivas de Inicio (RoleHome). Todas las variantes por rol se arman con estas piezas:
// bienvenida → requiere atención → continuar/hoy → accesos. Máximo tres niveles visuales:
//   1. 'atencion'  — requiere tu atención (tarjetas con acción principal)
//   2. 'continuar' — hoy / continúa donde te quedaste
//   3. 'info'      — información y accesos
// Cada tarjeta responde: por qué la veo (título + estado), qué hago (CTA) y a dónde me lleva.
import React from 'react'
import { Icon, type IconName } from '../../app/icons'
import { initials } from '../../lib/format'
import { nombrePersona, primerNombre } from '../../lib/nombres'

export type Tono = 'dang' | 'warn' | 'neu' | 'ok'
const PILL: Record<Tono, string> = { dang: 'p-dang', warn: 'p-warn', neu: 'p-neu', ok: 'p-ok' }

/** Recepción compartida por todos los roles: el saludo según la hora del negocio abre SIEMPRE el Inicio. */
export function Bienvenida({ nombre, avatarUrl, titulo, detalle, etiqueta, children, panel = false, lado }: { nombre: string; avatarUrl?: string; titulo: string; detalle: string; etiqueta?: string; children?: React.ReactNode; panel?: boolean; lado?: React.ReactNode }) {
  const persona = nombrePersona(nombre)
  return (
    <header className={'rh-hello' + (panel ? ' rh-hello--panel' : '') + (lado ? ' rh-hello--lado' : '')} data-testid="rh-bienvenida">
      {avatarUrl ? <img className="rh-av" src={avatarUrl} alt="" /> : <span className="rh-av" aria-hidden>{persona ? initials(persona) : 'R'}</span>}
      <div className="rh-hello-t">
        {etiqueta && <span className="rh-role">{etiqueta}</span>}
        <h2 className="rh-hello-h">{titulo}</h2>
        <p className="rh-hello-p">{detalle}</p>
        {children && <div className="rh-hello-extra">{children}</div>}
      </div>
      {lado && <div className="rh-hello-ladocol">{lado}</div>}
    </header>
  )
}

export function Seccion({ titulo, nivel, conteo, accion, children, id }: { titulo: string; nivel: 'atencion' | 'continuar' | 'info'; conteo?: number; accion?: { label: string; onClick: () => void }; children: React.ReactNode; id?: string }) {
  const hid = `rh-${id ?? titulo.toLowerCase().replace(/[^a-z0-9]+/gi, '-')}`
  return (
    <section className={`rh-sec rh-sec--${nivel}`} aria-labelledby={hid} data-testid={id ? `rh-sec-${id}` : undefined}>
      <div className="rh-sec-h">
        <h3 id={hid}>{titulo}{conteo != null && conteo > 0 && <span className="rh-count" aria-label={`${conteo} pendiente(s)`}>{conteo}</span>}</h3>
        {accion && <button type="button" className="rh-link" onClick={accion.onClick}>{accion.label} <span aria-hidden>›</span></button>}
      </div>
      {children}
    </section>
  )
}

export interface Cta { label: string; onClick: () => void; testid?: string; primaria?: boolean; disabled?: boolean }
// Tarjeta de atención con el lenguaje del chat: foto/inicial de la persona (o ícono), nombre y estado arriba, la
// primera línea como subtítulo y el resto como etiquetas cortas (no una pila de renglones grises). El tono vive en
// el anillo del avatar y en la etiqueta de espera, no en una franja gruesa.
const ESPERA = /esperando|fuera de horario|sin respuesta|vencid/i
const HACE = /^Solicitó hace (.+)$/
/** Separa las líneas de contexto: la de "Solicitó hace X" va como hora (arriba a la derecha, como en un chat). */
export function partirLineas(lineas: Array<string | null | undefined | false>): { lineas: string[]; hace: string | null } {
  const ls = lineas.filter((l): l is string => !!l)
  const h = ls.find((l) => HACE.test(l))
  return { lineas: ls.filter((l) => l !== h), hace: h ? `hace ${h.replace(HACE, '$1')}` : null }
}
export const claseEspera = (l: string): string | undefined => (ESPERA.test(l) ? 'rh-meta--espera' : undefined)
export function TarjetaAtencion({ tono, titulo, estado, lineas, ctas, testid, destacada, persona, icono }: { tono: Tono; titulo: string; estado?: string; lineas: Array<string | null | undefined | false>; ctas: Cta[]; testid?: string; destacada?: boolean; persona?: string | null; icono?: IconName }) {
  const { lineas: ls, hace } = partirLineas(lineas)
  const [primera, ...meta] = ls
  // Si el subtítulo ya lo dice la etiqueta de estado ("Sin vendedor" vs "Sin vendedor asignado"), no se repite.
  const sub = primera && !(estado && estado.toLowerCase().includes(primera.toLowerCase())) ? primera : undefined
  const nombre = persona ? nombrePersona(persona) : ''
  const visitante = !nombre || /visitante|sin nombre/i.test(nombre)
  return (
    <article className={`rh-card rh-card--${tono}${destacada ? ' rh-card--destacada' : ''}`} data-testid={testid}>
      <div className="rh-card-head">
        <span className="rh-card-av" aria-hidden>{persona && !visitante ? initials(nombre) : <Icon name={icono ?? (persona ? 'chat' : 'bell')} />}</span>
        <div className="rh-card-main">
          <div className="rh-card-top">
            <div className="rh-card-title">{titulo}</div>
            {hace && <span className="rh-card-hace">{hace}</span>}
          </div>
          {(estado || sub) && (
            <div className="rh-card-sub">
              {estado && <span className={`pill ${PILL[tono]}`}>{estado}</span>}
              {sub && <span>{sub}</span>}
            </div>
          )}
        </div>
      </div>
      {meta.length > 0 && <ul className="rh-lines rh-meta">{meta.map((l) => <li key={l} className={claseEspera(l)}>{l}</li>)}</ul>}
      {ctas.length > 0 && (
        <div className="rh-ctas">
          {ctas.map((c) => (
            <button key={c.label} type="button" className={`btn rh-btn${c.primaria ? ' btn-primary' : ' ghost'}`} onClick={c.onClick} data-testid={c.testid} disabled={c.disabled}>{c.label}</button>
          ))}
        </div>
      )}
    </article>
  )
}

export function Tarjetas({ children }: { children: React.ReactNode }) { return <div className="rh-cards">{children}</div> }

export function Vacio({ icon = 'check', titulo, detalle, testid }: { icon?: IconName; titulo: string; detalle?: string; testid?: string }) {
  return (
    <div className="rh-empty" data-testid={testid}>
      <span className="rh-empty-ic" aria-hidden><Icon name={icon} /></span>
      <div><div className="rh-empty-t">{titulo}</div>{detalle && <div className="rh-empty-d">{detalle}</div>}</div>
    </div>
  )
}

export function Cargando({ filas = 2 }: { filas?: number }) {
  return (
    <div className="rh-cards" aria-busy="true" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => <div key={i} className="rh-skel" />)}
    </div>
  )
}

export function ErrorLectura({ texto, onReintentar }: { texto: string; onReintentar?: () => void }) {
  return (
    <div className="rh-error" role="alert">
      <span>{texto}</span>
      {onReintentar && <button type="button" className="btn rh-btn" onClick={onReintentar}>Reintentar</button>}
    </div>
  )
}

export interface Acceso { key: string; label: string; icon: IconName; onClick: () => void; detalle?: string }
/**
 * CHV2-B.1 · Atajos SOLO en móvil (en escritorio el sidebar ya es la navegación: Inicio no es un segundo
 * menú). Máximo 3, para el trabajo principal del rol que en móvil queda detrás de "Menú".
 */
export function AtajosMovil({ items }: { items: Acceso[] }) {
  const vista = items.slice(0, 3)
  if (vista.length === 0) return null
  return (
    <nav className="rh-quick rh-quick--movil" aria-label="Atajos" data-testid="atajos-movil">
      {vista.map((a) => (
        <button key={a.key} type="button" className="rh-tile" onClick={a.onClick} data-testid={`atajo-${a.key}`}>
          <span className="rh-tile-ic" aria-hidden><Icon name={a.icon} /></span>
          <span className="rh-tile-t">{a.label}</span>
        </button>
      ))}
    </nav>
  )
}

export function Nota({ children, tono = 'neu' }: { children: React.ReactNode; tono?: Tono }) {
  return <div className={`rh-note rh-note--${tono}`} role="note">{children}</div>
}

/** "Dra. Ana Ruiz · Ventas" → "Ana"; cuenta técnica ("almacen") → "". */
export function nombreCorto(nombre: string | undefined | null): string { return primerNombre(nombre) ?? '' }

/** Lista del Inicio SIN scroll interno (15 dic 2026, David: «tiene scroll interno y a veces quieres scrollear esa parte y se
 *  scrollea todo lo de afuera»). Muestra las primeras `inicial` y un botón abre TODAS en la misma página (solo se mueve
 *  la página, nunca una caja adentro de otra). */
export function ListaInicio({ children, inicial = 5, testid }: { children: React.ReactNode; inicial?: number; testid?: string }) {
  const [todas, setTodas] = React.useState(false)
  const filas = React.Children.toArray(children)
  const sobran = filas.length - inicial
  const ver = todas || sobran <= 1 ? filas : filas.slice(0, inicial)
  return (
    <div className="tasklist" data-testid={testid}>
      {ver}
      {sobran > 1 && (
        <button type="button" className="rh-mas" onClick={() => setTodas((v) => !v)} aria-expanded={todas} data-testid={testid ? `${testid}-mas` : undefined}>
          {todas ? 'Ver menos' : `Ver los ${sobran} restantes`}
        </button>
      )}
    </div>
  )
}
