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
  const ahorro = (o.items ?? []).reduce((s, i) => s + (i.precio_lista != null ? (Number(i.precio_lista) - Number(i.unit_price ?? 0)) * Number(i.qty) : 0), 0)

  return (
    <dl className="resumen-venta" data-testid="resumen-venta">
      <div><dt>Cliente</dt><dd>{capitalizarNombre(cliente.name) || cliente.name || '—'}{dir?.phone ? <small>Tel. {dir.phone}</small> : null}</dd></div>
      <div><dt>Pago</dt><dd><span className={'pill ' + (pagado ? 'p-ok' : o.status === 'cancelled' ? 'p-neu' : 'p-warn')} data-testid="resumen-pago">{estadoPago}</span>{o.payment_method ? <small>{textoMetodoPago(o.payment_method)}</small> : null}</dd></div>
      <div><dt>Entrega</dt><dd data-testid="resumen-entrega">{comoLlega}{cuando ? <small>{cuando}</small> : null}</dd></div>
      <div><dt>{recoge ? 'Dónde recoge' : 'Dirección'}</dt><dd data-testid="resumen-direccion">{sinDireccion ? <span className="resumen-venta-falta">Falta la dirección</span> : dondeTexto || '—'}{dir?.contact ? <small>Recibe: {dir.contact}</small> : null}{dir?.refs ? <small>Ref.: {dir.refs}</small> : null}</dd></div>
      <div><dt>Factura</dt><dd data-testid="resumen-factura">{o.invoice_requested ? 'Sí, la pidió' : 'No'}</dd></div>
      {desc && <div><dt>Descuento</dt><dd data-testid="resumen-descuento">{textoDescuento(desc)}{ahorro > 0.004 ? <small>ahorra {moneyExacto(ahorro)} · {desc.motivo ?? ''}</small> : desc.motivo ? <small>{desc.motivo}</small> : null}</dd></div>}
      <div><dt>Total</dt><dd><b>{moneyExacto(total)}</b><small>{Number(o.shipping_cost ?? 0) > 0 ? `incluye envío ${moneyExacto(Number(o.shipping_cost))}` : 'envío sin costo'} · pedido el {fmtDateHora(o.created_at)}</small></dd></div>
    </dl>
  )
}
