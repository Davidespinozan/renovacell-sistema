// CENTRO DE TAREAS — "Mi bandeja". Pendientes priorizados del rol actual,
// agregados de los MISMOS stores que el resto del sistema (no inventa nada). Cada
// tarjeta enruta al módulo donde se resuelve (apoya la Regla 2: el sistema indica
// el siguiente pendiente). Es la funcionalidad "Muy Alta" pedida por todos.
// CHV2-B · El constructor de tareas (`useBandeja`) es ÚNICO: Mi bandeja muestra la cola completa e
// Inicio muestra su subconjunto superior con el MISMO resultado — no pueden contradecirse.
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
const VentanaFactura = lazy(() => import('./admin/FacturarDesdeVenta').then((m) => ({ default: m.VentanaFactura })))
import { pedirFiltro } from '../data/store/filtroInicial'
import { Icon, type IconName } from '../app/icons'
import { useRole } from '../auth/RoleContext'
import { getRole, type RoleKey } from '../app/roles'
import { useAllOrders, type OrderWithItems } from '../data/hooks/useOrders'
import { useOrderMoney, usePaymentClaims } from '../data/hooks/useMoney'
import { useShipments } from '../data/hooks/useShipments'
import { useLots } from '../data/hooks/useLots'
import { useDoctors } from '../data/hooks/useDoctors'
import { useStockReturns } from '../data/hooks/useStockReturns'
import { useCompras } from '../data/hooks/useCompras'
import { useCustodies } from '../data/hooks/useCustody'
import { useRevisionFiscal } from '../data/hooks/useRevisionFiscal'
import { useComunicaciones } from '../data/hooks/useComunicaciones'
import { useSaludSistema } from '../data/hooks/useSaludSistema'
import { useAtencionComercial, fuenteComercial, type EstadoAtencionComercial } from '../data/store/atencionStore'   // CHV2-B
import { solicitudesVendedor, activasVendedor, intervencionDireccion, TEXTO_HORARIO_PENDIENTE } from '../data/ops/atencionComercial'
import { tieneCfdi } from '../data/ops/cfdi'
import { vendedorDe } from '../data/comisiones'
import type { ColaItem } from '../data/ops/chat'
import { clasificarDeclaraciones } from '../data/ops/pagosPendientes'
import { useRevisionEconomica } from '../data/hooks/useRevisionEconomica'
import { useSolicitudesCancelacion } from '../data/ops/cancelacionSolicitud'
import { useAutorizacionesInv, ETIQUETA_TIPO_AUT } from '../data/ops/autorizacionesInv'
import { hasSupabase, currentUserId } from '../lib/supabase'
import { isSurtible, diagnoseShipment } from '../data/ops/seguimiento'
import { metodoPrometido, diagnosticoEnAlmacen } from '../data/ops/seguimientoVista'
import { driverName } from '../data/mock/shipments'
import { pendingQty } from '../data/store/comprasStore'
import { creditoVencido } from '../data/ops/moneyView'
import { daysUntil, severity } from './warehouse/expiry'
import { hoyNegocio, diaNegocio } from '../data/periodo'
import { useProducts } from '../data/hooks/useProducts'
import { clienteDePedido } from '../data/mock/profiles'
import { money, fmtDate } from '../lib/format'
import { Hoja } from '../app/Hoja'
import { capitalizarNombre } from '../lib/nombres'

export type Tone = 'warn' | 'dang' | 'neu'
// `screen` ausente = aviso informativo sin destino (p. ej. salud del sistema: no hay nada que reparar aquí).
export interface Task { id: string; icon: IconName; title: string; detail: string; count: number; tone: Tone; screen?: string
  /** Filtro con el que debe abrir la pantalla de destino (la pantalla lo toma una vez; ver data/store/filtroInicial). */
  filtro?: string
  /** QUÉ HACER (10 dic 2026, David: «les picas y no te dejan claro qué hay que decidir o vigilar»): con `items`, tocar el
   *  renglón abre una hoja con qué hacer y los casos exactos, cada uno con su motivo y su botón para abrirlo. */
  queHacer?: string; items?: TaskItem[]; verTodo?: string }
export interface TaskItem { id: string; titulo: string; detalle?: string; motivo?: string; abrir?: { screen: string; filtro?: string }
  /** VENTAS POR FACTURAR (10 dic 2026): el caso abre directo la ventana de la factura de esa venta, sin cambiar de pantalla. */
  facturar?: OrderWithItems }

const isEmitida = (o: OrderWithItems) => tieneCfdi(o) // reconoce 'emitida' Y 'timbrada' (fuente única)
// VENTAS POR FACTURAR (10 dic 2026, Dirección: «ponme en mis pendientes las ventas pendientes de facturar»; aplica también
// a Ventas porque ellos facturan): el cliente pidió factura y todavía no se timbra.
// REGLA DE DIRECCIÓN (10 dic 2026): está pendiente por facturar desde que se PAGÓ y SE ENVIÓ el paquete («ya no hace falta
// ningún proceso»). Antes de eso no estorba en el pendiente.
const SALIO = ['shipped', 'delivered', 'fulfilled']
// No depende de que el cliente la haya pedido (Toño): toda venta pagada y enviada del MES EN CURSO sin factura. Las de meses
// pasados ya entraron (o entran) a la global de su mes. Primero las que el cliente pidió.
const porFacturar = (o: OrderWithItems, pagado: boolean) => pagado && SALIO.includes(o.status ?? '') && !isEmitida(o) && Number(o.total ?? 0) > 0
  && diaNegocio(o.created_at).slice(0, 7) === hoyNegocio().slice(0, 7)
const QUE_HACER_FACTURAR = 'Estas ventas ya se pagaron y ya se envió el paquete, y no tienen factura. Toca cada una: se abre su factura. Si el cliente la pidió, captura o revisa sus datos fiscales y usa «Timbrar factura»; si no, puedes facturarla a público en general o, al cerrar el mes, marcarla en la factura global (solo entran las que marquen).'
const pidioPrimero = (a: OrderWithItems, b: OrderWithItems) => Number(!!b.invoice_requested) - Number(!!a.invoice_requested)
function casoFacturar(o: OrderWithItems): TaskItem {
  const rfc = ((o.invoice_meta ?? {}) as { receiver?: { rfc?: string } }).receiver?.rfc
  return { id: o.id, titulo: `${o.external_ref ?? 'Pedido'} · ${capitalizarNombre(clienteDePedido(o).name || '') || 'Cliente'}`, detalle: money(Number(o.total ?? 0)),
    motivo: o.invoice_requested ? (rfc ? 'Pidió factura · lista para timbrar' : 'Pidió factura · faltan sus datos fiscales') : 'No la pidió · puedes facturarla a público en general o marcarla en la global', facturar: o }
}
const notCancelled = (o: OrderWithItems) => o.status !== 'cancelled'
const PESO: Record<Tone, number> = { dang: 0, warn: 1, neu: 2 }
/** Orden de urgencia estable (Inicio): primero lo crítico, luego advertencias, luego informativo. */
export const porUrgencia = (a: Task, b: Task) => PESO[a.tone] - PESO[b.tone]

/** Tareas de los stores compartidos (pedidos, dinero, inventario…) para el rol actual. */
function useTareasBase(): Task[] {
  const { role, user } = useRole()
  const { data: orders } = useAllOrders()
  const { byOrder } = useOrderMoney()
  const { data: claims } = usePaymentClaims()
  const { data: shipments } = useShipments()
  const { data: lots } = useLots()
  const { data: doctors } = useDoctors()
  const { data: devoluciones } = useStockReturns()
  const { data: compras } = useCompras()
  const { data: custodias } = useCustodies()
  const cancelaciones = useSolicitudesCancelacion()   // CANCELACIÓN (162) · pendientes de Dirección
  const { data: productos } = useProducts()
  const { data: autorizaciones } = useAutorizacionesInv()   // 15 dic 2026 (David): mermas/correcciones de Almacén por autorizar

  // W4-03 · Toda cola de esta bandeja se DERIVA del estado del servidor. Ninguna
  // depende de un aviso ni de memoria del navegador: al recargar o abrir la app en
  // otro equipo, lo que requiere acción humana sigue ahí.
  return useMemo<Task[]>(() => {
    const t: Task[] = []
    const lotesCriticos = lots.filter((l) => l.quantity > 0 && ['expired', 'critical'].includes(severity(daysUntil(l.expiry_date))))
    const porSurtir = orders.filter((o) => isSurtible(o, byOrder[o.id]))
    const porEmpacar = orders.filter((o) => o.status === 'packed')

    if (role === 'warehouse' || role === 'packing') {   // AUXILIAR · mismo trabajo de salida; recibir e inspeccionar son de Almacén
      // Cada tarea abre una hoja con «Qué hacer» y los casos exactos (folio · cliente · motivo).
      const clienteAlm = (o: OrderWithItems | undefined) => (o ? capitalizarNombre(clienteDePedido(o).name || '') || 'Cliente' : 'Pedido')
      const piezas = (o: OrderWithItems) => (o.items ?? []).reduce((n, i) => n + Number(i.qty ?? 0), 0)
      const casoPedido = (o: OrderWithItems, motivo: string, screen: string): TaskItem =>
        ({ id: o.id, titulo: `${o.external_ref ?? 'Pedido'} · ${clienteAlm(o)}`, detalle: `${piezas(o)} pzas`, motivo, abrir: { screen } })
      const ordenPorIdAlm = new Map(orders.map((o) => [o.id, o]))
      const nombreProdAlm = new Map(productos.map((p) => [p.id, p.name]))
      const hoy = hoyNegocio()
      if (porSurtir.length) t.push({ id: 'surtir', icon: 'layers', title: 'Pedidos por preparar', detail: 'Toma cada producto del lote que caduca primero; se descuenta del inventario.', count: porSurtir.length, tone: 'warn', screen: 'surtido',
        queHacer: 'Estos pedidos ya están liberados (pagados o con crédito autorizado). Ábrelos en «Preparar», toma cada producto del lote que caduca primero y confirma. Los que dicen «atrasado» van primero.',
        items: porSurtir.map((o) => { const d = diagnosticoEnAlmacen(o, hoy); return casoPedido(o, d.stuck ? d.reason : (d.salida ?? metodoPrometido(o)), 'surtido') }), verTodo: 'Ir a Preparar' })
      if (porEmpacar.length) t.push({ id: 'empacar', icon: 'pkg', title: 'Preparados por enviar', detail: 'Genera la guía, entrégalo al chofer o déjalo listo para recoger.', count: porEmpacar.length, tone: 'warn', screen: 'cola',
        queHacer: 'Estos pedidos ya están preparados. Según cómo viajan: paquetería, genera la guía; chofer, asígnalo y entrégale la carga; recoge, déjalo listo en mostrador.',
        items: porEmpacar.map((o) => casoPedido(o, metodoPrometido(o), 'cola')), verTodo: 'Ir a Por enviar' })
      // Carga ya asignada a un chofer que sigue en el almacén.
      const porDespachar = shipments.filter((sh) => sh.status === 'por_despachar')
      if (porDespachar.length) t.push({ id: 'despachar', icon: 'truck', title: 'Carga por despachar', detail: 'Entrégala al chofer para que salga a ruta.', count: porDespachar.length, tone: 'warn', screen: 'despacho',
        queHacer: 'Estos paquetes ya tienen chofer pero siguen en el almacén. Entrégale la carga y márcala como despachada para que salga a ruta.',
        items: porDespachar.map((sh) => { const o = ordenPorIdAlm.get(sh.order_id); return { id: sh.id, titulo: `${o?.external_ref ?? 'Pedido'} · ${clienteAlm(o)}`, detalle: (sh.paquete ?? 0) > 0 ? `Envío extra ${sh.paquete}` : undefined, motivo: `Chofer: ${driverName(sh.driver_id)}`, abrir: { screen: 'despacho' } } }), verTodo: 'Ir a Despacho' })
      // Mercancía pedida que todavía no llega completa.
      const porRecibir = compras.filter((c) => c.status === 'pendiente' || c.status === 'parcial')
      if (porRecibir.length && role === 'warehouse') t.push({ id: 'recibir', icon: 'download', title: 'Compras por recibir', detail: 'Registra la entrada cuando llegue la mercancía.', count: porRecibir.length, tone: 'neu', screen: 'entradas',
        queHacer: 'Mercancía que se le pidió al proveedor y no ha llegado completa. Cuando llegue, regístrala en «Entradas» con lote y caducidad; si llega incompleta, registra solo lo recibido.',
        items: porRecibir.map((c) => ({ id: c.id, titulo: c.product_name || nombreProdAlm.get(c.product_id) || 'Producto', detalle: c.supplier ?? undefined, motivo: `Faltan ${pendingQty(c)} de ${c.qty} pzas${c.status === 'parcial' ? ' (llegó una parte)' : ''} · pedida el ${fmtDate(c.created_at)}`, abrir: { screen: 'entradas' } })), verTodo: 'Ir a Entradas' })
      // Devolución recibida a la que aún le falta la inspección física.
      const porInspeccionar = devoluciones.filter((d) => d.lines.some((l) => l.inspection == null))
      if (porInspeccionar.length && role === 'warehouse') t.push({ id: 'inspeccionar', icon: 'shield', title: 'Devoluciones por inspeccionar', detail: 'Revisa el producto antes de que Dirección decida su destino.', count: porInspeccionar.length, tone: 'warn', screen: 'devoluciones',
        queHacer: 'Producto que regresó (devolución o pedido cancelado). Revísalo físicamente y marca si está en buen estado o dañado; con eso Dirección decide si vuelve al inventario o es merma.',
        items: porInspeccionar.map((d) => { const o = ordenPorIdAlm.get(d.order_id); const pend = d.lines.filter((l) => l.inspection == null); return { id: d.id, titulo: `${o?.external_ref ?? 'Pedido'} · ${clienteAlm(o)}`, detalle: `${pend.reduce((n, l) => n + Number(l.qty ?? 0), 0)} pzas`, motivo: `${d.origin === 'cancelacion' ? 'Pedido cancelado' : 'Devolución'}: ${pend.map((l) => nombreProdAlm.get(l.product_id) ?? 'producto').join(', ')}`, abrir: { screen: 'devoluciones' } } }), verTodo: 'Ir a Devoluciones' })
      if (lotesCriticos.length) t.push({ id: 'caduc', icon: 'clock', title: 'Lotes por caducar', detail: 'Caducados o ≤ 60 días: prioriza su salida.', count: lotesCriticos.length, tone: 'dang', screen: 'caduc',
        queHacer: 'Estos lotes ya caducaron o caducan en 60 días o menos. Al preparar, sácalos primero; si ya caducaron, sepáralos y avísale a Dirección para darlos de baja.',
        items: [...lotesCriticos].sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date))).map((l) => ({ id: l.id, titulo: `${nombreProdAlm.get(l.product_id) ?? 'Producto'} · lote ${l.lot_code}`,
          detalle: `${l.quantity} pzas`, motivo: (() => { const d = daysUntil(l.expiry_date); return !l.expiry_date || d == null ? 'Sin fecha de caducidad' : d < 0 ? `Caducó el ${fmtDate(l.expiry_date)}` : `Caduca el ${fmtDate(l.expiry_date)} (${d} días)` })(), abrir: { screen: 'caduc' } })), verTodo: 'Ver caducidades' })
    }

    if (role === 'admin') {
      const ordenPorId = new Map(orders.map((o) => [o.id, o]))
      const cliente = (o: OrderWithItems | undefined) => (o ? capitalizarNombre(clienteDePedido(o).name || '') || 'Cliente' : 'Pedido')
      const pedidoItem = (o: OrderWithItems | undefined, id: string, motivo: string, screen = 'av_ventas', detalle?: string): TaskItem =>
        ({ id, titulo: `${o?.external_ref ?? 'Pedido'} · ${cliente(o)}`, detalle: detalle ?? (o ? money(Number(o.total ?? 0)) : undefined), motivo, abrir: { screen, filtro: `pedido:${id}` } })
      const atorados = orders.filter((o) => ['packed', 'shipped'].includes(o.status ?? '') && diagnoseShipment(o, shipments.find((s) => s.order_id === o.id && (s.paquete ?? 0) === 0)).stuck)
      const pagado = (o: OrderWithItems) => (byOrder[o.id]?.estado_pago ?? o.payment_status) === 'paid'
      const porEmitir = orders.filter((o) => porFacturar(o, pagado(o)))
      const porCobrar = orders.filter((o) => notCancelled(o) && (byOrder[o.id]?.saldo ?? (o.payment_status === 'paid' ? 0 : o.total ?? 0)) > 0.0001)

      if (cancelaciones.length) t.push({ id: 'cancelaciones', icon: 'receipt', title: 'Solicitudes de cancelación', detail: 'Alguien del equipo pidió cancelar un pedido: apruébalo o recházalo con nota.', count: cancelaciones.length, tone: 'dang', screen: 'av_ventas', filtro: 'todo',
        queHacer: 'Alguien del equipo pidió cancelar estos pedidos. Abre cada uno, lee el motivo y usa «Aprobar» o «Rechazar» (con nota). Si el cliente ya pagó, al aprobar se genera su reembolso.',
        items: cancelaciones.map((c) => pedidoItem(ordenPorId.get(c.order_id), c.order_id, `Lo pide ${c.solicitante_nombre ?? 'el equipo'}: ${c.reason}`)), verTodo: 'Ver todas las ventas' })
      // REPARTO-VERIF (dueño, 30 oct): la verificación de doctores ya no es trabajo de Dirección; la hacen los vendedores (su
      // cartera o, sin vendedor, al azar). Dirección la supervisa en Clientes › Doctores si hace falta.
      // Comprobantes DECLARADOS que esperan revisión: todavía no hay dinero registrado.
      // PAY-EXP-01A-3 · MISMO universo que la lista de "Pagos por validar" (los de pedidos cancelados → Revisión económica).
      const transferPend = clasificarDeclaraciones(claims, orders).vigentes
      if (transferPend.length) t.push({ id: 'transfer', icon: 'receipt', title: 'Pagos por validar', detail: 'El cliente informó un pago; verifica que cayó y regístralo.', count: transferPend.length, tone: 'warn', screen: 'av_pagos' })
      if (atorados.length) t.push({ id: 'atorados', icon: 'truck', title: 'Envíos atorados', detail: 'Ya pasó su fecha o están preparados sin salir.', count: atorados.length, tone: 'dang', screen: 'seguimiento',
        queHacer: 'Estos envíos ya pasaron su fecha o están preparados y no han salido. Abre cada uno: si la paquetería marca incidencia, revisa el rastreo y avísale al cliente; si sigue en Almacén, pide que salga hoy.',
        items: atorados.map((o) => pedidoItem(o, o.id, diagnoseShipment(o, shipments.find((s) => s.order_id === o.id && (s.paquete ?? 0) === 0)).reason || 'Atrasado', 'seguimiento')), verTodo: 'Ver todo el seguimiento' })
      if (porEmitir.length) t.push({ id: 'cfdi', icon: 'receipt', title: 'Ventas por facturar', detail: 'Pagadas y enviadas este mes, sin factura.', count: porEmitir.length, tone: 'warn', screen: 'av_fin', filtro: 'por_emitir',
        queHacer: QUE_HACER_FACTURAR,
        items: [...porEmitir].sort(pidioPrimero).map(casoFacturar), verTodo: 'Ver Facturación' })
      if (porCobrar.length) t.push({ id: 'cobrar', icon: 'receipt', title: 'Por cobrar', detail: 'Pedidos con saldo pendiente de pago.', count: porCobrar.length, tone: 'neu', screen: 'av_fin', filtro: 'por_cobrar',
        queHacer: 'Pedidos con dinero pendiente. Revisa con el vendedor si ya pagaron (se registra en «Cobrar pedidos») o si hay que darle seguimiento al cliente.',
        items: porCobrar.map((o) => pedidoItem(o, o.id, `Falta ${money(byOrder[o.id]?.saldo ?? Number(o.total ?? 0))}${byOrder[o.id]?.credito_autorizado ? ` · crédito${byOrder[o.id]?.due_date ? ` vence ${fmtDate(byOrder[o.id]!.due_date!)}` : ''}` : ''}`)), verTodo: 'Ver Facturación' })
      const nombreProd = new Map(productos.map((p) => [p.id, p.name]))
      if (lotesCriticos.length) t.push({ id: 'caduc', icon: 'clock', title: 'Lotes por caducar', detail: 'Caducados o con 60 días o menos: hay que darles salida.', count: lotesCriticos.length, tone: 'warn', screen: 'av_existencias',
        queHacer: 'Estos lotes ya caducaron o caducan en 60 días o menos. Pide que se vendan primero (Almacén ya los saca antes) o, si ya caducaron, dalos de baja en «Mermas».',
        items: [...lotesCriticos].sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date))).map((l) => ({ id: l.id, titulo: `${nombreProd.get(l.product_id) ?? 'Producto'} · lote ${l.lot_code}`,
          detalle: `${l.quantity} pzas`, motivo: (() => { const d = daysUntil(l.expiry_date); return !l.expiry_date || d == null ? 'Sin fecha de caducidad' : d < 0 ? `Caducó el ${fmtDate(l.expiry_date)}` : `Caduca el ${fmtDate(l.expiry_date)} (${d} días)` })() })), verTodo: 'Ver existencias' })

      // ── Dinero que espera una decisión (estado canónico de `v_order_money`) ──
      const dinero = Object.values(byOrder)
      const reembolsos = dinero.filter((m) => m.reembolso_pendiente > 0.0001)
      if (reembolsos.length) t.push({ id: 'reembolso', icon: 'receipt', title: 'Reembolsos por resolver', detail: 'Pedidos cancelados o devueltos con dinero por regresar al cliente.', count: reembolsos.length, tone: 'dang', screen: 'av_ventas', filtro: 'reembolso',
        queHacer: 'A estos clientes se les debe regresar dinero. Abre cada pedido: si ya se le pagó, registra el reembolso («Pagar reembolso»); si ya no va (por ejemplo, se cambió el producto), usa «Anular reembolso».',
        items: reembolsos.map((m) => pedidoItem(ordenPorId.get(m.order_id), m.order_id, `Regresar ${money(m.reembolso_pendiente)}`)), verTodo: 'Ver ventas con reembolso' })
      const vencidos = dinero.filter(creditoVencido)
      if (vencidos.length) t.push({ id: 'vencido', icon: 'clock', title: 'Crédito vencido', detail: 'Pedidos a crédito cuya fecha de pago ya pasó.', count: vencidos.length, tone: 'dang', screen: 'av_fin', filtro: 'por_cobrar',
        queHacer: 'Se les dio crédito y ya pasó la fecha de pago. Pídele al vendedor que cobre; cuando pague se registra en «Cobrar pedidos». Si el cliente ya pagó, revisa que el cobro esté registrado.',
        items: vencidos.map((m) => pedidoItem(ordenPorId.get(m.order_id), m.order_id, `Debe ${money(m.saldo)}${m.due_date ? ` · venció el ${fmtDate(m.due_date)}` : ''}`)), verTodo: 'Ver por cobrar' })
      const sobrepagos = dinero.filter((m) => m.sobrepago)
      if (sobrepagos.length) t.push({ id: 'sobrepago', icon: 'receipt', title: 'Pagos de más', detail: 'Se cobró más que el total del pedido: revisa y regresa la diferencia.', count: sobrepagos.length, tone: 'warn', screen: 'av_ventas', filtro: 'sobrepago',
        queHacer: 'En estos pedidos se registró más dinero que el total. Abre cada uno: si fue un error de captura, corrígelo; si el cliente sí pagó de más, regrésale la diferencia.',
        items: sobrepagos.map((m) => pedidoItem(ordenPorId.get(m.order_id), m.order_id, `Cobrado ${money(m.cobrado_neto)} de ${money(m.total)}`)), verTodo: 'Ver ventas con pago de más' })

      // ── Inventario que espera una decisión de Dirección ──
      const porDisponer = devoluciones.filter((d) => d.lines.some((l) => l.inspection != null && l.disposition == null))
      if (porDisponer.length) t.push({ id: 'disponer', icon: 'shield', title: 'Devoluciones por resolver', detail: 'Ya inspeccionadas: decide si regresan a venta o se dan de baja.', count: porDisponer.length, tone: 'warn', screen: 'av_control_inv',
        queHacer: 'Almacén ya revisó este producto devuelto. Decide en «Control de inventario» si regresa a venta (vuelve a existencias) o se da de baja (merma).',
        items: porDisponer.map((d) => { const o = ordenPorId.get(d.order_id); const pz = d.lines.filter((l) => l.inspection != null && l.disposition == null).length
          return { id: d.id, titulo: `${o?.external_ref ?? 'Pedido'} · ${cliente(o)}`, detalle: fmtDate(d.created_at), motivo: `${pz} ${pz === 1 ? 'producto' : 'productos'} por decidir · ${d.origin === 'cancelacion' ? 'de una cancelación' : 'devolución'}`, abrir: { screen: 'av_control_inv' } } }), verTodo: 'Ir a Control de inventario' })
      // 15 dic 2026 (David: «si no vas hasta Control de inventario no la encuentras»): lo que pidió Almacén sale aquí.
      const porAutorizar = autorizaciones.filter((a) => a.estado === 'pendiente')
      if (porAutorizar.length) t.push({ id: 'autorizar_inv', icon: 'shield', title: 'Inventario por autorizar', detail: 'Almacén pidió mermas o correcciones: autorízalas o recházalas.', count: porAutorizar.length, tone: 'warn', screen: 'av_control_inv',
        queHacer: 'Almacén pidió dar de baja o corregir existencias. No se mueve nada hasta que decidas: abre «Control de inventario» › «Por autorizar» y usa «Autorizar» o «Rechazar» (Almacén ve el motivo).',
        items: porAutorizar.map((a) => ({ id: a.id, titulo: ETIQUETA_TIPO_AUT[a.tipo] ?? 'Solicitud', detalle: `pedida el ${fmtDate(a.created_at)}`, motivo: a.resumen, abrir: { screen: 'av_control_inv' } })), verTodo: 'Ir a Control de inventario' })
      const porPagar = compras.filter((c) => c.kind === 'compra' && !c.paid)
      if (porPagar.length) t.push({ id: 'pagar', icon: 'receipt', title: 'Compras por pagar', detail: 'Pagos a proveedor pendientes de registrar.', count: porPagar.length, tone: 'neu', screen: 'av_inv',
        queHacer: 'Estas compras a proveedor no tienen su pago registrado. Si ya se pagaron, regístralo en «Compras a proveedores» con «Registrar pago a proveedor» (con qué cuenta o tarjeta se pagó).',
        items: porPagar.map((c) => ({ id: c.id, titulo: `${c.product_name} · ${c.qty} pzas`, detalle: money(c.qty * c.unit_cost), motivo: `${c.supplier ?? 'Proveedor sin nombre'} · pedida el ${fmtDate(c.created_at)}`, abrir: { screen: 'av_inv' } })), verTodo: 'Ir a Compras a proveedores' })
      // Custodia de un evento que ya pasó y nadie cerró: producto fuera del almacén sin liquidar.
      const hoy = hoyNegocio()
      const custodiasVencidas = custodias.filter((c) => c.status === 'abierta' && c.kind === 'evento' && !!c.event_date && c.event_date < hoy)
      if (custodiasVencidas.length) t.push({ id: 'custodia', icon: 'box', title: 'Custodias de evento por cerrar', detail: 'El evento ya pasó: liquida ventas, devoluciones y faltantes.', count: custodiasVencidas.length, tone: 'warn', screen: 'av_custodias',
        queHacer: 'El evento ya pasó y el producto que se llevó sigue fuera del almacén. Ciérrala: registra lo que se vendió, lo que regresó y lo que faltó.',
        items: custodiasVencidas.map((c) => ({ id: c.id, titulo: c.event_name ?? 'Evento', detalle: c.event_date ? fmtDate(c.event_date) : undefined, motivo: c.event_venue ?? undefined, abrir: { screen: 'av_custodias' } })), verTodo: 'Ir a Custodias' })
    }

    if (role === 'pos') {
      // Sus ventas (acreditadas a él o capturadas por él) que el cliente pidió facturar y no se han timbrado.
      const email = (user?.email ?? '').trim().toLowerCase()
      const uid = email ? currentUserId() : null
      const mias = orders.filter((o) => porFacturar(o, (byOrder[o.id]?.estado_pago ?? o.payment_status) === 'paid') && ((!!email && (vendedorDe(o, [{ id: uid ?? undefined, email, name: '' }]) ?? '').toLowerCase() === email)
        || (!!uid && ((o.shipping_meta ?? {}) as { placed_by_id?: string | null }).placed_by_id === uid)))
      if (mias.length) t.push({ id: 'cfdi', icon: 'receipt', title: 'Ventas por facturar', detail: 'Tus ventas pagadas y enviadas este mes, sin factura.', count: mias.length, tone: 'warn', screen: 'mis_ventas',
        queHacer: QUE_HACER_FACTURAR,
        items: [...mias].sort(pidioPrimero).map(casoFacturar), verTodo: 'Ir a Mis ventas' })
    }

    return t
    // `byOrder` y `claims` FALTABAN aquí: si el dinero o los pagos declarados llegaban
    // después de los pedidos, la bandeja no se recalculaba y "Pagos por validar" o
    // "Por surtir" quedaban invisibles hasta que cambiara otra cosa.
  }, [role, user, orders, byOrder, claims, shipments, lots, doctors, devoluciones, compras, custodias, cancelaciones, productos, autorizaciones])
}

// CHV2-B · Atención comercial desde el store compartido (la misma lectura que Inicio y la alerta).
// Vendedor: SUS solicitudes sin iniciar y sus asesorías con mensajes sin leer. Dirección: lo que
// requiere su intervención (sin vendedor, escaladas, cartera por reasignar, carritos sin rutear) y el
// horario sin configurar. Ya no es una lectura única al montar: se refresca con la señal en vivo.
export function tareasComerciales(est: EstadoAtencionComercial): Task[] {
  const casoConversacion = (c: ColaItem, motivo: string): TaskItem => ({
    id: c.conversation_id, titulo: capitalizarNombre(c.dueno || '') || c.telefono || 'Cliente',
    detalle: c.canal === 'whatsapp' ? 'WhatsApp' : c.canal ? 'Chat' : undefined,
    motivo: c.ultimo?.texto ? `${motivo} · «${c.ultimo.texto.slice(0, 70)}${c.ultimo.texto.length > 70 ? '…' : ''}»` : motivo,
    abrir: { screen: 'asesorias' } })
  const t: Task[] = []
  if (est.fuente === 'vendedor') {
    const sol = solicitudesVendedor(est.cola)
    if (sol.length) {
      const urgentes = sol.some((c) => c.atencion?.estado === 'escalado' || c.atencion?.estado === 'aviso')
      t.push({ id: 'comercial', icon: 'chat', title: 'Clientes esperando asesor', detail: 'Te los asignaron y el asistente los atiende mientras tanto. Inicia la asesoría.', count: sol.length, tone: urgentes ? 'dang' : 'warn', screen: 'asesorias',
        queHacer: 'Estos clientes pidieron hablar con una persona y te los asignaron. El asistente los atiende mientras tanto. Abre «Asesorías», entra a cada uno e inicia la asesoría; los marcados en rojo ya llevan mucho esperando.',
        items: sol.map((c) => casoConversacion(c, c.atencion?.estado === 'escalado' ? 'Escalado: lleva demasiado esperando' : c.atencion?.estado === 'aviso' ? 'Ya va tarde' : 'Esperando que inicies')), verTodo: 'Ir a Asesorías' })
    }
    const conMensajes = activasVendedor(est.cola).filter((c) => c.sin_leer > 0)
    if (conMensajes.length) t.push({ id: 'asesorias_activas', icon: 'chat', title: 'Asesorías con mensajes sin leer', detail: 'Tus clientes te escribieron en una asesoría en curso.', count: conMensajes.length, tone: 'warn', screen: 'asesorias',
      queHacer: 'Clientes con los que ya estás en asesoría y te escribieron. Abre cada conversación y contéstales.',
      items: conMensajes.map((c) => casoConversacion(c, `${c.sin_leer} mensaje${c.sin_leer === 1 ? '' : 's'} sin leer`)), verTodo: 'Ir a Asesorías' })
  }
  if (est.fuente === 'direccion' && est.pendientes) {
    const r = est.pendientes.resumen
    const interv = intervencionDireccion(est.pendientes.conversaciones)
    const escaladas = interv.filter((c) => c.atencion?.estado === 'escalado' && c.seller_id).length
    const n = r.handoffs_sin_asignar + escaladas + r.reasignacion + r.handoffs_pendientes
    const sinHorario = !r.horario.configurado
    if (n > 0 || sinHorario) {
      const partes = [
        r.handoffs_sin_asignar ? `${r.handoffs_sin_asignar} conversación(es) sin vendedor` : '',
        escaladas ? `${escaladas} solicitud(es) escalada(s) por espera` : '',
        r.reasignacion ? `${r.reasignacion} cliente(s) por reasignar` : '',
        r.handoffs_pendientes ? `${r.handoffs_pendientes} carrito(s) sin rutear` : '',
        sinHorario ? TEXTO_HORARIO_PENDIENTE.toLowerCase() : '',
      ].filter(Boolean)
      t.push({ id: 'comercial', icon: 'chat', title: 'Conversaciones pendientes', detail: partes.join(' · ') + '.', count: n || 1, tone: r.handoffs_pendientes || escaladas || r.handoffs_sin_asignar ? 'dang' : 'warn', screen: 'av_atencion' })
    }
  }
  return t
}

/**
 * EL constructor de la bandeja. Devuelve las tareas (en el orden canónico) y `fuentes`: componentes
 * invisibles de las colas que solo Dirección puede leer (fiscal, mensajes, salud). Quien use el hook
 * debe montar `fuentes`.
 */
export function useBandeja(): { tareas: Task[]; fuentes: React.ReactNode; comercialListo: boolean } {
  const { role, capabilities } = useRole()
  const base = useTareasBase()
  const est = useAtencionComercial(fuenteComercial(role as RoleKey, capabilities))
  const comerciales = useMemo(() => tareasComerciales(est), [est])
  const [extra, setExtra] = useState<Record<string, Task | null>>({})
  const reportar = useCallback((id: string, t: Task | null) => setExtra((m) => (m[id] === t || (m[id] && t && m[id]!.count === t.count && m[id]!.detail === t.detail) ? m : { ...m, [id]: t })), [])
  const tareas = useMemo(() => [...comerciales, ...base, ...(['mensajes', 'fiscal', 'salud', 'revision'] as const).map((k) => extra[k]).filter((x): x is Task => !!x)], [comerciales, base, extra])
  const fuentes = role === 'admin' ? <><FuenteMensajes onTarea={reportar} /><FuenteFiscal onTarea={reportar} /><FuenteSalud onTarea={reportar} /><FuenteRevision onTarea={reportar} /></> : null
  return { tareas, fuentes, comercialListo: !est.fuente || est.listo }
}

/** Lista de tareas. `limite` = vista resumida (Inicio): las más urgentes primero. */
export function ListaTareas({ tareas, limite, onGo }: { tareas: Task[]; limite?: number; onGo: (screen: string) => void }) {
  const vista = limite != null ? [...tareas].sort(porUrgencia).slice(0, limite) : tareas
  if (vista.length === 0) return null
  return <div className="tasklist">{vista.map((task) => (task.screen ? <TareaConDetalle key={task.id} task={task} onGo={onGo} /> : <AvisoRow key={task.id} task={task} />))}</div>
}

/** Renglón que, si trae casos, abre la hoja «qué hacer + casos»; si no, va directo a su pantalla. */
function TareaConDetalle({ task, onGo }: { task: Task; onGo: (screen: string) => void }) {
  const [abierta, setAbierta] = useState(false)
  const [facturando, setFacturando] = useState<OrderWithItems | null>(null)
  const ir = (screen: string, filtro?: string) => { setAbierta(false); if (filtro) pedirFiltro(screen, filtro); onGo(screen) }
  const verTodo = () => ir(task.screen!, task.filtro)
  if (!task.items?.length && !facturando) return <TaskRow task={task} onGo={verTodo} />
  return (
    <>
      <TaskRow task={task} onGo={() => setAbierta(true)} />
      <Hoja abierta={abierta} onCerrar={() => setAbierta(false)} titulo={`${task.title} · ${task.count}`} testid={`tarea-hoja-${task.id}`}
        pie={<><button type="button" className="btn ghost" onClick={() => setAbierta(false)}>Cerrar</button><button type="button" className="btn" onClick={verTodo} data-testid="tarea-ver-todo">{task.verTodo ?? 'Ver todo'}</button></>}>
        <div style={{ display: 'grid', gap: 14 }}>
          {task.queHacer && (
            <div className="tarea-quehacer" data-testid="tarea-quehacer"><b>Qué hacer</b><span>{task.queHacer}</span></div>
          )}
          <div className="tasklist">
            {(task.items ?? []).map((it) => {
              const cuerpo = (
                <>
                  <span className="taskrow-tx">
                    <span className="taskrow-t">{it.titulo}</span>
                    {it.motivo && <span className="taskrow-d" style={{ color: toneFg[task.tone] }}>{it.motivo}</span>}
                  </span>
                  {it.detalle && <span className="ms" style={{ whiteSpace: 'nowrap' }}>{it.detalle}</span>}
                  {(it.abrir || it.facturar) && <span className="taskrow-ch" aria-hidden><Icon name="chevronRight" /></span>}
                </>
              )
              if (it.facturar) { const o = it.facturar; return <button key={it.id} type="button" className="taskrow clickrow" onClick={() => { setAbierta(false); setFacturando(o) }} data-testid="tarea-caso">{cuerpo}</button> }
              return it.abrir
                ? <button key={it.id} type="button" className="taskrow clickrow" onClick={() => ir(it.abrir!.screen, it.abrir!.filtro)} data-testid="tarea-caso">{cuerpo}</button>
                : <div key={it.id} className="taskrow" data-testid="tarea-caso">{cuerpo}</div>
            })}
          </div>
        </div>
      </Hoja>
      {facturando && <Suspense fallback={null}><VentanaFactura order={facturando} onClose={() => setFacturando(null)} /></Suspense>}
    </>
  )
}

export function Bandeja() {
  const { role, setScreen } = useRole()
  const { tareas, fuentes } = useBandeja()
  const total = tareas.reduce((s, x) => s + x.count, 0)

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="eyebrow">{getRole(role as RoleKey).label} · Mi bandeja</div>
      {fuentes}
      {tareas.length === 0 ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <div className="gi" style={{ width: 46, height: 46, borderRadius: 13, background: 'var(--grad-green)', color: '#fff', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}><Icon name="check" /></div>
          <div style={{ fontWeight: 600 }}>Todo al día</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 4 }}>No tienes pendientes en este momento.</div>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}><b>{total}</b> pendiente(s) · toca uno para resolverlo.</div>
          <ListaTareas tareas={tareas} onGo={setScreen} />
        </>
      )}
    </div>
  )
}

type Reportar = (id: string, t: Task | null) => void

// La cola fiscal vive en su propio componente porque su fuente (la hoja de trabajo
// fiscal) solo la puede leer Dirección: así no se consulta para los demás roles.
function FuenteFiscal({ onTarea }: { onTarea: Reportar }) {
  const { avance, loading } = useRevisionFiscal()
  const pendientes = loading ? 0 : Math.max(0, avance.total - avance.validados)
  useEffect(() => {
    onTarea('fiscal', pendientes > 0 ? { id: 'fiscal', icon: 'shield', title: 'Productos sin validar fiscalmente', detail: 'Un producto sin validar se puede vender, pero no facturar.', count: pendientes, tone: 'neu', screen: 'av_fiscal' } : null)
  }, [pendientes, onTarea])
  return null
}

// Correos al cliente que no salieron y esperan a una persona: rechazados, sin
// confirmar o sin correo. También se deriva del servidor (el buzón de salida).
function FuenteMensajes({ onTarea }: { onTarea: Reportar }) {
  const { cuentas, loading } = useComunicaciones()
  const n = loading ? 0 : cuentas.conProblema
  useEffect(() => {
    onTarea('mensajes', n > 0 ? { id: 'mensajes', icon: 'chat', title: 'Correos al cliente sin entregar', detail: 'No salieron, no se confirmaron o el cliente no tiene correo.', count: n, tone: 'warn', screen: 'av_mensajes' } : null)
  }, [n, onTarea])
  return null
}

// W6-A3.2 · Salud del sistema (procesos automáticos). Solo Dirección la consulta y solo
// aparece cuando el SERVIDOR ya clasificó un problema (FAILED / STALE) o cuando no se
// pudo consultar: un error de lectura no es "todo al día". Sin destino: no hay nada que
// reparar desde aquí; el mensaje viene redactado del servidor, sin detalles internos.
function FuenteSalud({ onTarea }: { onTarea: Reportar }) {
  const salud = useSaludSistema()
  const visible = salud.estado === 'unhealthy' || salud.estado === 'read_error'
  const problema = salud.estado === 'unhealthy'
  const tone: Tone = problema && salud.salud.estado === 'FAILED' ? 'dang' : 'warn'
  const detalle = problema ? salud.salud.mensaje ?? '' : salud.estado === 'read_error' ? salud.error : ''
  useEffect(() => {
    onTarea('salud', visible ? { id: 'salud', icon: 'clock', title: problema ? 'Alertas automáticas con problema' : 'Salud del sistema', detail: detalle, count: 1, tone } : null)
  }, [visible, problema, detalle, tone, onTarea])
  return null
}

// PAY-EXP-01A-3 · Revisión económica (solo Dirección/Facturación; el servidor autoriza). Casos abiertos → tarea;
// si no se pudo consultar, se avisa (un error de lectura NO es "sin casos").
function FuenteRevision({ onTarea }: { onTarea: Reportar }) {
  const rev = useRevisionEconomica(hasSupabase)
  const n = rev.estado === 'listo' ? rev.data.resumen.abiertos : 0
  const fallo = rev.estado === 'error'
  useEffect(() => {
    onTarea('revision', n > 0 ? { id: 'revision', icon: 'shield', title: 'Revisión económica', detail: 'Pedidos cuyo dinero requiere una decisión (cancelados con dinero o comprobante, reembolsos).', count: n, tone: 'dang', screen: 'av_revision' }
      : fallo ? { id: 'revision', icon: 'shield', title: 'Revisión económica', detail: 'No se pudo consultar; ábrela para reintentar.', count: 1, tone: 'warn', screen: 'av_revision' } : null)
  }, [n, fallo, onTarea])
  return null
}

const toneBg: Record<Tone, string> = { warn: 'var(--warn-bg)', dang: 'var(--danger-bg)', neu: 'var(--ok-bg)' }
const toneFg: Record<Tone, string> = { warn: 'var(--warn)', dang: 'var(--danger)', neu: 'var(--green-deep)' }
const tonePill: Record<Tone, string> = { warn: 'p-warn', dang: 'p-dang', neu: 'p-neu' }

function TaskRow({ task, onGo }: { task: Task; onGo: () => void }) {
  return (
    <button type="button" className="taskrow clickrow" onClick={onGo}>
      <span className="taskrow-ic" style={{ background: toneBg[task.tone], color: toneFg[task.tone] }} aria-hidden><Icon name={task.icon} /></span>
      <span className="taskrow-tx">
        <span className="taskrow-t">{task.title}</span>
        {task.detail && <span className="taskrow-d">{task.detail}</span>}
      </span>
      <span className={'pill ' + tonePill[task.tone]}>{task.count}</span>
      <span className="taskrow-ch" aria-hidden><Icon name="chevronRight" /></span>
    </button>
  )
}

function AvisoRow({ task }: { task: Task }) {
  return (
    <div className="taskrow" role="status">
      <span className="taskrow-ic" style={{ background: toneBg[task.tone], color: toneFg[task.tone] }} aria-hidden><Icon name={task.icon} /></span>
      <span className="taskrow-tx">
        <span className="taskrow-t">{task.title}</span>
        <span className="taskrow-d">{task.detail}</span>
      </span>
      <span className={'pill ' + tonePill[task.tone]}>{task.count}</span>
    </div>
  )
}
