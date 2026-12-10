import React from 'react'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { esComplemento, folioOriginal, parcialDe } from '../data/ops/seguimiento'
import { reenvioDeCambio } from '../data/ops/cambios'

// ENTREGAS PARCIALES (4 dic 2026): qué falta de este pedido (y en qué folio va) o de qué pedido es lo que faltaba.
export function AvisoParcial({ o, nombre }: { o: OrderWithItems; nombre: (productId: string) => string }) {
  const p = parcialDe(o)
  if (p?.faltan?.length) return <div className="hoy-le-toca" data-testid="aviso-parcial">Salió incompleto. Falta: {p.faltan.map((f) => `${f.faltan} × ${nombre(f.product_id)}`).join(', ')} — va en <b>{p.folio}</b>, sin costo, cuando llegue.</div>
  const rc = reenvioDeCambio(o)   // CAMBIO DE PRODUCTO (10 dic 2026)
  if (rc) return <div className="hoy-le-toca" data-testid="aviso-cambio">Es el <b>cambio de producto</b> del pedido <b>{rc.de}</b>: mismas piezas, nuevas.{rc.juntoCon ? <> Va en la <b>misma caja que {rc.juntoCon}</b>: prepáralo antes de que ese salga.</> : ''} No se factura aparte.</div>
  if (esComplemento(o)) return <div className="hoy-le-toca" data-testid="aviso-complemento">Es lo que faltaba del pedido <b>{folioOriginal(o)}</b>. Sale sin costo por la misma forma de entrega; no se factura aparte.</div>
  return null
}
