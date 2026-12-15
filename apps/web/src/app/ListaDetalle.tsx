// LISTA + DETALLE (27 nov 2026, «sistema sencillo por rol»): el patrón del Inicio de Almacén, para las demás pantallas
// que tenían una tarjeta grande por pedido. Los pedidos van en renglones cortos; en computadora el elegido se abre al
// lado y en el celular debajo de su renglón (uno a la vez). El primero —el que sale antes— ya viene abierto: es el
// siguiente por hacer. El contenido del detalle lo pone cada pantalla: aquí no hay lógica de negocio.
import React, { useState } from 'react'
import { useAnchoMinimo } from './useAnchoMinimo'
import { Icon } from './icons'

export interface Renglon {
  titulo: React.ReactNode
  sub?: React.ReactNode
  /** Tercera línea, corta (p. ej. cuándo sale). `aviso` la pinta en tono de atención. */
  nota?: React.ReactNode
  aviso?: boolean
  pill?: { texto: string; clase: string }
  /** Control a la izquierda del renglón (p. ej. la casilla para elegir varios). */
  antes?: React.ReactNode
}

/** Tramos consecutivos con el mismo grupo (la lista viene ordenada por grupo). */
function bloques<T>(items: T[], grupo: (x: T) => string): Array<{ g: string | null; xs: T[] }> {
  const out: Array<{ g: string | null; xs: T[] }> = []
  for (const x of items) { const g = grupo(x); const u = out[out.length - 1]; if (u && u.g === g) u.xs.push(x); else out.push({ g, xs: [x] }) }
  return out
}

export function ListaDetalle<T>({ items, clave, renglon, detalle, testid = 'md', etiqueta = 'Pedido elegido', grupo }: {
  /** Encabezado de grupo (la lista debe venir ordenada por grupo): se pinta cuando cambia. */
  grupo?: (x: T) => string
  items: T[]
  clave: (x: T) => string
  renglon: (x: T) => Renglon
  detalle: (x: T) => React.ReactNode
  testid?: string
  etiqueta?: string
}) {
  const ancho = useAnchoMinimo(1000)
  // undefined = todavía no elige (se abre el primero); null = lo cerró a propósito (solo en el celular).
  const [sel, setSel] = useState<string | null | undefined>(undefined)
  const claves = items.map(clave)
  const elegida = sel === null && !ancho ? null : sel && claves.includes(sel) ? sel : claves[0] ?? null
  const item = items.find((x) => clave(x) === elegida) ?? null
  const tocar = (k: string) => setSel(!ancho && elegida === k ? null : k)   // en el celular, tocar el abierto lo cierra

  return (
    <div className={'hoy-md' + (ancho ? '' : ' hoy-md--solo')} data-testid={testid}>
      {/* 15 dic 2026 (David: «separación ligera entre secciones en vez de un cuadro grandote»): con grupos, cada grupo es
          su propio recuadro, con su título claro arriba y un respiro entre uno y otro. */}
      <div className={grupo ? 'md-bloques' : 'tasklist hoy-lista'} data-testid={`${testid}-lista`}>
        {(grupo ? bloques(items, grupo) : [{ g: null as string | null, xs: items }]).map(({ g, xs }) => {
          const filas = xs.map((x) => {
          const k = clave(x); const r = renglon(x); const abierta = elegida === k
          const cuerpo = (
            <>
              <span className="taskrow-tx">
                <span className="taskrow-t">{r.titulo}</span>
                {r.sub && <span className="taskrow-d">{r.sub}</span>}
                {r.nota && <span className={'taskrow-d' + (r.aviso ? ' hoy-renglon-atraso' : '')}>{r.nota}</span>}
              </span>
              {r.pill && <span className={'pill ' + r.pill.clase}>{r.pill.texto}</span>}
              <span className="taskrow-ch" aria-hidden><Icon name="chevronRight" /></span>
            </>
          )
          const clases = 'taskrow hoy-renglon md-renglon' + (abierta ? ' hoy-renglon--sel' : '')
          return (
            <React.Fragment key={k}>
              {r.antes
                ? <div className={clases + ' md-renglon--con'} data-testid={`${testid}-fila-${k}`}>{r.antes}<button type="button" className="md-abrir" aria-pressed={abierta} onClick={() => tocar(k)} data-testid={`${testid}-abrir-${k}`}>{cuerpo}</button></div>
                : <button type="button" className={clases} aria-pressed={abierta} onClick={() => tocar(k)} data-testid={`${testid}-abrir-${k}`}>{cuerpo}</button>}
              {!ancho && abierta && <div className="md-abierto" data-testid={`${testid}-detalle`}>{detalle(x)}</div>}
            </React.Fragment>
          )
          })
          return grupo
            ? <div key={g ?? ''} className="tasklist hoy-lista md-bloque"><div className="md-grupo" data-testid={`${testid}-grupo`}>{g} <span className="md-grupo-n">· {xs.length}</span></div>{filas}</div>
            : <React.Fragment key="todo">{filas}</React.Fragment>
        })}
      </div>
      {ancho && (
        <aside className="card hoy-detalle md-detalle" aria-label={etiqueta} data-testid={`${testid}-detalle`}>
          {item ? detalle(item) : null}
        </aside>
      )}
    </div>
  )
}
