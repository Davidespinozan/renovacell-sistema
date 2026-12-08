// FILTRO POR PAQUETERÍA (4 dic 2026 en Preparar; 8 dic 2026 David: «en donde aplique pon así también»). Botones
// Todos · DHL · Estafeta · Local (chofer) · ETN… con cuántos hay de cada uno. Mismo componente en Preparar, Por enviar,
// Seguimiento e Inicio de Almacén. DHL, Estafeta y Local siempre aparecen (aunque estén en 0) para que no «brinquen».
import React from 'react'

export interface MedioChip { nombre: string; rango: number }
const FIJOS: MedioChip[] = [{ nombre: 'DHL', rango: 0 }, { nombre: 'Estafeta', rango: 1 }, { nombre: 'Local (chofer)', rango: 2 }]
export function chipsPaqueteria<T>(items: T[], medioDe: (x: T) => MedioChip, fijos: MedioChip[] = FIJOS): Array<{ nombre: string; n: number }> {
  const m = new Map<string, { rango: number; n: number }>(fijos.map((f) => [f.nombre, { rango: f.rango, n: 0 }]))
  items.forEach((x) => { const c = medioDe(x); const ya = m.get(c.nombre); if (ya) ya.n += 1; else m.set(c.nombre, { rango: c.rango, n: 1 }) })
  return [...m.entries()].sort((a, b) => a[1].rango - b[1].rango || b[1].n - a[1].n).map(([nombre, c]) => ({ nombre, n: c.n }))
}
export function FiltroPaqueteria<T>({ items, medioDe, valor, onCambio, testid, fijos }: {
  items: T[]; medioDe: (x: T) => MedioChip; valor: string; onCambio: (v: string) => void; testid: string; fijos?: MedioChip[]
}) {
  const chips = chipsPaqueteria(items, medioDe, fijos)
  return (
    <div className="hoy-filtros" role="group" aria-label="Por paquetería" data-testid={testid}>
      <button type="button" className={'fchip' + (valor === 'todos' ? ' on' : '')} aria-pressed={valor === 'todos'} onClick={() => onCambio('todos')} data-testid={`${testid}-todos`}>Todos <b>{items.length}</b></button>
      {chips.map((c) => (
        <button key={c.nombre} type="button" className={'fchip' + (valor === c.nombre ? ' on' : '')} aria-pressed={valor === c.nombre} onClick={() => onCambio(c.nombre)} data-testid={`${testid}-${c.nombre}`}>{c.nombre} <b>{c.n}</b></button>
      ))}
    </div>
  )
}
