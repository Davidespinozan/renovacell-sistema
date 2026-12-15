// AYUDA EN UN «?» (15 dic 2026, David: «las preguntas resuelven la duda pero estorban mucho»). Las explicaciones de
// cada pantalla («Cómo funciona», «¿Cómo entra el inventario?») ya no ocupan renglones arriba del contenido: se
// juntan en un solo ícono «?» junto al título de la cabecera, que abre una tarjeta flotante.
// Si no hay cabecera (pruebas, vistas sueltas), cada ayuda se ve en su lugar como antes.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { HelpCircle, X } from 'lucide-react'

interface Entrada { id: number; titulo: string; contenido: React.ReactNode }
let entradas: Entrada[] = []
const oyentes = new Set<() => void>()
let siguiente = 1
let barras = 0   // cuántas cabeceras con «?» hay montadas
const avisar = () => oyentes.forEach((f) => f())

export function hayBarraAyuda() { return barras > 0 }

/** Registra una ayuda en el «?» de la cabecera mientras la pantalla esté montada. Devuelve false si no hay cabecera. */
export function useAyudaPantalla(titulo: string, contenido: React.ReactNode, activa = true): boolean {
  const id = useRef(0)
  if (!id.current) id.current = siguiente++
  useEffect(() => {
    if (!activa) return
    const e = { id: id.current, titulo, contenido }
    const i = entradas.findIndex((x) => x.id === e.id)
    entradas = i >= 0 ? entradas.map((x) => (x.id === e.id ? e : x)) : [...entradas, e]
    avisar()
  })
  useEffect(() => () => { entradas = entradas.filter((x) => x.id !== id.current); avisar() }, [])
  return activa && barras > 0
}

const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }
const leer = () => entradas

/** El «?» de la cabecera. Solo aparece si la pantalla tiene algo que explicar. */
export function AyudaBarra() {
  if (barras === 0) barras = 1   // se marca al pintar (antes que el contenido) para que las pantallas no la pinten abajo
  useEffect(() => { barras = Math.max(barras, 1); return () => { barras = 0 } }, [])
  const lista = useSyncExternalStore(suscribir, leer, leer)
  const [abierta, setAbierta] = useState(false)
  const caja = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!abierta) return
    const fuera = (e: MouseEvent) => { if (caja.current && !caja.current.contains(e.target as Node)) setAbierta(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierta(false) }
    document.addEventListener('mousedown', fuera); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc) }
  }, [abierta])
  useEffect(() => { if (!lista.length) setAbierta(false) }, [lista.length])
  if (!lista.length) return null
  return (
    <span className="ayuda-barra" ref={caja}>
      <button type="button" className="ayuda-btn" aria-expanded={abierta} aria-label="Cómo funciona esta pantalla" title="Cómo funciona esta pantalla" onClick={() => setAbierta((v) => !v)} data-testid="ayuda-barra">
        <HelpCircle size={17} />
      </button>
      {abierta && (
        <div className="ayuda-pop" role="dialog" aria-label="Cómo funciona esta pantalla" data-testid="ayuda-pop">
          <button type="button" className="ayuda-cerrar" aria-label="Cerrar" onClick={() => setAbierta(false)}><X size={15} /></button>
          {lista.map((e) => (
            <div key={e.id} className="ayuda-sec">
              <b>{e.titulo}</b>
              <div className="ayuda-txt">{e.contenido}</div>
            </div>
          ))}
        </div>
      )}
    </span>
  )
}
