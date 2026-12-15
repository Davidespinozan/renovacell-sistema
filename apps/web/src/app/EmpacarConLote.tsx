// QUÉ SE EMPACA, CON SU LOTE (15 dic 2026, David: «mucho espacio desperdiciado»). Antes eran dos listas con los mismos
// productos («Productos a empacar» y «Lotes que se descuentan»); ahora es una: cada producto con el lote que se toma
// (sale primero el que caduca primero) y, si falta existencia, la línea en rojo. Mismo bloque en Inicio y en Pedidos.
import type { ReactNode } from 'react'
import type { Lot } from '../data/types'
import type { OrderWithItems } from '../data/store/ordersStore'
import { planSurtido, mapaEnCustodia } from '../data/ops/surtir'
import { cantidadQueSale } from '../data/ops/seguimiento'
import { cantidadVista, numeroVista } from '../lib/cajas'

type Prod = { name?: string | null } & Parameters<typeof numeroVista>[0]

export function EmpacarConLote({ o, lots, byId, conLotes, testid, aviso }: { o: OrderWithItems; lots: Lot[]; byId: Record<string, Prod | undefined>; conLotes: boolean; testid?: string; aviso?: ReactNode }) {
  const nombre = (id: string | null | undefined) => byId[id ?? '']?.name ?? 'Producto'
  if (!conLotes) {
    return (
      <div>
        <h4>Productos a empacar</h4>
        {o.items.filter((it) => cantidadQueSale(o, it) > 0).map((it) => <div key={it.id} className="hoy-detalle-prod"><b>{cantidadVista(byId[it.product_id ?? ''], cantidadQueSale(o, it))}</b> × {nombre(it.product_id)}</div>)}
        {aviso}
      </div>
    )
  }
  const planes = planSurtido(o, lots, mapaEnCustodia())
  return (
    <div data-testid={testid}>
      <h4>Productos a empacar <span className="hoy-lotes-nota">· con el lote que se toma (el que caduca primero)</span></h4>
      {planes.flatMap((pl) => pl.allocations.map((a) => (
        <div key={pl.item.id + a.lot.id} className="hoy-detalle-prod"><b>{numeroVista(byId[pl.item.product_id ?? ''], a.qty)}</b> × {nombre(pl.item.product_id)} · lote <span className="mono">{a.lot.lot_code}</span></div>
      )))}
      {planes.filter((pl) => pl.shortfall > 0).map((pl) => <div key={'f' + pl.item.id} className="hoy-detalle-prod hoy-detalle-falta" role="alert">Falta existencia: {numeroVista(byId[pl.item.product_id ?? ''], pl.shortfall)} × {nombre(pl.item.product_id)}</div>)}
      {aviso}
    </div>
  )
}

/** «Recibe» y «Tel» en un renglón; si son el mismo número, una sola vez. */
export function lineasRecibe(contacto?: string | null, tel?: string | null): string {
  const c = (contacto ?? '').trim(); const t = (tel ?? '').trim()
  const dig = (x: string) => x.replace(/\D/g, '').slice(-10)
  if (c && t && dig(c) && dig(c) === dig(t)) return `\nRecibe y tel: ${t}`
  return [c && `Recibe: ${c}`, t && `Tel: ${t}`].filter(Boolean).map((x) => `\n${x}`).join('')
}
