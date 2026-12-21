// Surtido (FEFO): toma un pedido pendiente del store compartido y lo surte
// asignando lotes por caducidad ascendente. Al confirmar, descuenta lotes,
// registra movimientos y mueve el pedido a Empacado (se ve en el Portal).
import { PaquetesDelPedido, paquetesDelPedido } from '../../app/PaquetesDelPedido'
import { EmpacarConLote, lineasRecibe } from '../../app/EmpacarConLote'
import { ContactoCliente } from '../../app/ContactoCliente'
import { Vacio } from '../../app/EmptyState'
import { recargarInventario } from '../../data/store/lotsStore'
import React, { useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { PageHead } from '../../app/PageHead'
import { fmtDate } from '../../lib/format'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { planSurtido, canFulfill, surtirPedido, mapaEnCustodia, parcialPosible, recortarPlan, piezasQueSalen, piezasQueFaltan, surtirParcial, type ItemPlan } from '../../data/ops/surtir'
import { esComplemento, folioOriginal } from '../../data/ops/seguimiento'   // ENTREGAS PARCIALES
import { reenvioDeCambio } from '../../data/ops/cambios'
import { VerHistoriaCambio } from '../../app/CambiosPedido'   // CAMBIO DE PRODUCTO (10 dic 2026)
import { useOpId } from '../../data/hooks/useOpId'
import { isSurtible, cantidadQueSale, siFaltaDe } from '../../data/ops/seguimiento'
import { AvisoParcial } from '../../app/AvisoParcial'
import { FiltroPaqueteria } from '../../app/FiltroPaqueteria'   // 8 dic · mismo filtro en todas las listas
import { entregaDelPedido, esperaSalida, fechaCorta, salidaDePedido, grupoDePreparar, medioDePreparar } from '../../data/ops/entrega'
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { ListaDetalle } from '../../app/ListaDetalle'
import { capitalizarNombre } from '../../lib/nombres'
import { formatAddress, lugarCorto, orderAddress } from '../../data/ops/shippingAddress'
import { hoyNegocio, sumarDias } from '../../data/periodo'
import { ProgramarSalida } from '../../app/ProgramarSalida'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { creditoAbierto, creditoVencido } from '../../data/ops/moneyView'
import type { ProductSafe } from '../../data/types'
import { cantidadVista, esMediaCaja, numeroVista } from '../../lib/cajas'
import { clienteDePedido } from '../../data/mock/profiles'   // el nombre del cliente junto al folio (Almacén lo pidió)
import { ocultoEnAlmacen, useNotasAbiertas } from '../../data/ops/notasPedido'
import { MarcaNota, NotasDelPedido } from '../../app/NotasDelPedido'
import { EntregaPill, ordenarPorSalida } from '../packing/Cola'
import { GuiaAntesDeEmpacar, guiaAntesDeEmpacar } from '../packing/GuiaAntesDeEmpacar'
import { useShipments } from '../../data/hooks/useShipments'   // HORA DE SALIDA (26 nov 2026): cuándo sale cada pedido, lo primero arriba
// SOBRE PEDIDO (26 nov 2026): el pedido se vendió sin existencia y espera mercancía.
const CLAVE_PROG_ABIERTO = 'rc_surtido_agendados_abierto'
const esSobrePedido = (o: { shipping_meta?: unknown }) => (((o.shipping_meta as { sobre_pedido?: unknown[] } | null)?.sobre_pedido) ?? []).length > 0

export function Surtido() {
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: products } = useProducts()
  const { data: lots } = useLots()
  const [active, setActive] = useState<OrderWithItems | null>(null)
  const { data: envios } = useShipments()   // GUÍA ANTES DE EMPACAR · saber si ya trae guía
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batchResult, setBatchResult] = useState<{ ok: number; fail: number; errors: string[] } | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const corte = useCorteEntrega()
  const notas = useNotasAbiertas()   // NOTAS DEL PEDIDO (7 dic 2026): con «No darle salida» no se prepara ni entra al lote

  const byId = useMemo(() => {
    const m: Record<string, ProductSafe | undefined> = {}
    products.forEach((p) => (m[p.id] = p))
    return m
  }, [products])

  // POR GRUPO (4 dic 2026, Alberto): DHL, Estafeta, Local… y dentro de cada uno por fecha de salida (orden estable).
  const pending = useMemo(() => { const hoy = hoyNegocio(); return ordenarPorSalida(orders.filter((o) => isSurtible(o, byOrder[o.id]) && !ocultoEnAlmacen(notas[o.id], o.status)))   // DETENIDOS (18 dic): no se muestran
    .map((o) => ({ o, g: grupoDePreparar(entregaDelPedido(o.shipping_meta) as never, hoy) })).sort((a, b) => (a.g.orden < b.g.orden ? -1 : a.g.orden > b.g.orden ? 1 : 0)).map((x) => x.o) }, [orders, byOrder, notas])
  // FILTRO POR PAQUETERÍA (4 dic 2026, Alberto): botones DHL / Estafeta / Local (y los demás medios que haya) arriba de la
  // lista; «Todos» por omisión. El filtro también limita «Seleccionar todos» y el lote.
  const [medio, setMedio] = useState<string>('todos')
  const medioDe = (o: OrderWithItems) => medioDePreparar(entregaDelPedido(o.shipping_meta) as never)
  const visibles = medio === 'todos' ? pending : pending.filter((o) => medioDe(o).nombre === medio)
  // SALIDA PROGRAMADA · pagados que salen después de mañana: aún no se preparan (aparecen aquí un día antes).
  const manana = sumarDias(hoyNegocio(), 1)
  const programados = useMemo(() => orders.filter((o) => (byOrder[o.id]?.liberado ?? o.payment_status === 'paid') && !ocultoEnAlmacen(notas[o.id], o.status) && !['packed', 'shipped', 'delivered', 'fulfilled', 'cancelled'].includes(o.status ?? '')
    && esperaSalida(entregaDelPedido(o.shipping_meta), manana)).sort((a, b) => (entregaDelPedido(a.shipping_meta)?.salida ?? '') < (entregaDelPedido(b.shipping_meta)?.salida ?? '') ? -1 : 1), [orders, byOrder, notas, manana])
  // AGENDADOS (18 dic 2026, Alberto: «ese cuadro enorme no se puede contraer, no me dice qué trae y al darle clic no me
  // lleva a nada»): plegado por omisión (se recuerda), agrupado por día de salida, cada renglón dice qué lleva y al
  // tocarlo se abre el mismo detalle que los pedidos de hoy.
  // 18 dic 2026 (Alberto: «en Pedidos no puedo ver los pedidos de próximas fechas»): arranca ABIERTO; si lo cierras, se recuerda.
  const [progAbierto, setProgAbierto] = useState<boolean>(() => { try { return localStorage.getItem(CLAVE_PROG_ABIERTO) !== '0' } catch { return true } })
  const alternarProg = () => setProgAbierto((v) => { try { if (v) localStorage.setItem(CLAVE_PROG_ABIERTO, '0'); else localStorage.removeItem(CLAVE_PROG_ABIERTO) } catch { /* sin almacenamiento */ } return !v })
  const piezasProg = programados.reduce((n, o) => n + o.items.reduce((a, it) => a + it.qty, 0), 0)
  const queLleva = (o: OrderWithItems): string => {
    const xs = o.items.map((it) => `${it.qty} × ${byId[it.product_id ?? '']?.name ?? 'Producto'}`)
    return xs.length > 3 ? `${xs.slice(0, 3).join(' · ')} · +${xs.length - 3} más` : xs.join(' · ')
  }

  // ¿Cada pedido pendiente se puede surtir por COMPLETO con el stock actual? Solo
  // esos entran al surtido en lote (los que no, se abren uno a uno para ver el detalle).
  const fulfillable = useMemo(() => {
    const m: Record<string, boolean> = {}
    ;[...pending, ...programados].forEach((o) => { m[o.id] = canFulfill(planSurtido(o, lots, mapaEnCustodia())) })
    return m
  }, [pending, programados, lots])

  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  })

  const enLote = (o: OrderWithItems) => fulfillable[o.id] && !notas[o.id]?.esperar   // con «No darle salida» no entra al lote
  const selIds = visibles.filter((o) => selected.has(o.id) && enLote(o)).map((o) => o.id)
  const selUnits = pending
    .filter((o) => selIds.includes(o.id))
    .reduce((sum, o) => sum + o.items.reduce((a, it) => a + it.qty, 0), 0)
  const allFulfillable = visibles.filter(enLote).map((o) => o.id)

  const selectAll = () => setSelected(new Set(allFulfillable))
  const clearSel = () => setSelected(new Set())

  // Surte cada pedido seleccionado EN SECUENCIA, esperando la confirmación del servidor
  // de cada uno (W1: sin éxito optimista). Tras cada surtido se recarga el inventario, así
  // que el siguiente pedido re-planea contra el stock real. Un reintento de un pedido que
  // sí se aplicó lo rechaza el servidor (ya empacado): no hay doble descuento.
  const surtirLote = async () => {
    if (batchBusy) return
    setBatchBusy(true)
    let ok = 0, fail = 0
    const errors: string[] = []
    let primero = true
    for (const o of pending.filter((x) => selIds.includes(x.id))) {
      // AUDITORÍA · antes de planear el siguiente pedido se ESPERA el inventario real (antes se planeaba con el lote ya gastado)
      if (!primero) await recargarInventario().catch(() => {})
      primero = false
      const r = await surtirPedido(o)
      if (r.ok) ok += 1
      else { fail += 1; errors.push(`${o.external_ref ?? o.id}: ${r.error ?? 'no se pudo preparar'}`) }
    }
    setBatchResult({ ok, fail, errors })
    setSelected(new Set())
    setBatchBusy(false)
  }

  // El detalle del pedido: el mismo para los de hoy y para los agendados (al tocar uno, se ve todo el pedido).
  const detallePedido = (o: OrderWithItems, programado = false) => {
    const canDo = fulfillable[o.id]
    return (
      <div className="hoy-detalle-cuerpo" data-testid={`surtido-detalle-${o.id}`}>
        <div className="hoy-detalle-cab">
          <div className="hoy-detalle-nombre" data-testid="surtido-cliente">{capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name}</div>
          <div className="hoy-detalle-sub">
            <span className="mono">{o.external_ref}</span>
            {(() => {
              // Un pedido liberado por CRÉDITO no está pagado: se surte, pero Almacén lo ve.
              const d = byOrder[o.id]
              if (!d || !creditoAbierto(d)) return null
              return <span className={'pill ' + (creditoVencido(d) ? 'p-dang' : 'p-warn')} title={`Saldo ${d.saldo}`}>
                {creditoVencido(d) ? 'Crédito vencido' : 'A crédito · sin pagar'}
              </span>
            })()}
            {!canDo && (esSobrePedido(o) ? <span className="pill p-warn" data-testid="surtido-esperando">Esperando mercancía · sobre pedido</span> : <span className="pill p-dang">Sin stock suficiente</span>)}
            {canDo && esSobrePedido(o) && <span className="pill p-ok" data-testid="surtido-ya-llego">Sobre pedido · ya llegó, se puede surtir</span>}
            {esComplemento(o) && (reenvioDeCambio(o) ? <span className="pill p-blue" data-testid="surtido-cambio">Cambio de producto de {folioOriginal(o)}{reenvioDeCambio(o)?.juntoCon ? ` · va en la misma caja que ${reenvioDeCambio(o)?.juntoCon}` : ''}</span>
              : <span className="pill p-blue" data-testid="surtido-complemento">Lo que faltaba de {folioOriginal(o)} · se envía sin costo</span>)}
            {reenvioDeCambio(o) && <VerHistoriaCambio orderId={o.id} />}
          </div>
        </div>
        <EntregaPill e={entregaDelPedido(o.shipping_meta)} pedidoEl={o.created_at} porDefinir={!!notas[o.id]?.porDefinir} />
        {/* GUÍA ANTES DE EMPACAR (21 dic 2026, Alberto): él la carga aquí; a Blanca le sale que ya está cargada. */}
        <GuiaAntesDeEmpacar o={o} bloqueado={!!notas[o.id]?.esperar} />
        <div className="hoy-detalle-dos">
        {/* 15 dic 2026 (David): las notas van abajo, junto a los productos (al lado de la dirección o los paquetes), para ver todo el pedido de una. */}
        <div className="hoy-detalle-col">
          <EmpacarConLote o={o} lots={lots} byId={byId} conLotes testid={`surtido-lotes-${o.id}`} aviso={<AvisoParcial o={o} nombre={(id) => byId[id]?.name ?? 'Producto'} />} />
          <NotasDelPedido orderId={o.id} />
        </div>
        <div className="hoy-detalle-col">
        {(() => {
          const ent = entregaDelPedido(o.shipping_meta); const dir = orderAddress(o.shipping_meta, null)
          const recoge = ent?.tipo === 'recoge' || ent?.tipo === 'mostrador'
          if (paquetesDelPedido(o).length) return <PaquetesDelPedido o={o} />
          return (
            <div>
              <h4>{recoge ? 'Entrega' : 'Dirección'}</h4>
              <div className="hoy-detalle-dir">{recoge ? ent?.texto : dir ? formatAddress(dir) : <span style={{ color: 'var(--warn)' }}>Sin dirección en el pedido</span>}{dir?.refs ? `\nRef.: ${dir.refs}` : ''}{lineasRecibe(dir?.contact, dir?.phone)}</div>
            </div>
          )
        })()}
        <ContactoCliente orderId={o.id} />
        </div>
        </div>
        {programado ? (
          // AGENDADO (18 dic 2026): aquí se cambia la fecha; prepararlo antes de tiempo queda a la mano.
          <div className="hoy-detalle-accion surtido-prog-accion">
            <ProgramarSalida orderId={o.id} folio={o.external_ref} entrega={entregaDelPedido(o.shipping_meta)} />
            {canDo && <button className="btn ghost" type="button" onClick={() => setActive(o)} data-testid={`surtido-prog-preparar-${o.id}`}>
              <Icon name="layers" /> Preparar antes de tiempo
            </button>}
          </div>
        ) : (
        <div className="hoy-detalle-accion">
          {notas[o.id]?.esperar
            ? <span className="hoy-le-toca hoy-le-toca--esperar" data-testid={`surtido-esperar-${o.id}`}>Ventas pidió <b>no darle salida</b> todavía. Lee la nota; cuando se pueda, toca «Ya se puede dar salida».</span>
            : <button className="btn" type="button" onClick={() => setActive(o)} data-testid={`surtido-preparar-${o.id}`}>
            <Icon name="layers" /> Preparar este pedido
          </button>}
        </div>
        )}
      </div>
    )
  }
  return (
    <div className="grid" style={{ gap: 16 }}>
      <PageHead title="Preparar pedidos">
        Pedidos que ya se pagaron y están listos para preparar. Marca varios para
        prepararlos de una vez, o abre uno para ver de qué lote tomar cada producto (siempre
        el que caduca primero). Al confirmar se descuenta el inventario.
      </PageHead>

      {batchResult && (
        <div className="sysnote" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="check" />
          <span style={{ flex: 1 }}>
            Preparaste <b>{batchResult.ok}</b> {batchResult.ok === 1 ? 'pedido' : 'pedidos'}.{' '}
            {batchResult.fail > 0 && <span style={{ color: 'var(--warn)' }}>{batchResult.fail} no se pudieron preparar y quedaron pendientes.</span>}
            {batchResult.errors.map((e) => <span key={e} style={{ display: 'block', fontSize: 12, color: 'var(--danger)' }}>{e}</span>)}
          </span>
          <button className="mclose" type="button" aria-label="Cerrar" onClick={() => setBatchResult(null)}><Icon name="x" /></button>
        </div>
      )}

      {selIds.length > 0 && (
        <div className="card" style={{ position: 'sticky', top: 74, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '14px 18px', borderColor: 'var(--green-deep)' }}>
          <span style={{ fontWeight: 600 }}>{selIds.length} {selIds.length === 1 ? 'seleccionado' : 'seleccionados'}</span>
          <span className="mono" style={{ color: 'var(--ink-3)' }}>{selUnits} u</span>
          <button className="btn ghost sm" type="button" onClick={clearSel}>Limpiar</button>
          <button className="btn" type="button" style={{ marginLeft: 'auto' }} onClick={surtirLote} disabled={batchBusy}>
            <Icon name="layers" /> {batchBusy ? 'Preparando…' : 'Preparar seleccionados'}
          </button>
        </div>
      )}

      {pending.length === 0 ? (
        <Vacio icono="check" titulo="No hay pedidos por preparar." pista="Todo al día." />
      ) : (
        <>
          <div className="surtido-barra">
            <FiltroPaqueteria items={pending} medioDe={medioDe} valor={medio} onCambio={setMedio} testid="surtido-medio" />
            {allFulfillable.length > 1 && selIds.length === 0 && (
              <button className="btn ghost sm" type="button" onClick={selectAll}>
                <Icon name="check" /> Seleccionar los que tienen existencia ({allFulfillable.length})
              </button>
            )}
          </div>
          {visibles.length === 0 && <Vacio icono="check" titulo={`No hay pedidos de ${medio} por preparar.`} pista="Toca «Todos» para ver los demás." />}
          {/* LISTA + DETALLE (27 nov 2026): antes era una tarjeta grande por pedido, con el mismo botón repetido. Ahora los
              pedidos van en renglones cortos y el elegido se abre al lado (en el celular, debajo de su renglón). La casilla
              para surtir varios de una vez sigue en cada renglón. */}
          <ListaDetalle
            testid="surtido" items={visibles} clave={(o) => o.id}
            grupo={(o) => grupoDePreparar(entregaDelPedido(o.shipping_meta) as never, hoyNegocio()).titulo}
            renglon={(o) => {
              const canDo = fulfillable[o.id]; const e = entregaDelPedido(o.shipping_meta); const sal = e ? salidaDePedido(e, hoyNegocio(), corte) : null
              const d = orderAddress(o.shipping_meta, null)
              const lugar = e?.tipo === 'recoge' || e?.tipo === 'mostrador' ? 'Recoge en sucursal' : lugarCorto(d)
              return {
                titulo: capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name,
                sub: <>{notas[o.id] && !notas[o.id].esperar && <><MarcaNota r={notas[o.id]} />{' '}</>}<span className="mono">{o.external_ref}</span> · {o.items.length} producto{o.items.length === 1 ? '' : 's'}{lugar ? ` · ${lugar}` : ''}</>,
                // 15 dic 2026 (David): el grupo ya dice paquetería y cuándo sale; el renglón no lo repite (2 renglones, no 3).
                nota: undefined,
                aviso: sal?.cuando === 'atrasado',
                pill: notas[o.id]?.esperar ? { texto: 'No darle salida', clase: 'p-dang' } : !canDo ? (esSobrePedido(o) ? { texto: 'Espera mercancía', clase: 'p-warn' } : { texto: 'Sin stock', clase: 'p-dang' }) : guiaAntesDeEmpacar(o, envios) ? { texto: 'Por preparar · ya tiene guía', clase: 'p-warn' } : { texto: 'Por preparar', clase: 'p-warn' },
                antes: canDo && !notas[o.id]?.esperar ? <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Seleccionar ${o.external_ref}`} className="md-casilla" /> : <span className="md-casilla md-casilla--no" aria-hidden />,
              }
            }}
            detalle={(o) => detallePedido(o)}
          />
        </>
      )}

      {programados.length > 0 && (
        <section className="card surtido-prog" data-testid="surtido-programados">
          <button type="button" className="surtido-prog-cab" onClick={alternarProg} aria-expanded={progAbierto} data-testid="surtido-programados-alternar">
            <span className="surtido-prog-t">Agendados para salir más adelante</span>
            <span className="surtido-prog-n">{programados.length} {programados.length === 1 ? 'pedido' : 'pedidos'} · {piezasProg} pzas</span>
            <Icon name="chevronRight" />
          </button>
          {progAbierto && (
            <ListaDetalle
              testid="surtido-prog" items={programados} clave={(o) => o.id} etiqueta="Pedido agendado"
              grupo={(o) => `Sale el ${fechaCorta(entregaDelPedido(o.shipping_meta)?.salida) || 'día por definir'}`}   // la lista suma «· N»
              renglon={(o) => ({
                titulo: capitalizarNombre(clienteDePedido(o).name) || clienteDePedido(o).name,
                sub: <><span className="mono">{o.external_ref}</span> · {queLleva(o)}</>,
                pill: fulfillable[o.id] ? undefined : (esSobrePedido(o) ? { texto: 'Espera mercancía', clase: 'p-warn' } : { texto: 'Sin stock', clase: 'p-dang' }),
              })}
              detalle={(o) => detallePedido(o, true)}
            />
          )}
        </section>
      )}

      {active && <SurtirModal order={active} productsById={byId} onClose={() => setActive(null)} />}
    </div>
  )
}

export function SurtirModal({
  order, productsById, onClose,
}: {
  order: OrderWithItems
  productsById: Record<string, ProductSafe | undefined>
  onClose: () => void
}) {
  const { data: lots } = useLots()
  const [done, setDone] = useState(false)
  const [parcial, setParcial] = useState<{ folio: string | null; faltan: number } | null>(null)   // ENTREGAS PARCIALES
  const [confirmaParcial, setConfirmaParcial] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { opId } = useOpId() // misma intención ⇒ mismo op_id en cada reintento

  const planBase = useMemo(() => planSurtido(order, lots, mapaEnCustodia()), [order, lots])
  // ENTREGAR MENOS (4 dic 2026, Alberto): el sistema ve existencia (lotes POR CAPTURAR) pero en el anaquel no alcanza.
  const [menos, setMenos] = useState<Record<string, number> | null>(null)
  const plans = useMemo(() => (menos ? recortarPlan(planBase, menos) : planBase), [planBase, menos])
  const ok = canFulfill(plans)
  // SI FALTA ALGO (16 dic 2026, David): si el vendedor pidió «todo junto», no se ofrece mandar una parte.
  const siFalta = siFaltaDe(order)
  const todoJunto = siFalta === 'completo'
  const puedeParcial = !ok && !todoJunto && parcialPosible(plans)
  // 10 dic (Alberto): también cuando no alcanza para todo — antes «Preparar lo que hay» no dejaba cambiar las piezas.
  const ofrecerMenos = !menos && !todoJunto && (canFulfill(planBase) || parcialPosible(planBase))

  const prepararLoQueHay = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    const res = await surtirParcial(order, opId, menos ?? undefined)
    setBusy(false)
    if (res.ok) { setParcial({ folio: res.complementoFolio ?? null, faltan: res.faltan ?? piezasQueFaltan(plans) }); setDone(true) }
    else setErr(res.error ?? 'No se pudo preparar.')
  }

  const confirm = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    const res = await surtirPedido(order, opId)
    setBusy(false)
    if (res.ok) setDone(true)
    else setErr(res.error ?? 'No se pudo surtir el pedido.')
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {done ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Icon name="check" /></div>
              <h3>{parcial ? 'Preparado con lo que había' : 'Pedido preparado'}</h3>
              {parcial ? (
                <p data-testid="surtir-parcial-hecho">
                  <b>{order.external_ref}</b> quedó <b>preparado</b> con lo que había y sale normal. Lo que falta ({parcial.faltan} {parcial.faltan === 1 ? 'pieza' : 'piezas'})
                  quedó en <b>{parcial.folio ?? 'su complemento'}</b>: aparece en Preparar como «Esperando mercancía» y, cuando llegue, sale sin costo
                  por la misma forma de entrega. La factura es por el pedido completo.
                </p>
              ) : (
              <p>
                <b>{order.external_ref}</b> quedó <b>preparado</b>. Ya se descontó del inventario
                y quedó registrado de dónde salió cada producto. El doctor ya lo ve en su seguimiento.
              </p>
              )}
              <button className="btn" type="button" style={{ marginTop: 16 }} onClick={onClose}>Listo</button>
            </div>
          </div>
        ) : (
          <>
            <div className="mhead">
              <div>
                <h3>Preparar {order.external_ref} · {clienteDePedido(order).name}</h3>
                <div className="ms">Toma cada producto del lote que te indicamos (el que caduca primero).</div>
              </div>
              <button className="mclose" type="button" onClick={onClose}><Icon name="x" /></button>
            </div>
            <div className="mbody">
              <NotasDelPedido orderId={order.id} />
              {paquetesDelPedido(order).length > 0 && (
                <div data-testid="surtir-paquetes">
                  <div className="sysnote" style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
                    <b>Va en {paquetesDelPedido(order).length} paquetes.</b> Aquí se saca del inventario todo junto (una sola vez). Al empacar, arma <b>una caja por paquete</b> con lo que dice cada tarjeta. Después, en Por enviar, haces una guía para cada paquete.
                  </div>
                  <PaquetesDelPedido o={order} />
                </div>
              )}
              {plans.map((p) => (
                <ItemPlanRow key={p.item.id} plan={p} name={productsById[p.item.product_id ?? '']?.name ?? 'Producto'} producto={productsById[p.item.product_id ?? '']}
                  entrega={menos ? { valor: menos[p.item.id] ?? planBase.find((b) => b.item.id === p.item.id)!.allocations.reduce((n, a) => n + a.qty, 0), max: planBase.find((b) => b.item.id === p.item.id)!.allocations.reduce((n, a) => n + a.qty, 0), cambiar: (n) => { setConfirmaParcial(false); setErr(null); setMenos((m) => ({ ...(m ?? {}), [p.item.id]: n })) } } : undefined} />
              ))}

              {ofrecerMenos && (
                <button type="button" className="btn ghost sm" style={{ marginTop: 12 }} onClick={() => setMenos({})} data-testid="surtir-entregar-menos">
                  <Icon name="layers" /> {canFulfill(planBase) ? '¿No tienes todas las piezas? Entregar menos' : 'Cambiar cuántas piezas le das'}
                </button>
              )}
              {menos && (
                <div className="sysnote" style={{ marginTop: 12 }} data-testid="surtir-menos-ayuda">
                  <Icon name="alert" />
                  <span>Escribe en cada producto cuántas piezas <b>sí le das</b>. Lo que no des queda pendiente y se manda sin costo cuando llegue.{' '}
                    <button type="button" className="linkbtn" onClick={() => { setMenos(null); setConfirmaParcial(false) }} style={{ background: 'none', border: 0, padding: 0, color: 'var(--accent, inherit)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>{canFulfill(planBase) ? 'Mejor entregar todo' : 'Volver a lo que hay'}</button></span>
                </div>
              )}

              {todoJunto && !ok && (
                <div className="sysnote" style={{ marginTop: 12, background: 'var(--warn-bg, #fdf6d8)', borderColor: 'var(--warn-line, #f0dc95)' }} data-testid="surtir-todo-junto">
                  <Icon name="alert" />
                  <span>El vendedor pidió <b>esperar y mandar todo junto</b>. Prepáralo cuando llegue lo que falta.</span>
                </div>
              )}
              {!todoJunto && siFalta === 'parcial' && puedeParcial && (
                <div className="ms" style={{ marginTop: 10, color: 'var(--green-deep)' }} data-testid="surtir-pide-parcial">El vendedor pidió: <b>mandar lo que hay ya y lo demás cuando llegue</b>.</div>
              )}
              {!ok && !puedeParcial && !menos && !todoJunto && (
                <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}>
                  <Icon name="x" />
                  <span>No hay existencia de los productos de este pedido. Cuando llegue la mercancía, prepáralo.</span>
                </div>
              )}
              {puedeParcial && (
                <div className="sysnote" style={{ marginTop: 12, background: 'var(--warn-bg, #fdf6d8)', borderColor: 'var(--warn-line, #f0dc95)' }} data-testid="surtir-parcial-aviso">
                  <Icon name="alert" />
                  <span>
                    {menos ? <>Le das <b>{piezasQueSalen(plans)} {piezasQueSalen(plans) === 1 ? 'pieza' : 'piezas'}</b> y lo mandas ya;</>
                      : <>No alcanza para todo. Puedes <b>preparar lo que hay</b> ({piezasQueSalen(plans)} {piezasQueSalen(plans) === 1 ? 'pieza' : 'piezas'}) y mandarlo ya;</>}
                    lo que falta ({piezasQueFaltan(plans)}) queda en un pedido «{order.external_ref}-2» que sale <b>sin costo</b> por la misma forma de entrega cuando llegue la mercancía.
                  </span>
                </div>
              )}

              {err && (
                <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}>
                  <Icon name="x" /><span>{err}</span>
                </div>
              )}
              <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
                <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
                {puedeParcial && (confirmaParcial
                  ? <button className="btn" type="button" onClick={() => void prepararLoQueHay()} disabled={busy} data-testid="surtir-parcial-confirmar"><Icon name="check" /> {busy ? 'Preparando…' : `Sí, entregar ${piezasQueSalen(plans)} y dejar ${piezasQueFaltan(plans)} pendientes`}</button>
                  : <button className="btn" type="button" onClick={() => setConfirmaParcial(true)} disabled={busy} data-testid="surtir-parcial"><Icon name="layers" /> {menos ? 'Preparar estas piezas' : 'Preparar lo que hay'}</button>)}
                {!puedeParcial && !menos && <button className="btn" type="button" onClick={confirm} disabled={!ok || busy} style={!ok || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
                  <Icon name="check" /> {busy ? 'Confirmando…' : err ? 'Reintentar' : 'Confirmar y descontar'}
                </button>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// CAJAS-MEDIOS: cantidades por línea en cajas con medios para los de media caja (interno sin cambios).
function ItemPlanRow({ plan, name, producto, entrega }: { plan: ItemPlan; name: string; producto?: ProductSafe; entrega?: { valor: number; max: number; cambiar: (n: number) => void } }) {
  const mc = esMediaCaja(producto)
  return (
    <div style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>{name} <span style={{ color: 'var(--ink-3)' }}>×{cantidadVista(producto, plan.item.qty)}</span></span>
        {entrega && (
          <label style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            Le das
            <input type="number" inputMode="numeric" min={0} max={entrega.max} step={1} value={entrega.valor}
              onChange={(e) => entrega.cambiar(e.target.value === '' ? 0 : Number(e.target.value))}
              aria-label={`Cuántas piezas de ${name} le das`} data-testid={`surtir-menos-${plan.item.id}`}
              style={{ width: 64, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 10, font: 'inherit', textAlign: 'right' }} />
            pzas
          </label>
        )}
        {plan.shortfall > 0 && <span className="pill p-dang" style={entrega ? undefined : { marginLeft: 'auto' }}>Faltan {mc ? cantidadVista(producto, plan.shortfall) : `${plan.shortfall} ${plan.shortfall === 1 ? 'pieza' : 'piezas'}`}</span>}
      </div>
      <div className="tbl-scroll">
        <table className="tbl-cards">
          <thead>
            <tr><th>De qué lote tomar</th><th>Caduca</th><th>Cuántas</th></tr>
          </thead>
          <tbody>
            {plan.allocations.map((a, i) => (
              <tr key={a.lot.id}>
                <td data-label="De qué lote tomar">
                  <span className="lc">{a.lot.lot_code}</span>
                  {i === 0 && <span className="fefo" style={{ marginLeft: 8 }}><Icon name="check" /> Usar primero</span>}
                </td>
                <td data-label="Caduca">{a.lot.expiry_date ? fmtDate(a.lot.expiry_date) : 'Por capturar'}</td>
                <td data-label="Cuántas" className="mono">{mc ? cantidadVista(producto, a.qty) : `${a.qty} ${a.qty === 1 ? 'pza' : 'pzas'}`}</td>
              </tr>
            ))}
            {plan.allocations.length === 0 && (
              <tr><td colSpan={3} style={{ color: 'var(--danger)' }}>Sin stock disponible</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
