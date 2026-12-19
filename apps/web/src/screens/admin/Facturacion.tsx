// ADMIN · Facturación — gestión de CFDI y cobro (solo lectura + acciones mock).
// Trabaja sobre el MISMO store de pedidos (Portal + POS): muestra estatus de
// cobro y de CFDI, y permite "Emitir CFDI" / "Marcar cobrado". La emisión REAL
// del CFDI (Facturama/PAC) y el cobro por Stripe se conectan en la fase de
// Supabase; aquí es simulación con la forma final de orders.invoice_meta.
import { orderClientName } from '../../data/ops/orderClient'
import { tomarFiltro, verFiltro } from '../../data/store/filtroInicial'
import { avisar, pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Vacio } from '../../app/EmptyState'
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { subscribe as subscribeCompany, getSnapshot as getCompany, currentCompany } from '../../data/store/companyStore'   // público en general: CP y correo del emisor
import { Receipt, FileText, FileCheck2, Eye, BadgeDollarSign, Clock, X, Download, Mail, Ban, RefreshCw, MessageCircle, AlertTriangle } from 'lucide-react'
import { money, fmtDate } from '../../lib/format'
import { cantidadVista } from '../../lib/cajas'   // CAJAS-MEDIOS
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useDoctors } from '../../data/hooks/useDoctors'
import { markInvoiced, registrarCobroDePedido, reloadOrders, reviewTransfer, setOrderFiscalSnapshot } from '../../data/store/ordersStore'
import { ClienteC360, type PerfilFiscal } from '../../data/ops/customer360'
import { FiscalFields, FiscalSummary } from '../../app/FiscalFields'
import { emptyFiscalProfile, isFiscalProfileComplete, normalizeFiscalProfile, type FiscalProfile } from '../../data/ops/fiscal'
import { toast } from '../../app/Toast'
import { hasSupabase, supabase } from '../../lib/supabase'
import { signedProofUrl } from '../../lib/uploads'
import { isPosOrder } from '../../data/metrics'
import { useKpiVentas, useKpiPorCobrar } from '../../data/hooks/useKpis'
import { todoElHistorico, diaNegocio, diasEntre, hoyNegocio } from '../../data/periodo'
import { cifra } from '../../app/Kpi'
import { PagosDelPedido } from '../../app/PagosDelPedido'
import { tieneCfdi, cfdiTimbradoReal, estadoCancelacion } from '../../data/ops/cfdi'
import { estadoFiscalPedido, mensajeEstadoFiscal, SIN_SOLICITUD, type EstadoFiscalPedido } from '../../data/ops/fiscalIntent'
import { useRoleOpcional } from '../../auth/RoleContext'
import { TimbrarCFDI } from './TimbrarCFDI'   // TIMBRADO REAL (2 nov 2026)
import { FacturarEnPartes } from './FacturarEnPartes'   // FACTURAR EN PARTES (28 nov 2026)
import { CorregirFactura } from './CorregirFactura'   // CORREGIR Y VOLVER A TIMBRAR (4 dic 2026)
import { explicarFallo, sePuedeCorregir } from '../../data/ops/facturaCorregir'
import { hayPartesVivas, partesFiscales, type ParteFiscal } from '../../data/ops/facturaPartes'
import { downloadCfdi, obtenerCfdiPdf } from '../../data/ops/cfdiDownload'
import { sendCfdi, emailValido } from '../../data/ops/cfdiSend'
import { enlacesFactura, textoFacturaWhatsApp, type EnlaceFactura } from '../../data/ops/autofactura'
import { whatsappCon } from '../../data/ops/busqueda'
import { QueEs } from '../../app/QueEs'
import { fiscalDelExpediente } from '../../data/ops/fiscalExpediente'   // DATOS FISCALES DEL EXPEDIENTE (27 nov 2026)
import { refreshCancelStatus } from '../../data/ops/cfdiCancel'
import { hayHistorial, leerHistorialFiscal, sustitucionPendiente, folioDe, type ComprobantePedido } from '../../data/ops/cfdiRelacionados'
import { CancelarFactura, HistorialFacturas, NotaCredito } from './FacturasRelacionadas'

import { usePaymentClaims, useOrderMoney } from '../../data/hooks/useMoney'
import { useOpId } from '../../data/hooks/useOpId'
import { METODOS, type OrderMoney, type PaymentClaim, type PaymentMethod } from '../../data/ops/money'
import { capitalizarNombre } from '../../lib/nombres'
import { creditoAbierto, etiquetaPago, etiquetaLiberacion } from '../../data/ops/moneyView'
import { AMBIGUO_MSG } from '../../data/ops/w1Command'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import { ExportButton } from '../../app/ExportButton'
import { coincide, estadoFolio, folioFactura, porFolio, resumenFolios, useDocumentosFiscales, esTimbrada, esCancelada, type DocFiscal } from '../../data/ops/facturasEmitidas'   // FOLIOS (7 dic 2026, Claudia)
import { Search } from 'lucide-react'
import type { ProductSafe, Profile } from '../../data/types'

const last4 = (s?: string | null): string => { const d = (s ?? '').replace(/\D/g, ''); return d ? d.slice(-4) : '' }

type Filter = 'todos' | 'por_emitir' | 'emitidos' | 'por_cobrar' | 'transfer' | 'folios' | 'adeudo'

// Reconoce CFDI emitido (simulado 'emitida' Y timbre real 'timbrada') vía la fuente única
// tieneCfdi → un CFDI ya timbrado no puede volver a timbrarse (fix doble timbrado).
// REFACTURAR (28 nov 2026): una factura CANCELADA ante el SAT ya no cuenta como emitida → el pedido vuelve a ofrecer facturar.
const isEmitida = (o: OrderWithItems): boolean => tieneCfdi(o) && estadoCancelacion(o) !== 'cancelada'
const cfdiUuid = (o: OrderWithItems): string | null =>
  ((o.invoice_meta as Record<string, unknown> | null)?.uuid as string) ?? null
const notCancelled = (o: OrderWithItems) => o.status !== 'cancelled'

interface Tag { label: string; pill: string }
const PILL: Record<string, string> = { ok: 'p-ok', warn: 'p-warn', bad: 'p-dang', muted: 'p-neu' }
// Estado de COBRO desde el libro (v_order_money). Un crédito autorizado NO se etiqueta
// como pagado: sale como «A crédito», que es lo que realmente es.
function cobroTag(o: OrderWithItems, m?: OrderMoney | null): Tag {
  if (!m) {
    if (o.payment_status === 'paid') return { label: 'Pagado', pill: 'p-ok' }
    return { label: 'Por cobrar', pill: 'p-neu' }
  }
  if (m.estado_pago !== 'paid' && creditoAbierto(m)) {
    const e = etiquetaLiberacion(m)
    return { label: e.texto, pill: PILL[e.tono] }
  }
  const e = etiquetaPago(m)
  return { label: e.texto, pill: PILL[e.tono] }
}
function cfdiTag(o: OrderWithItems): Tag {
  if (isEmitida(o)) return { label: 'Emitido', pill: 'p-ok' }
  if (tieneCfdi(o) && estadoCancelacion(o) === 'cancelada') return { label: 'Cancelado · por refacturar', pill: 'p-warn' }
  if (o.invoice_requested) return { label: 'Solicitado', pill: 'p-warn' }
  return { label: 'Sin CFDI', pill: 'p-neu' }
}

export function Facturacion() {
  // VENDEDORES FACTURAN (2 dic 2026): Ventas ve aquí solo sus pedidos (los permisos del servidor ya lo limitan) y no la
  // factura global, los pagos por validar ni las cifras de toda la empresa.
  const esVentas = useRoleOpcional()?.role === 'pos'
  const { data: orders } = useAllOrders()
  const { data: products } = useProducts()
  const { data: doctors } = useDoctors()
  // Llegada desde un pendiente de Inicio («CFDI por emitir», «Por cobrar»): abre ya con ese filtro.
  const [filter, setFilter] = useState<Filter>(() => { const f = verFiltro('av_fin'); return f === 'por_emitir' || f === 'por_cobrar' ? f : 'todos' })
  // MENOS SATURADO (10 dic 2026, David): la factura global es su propia PESTAÑA («Factura global») y las cuentas por cobrar
  // por cliente un filtro más («Adeudo por cliente»): la pantalla queda con el resumen, el buscador, los filtros y UNA lista.
  const irA = (f: Filter) => setFilter(f)
  useEffect(() => { tomarFiltro('av_fin') }, [])   // ya se usó: que no reaparezca la próxima vez
  // Desde un caso de Inicio («CFDI por emitir», «Por cobrar»): abre directo ese pedido.
  const [selected, setSelected] = useState<string | null>(() => { const f = verFiltro('av_fin'); return f?.startsWith('pedido:') ? f.slice(7) : null })
  const { data: claims } = usePaymentClaims()
  const { byOrder } = useOrderMoney()

  const productsById = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])) as Record<string, ProductSafe | undefined>, [products])
  const doctorsById = useMemo(() => Object.fromEntries(doctors.map((d) => [d.id, d])) as Record<string, Profile | undefined>, [doctors])
  const clientName = (o: OrderWithItems) => orderClientName(o, (id) => doctorsById[id]?.full_name, o.doctor_id ? 'Doctor' : 'Mostrador (POS)')
  // Datos fiscales del doctor (viven en profiles.meta.fiscal) para el CFDI.
  const fiscalOf = (o: OrderWithItems): { rfc: string; name: string; cfdiUse: string } => {
    const f = ((o.doctor_id ? doctorsById[o.doctor_id]?.meta : null) as { fiscal?: Record<string, string> } | null)?.fiscal
    return { rfc: f?.rfc ?? '', name: f?.name ?? '', cfdiUse: f?.cfdiUse ?? '' }
  }

  const valid = useMemo(() => orders.filter(notCancelled), [orders])
  // FOLIOS (7 dic 2026, Claudia): facturas una por folio (también las que no se timbraron) y buscador.
  const claveDocs = useMemo(() => orders.map((o) => `${o.id}:${(o.invoice_meta as { status?: string } | null)?.status ?? ''}`).join('|'), [orders])
  const docs = useDocumentosFiscales(hasSupabase && !esVentas, claveDocs)
  const docsByOrder = useMemo(() => {
    const m: Record<string, DocFiscal[]> = {}
    porFolio(docs).forEach((d) => { (m[d.order_id] ??= []).push(d) })
    return m
  }, [docs])
  const facturasDe = (o: OrderWithItems) => (docsByOrder[o.id] ?? []).filter((d) => esTimbrada(d) || esCancelada(d))
  const folioFacturaDe = (o: OrderWithItems) => facturasDe(o).map((d) => folioFactura(d)!).join(', ')
  const resFolios = useMemo(() => resumenFolios(docs), [docs])
  const [buscar, setBuscar] = useState('')
  // Cobrado y por cobrar: las MISMAS cifras de cabecera que Tablero y Finanzas (servidor).
  const pTodo = useMemo(() => todoElHistorico(), [])
  const kTodo = useKpiVentas(pTodo, !esVentas)
  const kCxc = useKpiPorCobrar(!esVentas)
  const solicitados = valid.filter((o) => o.invoice_requested).length
  const porEmitir = valid.filter((o) => o.invoice_requested && !isEmitida(o)).length
  // Se cuentan FACTURAS timbradas (un pedido en partes cuenta cada factura), no pedidos.
  const emitidos = docs.length ? resFolios.timbradas : valid.filter(isEmitida).length
  // Comprobante ABIERTO por pedido (payment_claims): a lo más uno por pedido.
  const claimByOrder = useMemo(() => {
    const m: Record<string, PaymentClaim | undefined> = {}
    claims.forEach((c) => { if (c.status === 'reportado' && !m[c.order_id]) m[c.order_id] = c })
    return m
  }, [claims])
  const transferPend = valid.filter((o) => !!claimByOrder[o.id]).length

  const rows = useMemo(() => {
    const base = valid.filter((o) => {
      if (filter === 'por_emitir') return o.invoice_requested && !isEmitida(o)
      if (filter === 'emitidos') return isEmitida(o)
      if (filter === 'por_cobrar') return (byOrder[o.id]?.saldo ?? (o.payment_status === 'paid' ? 0 : o.total ?? 0)) > 0.0001
      if (filter === 'transfer') return !!claimByOrder[o.id]
      return true
    }).filter((o) => coincide(buscar, [o.external_ref, clientName(o), (o.invoice_meta as { receiver?: { rfc?: string; razon_social?: string } } | null)?.receiver?.rfc,
      (o.invoice_meta as { receiver?: { razon_social?: string } } | null)?.receiver?.razon_social, ...(docsByOrder[o.id] ?? []).map((d) => folioFactura(d))]))
    // EMITIDOS POR ORDEN DE ELABORACIÓN (7 dic 2026, Claudia): del folio REN más bajo al más alto.
    const folioMin = (o: OrderWithItems) => Math.min(...(docsByOrder[o.id] ?? []).filter((d) => esTimbrada(d) || esCancelada(d)).map((d) => Number(d.folio) || Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER)
    if (filter === 'emitidos' && docs.length) return base.slice().sort((a, b) => folioMin(a) - folioMin(b) || (a.created_at < b.created_at ? -1 : 1))
    return base.slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  }, [valid, filter, byOrder, claimByOrder, buscar, docsByOrder, doctorsById, docs.length])
  const ordenPorId = useMemo(() => Object.fromEntries(orders.map((o) => [o.id, o])) as Record<string, OrderWithItems | undefined>, [orders])
  const filasFolio = useMemo(() => porFolio(docs).filter((d) => coincide(buscar, [folioFactura(d), d.razon_social, d.rfc, ordenPorId[d.order_id]?.external_ref])), [docs, buscar, ordenPorId])

  // Cuentas por cobrar agregadas por cliente (Sección B: alertas de adeudo).
  const debt = useMemo(() => {
    const m = new Map<string, { name: string; count: number; total: number; oldest: string }>()
    // Por CUENTA del cliente (customer_id; casi todas sin portal), con respaldo al doctor en pedidos legacy.
    valid.filter((o) => o.customer_id || o.doctor_id).forEach((o) => {
      const saldo = byOrder[o.id]?.saldo ?? (o.payment_status === 'paid' ? 0 : o.total ?? 0)
      if (saldo <= 0.0001) return
      const id = (o.customer_id ?? o.doctor_id) as string
      const e = m.get(id) ?? { name: clientName(o), count: 0, total: 0, oldest: o.created_at }
      e.count += 1; e.total += saldo
      if (o.created_at < e.oldest) e.oldest = o.created_at
      m.set(id, e)
    })
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [valid, doctorsById, byOrder])
  const debtTotal = debt.reduce((s, d) => s + d.total, 0)

  const selectedOrder = orders.find((o) => o.id === selected) ?? null

  if (orders.length === 0) {
    return <div className="grid" style={{ gap: 16 }}><QueEs id="facturacion" /><Vacio icono="receipt" titulo="Aún no hay ventas que facturar." pista="Las ventas con factura solicitada aparecerán aquí." /></div>
  }

  const CHIPS: { k: Filter; label: string }[] = [
    { k: 'todos', label: 'Todos' },
    { k: 'por_emitir', label: `Por emitir${porEmitir ? ` · ${porEmitir}` : ''}` },
    { k: 'emitidos', label: 'Emitidos' },
    ...(docs.length ? [{ k: 'folios' as Filter, label: 'Por folio' }] : []),
    { k: 'por_cobrar', label: 'Por cobrar' },
    { k: 'adeudo', label: 'Adeudo por cliente' },
    { k: 'transfer', label: `Pagos por validar${transferPend ? ` · ${transferPend}` : ''}` },
  ].filter((c): c is { k: Filter; label: string } => !esVentas || (c.k !== 'transfer' && c.k !== 'adeudo'))

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="eyebrow crumb">{esVentas ? 'Ventas · Facturar tus pedidos' : 'Administración · Facturación'}</div>
      <QueEs id="facturacion" />

      {/* KPIs */}
      {/* RESUMEN (27 nov 2026): lo que pide acción en grande —por emitir, emitidos, por cobrar— y lo demás en una línea,
          igual que en Ventas. Antes eran cinco tarjetas que en el celular ocupaban la pantalla completa. Mismas cifras. */}
      <div className="card vd-resumen" data-testid="fact-resumen">
        <div className="vd-resumen-cifras">
          <button type="button" className="fact-kpi" onClick={() => irA('por_emitir')}><b className={'mono' + (porEmitir > 0 ? ' vd-warn' : '')} data-testid="fact-por-emitir">{porEmitir}</b><span>Por emitir · solicitados sin CFDI</span></button>
          <button type="button" className="fact-kpi" onClick={() => irA('emitidos')}><b className="mono" data-testid="fact-emitidos">{emitidos}</b><span>{docs.length ? `Facturas timbradas${resFolios.ultimo ? ` · último folio ${resFolios.ultimo}` : ''}` : 'Emitidos'}</span></button>
          {!esVentas && <button type="button" className="fact-kpi" onClick={() => irA('adeudo')}><b className="mono" data-testid="fact-por-cobrar">{cifra(kCxc, (c) => money(c.total))}</b><span>{kCxc.data ? `Por cobrar · saldo a hoy · ${kCxc.data.pedidos} ${kCxc.data.pedidos === 1 ? 'pedido' : 'pedidos'}` : 'Por cobrar · saldo a hoy'}</span></button>}
        </div>
        {!esVentas && <div className="vd-resumen-extra">
          {docs.length > 0 && (resFolios.sinTimbrar > 0 || resFolios.canceladas > 0) && <span>Folios que no se timbraron <b>{resFolios.sinTimbrar}</b>{resFolios.canceladas ? <> · canceladas <b>{resFolios.canceladas}</b></> : null} <button type="button" className="rc-link" onClick={() => setFilter('folios')} data-testid="fact-ver-folios">Ver por folio</button></span>}
          <span>CFDI solicitados por el cliente <b>{solicitados}</b></span>
          <span>Cobrado histórico <b>{cifra(kTodo, (k) => money(k.cobrado_neto))}</b> (lo que entró menos lo que salió)</span>
        </div>}
      </div>

      {/* BUSCADOR (7 dic 2026, Claudia): pedido, cliente, RFC o folio de factura (REN-12). */}
      <div className="fact-barra">
      <span className="searchbox op-search"><Search size={15} aria-hidden /><input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por cliente, RFC, pedido o folio de factura (REN-12)" aria-label="Buscar en facturación" data-testid="fact-buscar" /></span>
      {/* Las dos descargas en un solo botón (antes eran dos botones más en la fila de filtros). */}
      <details className="fact-descargar" data-testid="fact-descargar">
        <summary className="btn ghost sm"><Download size={15} /> Descargar</summary>
        <div className="fact-descargar-menu">
        <ExportButton name="facturacion" label="Por factura" rows={rows} columns={[
          { key: 'external_ref', label: 'Pedido' },
          { key: 'id', label: 'Folio de factura', format: (_v, o) => folioFacturaDe(o) },
          { key: 'created_at', label: 'Fecha', format: (v) => (v ? fmtDate(v as string) : '') },
          { key: 'id', label: 'Cliente', format: (_v, o) => clientName(o) },
          { key: 'id', label: 'RFC', format: (_v, o) => fiscalOf(o).rfc },
          { key: 'id', label: 'Razón social', format: (_v, o) => fiscalOf(o).name },
          { key: 'id', label: 'Uso CFDI', format: (_v, o) => fiscalOf(o).cfdiUse },
          { key: 'total', label: 'Total', format: (v) => money(v as number) },
          { key: 'id', label: 'Cobro', format: (_v, o) => cobroTag(o).label },
          { key: 'id', label: 'CFDI', format: (_v, o) => cfdiTag(o).label },
          { key: 'id', label: 'UUID', format: (_v, o) => cfdiUuid(o) ?? '' },
          { key: 'payment_method', label: 'Método de pago' },
        ]} />
        <ExportButton
          name="facturacion-partidas"
          label="Por partida"
          rows={rows.flatMap((o) => o.items.filter((it) => it.unit_price != null).map((it) => {
            const p = productsById[it.product_id ?? '']
            const fis = fiscalOf(o)
            return {
              folio: o.external_ref, fecha: o.created_at, cliente: clientName(o), rfc: fis.rfc,
              sku: p?.sku ?? '', producto: p?.name ?? 'Producto',
              cantidad: it.qty, precio_unitario: it.unit_price ?? 0, importe: (it.unit_price ?? 0) * it.qty,
              cfdi: cfdiTag(o).label, uuid: cfdiUuid(o) ?? '',
            }
          }))}
          columns={[
            { key: 'folio', label: 'Folio' },
            { key: 'fecha', label: 'Fecha', format: (v) => (v ? fmtDate(v as string) : '') },
            { key: 'cliente', label: 'Cliente' },
            { key: 'rfc', label: 'RFC' },
            { key: 'sku', label: 'SKU' },
            { key: 'producto', label: 'Producto' },
            { key: 'cantidad', label: 'Cantidad' },
            { key: 'precio_unitario', label: 'Precio unitario', format: (v) => money(v as number) },
            { key: 'importe', label: 'Importe', format: (v) => money(v as number) },
            { key: 'cfdi', label: 'CFDI' },
            { key: 'uuid', label: 'UUID' },
          ]}
        />
        </div>
      </details>
      </div>

      {/* Filtros */}
      <div className="fchips">
        {CHIPS.map((c) => (
          <button key={c.k} type="button" className={'fchip' + (filter === c.k ? ' on' : '')} onClick={() => setFilter(c.k)}>{c.label}</button>
        ))}
      </div>

      {filter === 'adeudo' ? null : filter === 'folios' ? <TablaFolios filas={filasFolio} ordenPorId={ordenPorId} onAbrir={(id) => setSelected(id)} /> : <>
      {/* Tabla */}
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '8px 14px 0' }}>
          <table className="tbl-cards">
            <thead>
              <tr><th>Pedido</th><th>Fecha</th><th>Cliente</th><th>Monto</th><th>Cobro</th><th>CFDI</th>{docs.length > 0 && <th>Factura</th>}</tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const cob = cobroTag(o); const cf = cfdiTag(o); const pos = isPosOrder(o)
                return (
                  <tr key={o.id} className="clickrow" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }} onClick={() => setSelected(o.id)}>
                    <td data-label="Pedido" className="mono">{o.external_ref}</td>
                    <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.created_at)}</td>
                    <td data-label="Cliente">{capitalizarNombre(clientName(o)) || clientName(o)}{pos ? ' ' : ''}</td>
                    <td data-label="Monto" data-rol="valor" className="mono">{money(o.total)}</td>
                    <td data-label="Cobro"><span className={'pill ' + cob.pill}>{cob.label}</span></td>
                    <td data-label="CFDI"><span className={'pill ' + cf.pill}>{cf.label}</span></td>
                    {docs.length > 0 && <td data-label="Factura" className="mono" data-testid="fact-folio-factura">{folioFacturaDe(o) || '—'}</td>}
                  </tr>
                )
              })}
              {rows.length === 0 && <tr><td colSpan={7} style={{ color: 'var(--ink-3)' }}>{buscar.trim() ? 'Nada coincide con la búsqueda.' : 'Sin ventas en este filtro.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      </>}

      {/* Cuentas por cobrar por cliente (alertas de adeudo) · filtro «Adeudo por cliente» en Dirección; en Ventas sigue abajo */}
      {(filter === 'adeudo' || esVentas) && <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 16px 6px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="eyebrow" style={{ margin: 0 }}>Cuentas por cobrar · por cliente</div>
          {debtTotal > 0 && <span className="pill p-warn" style={{ marginLeft: 'auto' }}>Adeudo total {money(debtTotal)}</span>}
        </div>
        <div style={{ padding: '0 14px 8px' }}>
          <table className="tbl-cards">
            <thead><tr><th>Cliente</th><th>Pedidos</th><th>Adeudo</th><th>Antigüedad</th></tr></thead>
            <tbody>
              {debt.map((d) => {
                const days = Math.max(0, diasEntre(diaNegocio(d.oldest), hoyNegocio()))
                return (
                  <tr key={d.name}>
                    <td data-label="Cliente">{capitalizarNombre(d.name) || d.name}</td>
                    <td data-label="Pedidos" className="mono">{d.count}</td>
                    <td data-label="Adeudo" className="mono">{money(d.total)}</td>
                    <td data-label="Antigüedad"><span className={'pill ' + (days > 30 ? 'p-warn' : 'p-neu')}>{days} d</span></td>
                  </tr>
                )
              })}
              {debt.length === 0 && <tr><td colSpan={4} className="pa-vacio-c"><Vacio plano icono="check" titulo="Sin adeudos" pista="Todo lo vendido está cobrado." /></td></tr>}
            </tbody>
          </table>
        </div>
      </div>}

      {selectedOrder && (
        <BillDetail order={selectedOrder} productsById={productsById} clientName={clientName(selectedOrder)} clientEmail={selectedOrder.doctor_id ? doctorsById[selectedOrder.doctor_id]?.email ?? '' : ''} clientPhone={selectedOrder.doctor_id ? ((doctorsById[selectedOrder.doctor_id]?.meta ?? {}) as { phone?: string }).phone ?? '' : ''} dinero={byOrder[selectedOrder.id] ?? null} claim={claimByOrder[selectedOrder.id] ?? null} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

export function BillDetail({ order, productsById, clientName, clientEmail = '', clientPhone = '', dinero = null, claim = null, onClose }: {
  order: OrderWithItems
  productsById: Record<string, ProductSafe | undefined>
  clientName: string
  clientEmail?: string
  clientPhone?: string
  dinero?: OrderMoney | null
  claim?: PaymentClaim | null
  onClose: () => void
}) {
  const rolFactura = useRoleOpcional()?.role
  const esVentas = rolFactura === 'pos'   // VENDEDORES FACTURAN: validar pagos informados sigue en Dirección/Facturación
  const cob = cobroTag(order, dinero); const cf = cfdiTag(order)
  const uuid = cfdiUuid(order)
  // Facturable solo si el dinero ENTRÓ. Un crédito autorizado libera el surtido, no el CFDI.
  const paid = dinero ? dinero.estado_pago === 'paid' : order.payment_status === 'paid'
  const transfer = claim
  const [cobrando, setCobrando] = useState(false)
  const descargable = cfdiTimbradoReal(order)
  // Estado de cancelación fiscal (local para reflejar el cambio sin recargar). La cancelación es
  // un evento fiscal separado: NO cambia pedido/pago/inventario. Descarga histórica siempre; envío
  // se bloquea si está cancelada/pendiente; 'rechazada' (sigue vigente) permite enviar y reintentar.
  const [cancelState, setCancelState] = useState<string | null>(estadoCancelacion(order))
  const cancelMotivoGuardado = (order.invoice_meta as { cancel?: { motive?: string } } | null)?.cancel?.motive
  const cancelable = descargable && (cancelState === null || cancelState === 'rechazada')
  const enviable = descargable && (cancelState === null || cancelState === 'rechazada')
  const [showCancel, setShowCancel] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // TODAS LAS FACTURAS DEL PEDIDO (18 dic 2026, Claudia): la cancelada, la que la sustituye y las notas de crédito.
  const [historial, setHistorial] = useState<ComprobantePedido[]>([])
  const [verHistorial, setVerHistorial] = useState(0)
  useEffect(() => { let vivo = true; void leerHistorialFiscal(order.id).then((l) => { if (vivo) setHistorial(l) }); return () => { vivo = false } }, [order.id, verHistorial, cancelState, uuid])
  const [haciendoNota, setHaciendoNota] = useState(false)
  const nuevaPorEntrar = sustitucionPendiente(historial)
  const doRefresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try { const s = await refreshCancelStatus(order.id); if (s) setCancelState(s) } finally { setRefreshing(false) }
  }
  const [downloading, setDownloading] = useState<'xml' | 'pdf' | null>(null)
  const [viendo, setViendo] = useState(false)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl) }, [pdfUrl])
  const verPdf = async () => {
    setViendo(true)
    try {
      const b = await obtenerCfdiPdf(order.id)
      if (b) setPdfUrl(URL.createObjectURL(b)); else void avisar('No se pudo abrir la factura. Intenta de nuevo o descárgala.')
    } finally { setViendo(false) }
  }
  const bajarCfdi = async (fmt: 'xml' | 'pdf') => {
    if (downloading) return // impide doble clic durante cada descarga
    setDownloading(fmt)
    try { await downloadCfdi(order.id, fmt) } finally { setDownloading(null) }
  }
  // Envío del CFDI por email (Facturama). Prefill con el correo del doctor; editable solo para
  // este envío (no se persiste). La trazabilidad queda en audit_logs, no en invoice_meta.
  // 1 dic 2026: primero el correo de los DATOS FISCALES del pedido (el mismo al que Facturama la mandó sola al
  // timbrar); antes se precargaba solo el del doctor y en mostrador quedaba vacío aunque ya estuviera capturado.
  const correoFiscal = String(((order.invoice_meta as { receiver?: { email_facturacion?: string } } | null)?.receiver?.email_facturacion) ?? '').trim()
  const [email, setEmail] = useState(correoFiscal || clientEmail)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false) // solo estado de sesión para el texto del botón
  const emailOk = emailValido(email)
  const enviarFactura = async () => {
    if (sending || !emailOk) return // bloquea doble clic y email inválido antes del invoke
    setSending(true)
    try { const ok = await sendCfdi(order.id, email.trim().toLowerCase()); if (ok) setSent(true) } finally { setSending(false) }
  }
  // POR WHATSAPP (dueño, 27 nov: «todo lo que enviemos debe poder mandarse también por WhatsApp»): se manda el enlace del
  // recibo de ESA compra; el cliente lo abre y baja su factura en PDF y XML escribiendo su RFC. `undefined` = buscando.
  const [enlaceWa, setEnlaceWa] = useState<EnlaceFactura | null | undefined>(undefined)
  useEffect(() => {
    if (!enviable) return
    let vivo = true
    setEnlaceWa(undefined)
    void enlacesFactura([order.id]).then((m) => { if (vivo) setEnlaceWa(m[order.id] ?? null) })
    return () => { vivo = false }
  }, [enviable, order.id])
  const enviarWhatsApp = () => {
    if (!enlaceWa) return
    const tel = ((order.shipping_meta ?? {}) as { customer?: { phone?: string } | null }).customer?.phone || clientPhone
    window.open(whatsappCon(tel || null, textoFacturaWhatsApp(order.external_ref, enlaceWa.url)), '_blank')
  }
  const verProof = async (path: string) => { const u = await signedProofUrl(path); if (u) window.open(u, '_blank') }

  // ── W3-A · ESTADO FISCAL AUTORITATIVO ────────────────────────────────────────────────────
  // La pantalla ya no deduce el estado del timbrado: lo lee del servidor (fiscal_documents).
  // Regla que ordena la UI: si el estado es `incierto` NO se ofrece reintentar, porque un
  // segundo intento podría producir un CFDI duplicado ante el SAT.
  const [fis, setFis] = useState<EstadoFiscalPedido>(SIN_SOLICITUD)
  // 10 dic · Claudia: tras «Conciliar con Facturama» la factura ya estaba timbrada pero el pedido en pantalla seguía viejo y
  // volvía a ofrecer «Solicitar factura». El estado fiscal recién leído también cuenta.
  const emitida = (tieneCfdi(order) || fis.status === 'timbrado') && cancelState !== 'cancelada'
  const [solicitando, setSolicitando] = useState(false)
  // Al confirmarse la cancelación el servidor libera el documento → se vuelve a leer para ofrecer «Volver a facturar».
  useEffect(() => { let vivo = true; estadoFiscalPedido(order.id).then((e) => { if (vivo) setFis(e) }); return () => { vivo = false } }, [order.id, cancelState])
  // FACTURAR EN PARTES (28 nov 2026): con partes vivas, la factura completa no se ofrece; cada parte se maneja en su tarjeta.
  const [partes, setPartes] = useState<ParteFiscal[]>([])
  const [verPartes, setVerPartes] = useState(0)
  useEffect(() => { let vivo = true; void partesFiscales(order.id).then((x) => { if (vivo) setPartes(x) }); return () => { vivo = false } }, [order.id, verPartes])
  const enPartes = hayPartesVivas(partes)
  const vigente = historial.find((c) => c.tipo === 'factura' && c.status === 'timbrado' && c.uuid === uuid) ?? null
  const docVigente = vigente?.id ?? (fis.status === 'timbrado' ? fis.doc_id ?? null : null)
  const enNotas = historial.filter((c) => c.tipo === 'nota_credito' && c.status === 'timbrado').reduce((t, c) => t + (c.total ?? 0), 0)
  const recargarFiscal = () => { setVerPartes((n) => n + 1); void estadoFiscalPedido(order.id).then(setFis) }
  // CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia): una solicitud que NO se timbró (pendiente o rechazada) se corrige
  // —datos fiscales y forma/método de pago— y se vuelve a timbrar por el camino de siempre. Dirección/Facturación y el
  // vendedor del pedido (VENDEDORES FACTURAN; el servidor lo vuelve a comprobar con _cfdi_vendedor_doc).
  const [corrigiendo, setCorrigiendo] = useState(false)
  const [corregida, setCorregida] = useState(0)   // cuántas veces se corrigió (refresca la vista previa)
  const corregible = !enPartes && !emitida && !!fis.doc_id && sePuedeCorregir(fis.status)
  const falloFiscal = fis.status === 'fallido' ? explicarFallo(fis.error_code, fis.error_message) : null
  const renglonesVenta = useMemo(() => order.items.filter((it) => it.product_id).map((it) => ({
    product_id: it.product_id as string, nombre: productsById[it.product_id ?? '']?.name ?? 'Producto',
    qty: Number(it.qty), importe: Math.round(Number(it.qty) * Number(it.unit_price) * 100) / 100,
  })), [order.items, productsById])
  const solicitarFactura = async () => {
    if (solicitando) return
    setSolicitando(true)
    try {
      const r = await markInvoiced(order.id)
      if (!r.ok) void avisar(r.error ?? 'No se pudo registrar la solicitud de factura.')
      setFis(await estadoFiscalPedido(order.id))
    } finally { setSolicitando(false) }
  }

  // ── Datos fiscales del PEDIDO (snapshot congelado en invoice_meta.receiver) ──────────────
  const invMeta = (order.invoice_meta as Record<string, unknown> | null) ?? {}
  const snapshot = normalizeFiscalProfile(invMeta.receiver ?? {})
  const snapOk = isFiscalProfileComplete(snapshot)
  const [fiscal, setFiscal] = useState<FiscalProfile>(snapshot)
  // FACTURA PEDIDA DESPUÉS (27 nov 2026): lo normal es que el cliente pida la factura DESPUÉS de comprar. Antes este bloque
  // solo aparecía si el pedido se había levantado con «Solicitar factura», y no había dónde capturar los datos: ahora
  // aparece siempre y, si el pedido no trae datos, abre directo en la captura.
  const [editingFiscal, setEditingFiscal] = useState(!order.invoice_requested && !snapOk)
  // 15 dic 2026 (David): lo que se captura al facturar se guarda en la ficha del cliente por omisión (como una razón
  // social más si el RFC es nuevo; si ya estaba, se actualiza). Se puede desmarcar.
  const [saveMaster, setSaveMaster] = useState(true)
  // Razones sociales guardadas en la ficha: se eligen con un toque en vez de teclearlas.
  const [perfiles, setPerfiles] = useState<PerfilFiscal[]>([])
  useEffect(() => {
    if (!hasSupabase || !order.customer_id) return
    let vivo = true
    void new ClienteC360().perfilesFiscales(order.customer_id).then((r) => { if (vivo && r.ok) setPerfiles(Array.isArray(r.data?.perfiles) ? r.data.perfiles : []) })
    return () => { vivo = false }
  }, [order.customer_id])
  const [showFiscalErr, setShowFiscalErr] = useState(false)
  const [savingFiscal, setSavingFiscal] = useState(false)
  const [delExpediente, setDelExpediente] = useState(false)   // los datos que se ven vienen del expediente del cliente
  // Si el snapshot está incompleto, precarga el master del cliente para facilitar la corrección.
  useEffect(() => {
    if (snapOk || !hasSupabase || !order.customer_id) return
    let vivo = true
    void (async () => {
      const exp = await fiscalDelExpediente(order.customer_id)
      if (!vivo) return
      if (exp?.completo) { const c = exp.completo; setFiscal((cur) => (cur.rfc ? cur : c)); setDelExpediente(true); return }
      const { data } = await supabase.from('customers').select('meta').eq('id', order.customer_id as string).maybeSingle()
      const m = normalizeFiscalProfile((data?.meta as { fiscal?: unknown } | null)?.fiscal ?? {})
      if (vivo && m.rfc) { setFiscal((cur) => (cur.rfc ? cur : m)); setDelExpediente(true) }
    })()
    return () => { vivo = false }
  }, [order.customer_id])
  // PÚBLICO EN GENERAL INDIVIDUAL (10 dic 2026): esta venta sola se factura a público en general (RFC genérico) y ya no
  // entra a la global del mes. El CP es el del emisor; el correo, el que ya tenga el pedido o el de Renovacell.
  useSyncExternalStore(subscribeCompany, getCompany); const empresa = currentCompany()
  const esPG = fiscal.rfc.trim().toUpperCase() === 'XAXX010101000'
  const usarPublicoGeneral = () => {
    setFiscal((f) => ({ rfc: 'XAXX010101000', razon_social: 'VENTA PUBLICO EN GENERAL', regimen: '616', cp: empresa.cp, uso_cfdi: 'S01',
      email_facturacion: f.email_facturacion || snapshot.email_facturacion || empresa.email }))
    setSaveMaster(false); setDelExpediente(false); setEditingFiscal(true)
  }
  const guardarFiscal = async () => {
    if (!isFiscalProfileComplete(fiscal)) { setShowFiscalErr(true); return }
    setSavingFiscal(true)
    try {
      const res = await setOrderFiscalSnapshot(order.id, fiscal) // por default: SOLO este pedido
      if (!res.ok) { void avisar(res.error ?? 'No se pudo guardar el snapshot.'); return }
      if (saveMaster && !esPG && order.customer_id) {   // nunca público en general
        const r = await new ClienteC360().recordarFiscal(order.customer_id, normalizeFiscalProfile(fiscal) as unknown as Record<string, unknown>)
        if (!r.ok) toast(`Los datos quedaron en este pedido, pero no se guardaron en la ficha del cliente: ${r.error}`, 'error')
        else if (r.data.guardado) toast(r.data.nuevo ? 'Se agregó esta razón social a la ficha del cliente.' : 'Se actualizó esta razón social en la ficha del cliente.')
      }
      setEditingFiscal(false)
    } finally { setSavingFiscal(false) }
  }

  // VENTANA DE LA FACTURA V2 (10 dic 2026, David): mismo esquema que la ventana del pedido — secciones (Factura · Datos
  // fiscales · Productos · Otras acciones), sin recuadros de color salvo lo que pide atención.
  const conFactura = (emitida && !!uuid && !enPartes) || descargable
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal vd2" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div style={{ minWidth: 0 }}>
            <h3>{order.external_ref} <span className="vd2-cliente">· {clientName}</span></h3>
            <div className="ms">{fmtDate(order.created_at)} · {money(order.total)}</div>
            <div className="vd2-pills">
              <span className={'pill ' + cob.pill}>{cob.label}</span>
              <span className={'pill ' + cf.pill}>{cf.label}</span>
              {transfer && !paid && <span className="pill p-warn">Pago informado · por validar</span>}
              {dinero && dinero.saldo > 0.0001 && <span className="pill p-neu">Saldo {money(dinero.saldo)}</span>}
            </div>
          </div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          {transfer && !paid && (
            <div className="sysnote" style={{ marginBottom: 14, background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }}>
              <BadgeDollarSign size={16} />
              <span style={{ flex: 1 }}>
                <b>El cliente informó un pago de {money(transfer.amount_declared)}.</b>{transfer.reference ? ` Referencia: ${transfer.reference}.` : ''} Todavía no hay dinero registrado: verifica que cayó y confírmalo para que entre al libro.
                {transfer.proof_path && <> · <button type="button" onClick={() => verProof(transfer.proof_path!)} style={{ color: 'var(--green-deep)', fontWeight: 700, background: 'none', border: 0, cursor: 'pointer', padding: 0 }}>Ver comprobante</button></>}
              </span>
              {!esVentas && <button type="button" className="btn ghost sm" onClick={async () => {
                const motivo = (await pedirTexto('Motivo del rechazo (se avisa al cliente para que reintente). No marca pagado ni cancela.'))
                if (motivo == null) return
                const r = await reviewTransfer(order.id, 'reject', motivo)
                if (!r.ok) { void avisar(r.error ?? 'No se pudo rechazar.'); return }
                onClose()
              }}>Rechazar pago informado</button>}
            </div>
          )}

          {cobrando && (
            <CobroModal order={order} saldo={dinero ? dinero.saldo : (order.total ?? 0)} onClose={() => setCobrando(false)} />
          )}

          {conFactura && (
            <section className={'fd2-hero' + (emitida ? '' : ' fd2-hero--gris')} data-testid="fd2-factura">
              <div className="fd2-hero-top">
                <div className="fd2-hero-ico">{emitida ? <FileCheck2 size={20} aria-hidden /> : <Ban size={20} aria-hidden />}</div>
                <div className="fd2-hero-txt">
                  <b>{emitida ? 'Factura timbrada' : cancelState === 'cancelada' ? 'Factura cancelada' : 'Factura'}</b>
                  {uuid && <span className="mono" title={uuid}>Folio fiscal {uuid}</span>}
                </div>
                {descargable && (
                  <div className="fd2-hero-btns">
                    <button className="btn btn-primary sm" type="button" disabled={viendo} onClick={() => void verPdf()} data-testid="fact-ver">
                      <Eye size={15} /> {viendo ? 'Abriendo…' : 'Ver factura'}
                    </button>
                    <button className="btn ghost sm" type="button" disabled={downloading !== null} onClick={() => bajarCfdi('pdf')}>
                      <Download size={15} /> {downloading === 'pdf' ? 'Descargando…' : 'Descargar PDF'}
                    </button>
                    <button className="btn ghost sm" type="button" disabled={downloading !== null} onClick={() => bajarCfdi('xml')}>
                      <Download size={15} /> {downloading === 'xml' ? 'Descargando…' : 'Descargar XML'}
                    </button>
                  </div>
                )}
              </div>
          {descargable && (
            <div style={{ marginTop: 10 }}>
              {cancelState === 'cancelada' && (
                <div className="sysnote" style={{ background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }}>
                  <Ban size={16} /><span>CFDI cancelado{cancelMotivoGuardado ? ` · motivo ${cancelMotivoGuardado}` : ''}. Si hay que facturar de nuevo, corrige los datos fiscales y usa «Volver a facturar».</span>
                </div>
              )}
              {cancelState === 'pendiente' && (
                <div className="sysnote" style={{ background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }}>
                  <Clock size={16} /><span style={{ flex: 1 }}>Cancelación pendiente (aceptación del receptor)</span>
                  <button className="btn ghost sm" type="button" disabled={refreshing} onClick={doRefresh}>
                    <RefreshCw size={14} /> {refreshing ? 'Actualizando…' : 'Actualizar estatus'}
                  </button>
                </div>
              )}
              {cancelState === 'rechazada' && (
                <div className="sysnote"><span>Cancelación no realizada · el CFDI sigue vigente.</span></div>
              )}
            </div>
          )}

            </section>
          )}

          {enviable && (
            <section className="vd2-sec">
              <h4>Mandarla al cliente</h4>
              <div className="fd2-envio">
                <div className="fd2-tile">
                  <div className="fd2-tile-t"><Mail size={16} aria-hidden /> Por correo</div>
                  <input type="email" placeholder="correo@cliente.mx" value={email} onChange={(e) => setEmail(e.target.value)} disabled={sending} aria-label="Correo de envío" />
                  {email.length > 0 && !emailOk && <div className="ms" style={{ color: 'var(--warn)' }}>Correo no válido.</div>}
                  {correoFiscal && (
                    <div className="ms" data-testid="fact-correo-auto">Al timbrar se mandó sola a <b>{correoFiscal}</b>. Reenvíala solo si no le llegó o la quiere en otro correo.</div>
                  )}
                  <button className="btn" type="button" disabled={sending || !emailOk} onClick={enviarFactura}>
                    <Mail size={15} /> {sending ? 'Enviando…' : sent || correoFiscal ? 'Reenviar factura' : 'Enviar factura'}
                  </button>
                </div>
                <div className="fd2-tile">
                  <div className="fd2-tile-t"><MessageCircle size={16} aria-hidden /> Por WhatsApp</div>
                  <div className="ms" data-testid="fact-whatsapp-nota">
                    {enlaceWa ? 'Le llega un enlace para descargar su PDF y XML escribiendo su RFC.' : enlaceWa === undefined ? 'Preparando el enlace de WhatsApp…' : 'No se pudo preparar el enlace de WhatsApp. Cierra el pedido y vuelve a abrirlo.'}
                  </div>
                  <button className="btn ghost" type="button" disabled={!enlaceWa} onClick={enviarWhatsApp} data-testid="fact-whatsapp">
                    <MessageCircle size={15} /> Enviar por WhatsApp
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* 16 dic 2026 (Roberto: «una forma de ver el método de pago antes de facturar»): los pagos del pedido con su
              forma, aquí mismo, antes de timbrar. La factura sale con la forma del pago más grande; si está mal, se corrige. */}
          {!emitida && (
            <section className="vd2-sec" data-testid="fact-como-pago">
              <h4>Cómo pagó</h4>
              <div className="ms" style={{ marginBottom: 8 }}>La factura sale con la forma de pago del cobro más grande. Si está mal, usa «Corregir forma» antes de timbrar. Si no aparece ningún pago, el pedido aún no tiene cobros registrados.</div>
              <PagosDelPedido orderId={order.id} recargar={Number(dinero?.cobrado_neto ?? 0)} puedeCorregir={rolFactura === 'admin' || rolFactura === 'pos'} />
            </section>
          )}

          <div className={'fd2-grid' + (editingFiscal && !emitida ? ' fd2-grid--uno' : '')}>
          {(order.invoice_requested || !emitida) && (
            <section className="vd2-sec" data-testid="fact-datos-fiscales">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <h4 style={{ margin: 0 }}>Datos fiscales del pedido</h4>
                <span className={'pill ' + (emitida ? 'p-ok' : snapOk ? 'p-ok' : 'p-warn')} style={{ marginLeft: 'auto' }}>
                  {emitida ? 'Timbrado' : snapOk ? 'Datos completos' : order.invoice_requested ? 'Datos incompletos' : 'Sin capturar'}
                </span>
              </div>
              {!order.invoice_requested && !snapOk && <div className="ms" style={{ marginTop: 6, color: 'var(--ink-3)' }} data-testid="fact-sin-solicitud">El cliente no pidió factura al comprar. Captura aquí sus datos fiscales para facturarle.</div>}
              {delExpediente && !snapOk && !emitida && <div className="ms" style={{ marginTop: 6, color: 'var(--green-deep)' }} data-testid="fact-del-expediente">Estos datos vienen del expediente del cliente. Revísalos y guárdalos para este pedido.</div>}
              {editingFiscal && !emitida ? (
                <div style={{ marginTop: 8 }}>
                  {esPG ? (
                    <div className="sysnote" style={{ display: 'block' }} data-testid="fact-pg-aviso">
                      <b>Factura a público en general.</b> Esta venta se factura sola a público en general (RFC XAXX010101000) y ya no entra a la factura global del mes. Ya no se podrá facturar a nombre del cliente, salvo que se cancele esta. El correo es a donde se manda el PDF.
                    </div>
                  ) : (
                    <button className="btn ghost sm" type="button" style={{ marginBottom: 8 }} onClick={usarPublicoGeneral} data-testid="fact-pg">Facturar a público en general</button>
                  )}
                  {perfiles.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }} data-testid="fact-perfiles">
                      <span className="ms" style={{ color: 'var(--ink-3)' }}>Guardadas en su ficha:</span>
                      {perfiles.filter((p) => p.razon_social).map((p) => (
                        <button key={p.id} type="button" className={'btn sm ' + (fiscal.rfc === p.rfc ? '' : 'ghost')} title={`${p.rfc} · ${p.razon_social}`}
                          onClick={() => setFiscal(normalizeFiscalProfile({ rfc: p.rfc, razon_social: p.razon_social ?? '', regimen: p.regimen ?? '', cp: p.cp ?? '', uso_cfdi: p.uso_cfdi ?? '', email_facturacion: p.email_facturacion ?? '' }))}
                          data-testid="fact-perfil">{p.alias || p.razon_social}</button>
                      ))}
                    </div>
                  )}
                  <FiscalFields value={fiscal} onChange={setFiscal} showErrors={showFiscalErr} />
                  {!esPG && <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 12.5, cursor: 'pointer' }}>
                    <input type="checkbox" checked={saveMaster} onChange={(e) => setSaveMaster(e.target.checked)} />
                    Guardar en la ficha del cliente (si el RFC es nuevo, se agrega como otra razón social)
                  </label>}
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
                    {(order.invoice_requested || snapOk) && <button className="btn ghost sm" type="button" disabled={savingFiscal} onClick={() => { setEditingFiscal(false); setFiscal(snapshot) }}>Cancelar</button>}
                    <button className="btn sm" type="button" disabled={savingFiscal} onClick={guardarFiscal}>{savingFiscal ? 'Guardando…' : 'Guardar datos fiscales'}</button>
                  </div>
                </div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <FiscalSummary value={snapshot} ficha />
                  {!emitida && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <button className="btn ghost sm" type="button" onClick={() => setEditingFiscal(true)}>Editar datos fiscales</button>
                    {!esPG && <button className="btn ghost sm" type="button" onClick={usarPublicoGeneral} data-testid="fact-pg-resumen">Facturar a público en general</button>}
                  </div>}
                </div>
              )}
            </section>
          )}
          <section className="vd2-sec">
            <h4>Productos</h4>
          <table className="tbl-cards">
            <thead><tr><th>Producto</th><th>Cant.</th><th>Importe</th></tr></thead>
            <tbody>
              {order.items.map((it) => (
                <tr key={it.id}>
                  <td data-label="Producto">{productsById[it.product_id ?? '']?.name ?? 'Producto'}</td>
                  <td data-label="Cant." className="mono">{cantidadVista(productsById[it.product_id ?? ''], it.qty)}</td>{/* CAJAS-MEDIOS */}
                  <td data-label="Importe" className="mono">{money((it.unit_price ?? 0) * it.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="cototal" style={{ marginTop: 12 }}><span>Total</span><b>{money(order.total)}</b></div>

          </section>
          </div>

          {corregible && (
            <div className="sysnote" style={{ display: 'block', marginTop: 16, ...(falloFiscal ? { background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' } : {}) }} data-testid="fact-corregir">
              {falloFiscal ? (
                <>
                  <b>No se timbró: {falloFiscal.titulo}</b>
                  <div style={{ marginTop: 4, color: 'var(--ink-2)' }}>{falloFiscal.queHacer}</div>
                </>
              ) : (
                <span>¿Algo de la solicitud está mal (RFC, razón social, régimen, CP, uso de CFDI o forma de pago)? Corrígelo antes de timbrar.</span>
              )}
              {corregida > 0 && <div style={{ marginTop: 4, color: 'var(--green-deep)' }} data-testid="fact-corregida">Corrección guardada. {paid ? 'Ahora usa «Timbrar factura».' : 'Se timbra cuando el pedido quede pagado.'}</div>}
              <div style={{ marginTop: 8 }}>
                <button className={falloFiscal ? 'btn sm' : 'btn ghost sm'} type="button" onClick={() => setCorrigiendo(true)} data-testid="fact-corregir-btn">
                  <RefreshCw size={14} /> {falloFiscal ? 'Corregir y volver a timbrar' : 'Corregir datos de la factura'}
                </button>
              </div>
            </div>
          )}
          {corrigiendo && fis.doc_id && (
            <CorregirFactura docId={fis.doc_id} onCerrar={() => setCorrigiendo(false)}
              onListo={() => { setCorrigiendo(false); setCorregida((n) => n + 1); recargarFiscal() }} />
          )}

          {!(emitida && !enPartes) && (
            <section className="vd2-sec">
              <h4>{paid ? 'Timbrar' : 'Cobro'}</h4>
          <div className="fd2-siguiente" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {!paid && !(transfer && esVentas) && (
              transfer ? (
                <button className="btn ghost" type="button" onClick={async () => {
                  const r = await reviewTransfer(order.id, 'confirm')
                  if (!r.ok) { void avisar(r.error ?? 'No se pudo confirmar.'); return }
                  onClose()
                }}>
                  <BadgeDollarSign size={15} /> Confirmar pago informado
                </button>
              ) : (
                <button className="btn ghost" type="button" onClick={() => setCobrando(true)}>
                  <BadgeDollarSign size={15} /> Registrar cobro
                </button>
              )
            )}
            {/* W3-A · El estado manda. `incierto` NO ofrece reintento: se concilia.
                Y "Solicitar factura" ya no promete un timbrado: registra la intención durable. */}
            {enPartes || emitida ? null : fis.status === 'incierto' ? (
              // Sin acción. Ni "reintentar", ni "emitir": de un estado ambiguo no se
              // vuelve a emitir, y la UI no debe ofrecer lo que el servidor prohíbe.
              // TIMBRADO REAL · tampoco aquí se reintenta: "Conciliar" primero busca la factura por su serie y folio.
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                <span className="ms" style={{ color: 'var(--warn)', maxWidth: 420, textAlign: 'left' }}><AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />{mensajeEstadoFiscal(fis)}</span>
                {fis.doc_id && <TimbrarCFDI docId={fis.doc_id} modo="conciliar" onCambio={() => { void estadoFiscalPedido(order.id).then(setFis); void reloadOrders() }} />}
              </div>
            ) : fis.status === 'en_proceso' ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                <span className="ms" style={{ color: 'var(--ink-3)' }}>{mensajeEstadoFiscal(fis)}</span>
                {fis.doc_id && <TimbrarCFDI docId={fis.doc_id} modo="conciliar" onCambio={() => { void estadoFiscalPedido(order.id).then(setFis); void reloadOrders() }} />}
              </div>
            ) : !paid ? (
              <span className="ms" style={{ color: 'var(--ink-3)' }}>El pedido debe estar pagado antes de facturarse.</span>
            ) : !snapOk ? (
              <span className="ms" style={{ color: 'var(--warn)' }}>Completa los datos fiscales del pedido antes de solicitar la factura.</span>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                {fis.status === 'pendiente' && fis.doc_id && <TimbrarCFDI key={`${fis.doc_id}:${corregida}`} docId={fis.doc_id} modo="timbrar" onCambio={() => { void estadoFiscalPedido(order.id).then(setFis); void reloadOrders() }} />}
                {/* Una rechazada se corrige arriba («Corregir y volver a timbrar»); volver a «Solicitar» la trataba como nueva. */}
                {!(fis.status === 'fallido' && corregible) && (
                  <button className={fis.status === 'pendiente' ? 'btn ghost sm' : 'btn'} type="button" disabled={solicitando} onClick={solicitarFactura}>
                    <FileText size={15} /> {solicitando ? 'Registrando…' : fis.status === 'pendiente' ? 'Actualizar solicitud' : fis.status === 'cancelado' ? 'Volver a facturar' : 'Solicitar factura'}
                  </button>
                )}
                {!(fis.status === 'fallido' && corregible) && (
                  <span className="ms" style={{ color: 'var(--ink-3)', maxWidth: 360, textAlign: 'left' }}>
                    {mensajeEstadoFiscal(fis)}
                  </span>
                )}
              </div>
            )}
          </div>
          {order.status !== 'cancelled' && (!emitida || enPartes) && (
            <FacturarEnPartes orderId={order.id} renglones={renglonesVenta} envio={Number(order.shipping_cost ?? 0)} receptorPedido={snapshot}
              partes={partes} pagado={paid} onCambio={recargarFiscal} />
          )}
            </section>
          )}


          {hayHistorial(historial) && <HistorialFacturas orderId={order.id} lista={historial} puedeNotas={!esVentas} onCambio={() => { setVerHistorial((n) => n + 1); recargarFiscal(); void reloadOrders() }} />}
          {nuevaPorEntrar?.status === 'timbrado' && cancelable && (
            <div className="sysnote" style={{ background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }} data-testid="fact-falta-cancelar"><AlertTriangle size={16} /><span>La factura nueva {folioDe(nuevaPorEntrar)} ya está timbrada. Falta cancelar la anterior: usa «Cancelar la anterior».</span></div>
          )}
          {cancelable && (
            <section className="vd2-sec vd2-otras" data-testid="fd2-otras">
              <h4>Otras acciones</h4>
              <div className="vd2-acciones">
                <button className="btn ghost sm vd2-peligro" style={{ marginLeft: 0 }} type="button" onClick={() => setShowCancel(true)}>
                  <Ban size={15} /> {nuevaPorEntrar?.status === 'timbrado' ? 'Cancelar la anterior' : 'Cancelar CFDI'}
                </button>
                {!esVentas && vigente && !nuevaPorEntrar && <button className="btn ghost sm" type="button" onClick={() => setHaciendoNota(true)} data-testid="fact-nota"><FileText size={15} /> Nota de crédito</button>}
              </div>
            </section>
          )}
          {showCancel && (
            <CancelarFactura orderId={order.id} docId={docVigente} receptor={snapshot} formaInicial="" nuevaYaTimbrada={nuevaPorEntrar?.status === 'timbrado' ? nuevaPorEntrar : null}
              onCerrar={() => setShowCancel(false)} onEstado={setCancelState} onCambio={() => { setVerHistorial((n) => n + 1); recargarFiscal(); void reloadOrders() }} />
          )}
          {haciendoNota && vigente && (
            <NotaCredito docId={vigente.id} folio={folioDe(vigente)} totalFactura={vigente.total ?? 0} yaEnNotas={enNotas} formaInicial=""
              onCerrar={() => setHaciendoNota(false)} onCambio={() => setVerHistorial((n) => n + 1)} />
          )}

        </div>
      </div>
      {pdfUrl && (
        <div className="overlay fact-visor-fondo" onClick={(e) => { e.stopPropagation(); setPdfUrl(null) }} data-testid="fact-visor">
          <div className="modal fact-visor" onClick={(e) => e.stopPropagation()}>
            <div className="mhead">
              <div><h3>Factura {order.external_ref}</h3><div className="ms">{clientName}</div></div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <a className="btn ghost sm" href={pdfUrl} target="_blank" rel="noreferrer">Abrir en otra pestaña</a>
                <button className="btn ghost sm" type="button" disabled={downloading !== null} onClick={() => bajarCfdi('pdf')}><Download size={15} /> Descargar</button>
                <button className="mclose" type="button" onClick={() => setPdfUrl(null)} aria-label="Cerrar"><X size={16} /></button>
              </div>
            </div>
            <iframe className="fact-visor-pdf" src={pdfUrl} title={`Factura ${order.external_ref}`} />
          </div>
        </div>
      )}
    </div>
  )
}

// REGISTRAR COBRO — el dinero ya llegó y se asienta en el libro. No "marca pagado":
// crea el asiento y el servidor recalcula payment_status (pending → parcial → paid).
// El monto se puede cobrar PARCIAL: se muestra el saldo y no se fuerza el total.
function CobroModal({ order, saldo, onClose }: { order: OrderWithItems; saldo: number; onClose: () => void }) {
  const { opId, renew } = useOpId()
  const { data: bankAll } = useBankAccounts()
  const bancos = bankAll.filter((b) => b.active)
  const [metodo, setMetodo] = useState<PaymentMethod>('transferencia')
  const [monto, setMonto] = useState(String(saldo > 0 ? saldo : (order.total ?? 0)))
  const [referencia, setReferencia] = useState('')
  const [banco, setBanco] = useState('')
  const [fecha, setFecha] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const montoN = Math.max(0, Number(monto) || 0)
  // Un cobro mayor al saldo casi siempre es un dedo de más (15000 → 150000): se bloquea y se dice por qué.
  const excede = saldo > 0 && montoN > saldo + 0.0001
  const valido = montoN > 0 && !excede
  const parcial = montoN + 0.0001 < saldo

  const cobrar = async () => {
    if (!valido || busy) return
    setBusy(true); setErr('')
    const r = await registrarCobroDePedido(opId, {
      orderId: order.id, method: metodo, amount: montoN,
      fechaValor: fecha || null, reference: referencia.trim() || null,
      bankAccountId: banco || null, actor: 'Facturación',
    })
    setBusy(false)
    if (!r.ok) { setErr(r.ambiguous ? AMBIGUO_MSG : (r.error ?? 'No se pudo registrar el cobro.')); return }
    renew()
    onClose()
  }

  const fld: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', marginTop: 6, backgroundColor: 'var(--cp-surface)' }
  const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

  return (
    <div className="overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div>
            <h3>Registrar cobro · {order.external_ref}</h3>
            <div className="ms">Saldo por cobrar: {money(saldo)}</div>
          </div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={lbl}>Forma de pago</label>
          <select style={fld} value={metodo} onChange={(e) => setMetodo(e.target.value as PaymentMethod)}>
            {METODOS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>

          <label style={lbl}>Monto recibido</label>
          <input type="number" min={0} step="0.01" style={fld} value={monto} onChange={(e) => setMonto(e.target.value)} />
          {excede && (
            <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }} data-testid="cobro-excede">
              El monto es mayor al saldo por cobrar ({money(saldo)}). Revisa la cantidad.
            </div>
          )}
          {parcial && montoN > 0 && (
            <div style={{ fontSize: 12, color: 'var(--warn)', marginTop: 6 }}>
              Cobro parcial: quedará un saldo de {money(saldo - montoN)}. El pedido NO pasa a pagado.
            </div>
          )}

          <label style={lbl}>Referencia <span style={{ opacity: .7, textTransform: 'none' }}>(opcional)</span></label>
          <input style={fld} value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="folio del depósito, autorización…" />

          {bancos.length > 0 && metodo !== 'efectivo' && (
            <>
              <label style={lbl}>Cuenta donde cayó <span style={{ opacity: .7, textTransform: 'none' }}>(opcional)</span></label>
              <select style={fld} value={banco} onChange={(e) => setBanco(e.target.value)}>
                <option value="">Sin especificar</option>
                {bancos.map((b) => { const tail = last4(b.account_number) || last4(b.clabe); return <option key={b.id} value={b.id}>{b.bank_name}{tail ? ` ···· ${tail}` : ''}</option> })}
              </select>
            </>
          )}

          <label style={lbl}>Fecha del movimiento <span style={{ opacity: .7, textTransform: 'none' }}>(opcional · hoy si se deja vacío)</span></label>
          <input type="date" style={fld} value={fecha} onChange={(e) => setFecha(e.target.value)} />

          {err && (
            <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}>
              <span>{err}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="btn" type="button" onClick={cobrar} disabled={!valido || busy} style={!valido || busy ? { opacity: .55, cursor: 'not-allowed' } : undefined}>
              <BadgeDollarSign size={15} /> {busy ? 'Registrando…' : `Registrar ${money(montoN)}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// POR FOLIO (7 dic 2026, Claudia): cada folio REN en orden de elaboración, también los que Facturama rechazó, con
// el motivo. Un folio rechazado no existe ante el SAT ni gastó timbre; la venta se volvió a timbrar con otro folio.
function TablaFolios({ filas, ordenPorId, onAbrir }: { filas: DocFiscal[]; ordenPorId: Record<string, OrderWithItems | undefined>; onAbrir: (orderId: string) => void }) {
  return (
    <div className="card" style={{ padding: 0 }} data-testid="fact-folios">
      <div className="ms" style={{ padding: '12px 16px 0' }}>
        Cada folio en el orden en que se hizo. Los que dicen <b>«No se timbró»</b> los rechazó Facturama: no existen ante el SAT,
        no gastaron timbre y no hay que cancelarlos; esa venta se timbró después con otro folio.
      </div>
      <div style={{ padding: '8px 14px 0' }}>
        <table className="tbl-cards">
          <thead><tr><th>Folio</th><th>Fecha</th><th>Cliente</th><th>RFC</th><th>Pedido</th><th>Total</th><th>Estado</th></tr></thead>
          <tbody>
            {filas.map((d) => {
              const e = estadoFolio(d); const o = ordenPorId[d.order_id]
              return (
                <tr key={d.id} className={o ? 'clickrow' : undefined} tabIndex={o ? 0 : undefined} onClick={o ? () => onAbrir(d.order_id) : undefined}
                  onKeyDown={o ? (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onAbrir(d.order_id) } } : undefined} data-testid="fact-folio-fila">
                  <td data-label="Folio" className="mono"><b>{folioFactura(d)}</b>{d.parte ? <small> · parte {d.parte}</small> : null}</td>
                  <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{fmtDate(d.timbrada_at ?? d.created_at)}</td>
                  <td data-label="Cliente">{d.razon_social ?? '—'}</td>
                  <td data-label="RFC" className="mono">{d.rfc ?? '—'}</td>
                  <td data-label="Pedido" className="mono">{o?.external_ref ?? '—'}</td>
                  <td data-label="Total" data-rol="valor" className="mono">{d.total != null ? money(d.total) : '—'}</td>
                  <td data-label="Estado"><span className={'pill ' + e.pill}>{e.label}</span>{e.detalle ? <div className="ms fact-folio-motivo">{e.detalle}</div> : null}</td>
                </tr>
              )
            })}
            {filas.length === 0 && <tr><td colSpan={7} style={{ color: 'var(--ink-3)' }}>Nada coincide con la búsqueda.</td></tr>}
          </tbody>
        </table>
      </div>
      <div style={{ padding: '8px 16px 14px', display: 'flex', justifyContent: 'flex-end' }}>
        <ExportButton name="facturas-por-folio" label="Descargar" rows={filas} columns={[
          { key: 'folio', label: 'Folio', format: (_v, d) => folioFactura(d) ?? '' },
          { key: 'created_at', label: 'Fecha', format: (_v, d) => fmtDate(d.timbrada_at ?? d.created_at) },
          { key: 'razon_social', label: 'Cliente' },
          { key: 'rfc', label: 'RFC' },
          { key: 'order_id', label: 'Pedido', format: (v) => ordenPorId[v as string]?.external_ref ?? '' },
          { key: 'total', label: 'Total', format: (v) => (v != null ? money(v as number) : '') },
          { key: 'status', label: 'Estado', format: (_v, d) => estadoFolio(d).label },
          { key: 'uuid', label: 'UUID' },
          { key: 'error_message', label: 'Motivo', format: (_v, d) => estadoFolio(d).detalle ?? '' },
        ]} />
      </div>
    </div>
  )
}
