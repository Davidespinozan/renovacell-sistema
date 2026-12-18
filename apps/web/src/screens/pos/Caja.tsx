// Caja (Punto de Venta): venta en persona. Selecciona productos, arma la venta,
// cobra (efectivo/tarjeta) y completa. Al cobrar: crea orden POS pagada/entregada
// y descuenta inventario por lote (FEFO de Almacén, reutilizada).
import { useApartados, restarApartados } from '../../data/ops/apartados'
import { AvisoCliente, AVISO_SIEMPRE, canalesDe, type MedioAviso } from '../../app/AvisoCliente'   // AVISO AL CLIENTE (30 nov 2026)
import { Vacio } from '../../app/EmptyState'
import { BarraVenta } from './BarraVenta'
import { AvisoSeLoLleva } from './AvisoSeLoLleva'   // ¿SE LO LLEVA HOY? (3 dic 2026)
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { cantidadVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'   // CAJAS-MEDIOS
import { hasSupabase, supabase } from '../../lib/supabase'
import { FiscalFields } from '../../app/FiscalFields'
import { customerFiscal, upsertCustomerFiscal } from '../../data/store/customersStore'
import { fiscalDelExpediente, pedirFacturaConExpediente, type FiscalEnExpediente } from '../../data/ops/fiscalExpediente'   // DATOS FISCALES DEL EXPEDIENTE (27 nov 2026)
import { FiscalDelExpediente } from '../../app/FiscalDelExpediente'
import { avisar } from '../../app/dialogos'
import { emptyFiscalProfile, isFiscalProfileComplete, normalizeFiscalProfile, type FiscalProfile } from '../../data/ops/fiscal'
import { enviarReciboWhatsApp, imprimirVenta, VentaTicketPrint } from './ventaRecibo'
import { useEnlaceFactura } from '../../data/ops/autofactura'   // QR para pedir la factura
import { BotonNotaVenta } from '../../app/NotaVenta'
import { useProducts, isActiveProduct } from '../../data/hooks/useProducts'
import { useLots } from '../../data/hooks/useLots'
import { useDoctors } from '../../data/hooks/useDoctors'
import { useCustomers, useCustomerSearch } from '../../data/hooks/useCustomers'
import { useCustodies, useCustodyStock } from '../../data/hooks/useCustody'
import { saldoPorProducto, custodiaAbiertaDe, subscribeDisponible, getDisponibleSnapshot, disponiblePorProducto } from '../../data/store/custodyStore'
import { currentUserId } from '../../lib/supabase'
import { useReglasPrecio } from '../../data/hooks/useReglasPrecio'   // PROMO-1 · volumen + promociones vigentes
import { cantidadesVolumen, effectiveUnitPrice, etiquetaNivel, volumeSavings, volumePromoLabel } from '../../data/ops/volumePricing'
import { useInfoMayoreo } from '../../data/hooks/useInfoMayoreo'
import { AvisoAhorroVolumen } from '../../app/AvisoAhorroVolumen'
import { useRole } from '../../auth/RoleContext'
import { BuscadorClientes } from '../../data/ops/buscarClientes'
import { SelectorClienteVentas } from './SelectorCliente'
import { NuevoPedido } from '../sales/NuevoPedido'
import { NuevaCotizacion } from '../sales/NuevaCotizacion'   // COTIZAR DESDE PUNTO DE VENTA
import { avisarCotizaciones } from '../home/CotizacionesInicio'
import { stockByProduct, stockInfoFor, LOW_STOCK, type StockInfo } from '../../data/ops/stock'
import { venderPOS, newPosOp, type PosOp, type PosResult } from '../../data/ops/pos'
import { FormaDePago } from '../../app/FormaDePago'
import { DescuentoVenta } from '../../app/DescuentoVenta'   // DESCUENTOS (8 dic 2026)
import { usePricing } from '../../data/hooks/usePricing'   // PRECIO PÚBLICO (14 dic 2026)
import { LISTA_PUBLICO, listaDelCliente } from '../../data/store/pricingStore'
import { seAplicaAlCrear, totalConDescuento, faltaEnDescuento, type PeticionDescuento } from '../../data/ops/descuentos'
import { cobroParaServidor, faltaEnCobro, type CobroElegido } from '../../data/ops/cobro'
import { hoyNegocio } from '../../data/periodo'
import { textoMetodoPago } from '../../data/ops/money'
import { estadoOperacion } from '../../data/ops/w1Command'
import { CUSTODY_INVENTORY_DISABLED, CUSTODY_DISABLED_MSG } from '../../data/ops/w1Flags'
import { orderClientName } from '../../data/ops/orderClient'
import { clienteDePedido } from '../../data/mock/profiles'
import type { Customer } from '../../data/ops/customer'
import type { OrderWithItems } from '../../data/hooks/useOrders'
import type { ProductSafe } from '../../data/types'
import { miembrosEventos } from '../../data/ops/custody'   // EVENTOS CON EQUIPO (2 nov 2026)

interface Line { product: ProductSafe; qty: number }
interface Client { id: string; name: string; phone?: string | null }

export function Caja() {
  const { data: products } = useProducts()
  const { data: lots } = useLots()
  const { data: doctors } = useDoctors()
  // W2-C · contexto de venta: MOSTRADOR o una CUSTODIA propia (consignación o evento).
  // Las dos venden por la misma ruta (venderPOS); la custodia solo añade de qué saldo sale.
  const { data: custodias } = useCustodies()
  const { data: custodyStock } = useCustodyStock()
  const volRules = useReglasPrecio()
  const { user, role, logout } = useRole()
  // SEC-C4-B3 · Solo Dirección conserva el directorio completo en el selector. Ventas (y cualquier otro rol que llegue
  // a la Caja) NO lo precarga: elige de su cartera o con la búsqueda segura (nombre y últimos 4 dígitos).
  const esDireccion = role === 'admin'
  const { data: allCustomers } = useCustomers(esDireccion)
  const buscadorRef = useRef<BuscadorClientes | null>(null)
  if (!buscadorRef.current) buscadorRef.current = new BuscadorClientes()
  useEffect(() => () => { buscadorRef.current?.limpiar() }, [])
  // Precio unitario efectivo previsto = LEAST(precio base, volumen por cantidad). El servidor
  // (vender_pos → precio_de) es la autoridad del cobro; esto es previsualización para el vendedor.
  const effOf = (p: ProductSafe, qty: number): number => pubOf(p.id) ?? effectiveUnitPrice(p.price, volRules, p.id, qty, vq[p.id]) ?? (p.price ?? 0)
  const uid = currentUserId()
  // EVENTOS CON EQUIPO · vende el responsable y también quien Alberto puso en el equipo del evento
  const [misEventos, setMisEventos] = useState<Set<string>>(new Set())
  const hayEventos = custodias.some((c) => c.kind === 'evento' && c.status === 'abierta')   // sin eventos abiertos no se consulta nada
  useEffect(() => { if (hayEventos) void miembrosEventos().then((m) => setMisEventos(new Set(m.filter((x) => x.profile_id === uid).map((x) => x.custody_id)))) }, [uid, hayEventos])
  const misCustodias = useMemo(
    () => custodias.filter((c) => c.status === 'abierta' && (c.holder_user_id === uid || misEventos.has(c.id))),
    [custodias, uid, misEventos])
  // Contexto de venta: mostrador (null) o una custodia propia. En custodia la venta
  // descuenta el saldo del tenedor; de mostrador, la disponibilidad del almacén.
  const [custodyId, setCustodyId] = useState<string | null>(null)
  const disponible = useSyncExternalStore(subscribeDisponible, getDisponibleSnapshot, getDisponibleSnapshot)
  // Solo productos activos y con precio (no se vende lo oculto).
  const sellable = useMemo(() => products.filter((p) => p.price != null && isActiveProduct(p) && p.sellable !== false), [products])
  // W2-C · De qué se vende:
  //  · en CUSTODIA, del saldo EN PODER del tenedor (derivado del libro, no de un contador);
  //  · de MOSTRADOR, de la DISPONIBILIDAD del almacén (propio − lo que está en custodia).
  // Las dos las define el servidor; aquí solo se muestran.
  const apartados = useApartados()   // APARTADO (16 dic 2026)
  const stockMap = useMemo(() => {
    if (custodyId) {
      const m: Record<string, StockInfo> = {}
      Object.entries(saldoPorProducto(custodyStock, custodyId)).forEach(([pid, q]) => {
        m[pid] = { qty: q, tracked: true, status: q <= 0 ? 'out' : q <= LOW_STOCK ? 'low' : 'ok' }
      })
      return m
    }
    // AUDITORÍA (19 nov 2026) · de mostrador se puede vender lo DISPONIBLE (lo que está en custodia de una vendedora no):
    // antes se mostraba todo el lote y al cobrar fallaba con «verifica existencias».
    // APARTADO (16 dic 2026, Toño): tampoco se vende en mostrador lo que ya está vendido en un pedido por salir.
    const base = restarApartados(stockByProduct(lots), apartados)
    if (!disponible.length) return base
    const disp = disponiblePorProducto(disponible)
    const m: Record<string, StockInfo> = {}
    Object.entries(base).forEach(([pid, info]) => {
      const q = pid in disp ? Math.min(info.qty, disp[pid]) : info.qty   // REVISIÓN · disponibilidad aún sin ese producto (recién cargado): manda el lote
      m[pid] = info.tracked ? { ...info, qty: q, status: q <= 0 ? 'out' : q <= LOW_STOCK ? 'low' : 'ok' } : info
    })
    return m
  }, [custodyId, custodyStock, lots, disponible, apartados])
  const productName = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p.name])) as Record<string, string>, [products])
  const unidadesRecibo = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products])   // CAJAS-MEDIOS · recibo en cajas
  const [buscar, setBuscar] = useState('')
  // Buscador: por nombre, categoría o SKU (útil en un evento con fila; también sirve para
  // teclear/escanear el código y encontrarlo sin scrollear 64 productos).
  const filtered = useMemo(() => {
    const s = buscar.trim().toLowerCase()
    if (!s) return sellable
    return sellable.filter((p) => `${p.name} ${p.category ?? ''} ${p.sku ?? ''}`.toLowerCase().includes(s))
  }, [sellable, buscar])

  const [cart, setCart] = useState<Record<string, number>>({})
  const infoMayoreo = useInfoMayoreo()   // MAYOREO-50 · 50 cajas del pedido
  // MAYOREO-REGLAS · piezas que cuentan para el volumen con TODO el pedido (juntar 10 / uno en mayoreo → todo a mayoreo).
  const vq = useMemo(() => cantidadesVolumen(Object.entries(cart).map(([product_id, qty]) => ({ product_id, qty })), volRules, infoMayoreo), [cart, volRules, infoMayoreo])
  // COBRO-U · la misma «Forma de pago» que en todos los puntos de venta (en mostrador: con pago o crédito).
  const [cobro, setCobro] = useState<CobroElegido | null>({ forma: 'efectivo' })
  const [avisoMedio, setAvisoMedio] = useState<MedioAviso>(AVISO_SIEMPRE)   // 15 dic 2026: siempre se manda (dueño); ya no se pregunta
  const method = cobro?.forma ?? 'efectivo'
  // ENT-POS (dueño, 17 oct 2026): desde el Punto de venta también se levantan pedidos CON ENTREGA (domicilio del cliente,
  // local/foráneo/recoger, flete y fecha). 'ahora' = venta de mostrador (cobro inmediato, como siempre); 'entrega' = pedido.
  const [entrega, setEntrega] = useState<'ahora' | 'entrega'>('ahora')
  const [pedidoAbierto, setPedidoAbierto] = useState(false)
  const [cotizando, setCotizando] = useState(false)
  const [client, setClient] = useState<Client | null>(null) // opcional: null = mostrador
  // PRECIO PÚBLICO (14 dic 2026): si el cliente elegido compra a precio público, ese manda tal cual (lo cobra igual el servidor).
  const { prices: preciosLista } = usePricing()
  const [listaCli, setListaCli] = useState<string | null>(null)
  useEffect(() => { let vivo = true; setListaCli(null); if (client?.id) void listaDelCliente({ customerId: client.id }).then((l) => { if (vivo) setListaCli(l) }); return () => { vivo = false } }, [client?.id])
  const esPublico = listaCli === LISTA_PUBLICO
  function pubOf(id: string): number | null { return esPublico ? preciosLista.find((r) => r.product_id === id && r.list_id === LISTA_PUBLICO)?.price ?? null : null }
  const [pickOpen, setPickOpen] = useState(false)
  const [done, setDone] = useState<OrderWithItems | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [cobrando, setCobrando] = useState(false)
  const [lastPago, setLastPago] = useState<{ recibido: number; cambio: number } | null>(null) // para el recibo
  // CFDI: el cliente puede pedir factura en la venta. El receptor viaja en `invoice_meta.receiver` y el servidor lo
  // registra en la MISMA operación del cobro (vender_pos, atómico e idempotente).
  // SEC-C4-B5b · DATOS FISCALES DE LA VENTA ≠ PERFIL FISCAL PERMANENTE: solo Dirección precarga y actualiza el
  // perfil permanente del cliente (customers.meta.fiscal vía RPC). Ventas captura el receptor SOLO para esta
  // venta: no lee el expediente fiscal de la cuenta ni escribe en él.
  const [invoiceReq, setInvoiceReq] = useState(false)
  const [fiscal, setFiscal] = useState<FiscalProfile>(emptyFiscalProfile())
  const [showFiscalErr, setShowFiscalErr] = useState(false)
  const fiscalKeyRef = useRef<string>('')
  // EXPEDIENTE (27 nov 2026): si el cliente ya tiene datos fiscales, Ventas pide la factura con ellos sin teclearlos (ni
  // verlos completos: el servidor los pone al pedir la factura). Puede capturar otros para esta venta.
  const [expediente, setExpediente] = useState<FiscalEnExpediente | null>(null)
  const [usaExp, setUsaExp] = useState(true)
  const conExpediente = invoiceReq && !esDireccion && !!expediente && usaExp
  // W1: identidad estable de la venta EN CURSO. Mientras la misma venta se reintenta tras una
  // respuesta ambigua se reusa el mismo order_id/folio (el servidor no duplica); se renueva al
  // confirmar o ante un rechazo definitivo.
  const posOpRef = useRef<{ fp: string; op: PosOp } | null>(null)

  // Precarga (solo Dirección) el perfil fiscal MASTER del cliente al activar factura o cambiar de cliente.
  // Para los demás el formulario arranca en blanco, también al cambiar de cuenta (no se arrastra el receptor).
  useEffect(() => {
    const key = `${invoiceReq ? '1' : '0'}|${client?.id ?? ''}`
    if (key === fiscalKeyRef.current) return
    fiscalKeyRef.current = key
    setExpediente(null)
    if (!invoiceReq) return
    const elegido = client?.id ?? null
    const sigue = () => fiscalKeyRef.current === key   // si cambió de cliente mientras llegaba, se descarta
    ;(async () => {
      if (esDireccion && hasSupabase && elegido) {
        const { data } = await supabase.from('customers').select('meta').eq('id', elegido).maybeSingle()
        let m = customerFiscal(data as { meta: unknown } | null)
        // El perfil predeterminado del expediente manda sobre la ficha antigua cuando esta viene vacía.
        if (!m.rfc) { const exp = await fiscalDelExpediente(elegido); if (exp?.completo) m = exp.completo }
        if (sigue()) setFiscal(m)
      } else {
        setFiscal(emptyFiscalProfile())
        // Ventas: formulario en blanco, pero si el expediente ya tiene datos fiscales se ofrece usarlos.
        if (!esDireccion && elegido) { const exp = await fiscalDelExpediente(elegido); if (sigue()) { setExpediente(exp); setUsaExp(!!exp) } }
      }
    })()
  }, [invoiceReq, client?.id, esDireccion])
  // Ventas del turno (en memoria) para poder REIMPRIMIR el recibo si el cliente vuelve.
  type VentaTurno = { order: OrderWithItems; clientName: string; pago: { recibido: number; cambio: number } | null }
  const [ventasTurno, setVentasTurno] = useState<VentaTurno[]>([])
  const [reprint, setReprint] = useState<VentaTurno | null>(null)
  // Nombre del cliente: snapshot del customer → doctor legacy → mostrador (sin N+1).
  const clientNameFor = (o: OrderWithItems) =>
    orderClientName(o, (id) => doctors.find((d) => d.id === id)?.full_name, 'Mostrador · público general')

  const lines: Line[] = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => ({ product: sellable.find((p) => p.id === id), qty }))
        .filter((l): l is Line => Boolean(l.product)),
    [cart, sellable],
  )
  const totalLista = lines.reduce((s, l) => s + effOf(l.product, l.qty) * l.qty, 0)
  // DESCUENTOS (8 dic 2026) · el mismo apartado que en Nuevo pedido. El especial de Ventas deja la venta por cobrar
  // hasta que Dirección lo apruebe (el producto sí sale); empleado, cortesía y lo que pone Dirección se aplican al momento.
  const [descuento, setDescuento] = useState<PeticionDescuento | null>(null)
  const pideDescuento = descuento && descuento.pct > 0 ? descuento : null
  const totalDesc = pideDescuento ? totalConDescuento(lines.map((l) => ({ precio: effOf(l.product, l.qty), qty: l.qty, id: l.product.id })), pideDescuento.pct, pideDescuento.productos) : totalLista
  const descPendiente = !!pideDescuento && !seAplicaAlCrear(pideDescuento, role)
  const total = descPendiente ? totalLista : totalDesc
  const unidades = lines.reduce((s, l) => s + l.qty, 0)
  const ticketRef = useRef<HTMLDivElement>(null)
  const savings = lines.reduce((s, l) => s + volumeSavings(l.product.price, volRules, l.product.id, l.qty, vq[l.product.id]), 0)
  const recibidoN = cobro?.forma === 'efectivo' && cobro.recibido != null ? cobro.recibido : null
  const cambio = recibidoN != null ? recibidoN - total : 0
  // Efectivo que alcance, transferencia con referencia, crédito con fecha: lo mismo que valida el servidor.
  const efectivoOk = descPendiente ? !faltaEnDescuento(pideDescuento) : faltaEnCobro(cobro, total, 'mostrador', null, hoyNegocio()) == null && !faltaEnDescuento(pideDescuento)

  // No vender más de lo disponible en inventario.
  const add = (id: string) => setCart((c) => {
    const info = stockInfoFor(stockMap, id)
    const max = info.tracked ? info.qty : 0
    const next = (c[id] ?? 0) + 1
    return next > max ? c : { ...c, [id]: next }
  })
  const dec = (id: string) =>
    setCart((c) => {
      const q = (c[id] ?? 0) - 1
      if (q <= 0) { const { [id]: _d, ...rest } = c; return rest }
      return { ...c, [id]: q }
    })

  const cobrar = async () => {
    if (cobrando) return
    setCobrando(true)
    setErr(null)
    const posLines = lines.map((l) => ({ product_id: l.product.id, qty: l.qty, unit_price: effOf(l.product, l.qty) }))
    // W2-C · UNA sola ruta económica: venderPOS. La custodia solo indica de qué saldo
    // sale el producto; el pedido, el precio del servidor, el movimiento de inventario y
    // el asiento de dinero son los mismos que en mostrador.
    let res: PosResult
    {
      // CFDI omnicanal: Dirección guarda el perfil fiscal en el MASTER del cliente (si hay) vía RPC. Para todos,
      // el SNAPSHOT del receptor queda en el pedido (invoice_meta.receiver, atómico en vender_pos).
      let invoiceMeta: Record<string, unknown> | null = null
      if (invoiceReq && !conExpediente) {
        if (!isFiscalProfileComplete(fiscal)) { setCobrando(false); setShowFiscalErr(true); return }   // sin receptor válido no se cobra
        if (esDireccion && client?.id) {
          const saved = await upsertCustomerFiscal(client.id, fiscal)
          if (!saved.ok) { setCobrando(false); setErr(saved.error ?? 'No se pudieron guardar los datos fiscales.'); window.setTimeout(() => setErr(null), 4000); return }
        }
        invoiceMeta = { receiver: normalizeFiscalProfile(fiscal) }
      }
      const fp = JSON.stringify({ posLines, total, method, descuento: pideDescuento, cobro: cobro ? cobroParaServidor(cobro) : null, client: client?.id ?? null, invoiceReq: invoiceReq && !conExpediente, invoiceMeta })
      if (posOpRef.current && posOpRef.current.fp !== fp) {
        // La venta anterior quedó AMBIGUA y el carrito cambió: antes de cobrar otra, verifica.
        const prev = await estadoOperacion(posOpRef.current.op.orderId)
        if (prev) {
          const folioPrev = posOpRef.current.op.folio
          posOpRef.current = null
          setCobrando(false)
          setErr(`La venta anterior (${folioPrev}) SÍ quedó registrada. Revisa Ventas antes de cobrar de nuevo.`)
          return
        }
        posOpRef.current = null
      }
      const op = posOpRef.current?.op ?? newPosOp()
      posOpRef.current = { fp, op }
      res = await venderPOS(posLines, total, method, {
        customerId: client?.id ?? null,
        customer: client ? { name: client.name, phone: client.phone ?? null } : null,
        seller: user?.email ?? null, invoiceRequested: invoiceReq && !conExpediente, invoiceMeta, op,
        custodyId,
        // Efectivo con el que paga el cliente: viaja al servidor como evidencia del
        // asiento (recibido/cambio) para que el corte de caja pueda explicarse.
        efectivoRecibido: recibidoN,
        cobro: cobro ? cobroParaServidor(cobro) : null,
        avisoCliente: client ? { canales: canalesDe(avisoMedio) } : null,   // AVISO AL CLIENTE (30 nov 2026)
        descuento: pideDescuento as Record<string, unknown> | null,
      })
      if (!(res as { ambiguous?: boolean }).ambiguous) posOpRef.current = null
    }
    setCobrando(false)
    if (res.ok && res.order) {
      const order = res.order
      // Factura con los datos del expediente: la venta ya quedó; ahora se pide la factura y el servidor pone el receptor.
      if (conExpediente) {
        const f = await pedirFacturaConExpediente(order.id)
        if (!f.ok) void avisar(`La venta SÍ quedó registrada, pero la factura no quedó pedida. ${f.error} Pídela desde Facturación o avisa a Dirección.`)
      }
      const pago = recibidoN != null ? { recibido: recibidoN, cambio } : null
      setLastPago(pago)
      setVentasTurno((v) => [{ order, clientName: clientNameFor(order), pago }, ...v].slice(0, 50))
      setReprint(null)
      setDone(order)
      setCart({})
      setClient(null)
      setCobro({ forma: 'efectivo' })
      setDescuento(null)
      if (descPendiente) void avisar(`La venta ${order.external_ref ?? ''} quedó POR COBRAR: el descuento espera la aprobación de Dirección. Cuando lo aprueben te llega aviso y la cobras en «Cobrar pedidos» con el total ya rebajado.`)
      setInvoiceReq(false)
      setFiscal(emptyFiscalProfile())
      setShowFiscalErr(false)
      fiscalKeyRef.current = ''
    } else {
      // La RPC atómica falla ANTES de cobrar si el inventario no alcanza: no hay venta fantasma.
      // El error del servidor queda VISIBLE hasta la siguiente acción (no desaparece solo).
      setErr(res.error ?? 'No se pudo completar la venta. Verifica existencias en Almacén.')
    }
  }

  // QR para pedir la factura: el de la venta recién hecha o el de la que se reimprime.
  const enlaceRecibo = useEnlaceFactura(done?.id ?? reprint?.order.id ?? null)
  // Reimprime el recibo de una venta del turno: monta su ticket y abre el diálogo.
  const reimprimir = (v: VentaTurno) => {
    setReprint(v)
    requestAnimationFrame(() => requestAnimationFrame(() => imprimirVenta()))
  }

  return (
    <div className="grid pos-wrap">
      {/* Catálogo POS (solo productos con precio) */}
      <div className="grid" style={{ gap: 16 }}>
        <div className="eyebrow crumb">Punto de Venta · Caja</div>
        {/* Buscador con el patrón .searchbox del sistema (ícono + campo sin borde propio). Sigue
            filtrando por nombre, categoría y SKU; el texto corto solo es lo que cabe sin cortarse. */}
        {/* CALIDAD VISUAL · en celular el cliente de la venta va ARRIBA (antes quedaba hasta abajo, tras todo el catálogo) */}
        <button type="button" className="pos-cliente-top" onClick={() => setPickOpen(true)} data-testid="pos-cliente-top">
          <Icon name="usercheck" style={{ width: 16, height: 16, color: client ? 'var(--green-deep)' : 'var(--ink-3)' }} />
          <span className="pct-tx"><small>Vendiendo a</small><b>{client ? client.name : 'Mostrador · público general'}</b>{esPublico && <small data-testid="caja-compra-publico">Compra a precio público</small>}</span>
          <span className="pct-cta">{client ? 'Cambiar cliente' : 'Elegir cliente'}</span>
        </button>
        <label className="searchbox pos-search">
          <Icon name="search" aria-hidden />
          <input
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Buscar producto o SKU"
            aria-label="Buscar producto por nombre, categoría o SKU"
          />
        </label>
        {filtered.length === 0 ? (
          <Vacio icono="search" titulo={<>Ningún producto coincide con “{buscar}”.</>} accion={<button type="button" className="btn ghost sm" onClick={() => setBuscar('')}>Limpiar búsqueda</button>} />
        ) : (
        <div className="posgrid">
          {filtered.map((p) => {
            const qty = cart[p.id] ?? 0
            const stock = stockInfoFor(stockMap, p.id)
            const out = !stock.tracked || stock.qty <= 0
            return (
              // Agotado: la tarjeta conserva su contraste (antes opacity .55 lavaba toda la rejilla cuando
              // casi todo está en cero); solo se atenúa la imagen y la píldora "Agotado" dice el porqué.
              <div key={p.id} className={out ? 'poscard is-out' : 'poscard'} aria-disabled={out || undefined} onClick={() => { if (!out) add(p.id) }}>
                {p.image_url ? (
                  <img src={p.image_url} alt="" loading="lazy" className="posthumb" />
                ) : (
                  <div className="posthumb pos-noimg" aria-hidden="true"><Icon name="pkg" /></div>
                )}
                <h5>{p.name}</h5>
                <div className="lt">{p.category}</div>
                {/* CAJAS-MEDIOS: precio por caja, existencias y cantidad en cajas para la media caja */}
                <div className="pr">{pubOf(p.id) != null ? <span data-testid="caja-precio-publico">{money(precioVista(p, pubOf(p.id) ?? 0))} · público</span> : qty > 0 && effOf(p, qty) < (p.price ?? 0) ? money(precioVista(p, effOf(p, qty))) : money(p.price == null ? p.price : precioVista(p, p.price))}{esMediaCaja(p) ? ' por caja' : ''}</div>
                {(() => { const promo = volumePromoLabel(p.price, volRules, p.id); const disc = qty > 0 && effOf(p, qty) < (p.price ?? 0); const nivel = etiquetaNivel(p.price, volRules, p.id, qty, vq[p.id])
                  return promo ? <div className="pos-promo" title={promo}>{nivel ?? (disc ? 'Precio por volumen' : promo)}</div> : null })()}
                {out ? <span className="pill p-dang" style={{ marginTop: 6 }}>Agotado</span>
                  : stock.status === 'low' ? <span className="pill p-warn" style={{ marginTop: 6 }}>Quedan {cantidadVista(p, stock.qty)}</span> : null}
                {/* CALIDAD VISUAL · «+» visible: antes no se sabía que tocar la tarjeta agregaba */}
                {!out && qty === 0 && <span className="pos-add" aria-hidden="true"><Icon name="plus" /></span>}
                {qty > 0 && (
                  <div className="pos-stepper" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                    <button className="btn ghost sm" type="button" onClick={() => dec(p.id)}><Icon name="minus" /></button>
                    <span className="mono">{numeroVista(p, qty)}</span>
                    <button className="btn sm" type="button" onClick={() => add(p.id)}><Icon name="plus" /></button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        )}
      </div>

      {/* Ticket */}
      <BarraVenta unidades={unidades} total={total} ancla={ticketRef} />
      {/* El sticky vive en pulido-operacion.css: en escritorio el que desplaza es .canvas, y el top:90
          en línea lo empujaba 90 px abajo del buscador aun sin scroll. En teléfono no aplica (barra de venta). */}
      <div ref={ticketRef} className="card ticket pos-ticket" style={{ scrollMarginTop: 84 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 8 }}>
          <Icon name="store" style={{ width: 18, height: 18, color: 'var(--green-deep)' }} />
          <h3 style={{ fontSize: 16, fontWeight: 600 }}>Venta</h3>
          {lines.length > 0 && !custodyId && (
            /* COTIZAR DESDE PUNTO DE VENTA (28 nov 2026, dueño: «unificar cotización en Inicio, Conversaciones y Punto de venta»):
               la MISMA ventana y las MISMAS reglas de precio; queda en «Cotizaciones por cerrar» de Inicio. No es venta. */
            <button className="btn ghost sm" type="button" style={{ marginLeft: 'auto' }} disabled={!client} title={client ? 'Guardar como cotización (no es venta)' : 'Elige al cliente para cotizarle'}
              onClick={() => setCotizando(true)} data-testid="pos-cotizar">Cotizar</button>
          )}
          {lines.length > 0 && <button className="btn ghost sm" type="button" style={custodyId ? { marginLeft: 'auto' } : undefined} onClick={() => setCart({})}>Vaciar</button>}
        </div>

        {misCustodias.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 12.5, color: 'var(--ink-3)' }}>
            <Icon name="store" style={{ width: 15, height: 15, color: custodyId ? 'var(--green-deep)' : 'var(--ink-3)' }} />
            <span style={{ whiteSpace: 'nowrap' }}>Vendiendo en</span>
            <select value={custodyId ?? ''} onChange={(e) => { setCustodyId(e.target.value || null); setCart({}) }}
              style={{ flex: 1, padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13, backgroundColor: 'var(--cp-surface)', outline: 'none', fontWeight: custodyId ? 600 : 400 }}>
              <option value="">Mostrador · del almacén</option>
              {misCustodias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.kind === 'evento' ? `Evento · ${c.event_name ?? ''}` : 'Mi inventario en consignación'}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Cliente OPCIONAL: por defecto mostrador; no obliga a entrar por un cliente */}
        <button type="button" onClick={() => setPickOpen(true)}
          style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', textAlign: 'left', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface, #fff)', cursor: 'pointer', fontFamily: 'inherit', marginBottom: 10 }}>
          <Icon name="usercheck" style={{ width: 15, height: 15, color: client ? 'var(--green-deep)' : 'var(--ink-3)' }} />
          <span style={{ minWidth: 0, flex: 1 }}>
            <span style={{ display: 'block', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--ink-3)', fontWeight: 700 }}>Cliente</span>
            <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{client ? client.name : 'Mostrador · público general'}</span>
          </span>
          <span style={{ fontSize: 12, color: 'var(--brand, #007311)', fontWeight: 600, flex: 'none' }}>{client ? 'Cambiar' : 'Elegir'}</span>
        </button>

        {lines.length === 0 ? (
          <div className="empty">Toca un producto para agregarlo a la venta.</div>
        ) : (
          <>
            {lines.map((l) => (
              <div key={l.product.id} className="titem">
                <div>
                  <div>{l.product.name}</div>
                  <div className="tl">{money(precioVista(l.product, l.product.price ?? 0))}{esMediaCaja(l.product) ? ' por caja' : ''} × {numeroVista(l.product, l.qty)}</div>{/* CAJAS-MEDIOS */}
                </div>
                <span className="mono">{money((l.product.price ?? 0) * l.qty)}</span>
              </div>
            ))}

            {savings > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12.5, color: 'var(--green-deep)', fontWeight: 600 }}>
                <span>Descuento por volumen</span><span>−{money(savings)}</span>
              </div>
            )}
            <AvisoAhorroVolumen voz="vendedor" lineas={lines.map((l) => ({ product_id: l.product.id, qty: l.qty, base: l.product.price }))} reglas={volRules}
              nombreDe={(id) => lines.find((l) => l.product.id === id)?.product.name ?? 'este producto'}
              disponible={(id) => { const i = stockInfoFor(stockMap, id); return i.tracked ? i.qty : 0 }}
              onAgregar={(id, n) => setCart((c) => ({ ...c, [id]: (c[id] ?? 0) + n }))} />
            <div className="tket-total" style={{ marginTop: 12, borderTop: '1px solid var(--line)' }}>
              <span>Total</span><b>{money(total)}</b>
            </div>

            <div style={{ fontSize: 10.5, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-3)', fontWeight: 700, margin: '14px 0 6px' }}>¿Cómo se entrega?</div>
            <div className="seg" data-testid="pos-entrega">
              <button type="button" className={entrega === 'ahora' ? 'active' : undefined} onClick={() => setEntrega('ahora')} data-testid="pos-entrega-ahora">Se lo lleva ahora</button>
              <button type="button" className={entrega === 'entrega' ? 'active' : undefined} onClick={() => setEntrega('entrega')} data-testid="pos-entrega-envio">Enviar o recoger</button>
            </div>
            {entrega === 'ahora' && <AvisoSeLoLleva customerId={client?.id} />}
            {entrega === 'entrega' ? (
              <div style={{ marginTop: 12 }} data-testid="pos-pedido-entrega">
                <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 10 }}>
                  {client ? <>Pedido para <b>{client.name}</b>: eliges su domicilio, el tipo de entrega (chofer, DHL o recoger) con el flete y la fecha —la entrega local se agenda en un horario disponible—, y eliges cómo paga: efectivo, tarjeta, transferencia, link de pago, paga al recibir o crédito.</> : <>Primero elige el <b>cliente</b> arriba: el pedido con entrega va a su nombre y usa sus domicilios.</>}
                </div>
                <button className="btn" type="button" style={{ width: '100%' }} disabled={!client} onClick={() => setPedidoAbierto(true)} data-testid="pos-continuar-entrega">
                  <Icon name="truck" /> Continuar con la entrega
                </button>
              </div>
            ) : (<>
            <div style={{ fontSize: 10.5, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-3)', fontWeight: 700, margin: '14px 0 6px' }}>Forma de pago</div>
            {hasSupabase && (role === 'admin' || role === 'pos') && lines.length > 0 && (
              <DescuentoVenta customerId={client?.id ?? null} rol={role} subtotal={totalLista} totalConDesc={totalDesc} value={descuento} onChange={setDescuento} productos={lines.map((l) => ({ id: l.product.id, nombre: l.product.name }))} />
            )}
            {descPendiente
              ? <div className="ms" style={{ color: 'var(--warn)' }} data-testid="caja-desc-pendiente">Con el descuento por aprobar, el producto sale ahora y la venta queda por cobrar hasta que Dirección lo apruebe.</div>
              : <FormaDePago total={total} modo="mostrador" value={cobro} onChange={setCobro} testId="caja-forma-pago" />}

            {!custodyId && (
              <div style={{ marginTop: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={invoiceReq} onChange={(e) => setInvoiceReq(e.target.checked)} />
                  <span>Solicitar factura (CFDI)</span>
                </label>
                {invoiceReq && (
                  <div style={{ marginTop: 8 }}>
                    {!esDireccion && expediente && <FiscalDelExpediente info={expediente} usar={usaExp} onCambiar={(v) => { setUsaExp(v); setShowFiscalErr(false) }} testid="caja-fiscal-expediente" />}
                    {conExpediente ? null : <>
                    {esDireccion
                      ? client && <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Datos fiscales de {client.name} (se guardan en su ficha para futuras compras).</div>
                      : <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }} data-testid="caja-fiscal-solo-venta"><b>Datos fiscales para esta venta.</b> Estos datos se utilizarán únicamente para la operación actual. No modificarán el perfil fiscal permanente del cliente.</div>}
                    <FiscalFields value={fiscal} onChange={setFiscal} showErrors={showFiscalErr} />
                    {!isFiscalProfileComplete(fiscal) && <div style={{ fontSize: 11, color: 'var(--warn)', marginTop: 6 }}>Completa los 6 campos fiscales para poder facturar.</div>}
                    </>}
                  </div>
                )}
              </div>
            )}

            {client && <AvisoCliente nombre={client.name} total={total} pagado={!!cobro && ['efectivo', 'tarjeta', 'transferencia'].includes(cobro.forma)} value={avisoMedio} onChange={setAvisoMedio} mostrador />}

            {(() => {
              const cfdiOk = !invoiceReq || conExpediente || isFiscalProfileComplete(fiscal)
              const puede = !cobrando && efectivoOk && cfdiOk
              return (<>
            <button className="btn" type="button" style={{ width: '100%', marginTop: 14, ...(puede ? {} : { opacity: 0.6, cursor: cobrando ? 'wait' : 'not-allowed' }) }} onClick={cobrar} disabled={!puede}>
              <Icon name="check" /> {cobrando ? 'Cobrando…' : descPendiente ? `Registrar venta por cobrar ${money(total)}` : `Cobrar ${money(total)}`}
            </button>
            <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 8 }}>Sale con pago o crédito · descuenta del inventario de Almacén por lote (FEFO). Para vender lo que traes en consignación, usa Clientes → Venta directa.</div>
              </>)
            })()}
            </>)}
          </>
        )}

        {err && <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}><Icon name="x" /><span>{err}</span></div>}

        {ventasTurno.length > 0 && (
          <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--ink-3)' }}>Ventas del turno ({ventasTurno.length}) · reimprimir recibo</summary>
            <div style={{ display: 'grid', gap: 4, marginTop: 8, maxHeight: 520, overflowY: 'auto', overscrollBehavior: 'contain' }}>
              {ventasTurno.map((v) => (
                <div key={v.order.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '5px 0', borderBottom: '1px solid var(--line)' }}>
                  <span className="mono" style={{ minWidth: 76 }}>{v.order.external_ref}</span>
                  <span className="mono" style={{ flex: 1, textAlign: 'right' }}>{money(v.order.total)}</span>
                  <button className="btn ghost sm" type="button" title="Reimprimir recibo" onClick={() => reimprimir(v)}><Icon name="download" /></button>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      {!done && reprint && (
        <VentaTicketPrint order={reprint.order} productName={productName} unidades={unidadesRecibo} pago={reprint.pago} clientName={reprint.clientName} enlace={enlaceRecibo} />
      )}

      {cotizando && client && (
        <NuevaCotizacion customer={{ id: client.id, name: client.name, phone: client.phone ?? null }} initialCart={cart}
          onCreada={() => { avisarCotizaciones(); setCart({}) }} onClose={() => setCotizando(false)} />
      )}
      {pedidoAbierto && client && (
        <NuevoPedido customer={{ id: client.id, name: client.name, phone: client.phone ?? null }} placedBy={`${user?.name ?? 'Ventas'} (${role === 'admin' ? 'Administración' : 'Ventas'})`} initialCart={cart}
          onCreado={() => { setCart({}); setEntrega('ahora') }} onClose={() => setPedidoAbierto(false)} />
      )}
      {pickOpen && !esDireccion && (
        <SelectorClienteVentas
          buscador={buscadorRef.current}
          onPick={(c) => { setClient(c); setPickOpen(false) }}
          onClose={() => setPickOpen(false)}
          alExpirarSesion={logout}
        />
      )}
      {pickOpen && esDireccion && (
        <ClientPicker
          customers={allCustomers}
          onPick={(c) => { setClient(c); setPickOpen(false) }}
          onClose={() => setPickOpen(false)}
        />
      )}

      {done && (
        <div className="overlay" onClick={() => setDone(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="mbody">
              <div className="success">
                <div className="ck"><Icon name="check" /></div>
                <h3>Venta registrada</h3>
                <p>
                  <b>{done.external_ref}</b> · {money(done.total)} · {textoMetodoPago(done.payment_method) || 'Efectivo'}
                  {' · '}{clientNameFor(done)}.
                  Inventario descontado por lote. Ya suma en el Tablero.
                </p>
                <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button className="btn ghost" type="button" onClick={imprimirVenta}><Icon name="download" /> Imprimir recibo</button>
                  <BotonNotaVenta order={done} className="btn ghost" />
                  <button className="btn ghost" type="button" onClick={() => enviarReciboWhatsApp(done, productName, lastPago, (() => { const t = clienteDePedido(done).phone; return t && t !== '—' ? t : undefined })(), unidadesRecibo, enlaceRecibo)}>
                    <Icon name="chat" /> Enviar por WhatsApp
                  </button>
                  <button className="btn" type="button" onClick={() => setDone(null)}>Nueva venta</button>
                </div>
              </div>
            </div>
          </div>
          <VentaTicketPrint order={done} productName={productName} unidades={unidadesRecibo} pago={lastPago} clientName={clientNameFor(done)} enlace={enlaceRecibo} />
        </div>
      )}
    </div>
  )
}

// Selector de cliente para la Caja: buscar un doctor verificado, o dejar Mostrador.
// Selector de cliente de la Caja: DIRECTORIO COMERCIAL (customers). Un customer con portal se
// muestra UNA sola vez (es el mismo cliente comercial; no se duplica con su doctor/profile).
function ClientPicker({ customers, onPick, onClose }: {
  customers: Customer[]
  onPick: (c: Client | null) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const list = useCustomerSearch(customers, q).slice(0, 40)
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Cliente de la venta</h3><div className="ms">Opcional. Si es venta de mostrador, deja “Mostrador”.</div></div>
          <button className="mclose" type="button" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente por nombre, teléfono o ciudad…"
            style={{ width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', marginBottom: 10 }} />
          <button type="button" onClick={() => onPick(null)}
            style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '11px 12px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface, #fff)', cursor: 'pointer', fontFamily: 'inherit', marginBottom: 6, fontWeight: 600 }}>
            <Icon name="store" style={{ width: 15, height: 15, color: 'var(--ink-3)' }} /> Mostrador · público general
          </button>
          <div style={{ display: 'grid', gap: 4, maxHeight: '44vh', overflow: 'auto' }}>
            {list.map((c) => (
              <button key={c.id} type="button" onClick={() => onPick({ id: c.id, name: c.full_name, phone: c.phone })}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface, #fff)', cursor: 'pointer', fontFamily: 'inherit' }}>
                <Icon name="usercheck" style={{ width: 15, height: 15, color: c.profile_id ? 'var(--green-deep)' : 'var(--ink-3)' }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13.5 }}>{c.full_name}</span>
                  {(c.city || c.phone) && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)' }}>{[c.city, c.phone].filter(Boolean).join(' · ')}</span>}
                </span>
              </button>
            ))}
            {q.trim() !== '' && list.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '8px 2px' }}>Ningún cliente coincide.</div>}
            {q.trim() === '' && <div style={{ fontSize: 12, color: 'var(--ink-3)', padding: '8px 2px' }}>Escribe para buscar entre el directorio comercial.</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
