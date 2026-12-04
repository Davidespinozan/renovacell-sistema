import React from 'react'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { esComplemento, folioOriginal, parcialDe } from '../data/ops/seguimiento'

// ENTREGAS PARCIALES (4 dic 2026): qué falta de este pedido (y en qué folio va) o de qué pedido es lo que faltaba.
export function AvisoParcial({ o, nombre }: { o: OrderWithItems; nombre: (productId: string) => string }) {
  const p = parcialDe(o)
  if (p?.faltan?.length) return <div className="hoy-le-toca" data-testid="aviso-parcial">Salió incompleto. Falta: {p.faltan.map((f) => `${f.faltan} × ${nombre(f.product_id)}`).join(', ')} — va en <b>{p.folio}</b>, sin costo, cuando llegue.</div>
  if (esComplemento(o)) return <div className="hoy-le-toca" data-testid="aviso-complemento">Es lo que faltaba del pedido <b>{folioOriginal(o)}</b>. Sale sin costo por la misma forma de entrega; no se factura aparte.</div>
  return null
}
