// VISTAS DE UNA PANTALLA (5 dic 2026, «botones con lógica» parte 2). Cuando una pantalla tiene varias vistas que muestran
// cosas distintas (Ventas: Detalle / Resumen), se ven como secciones —texto con rayita (.subtabs)— y no como filtro.
// Los filtros de una lista siguen siendo etiquetas (.fchip / .seg).
import React from 'react'

export function Vistas<K extends string>({ opciones, valor, onCambio, etiqueta = 'Vistas', testid }: {
  opciones: ReadonlyArray<readonly [K, React.ReactNode]>; valor: K; onCambio: (k: K) => void; etiqueta?: string; testid?: string
}) {
  return (
    <div className="subtabs" role="tablist" aria-label={etiqueta} data-testid={testid}>
      {opciones.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={valor === k} onClick={() => onCambio(k)} data-testid={testid ? `${testid}-${k}` : undefined}>{l}</button>
      ))}
    </div>
  )
}
