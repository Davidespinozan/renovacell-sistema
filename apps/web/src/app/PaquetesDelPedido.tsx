// PAQUETES DEL PEDIDO (14 dic 2026, Alejandra y Alberto: «no sale muy claro cuántas piezas van en cada paquete, a qué
// nombre, etc.»). Un pedido con envíos extra se arma en varios paquetes: aquí cada uno en su tarjeta con a nombre de
// quién va, teléfono, domicilio completo, paquetería y las piezas exactas que lleva. Lo ven Ventas y Almacén igual.
import React from 'react'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { useProducts } from '../data/hooks/useProducts'
import { clienteDePedido } from '../data/mock/profiles'
import { entregaDelPedido, NOMBRE_PAQUETERIA } from '../data/ops/entrega'
import { extrasDe, lugarDe, nombrePaqueteriaExtra } from '../data/ops/enviosExtra'
import { formatAddress, orderAddress } from '../data/ops/shippingAddress'
import { capitalizarNombre } from '../lib/nombres'
import { cantidadVista } from '../lib/cajas'

interface Paquete { n: number; paqueteria: string; lugar: string; domicilio: string; refs: string | null; nombre: string; tel: string | null; lineas: Array<{ product_id: string; qty: number; nombre?: string | null }> }

export function paquetesDelPedido(o: OrderWithItems): Paquete[] {
  const extras = extrasDe(o)
  if (!extras.length) return []
  const e = entregaDelPedido(o.shipping_meta)
  const dir = orderAddress(o.shipping_meta, null)
  const cliente = capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name || 'Cliente'
  const resto = new Map<string, number>()
  for (const it of o.items ?? []) if (it.product_id) resto.set(it.product_id, (resto.get(it.product_id) ?? 0) + Number(it.qty))
  for (const x of extras) for (const l of x.lineas) resto.set(l.product_id, (resto.get(l.product_id) ?? 0) - Number(l.qty))
  const paqPrincipal = (e?.paqueteria && NOMBRE_PAQUETERIA[e.paqueteria]) || e?.texto || 'Paquetería'
  return [
    { n: 1, paqueteria: paqPrincipal, lugar: dir ? [dir.city, dir.state].filter(Boolean).join(', ') : '', domicilio: dir ? formatAddress(dir) : '', refs: dir?.refs ?? null,
      nombre: capitalizarNombre(dir?.contact ?? '') || cliente, tel: dir?.phone ?? null,
      lineas: [...resto.entries()].filter(([, q]) => q > 0).map(([product_id, qty]) => ({ product_id, qty })) },
    ...extras.map((x, i) => ({ n: i + 2, paqueteria: nombrePaqueteriaExtra(x.paqueteria) ?? paqPrincipal, lugar: lugarDe(x.address), domicilio: formatAddress(x.address),
      refs: x.address.refs ?? null, nombre: capitalizarNombre(x.contacto ?? '') || cliente, tel: x.address.phone ?? null, lineas: x.lineas.filter((l) => l.qty > 0) })),
  ]
}

export function PaquetesDelPedido({ o }: { o: OrderWithItems }) {
  const { data: products } = useProducts()
  const paquetes = paquetesDelPedido(o)
  if (!paquetes.length) return null
  const producto = (id: string) => products.find((p) => p.id === id)
  return (
    <div className="paq-pedido" data-testid="paquetes-pedido">
      <div className="paq-pedido-tit">Este pedido va en {paquetes.length} paquetes · se arma y se manda uno por domicilio</div>
      <div className="paq-pedido-lista">
        {paquetes.map((p) => (
          <div key={p.n} className="paq-card" data-testid={`paquete-${p.n}`}>
            <div className="paq-card-cab"><b>Paquete {p.n} de {paquetes.length}</b><span>{p.paqueteria}{p.lugar ? ` · ${p.lugar}` : ''}</span></div>
            <div className="paq-card-a">A nombre de <b>{p.nombre}</b>{p.tel ? ` · Tel. ${p.tel}` : ''}</div>
            <div className="paq-card-dir">{p.domicilio || 'Sin domicilio'}{p.refs ? ` · Ref.: ${p.refs}` : ''}</div>
            <div className="paq-card-lleva">Lleva:</div>
            <ul className="paq-card-prods">
              {p.lineas.map((l) => <li key={l.product_id}><b className="mono">{cantidadVista(producto(l.product_id), l.qty)}</b> {producto(l.product_id)?.name ?? l.nombre ?? 'Producto'}</li>)}
              {p.lineas.length === 0 && <li>Nada (revisar con Ventas)</li>}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}
