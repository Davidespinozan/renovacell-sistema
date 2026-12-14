// RESUMEN DE LA VENTA (7 dic 2026, Roberto: «dónde puedo entrar para revisar una venta y validar que puse correctamente
// todos los datos»). Arriba de los productos, todo lo que se capturó en un vistazo: cliente, pago, entrega (con fecha,
// horario y dirección o paquetería), factura y total. Solo lectura; para corregir están «Modificar pedido» y «Cambiar
// entrega» justo arriba.
import React from 'react'
import type { OrderWithItems } from '../data/hooks/useOrders'
import { useOrderMoney } from '../data/hooks/useMoney'
import { clienteDePedido } from '../data/mock/profiles'
import { entregaDelPedido, fechaCorta, NOMBRE_PAQUETERIA, promesaDe } from '../data/ops/entrega'
import { formatAddress, orderAddress } from '../data/ops/shippingAddress'
import { textoMetodoPago } from '../data/ops/money'
import { hoyNegocio } from '../data/periodo'
import { capitalizarNombre } from '../lib/nombres'
import { fmtDate, fmtDateHora, moneyExacto } from '../lib/format'
import { extrasDe, nombrePaqueteriaExtra } from '../data/ops/enviosExtra'   // ENVÍOS EXTRA (14 dic 2026, Alejandra)
import { useProducts } from '../data/hooks/useProducts'
import { descuentoDelPedido, textoDescuento } from '../data/ops/descuentos'   // DESCUENTOS (8 dic 2026)

export function ResumenVenta({ o }: { o: OrderWithItems }) {
  const { byOrder } = useOrderMoney()
  const d = byOrder[o.id]
  const cliente = clienteDePedido(o)
  const e = entregaDelPedido(o.shipping_meta)
  const dir = orderAddress(o.shipping_meta, null)
  const total = Number(o.total ?? 0)
  const cobrado = Number(d?.cobrado_neto ?? (o.payment_status === 'paid' ? total : 0))
  const saldo = Number(d?.saldo ?? (o.payment_status === 'paid' ? 0 : total))
  const pagado = o.payment_status === 'paid' || (d != null && saldo <= 0.004)
  const estadoPago = o.status === 'cancelled' ? 'Cancelado' : pagado ? 'Pagado' : cobrado > 0.004 ? `Abonado ${moneyExacto(cobrado)} · falta ${moneyExacto(saldo)}` : 'Por cobrar'
  const recoge = e?.tipo === 'recoge' || e?.tipo === 'mostrador'
  const comoLlega = !e ? 'Sin forma de entrega registrada'
    : e.tipo === 'foraneo' && e.paqueteria ? `Paquetería · ${NOMBRE_PAQUETERIA[e.paqueteria] ?? e.texto}` : e.texto
  const cuando = !e ? '' : e.horario?.fecha ? `${fechaCorta(e.horario.fecha)}, ${e.horario.inicio}${e.horario.fin ? `–${e.horario.fin}` : ''}` : promesaDe(e, hoyNegocio())
  const dondeTexto = recoge ? (e?.recoge ? `${e.recoge.lugar}${e.recoge.horario ? ` · ${e.recoge.horario}` : ''}` : 'En sucursal') : dir ? formatAddress(dir) : ''
  const sinDireccion = !recoge && !!e && !dir
  const desc = descuentoDelPedido(o.shipping_meta)
  // VARIOS PAQUETES (14 dic 2026, Alejandra: «¿hay manera de ver las 2 direcciones de mi pedido?»): un pedido que se
  // reparte en 2 o más envíos muestra cada paquete con su domicilio, paquetería y lo que lleva.
  const { data: products } = useProducts()
  const extras = extrasDe(o)
  const nombreDe = (id: string, n?: string | null) => products.find((x) => x.id === id)?.name ?? n ?? 'Producto'
  const resto: Record<string, number> = {}
  for (const it of o.items ?? []) if (it.product_id) resto[it.product_id] = (resto[it.product_id] ?? 0) + Number(it.qty)
  for (const x of extras) for (const l of x.lineas) resto[l.product_id] = (resto[l.product_id] ?? 0) - Number(l.qty)
  const lleva = (ls: Array<{ product_id: string; qty: number; nombre?: string | null }>) => ls.filter((l) => l.qty > 0).map((l) => `${l.qty} × ${nombreDe(l.product_id, l.nombre)}`).join(' · ')
  const paquetes = extras.length === 0 ? [] : [
    { n: 1, como: comoLlega, donde: dondeTexto, recibe: dir?.contact ?? null, tel: dir?.phone ?? null, lleva: lleva(Object.entries(resto).map(([product_id, qty]) => ({ product_id, qty }))) },
    ...extras.map((x, i) => ({ n: i + 2, como: `Paquetería · ${nombrePaqueteriaExtra(x.paqueteria) ?? nombrePaqueteriaExtra(e?.paqueteria) ?? 'por definir'}`, donde: formatAddress(x.address), recibe: x.contacto ?? null, tel: x.address.phone ?? null, lleva: lleva(x.lineas) })),
  ]
  const ahorro = (o.items ?? []).reduce((s, i) => s + (i.precio_lista != null ? (Number(i.precio_lista) - Number(i.unit_price ?? 0)) * Number(i.qty) : 0), 0)

  return (
    <dl className="resumen-venta" data-testid="resumen-venta">
      <div><dt>Cliente</dt><dd>{capitalizarNombre(cliente.name) || cliente.name || '—'}{dir?.phone ? <small>Tel. {dir.phone}</small> : null}</dd></div>
      <div><dt>Pago</dt><dd><span className={'pill ' + (pagado ? 'p-ok' : o.status === 'cancelled' ? 'p-neu' : 'p-warn')} data-testid="resumen-pago">{estadoPago}</span>{o.payment_method ? <small>{textoMetodoPago(o.payment_method)}</small> : null}</dd></div>
      <div><dt>Entrega</dt><dd data-testid="resumen-entrega">{comoLlega}{cuando ? <small>{cuando}</small> : null}</dd></div>
      <div><dt>{recoge ? 'Dónde recoge' : paquetes.length ? 'Dirección (paquete 1)' : 'Dirección'}</dt><dd data-testid="resumen-direccion">{sinDireccion ? <span className="resumen-venta-falta">Falta la dirección</span> : dondeTexto || '—'}{dir?.contact ? <small>Recibe: {dir.contact}</small> : null}{dir?.refs ? <small>Ref.: {dir.refs}</small> : null}</dd></div>
      <div><dt>Factura</dt><dd data-testid="resumen-factura">{o.invoice_requested ? 'Sí, la pidió' : 'No'}</dd></div>
      {desc && <div><dt>Descuento</dt><dd data-testid="resumen-descuento">{textoDescuento(desc)}{ahorro > 0.004 ? <small>ahorra {moneyExacto(ahorro)} · {desc.motivo ?? ''}</small> : desc.motivo ? <small>{desc.motivo}</small> : null}</dd></div>}
      {paquetes.length > 0 && (
        <div style={{ gridColumn: '1 / -1' }} data-testid="resumen-paquetes">
          <dt>Va en {paquetes.length} paquetes</dt>
          <dd>{paquetes.map((p) => (
            <div key={p.n} data-testid={`resumen-paquete-${p.n}`} style={{ marginTop: 6 }}>
              <b>Paquete {p.n}</b> · {p.como}
              <small>{p.donde || '—'}{p.recibe ? ` · Recibe: ${p.recibe}` : ''}{p.tel ? ` · Tel. ${p.tel}` : ''}</small>
              <small>Lleva: {p.lleva || '—'}</small>
            </div>
          ))}</dd>
        </div>
      )}
      <div><dt>Total</dt><dd><b>{moneyExacto(total)}</b><small>{Number(o.shipping_cost ?? 0) > 0 ? `incluye envío ${moneyExacto(Number(o.shipping_cost))}` : 'envío sin costo'} · pedido el {fmtDateHora(o.created_at)}</small></dd></div>
    </dl>
  )
}
