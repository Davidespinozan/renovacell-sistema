// Levantar pedido A NOMBRE de un doctor (Ventas sobre su cartera, o Dirección).
// Crea un pedido contra pedido idéntico a uno del Portal → cae solo en Almacén →
// Preparar pedidos. Respeta el stock (mismo tope que el catálogo del doctor).
import { AvisoCliente, AVISO_SIEMPRE, canalesDe, type MedioAviso } from '../../app/AvisoCliente'   // AVISO AL CLIENTE (30 nov 2026)
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CampoCantidad } from '../../app/CampoCantidad'
import { capitalizarNombre } from '../../lib/nombres'
import { borrarBorrador, leerBorrador, useGuardarBorrador } from '../../data/store/borradores'
import { avisar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { X, Plus, Minus } from 'lucide-react'
import { money } from '../../lib/format'
import { cantidadVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'   // CAJAS-MEDIOS
import { hasSupabase, supabase } from '../../lib/supabase'
import { FiscalFields, FiscalSummary } from '../../app/FiscalFields'
import { customerFiscal, upsertCustomerFiscal } from '../../data/store/customersStore'
import { fiscalDelExpediente, pedirFacturaConExpediente, type FiscalEnExpediente } from '../../data/ops/fiscalExpediente'   // DATOS FISCALES DEL EXPEDIENTE (27 nov 2026)
import { FiscalDelExpediente } from '../../app/FiscalDelExpediente'
import { emptyFiscalProfile, isFiscalProfileComplete, normalizeFiscalProfile, type FiscalProfile } from '../../data/ops/fiscal'
import { useProducts, isActiveProduct } from '../../data/hooks/useProducts'
import { useApartados, restarApartados, leerApartados } from '../../data/ops/apartados'   // APARTADO (16 dic 2026)
import { agregarNota, TEXTO_POR_DEFINIR, textoGuardado, textoPorConfirmar } from '../../data/ops/notasPedido'
export { TEXTO_POR_DEFINIR }   // ENVÍO POR DEFINIR (16 dic 2026)
import { useLots } from '../../data/hooks/useLots'
import { useOrders } from '../../data/hooks/useOrders'
import { useReglasPrecio } from '../../data/hooks/useReglasPrecio'   // PROMO-1 · volumen + promociones vigentes
import { cantidadesVolumen, effectiveUnitPrice, etiquetaNivel, volumeSavings, volumePromoLabel } from '../../data/ops/volumePricing'
import { useInfoMayoreo } from '../../data/hooks/useInfoMayoreo'
import { AvisoAhorroVolumen } from '../../app/AvisoAhorroVolumen'
import { stockByProduct, stockInfoFor } from '../../data/ops/stock'
import { useEnCamino, textoEnCamino, disponibilidad } from '../../data/ops/enCamino'   // 15 dic · cuántas vienen de proveedor
import { DeliveryLocationPicker, type DeliveryChoice } from '../../app/DeliveryLocationPicker'
import { DomicilioClientePicker, type DomicilioElegido } from '../../app/DomicilioClientePicker'
import { SelectorEntrega, eleccionCompleta } from '../../app/SelectorEntrega'
import { FormaDePago } from '../../app/FormaDePago'
import { FORMAS, cobroParaServidor, faltaEnCobro, resultadoCobro, type CobroElegido } from '../../data/ops/cobro'
import { useAnchoMinimo } from '../../app/useAnchoMinimo'
import { hoyNegocio, sumarDias } from '../../data/periodo'
import { fechaCorta, fleteDeEleccion, promesaDe, requiereDireccion, resumenPaqueteria, opcionDe, leerEntregaPreferidaDetalle, guardarEntregaPreferidaDetalle, type EleccionEntregaServidor, type OpcionesEntrega } from '../../data/ops/entrega'
import { direccionTerminal, faltantesTerminal, paqAutobus, terminalCompleta, type DestinoTerminal } from '../../data/ops/terminalAutobus'   // AUTOBÚS SOLO CIUDAD
import { DestinoTerminalForm, destinoVacio } from '../../app/DestinoTerminalForm'
import { clientOf } from '../../data/mock/profiles'
import type { ShippingAddress } from '../../data/ops/shippingAddress'
import { SucursalDhlPicker } from '../../app/SucursalDhl'   // OCURRE DHL (28 dic 2026)
import type { SucursalDhl } from '../../data/shipping/provider'
import { detectarOcurre, conSucursal } from '../../../../../supabase/functions/_shared/quienRecibe'
import { useRole } from '../../auth/RoleContext'
import { EnviosExtra } from './EnviosExtra'   // ENVÍOS EXTRA
import { COSTO_ENVIO_EXTRA, costoDeExtras, esPaqueteriaExtra, extrasParaServidor, faltaEnExtras, type EnvioExtraBorrador, type PaqueteriaExtra } from '../../data/ops/enviosExtra'
import type { MotivoFallo } from '../../data/store/ordersStore'
import { DescuentoVenta } from '../../app/DescuentoVenta'   // DESCUENTOS (8 dic 2026)
import { usePricing } from '../../data/hooks/usePricing'   // PRECIO PÚBLICO (14 dic 2026)
import { LISTA_PUBLICO, listaDelCliente } from '../../data/store/pricingStore'
import { aplicaA, esRegalo, faltaEnDescuento, seAplicaAlCrear, totalConDescuento, type PeticionDescuento } from '../../data/ops/descuentos'

// SEC-C4-FISCAL-3-FE · UNA operación de alta = un identificador estable (id + folio) que se reutiliza en cada reintento
// de la MISMA solicitud. Tras un resultado incierto se reenvía la solicitud ORIGINAL congelada (nunca un id nuevo);
// un conflicto no se elude con otro id. El servidor decide si el pedido existe (crear_pedido_con_receptor / crear_pedido).
type Solicitud = Omit<Parameters<ReturnType<typeof useOrders>['createOrder']>[0], 'operacion'>
interface Intento { op: { id: string; folio: string }; huella: string; solicitud: Solicitud; incierto: boolean }
const nuevaOperacion = () => ({
  id: globalThis.crypto?.randomUUID?.() ?? `o-${Math.random().toString(16).slice(2)}`,
  folio: `S${Date.now().toString().slice(-6)}`,
})
// Huella de lo que se pide (sin el texto libre de quien captura): mismos renglones, cuenta, envío, factura y receptor.
const huellaDe = (s: Solicitud) => JSON.stringify([
  [...s.lines].map((l) => `${l.product_id}:${l.qty}`).sort(), s.doctor_id ?? null, s.customer_id ?? null, s.location_id ?? null,
  s.shipping ?? null, s.invoice_requested, s.invoice_requested && s.receiver ? normalizeFiscalProfile(s.receiver) : null,
  s.entrega ?? null,   // ENT-2 · cómo se entrega (opción, flete ajustado y motivo)
  s.cobro ?? null,     // COBRO-U · cómo paga
])

// Levantar pedido "a nombre de" un DOCTOR (portal/legacy) o un CUSTOMER comercial (sin Auth).
// Exactamente uno de doctor|customer. Customer-only ⇒ doctor_id NULL + customer_id + snapshot.
export function NuevoPedido({ doctor, customer, placedBy, onClose, initialCart, onCreado, acoplado = false, oculto = false, borradorDe }: {
  /** COTIZACIÓN → PEDIDO (5 dic 2026, Roberto): id de la cotización; los cambios se guardan como borrador de esa cotización
   *  para que al cerrar y volver a abrir no regrese a lo original. */
  borradorDe?: string
  /** PANTALLA DIVIDIDA · junto al chat: a la derecha en escritorio, sin bloquear el chat; `oculto` lo esconde sin perder lo armado. */
  acoplado?: boolean; oculto?: boolean
  doctor?: { id: string; name: string }
  customer?: { id: string; name: string; phone?: string | null }
  placedBy: string
  onClose: () => void
  /** ENT-POS · carrito que ya armó el Punto de venta (product_id → cantidad): el pedido con entrega arranca con él. */
  initialCart?: Record<string, number>
  onCreado?: (pedido?: { id: string; external_ref: string | null }) => void   // COTIZACIONES · quien lo abrió puede ligar el pedido
}) {
  const isCustomer = !!customer
  // SEC-C4-B5 · DATOS FISCALES DEL PEDIDO ≠ PERFIL FISCAL PERMANENTE DEL CLIENTE.
  // Solo Dirección consulta y actualiza el perfil permanente desde aquí. Los demás (Ventas) capturan el receptor
  // SOLO para este pedido: no se lee el expediente fiscal de la cuenta ni se escribe en él; el servidor lo congela
  // en el pedido EN LA MISMA TRANSACCIÓN que lo crea (crear_pedido_con_receptor) y lo valida. Elegir una cuenta no da
  // acceso a su perfil fiscal.
  const { role, user: usuarioSesion } = useRole()
  const fiscalPermanente = role === 'admin'
  const target = customer ?? doctor!
  const { data: products } = useProducts()
  const { data: lots } = useLots()
  const { createOrder } = useOrders()
  const volRules = useReglasPrecio()
  // APARTADO (16 dic 2026, Toño): lo disponible = existencia − lo ya vendido que aún no sale de Almacén.
  const apartados = useApartados()
  const stockMap = useMemo(() => restarApartados(stockByProduct(lots), apartados), [lots, apartados])
  const sellable = useMemo(() => products.filter((p) => p.price != null && isActiveProduct(p) && p.sellable !== false), [products])
  // Buscador (igual que Caja): por nombre, categoría o SKU, para no scrollear todo el catálogo. Lo que ya va en el
  // pedido se queda visible aunque no coincida, para poder ajustar su cantidad.
  const [buscar, setBuscar] = useState('')
  const [cartIds, setCartIds] = useState<ReadonlySet<string>>(new Set())
  const visibles = useMemo(() => {
    const s = buscar.trim().toLowerCase()
    if (!s) return sellable
    return sellable.filter((p) => cartIds.has(p.id) || `${p.name} ${p.category ?? ''} ${p.sku ?? ''}`.toLowerCase().includes(s))
  }, [sellable, buscar, cartIds])
  // Precio unitario efectivo previsto = LEAST(base, volumen). El servidor (crear_pedido) es la autoridad.
  // PRECIO PÚBLICO (14 dic 2026): si el cliente compra a precio público y el producto lo tiene, ese manda tal cual.
  const { prices: preciosLista } = usePricing()
  const [listaCli, setListaCli] = useState<string | null>(null)
  useEffect(() => { let vivo = true; void listaDelCliente({ customerId: customer?.id ?? null, doctorId: doctor?.id ?? null }).then((l) => { if (vivo) setListaCli(l) }); return () => { vivo = false } }, [customer?.id, doctor?.id])
  const esPublico = listaCli === LISTA_PUBLICO
  const pubOf = (id: string): number | null => (esPublico ? preciosLista.find((r) => r.product_id === id && r.list_id === LISTA_PUBLICO)?.price ?? null : null)
  const effOf = (p: { id: string; price: number | null }, qty: number): number | null => pubOf(p.id) ?? effectiveUnitPrice(p.price, volRules, p.id, qty, vq[p.id])

  // Domicilio base SOLO aplica al flujo doctor (perfil legacy). Customer captura dirección one-off.
  const ci = !isCustomer && doctor ? clientOf(doctor.id) : null
  const baseAddr: ShippingAddress | null = ci && ci.address && ci.address !== '—'
    ? { line1: ci.address, city: ci.city !== '—' ? ci.city : '', phone: ci.phone }
    : null

  // BORRADOR · el pedido que se arma para esta persona se guarda mientras se escribe (si viene armado de Caja o de una
  // cotización, manda lo que viene).
  const quien = usuarioSesion?.email ?? usuarioSesion?.name ?? 'yo'
  const claveBorrador = `pedido:${quien}:${customer?.id ?? doctor?.id ?? 'sin'}${borradorDe ? `:cot:${borradorDe}` : ''}`   // por persona del equipo y cliente (y cotización)
  const conBorrador = !initialCart || !!borradorDe
  const [inicialB] = useState(() => (conBorrador ? leerBorrador<{ cart: Record<string, number>; invoice: boolean }>(claveBorrador) : null))
  const [cart, setCart] = useState<Record<string, number>>(() => (inicialB?.cart && Object.values(inicialB.cart).some((q) => q > 0) ? inicialB.cart : initialCart ?? inicialB?.cart ?? {}))
  const infoMayoreo = useInfoMayoreo()   // MAYOREO-50 · 50 cajas del pedido
  // MAYOREO-REGLAS · piezas que cuentan para el volumen con TODO el pedido (juntar 10 / uno en mayoreo → todo a mayoreo).
  const vq = useMemo(() => cantidadesVolumen(Object.entries(cart).map(([product_id, qty]) => ({ product_id, qty })), volRules, infoMayoreo), [cart, volRules, infoMayoreo])
  const [invoice, setInvoice] = useState(() => inicialB?.invoice ?? false)
  const [choice, setChoice] = useState<DeliveryChoice | null>(null)   // flujo doctor
  const [custDom, setCustDom] = useState<DomicilioElegido | null>(null) // flujo customer: domicilio guardado, otro o nuevo
  // ENT-2 · entrega elegida por el vendedor (id de la opción del servidor; flete ajustado con motivo si lo cambia).
  const [entrega, setEntrega] = useState<EleccionEntregaServidor | null>(null)
  // ENTREGA PREFERIDA (26 nov 2026, dueño): la del cliente se elige sola y se puede fijar desde aquí.
  const [prefEntrega, setPrefEntrega] = useState<string | null>(null)
  const [guardandoPref, setGuardandoPref] = useState(false)
  // AUTOBÚS SOLO CIUDAD (4 dic 2026) · con ETN / Unidos / Norte de Sinaloa se captura la terminal (ciudad, quién recoge,
  // teléfono) en lugar del domicilio; quién recoge y el teléfono vienen del cliente y la preferida trae la terminal.
  const [terminal, setTerminal] = useState<DestinoTerminal>(() => destinoVacio(customer?.name ?? doctor?.name, customer?.phone ?? (ci?.phone && ci.phone !== '—' ? ci.phone : null)))
  const [prefDestino, setPrefDestino] = useState<DestinoTerminal | null>(null)
  const terminalTocada = useRef(false)
  useEffect(() => {
    if (!hasSupabase || !customer?.id) { setPrefEntrega(null); setPrefDestino(null); return }
    let vivo = true
    void leerEntregaPreferidaDetalle(customer.id).then((p) => {
      if (!vivo) return
      setPrefEntrega(p.opcion); setPrefDestino(p.destino)
      if (p.destino && !terminalTocada.current) setTerminal(p.destino)   // la terminal de siempre, sin teclear
    })
    return () => { vivo = false }
  }, [customer?.id])
  const [opsEntrega, setOpsEntrega] = useState<OpcionesEntrega | null>(null)
  const [promesa, setPromesa] = useState<{ texto: string; promesa: string; flete: number } | null>(null)
  const [folio, setFolio] = useState<string | null>(null)
  useGuardarBorrador(folio || !conBorrador ? null : claveBorrador, { cart, invoice }, !Object.values(cart).some((q) => q > 0))
  const [avisoBorrador, setAvisoBorrador] = useState(() => !!inicialB && Object.values(inicialB.cart ?? {}).some((q) => q > 0))
  const [repetido, setRepetido] = useState(false)                 // el servidor confirmó un envío anterior del mismo pedido
  const paqBus = paqAutobus(entrega?.opcion)   // AUTOBÚS SOLO CIUDAD · la opción elegida es de autobús
  const shippingBase: ShippingAddress | null = paqBus ? (terminalCompleta(terminal) ? direccionTerminal(terminal, paqBus) : null)
    : isCustomer ? (custDom?.address ?? null) : (choice?.address ?? null)
  // OCURRE DHL (28 dic 2026, Alberto) · si lo recogen en sucursal, Ventas la elige de la lista REAL de DHL al vender: el
  // pedido viaja con la dirección de esa sucursal y su ID («OCURRE DHL [ID]» en referencias); el teléfono y quién recibe
  // siguen siendo los del domicilio. Un domicilio que ya decía «Ocurre» enciende la casilla solo.
  const paqElegida = opcionDe(opsEntrega, entrega?.opcion)?.paqueteria ?? null
  const [ocurre, setOcurre] = useState(false)
  const [sucursal, setSucursal] = useState<SucursalDhl | null>(null)
  const ocBase = detectarOcurre(shippingBase)
  useEffect(() => { if (ocBase.es && ocBase.paqueteria !== 'estafeta' && paqElegida === 'dhl') setOcurre(true) }, [ocBase.es, ocBase.paqueteria, paqElegida])
  const ocurreDhl = ocurre && paqElegida === 'dhl' && !paqBus
  const faltaSucursal = ocurreDhl && !sucursal && !ocBase.sucursalId
  const shipping: ShippingAddress | null = ocurreDhl && shippingBase ? (sucursal ? conSucursal(shippingBase, sucursal) : ocBase.sucursalId ? shippingBase : null) : shippingBase
  const locationId = paqBus ? null : isCustomer ? custDom?.locationId ?? null : choice?.locationId ?? null
  const tipoEntrega = opcionDe(opsEntrega, entrega?.opcion)?.tipo ?? null
  // ENVÍOS EXTRA · solo en pedidos foráneos: otros domicilios del mismo pedido, $600 cada uno (lo cobra el servidor)
  const [extras, setExtras] = useState<EnvioExtraBorrador[]>([])
  useEffect(() => { if (tipoEntrega !== 'foraneo' && extras.length) setExtras([]) }, [tipoEntrega, extras.length])
  const costoExtras = hasSupabase ? costoDeExtras(extras, COSTO_ENVIO_EXTRA) : 0
  const faltaExtras = extras.length ? faltaEnExtras(cart, extras, () => false) : null
  const entregaNecesitaDireccion = opsEntrega ? requiereDireccion(tipoEntrega) : true   // sin opciones (demo) se exige dirección como antes
  const entregaLista = hasSupabase ? eleccionCompleta(entrega, opsEntrega) : true
  // COBRO-U · la MISMA «Forma de pago» que la Caja y todos los puntos de venta; el pedido no se crea sin elegirla.
  const [cobro, setCobro] = useState<CobroElegido | null>(null)
  const [descuento, setDescuento] = useState<PeticionDescuento | null>(null)   // DESCUENTOS (8 dic 2026)
  const [avisoMedio, setAvisoMedio] = useState<MedioAviso>(AVISO_SIEMPRE)   // 15 dic 2026: siempre se manda (dueño); ya no se pregunta
  const [paso, setPaso] = useState<1 | 2 | 3>(1)   // PEDIDO POR PASOS · 1 productos · 2 entrega · 3 pago
  const [cobroHecho, setCobroHecho] = useState<CobroElegido | null>(null)
  const [descPendienteHecho, setDescPendienteHecho] = useState(false)   // DESCUENTOS · el especial de Ventas espera a Dirección

  // Perfil fiscal (CFDI): AUTORIDAD = customers.meta.fiscal (master). Se precarga y se puede editar.
  const [fiscal, setFiscal] = useState<FiscalProfile>(emptyFiscalProfile())
  const [fiscalCustomerId, setFiscalCustomerId] = useState<string | null>(null)
  const [fiscalLoaded, setFiscalLoaded] = useState(false)
  const [editingFiscal, setEditingFiscal] = useState(false)
  const [showFiscalErr, setShowFiscalErr] = useState(false)
  const [savingFiscal, setSavingFiscal] = useState(false)
  // EXPEDIENTE (27 nov 2026): si el cliente ya tiene datos fiscales, Ventas pide la factura con ellos sin teclearlos (ni
  // verlos completos: el servidor los pone). `usaExp` = eligió usarlos; puede capturar otros para este pedido.
  const [expediente, setExpediente] = useState<FiscalEnExpediente | null>(null)
  const [usaExp, setUsaExp] = useState(true)
  const facturaConExp = useRef(false)   // lo que se decidió al mandar el pedido (se conserva en un reintento)
  const [avisoFactura, setAvisoFactura] = useState<{ ok: boolean; texto: string } | null>(null)
  // El pedido solo "se creó" cuando el servidor lo confirmó. Mientras tanto el
  // botón queda ocupado, para que un segundo clic no mande otro pedido.
  const [creando, setCreando] = useState(false)
  const [errorPedido, setErrorPedido] = useState<{ msg: string; motivo: MotivoFallo } | null>(null)
  const enviando = useRef(false)                 // candado SÍNCRONO: un doble clic no alcanza a mandar dos solicitudes
  const intento = useRef<Intento | null>(null)   // la operación en curso (su id se conserva entre reintentos)
  const fiscalOk = isFiscalProfileComplete(fiscal)
  // Factura con los datos del expediente: el pedido se crea sin receptor y enseguida se pide la factura; el servidor
  // toma el perfil fiscal predeterminado del cliente.
  const conExpediente = invoice && !fiscalPermanente && !!expediente && usaExp

  useEffect(() => {
    if (!invoice || fiscalLoaded) return
    ;(async () => {
      if (!fiscalPermanente) {
        setEditingFiscal(true)                         // captura para el pedido: formulario en blanco
        // …pero si el expediente ya tiene datos fiscales, se ofrece usarlos (RFC enmascarado; el servidor los pone).
        if (isCustomer && customer?.id) { const exp = await fiscalDelExpediente(customer.id); setExpediente(exp); setUsaExp(!!exp) }
      } else if (hasSupabase && isCustomer && customer?.id) {
        setFiscalCustomerId(customer.id)
        const { data } = await supabase.from('customers').select('meta').eq('id', customer.id).maybeSingle()
        let m = customerFiscal(data as { meta: unknown } | null)
        // El perfil predeterminado del expediente manda sobre la ficha antigua cuando esta viene vacía.
        if (!m.rfc) { const exp = await fiscalDelExpediente(customer.id); if (exp?.completo) m = exp.completo }
        setFiscal(m); setEditingFiscal(!isFiscalProfileComplete(m))
      } else if (hasSupabase && doctor?.id) {
        const { data: cust } = await supabase.from('customers').select('id, meta').eq('profile_id', doctor.id).maybeSingle()
        if (cust?.id) setFiscalCustomerId(cust.id)
        let m = customerFiscal(cust as { meta: unknown } | null)
        if (!m.rfc) {
          const { data: prof } = await supabase.from('profiles').select('meta').eq('id', doctor.id).maybeSingle()
          const legacy = (prof?.meta as { fiscal?: unknown } | null)?.fiscal
          if (legacy) m = normalizeFiscalProfile(legacy)
        }
        setFiscal(m); setEditingFiscal(!isFiscalProfileComplete(m))
      } else {
        setEditingFiscal(true)
      }
      setFiscalLoaded(true)
    })()
  }, [invoice, fiscalLoaded, fiscalPermanente])

  // SOBRE PEDIDO (26 nov 2026, dueño): los productos marcados se venden aunque no haya existencia.
  const enCamino = useEnCamino()
  const sobrePedidoDe = (id: string) => products.find((x) => x.id === id)?.sobre_pedido === true
  const add = (id: string) => setCart((c) => {
    const info = stockInfoFor(stockMap, id)
    const max = sobrePedidoDe(id) ? Number.MAX_SAFE_INTEGER : info.tracked ? info.qty : 0
    const next = (c[id] ?? 0) + 1
    return next > max ? c : { ...c, [id]: next }
  })
  // Escribir la cantidad respeta el mismo tope que «+»: la existencia, salvo en productos sobre pedido. Vacío o 0 lo quita.
  const ponerCantidad = (id: string, texto: string) => setCart((c) => {
    const n = Math.floor(Number(texto))
    if (!Number.isFinite(n) || n <= 0) { const { [id]: _q, ...rest } = c; return rest }
    const info = stockInfoFor(stockMap, id)
    const max = sobrePedidoDe(id) ? Number.MAX_SAFE_INTEGER : info.tracked ? info.qty : 0
    return { ...c, [id]: Math.min(n, max) }
  })
  const dec = (id: string) => setCart((c) => {
    const q = (c[id] ?? 0) - 1
    if (q <= 0) { const { [id]: _d, ...rest } = c; return rest }
    return { ...c, [id]: q }
  })

  const lines = Object.entries(cart).map(([id, qty]) => ({ p: sellable.find((x) => x.id === id), qty })).filter((l) => l.p)
  const total = lines.reduce((s, l) => s + (effOf(l.p!, l.qty) ?? l.p!.price ?? 0) * l.qty, 0)
  // DESCUENTOS (8 dic 2026) · el descuento va sobre los productos (no el envío). Empleado/cortesía, o especial de Dirección,
  // se aplican al crear; el especial de Ventas queda pendiente y el pedido se cobra cuando Dirección lo apruebe.
  const pideDescuento = descuento && descuento.pct > 0 ? descuento : null
  const totalDesc = pideDescuento ? totalConDescuento(lines.map((l) => ({ precio: effOf(l.p!, l.qty) ?? l.p!.price ?? 0, qty: l.qty, id: l.p!.id })), pideDescuento.pct, pideDescuento.productos) : total
  const totalVenta = seAplicaAlCrear(pideDescuento, role) ? totalDesc : total
  // AVISO DE EXISTENCIA ANTES DE CONFIRMAR (7 dic 2026, Toño: «Roberto vendió 10 HArmonyCa y solo había 3; que antes de
  // confirmar le avise que no hay y cuántas hay para entrega inmediata, para preguntarle al cliente si quiere el total y
  // esperar el resto o solo la existencia»). El vendedor elige: dejar solo lo que hay o mantener todo (lo demás sobre pedido).
  const faltasExistencia = lines.flatMap((l) => {
    const i = stockInfoFor(stockMap, l.p!.id)
    const hay = i.tracked ? Math.max(0, i.qty) : 0
    return l.qty > hay ? [{ p: l.p!, qty: l.qty, hay, faltan: l.qty - hay }] : []
  })
  const firmaFaltas = faltasExistencia.map((x) => `${x.p.id}:${x.qty}`).join('|')
  const [faltasAceptadas, setFaltasAceptadas] = useState('')
  const faltasPendientes = faltasExistencia.length > 0 && faltasAceptadas !== firmaFaltas
  // SI FALTA ALGO (16 dic 2026, David): el vendedor decide si se manda lo que hay ya y lo demás después, o todo junto.
  // Solo tiene sentido si algo SÍ se puede mandar ya (otra línea con existencia o parte de la misma).
  const [siFalta, setSiFalta] = useState<'parcial' | 'completo' | null>(null)
  // ENVÍO POR DEFINIR (16 dic 2026, Toño): se vende y se aparta ya, pero no sale hasta que el vendedor confirme fecha,
  // domicilio y quién recibe (mercancía que viene en camino, o el doctor quiere agregar más antes del envío).
  const [porDefinir, setPorDefinir] = useState(false)
  // DETENIDOS (18 dic 2026, Alberto) · al detenerlo se elige: falta confirmar (con fecha tentativa) o guardado (sin fecha).
  const [tipoDet, setTipoDet] = useState<'por_confirmar' | 'guardado'>('por_confirmar')
  const [tentativa, setTentativa] = useState('')
  const [avisoPorDefinir, setAvisoPorDefinir] = useState<string | null>(null)
  const hayAlgoYa = faltasExistencia.some((x) => x.hay > 0) || faltasExistencia.length < lines.length
  const aceptarFaltas = (v: 'parcial' | 'completo' | null) => { setSiFalta(v); setFaltasAceptadas(firmaFaltas) }
  const dejarSoloExistencia = () => setCart((c) => {
    const n = { ...c }
    for (const x of faltasExistencia) { if (x.hay > 0) n[x.p.id] = x.hay; else delete n[x.p.id] }
    return n
  })
  const savings = lines.reduce((s, l) => s + volumeSavings(l.p!.price, volRules, l.p!.id, l.qty, vq[l.p!.id]), 0)

  const solicitudActual = (): Solicitud => ({
    lines: lines.map((l) => ({ product_id: l.p!.id, qty: l.qty, unit_price: effOf(l.p!, l.qty) ?? l.p!.price })),
    total: totalVenta,
    descuento: pideDescuento,
    invoice_requested: invoice && !conExpediente,
    placedBy,
    shipping,
    receiver: invoice && !conExpediente ? normalizeFiscalProfile(fiscal) : null,   // sin factura no viaja receptor (D-F3); con expediente lo pone el servidor
    ...(hasSupabase && entrega ? { entrega: extras.length ? { ...entrega, extras: extrasParaServidor(extras) } as EleccionEntregaServidor : entrega } : {}),   // ENT-2 · la entrega viaja con el pedido (una transacción) · ENVÍOS EXTRA
    ...(hasSupabase && cobro ? { cobro: cobroParaServidor(cobro) } : {}),   // COBRO-U · y la forma de pago, en la misma transacción
    avisoCliente: { canales: canalesDe(avisoMedio) },   // AVISO AL CLIENTE (30 nov 2026)
    siFalta: faltasExistencia.length > 0 && hayAlgoYa ? siFalta : null,   // SI FALTA ALGO (16 dic 2026)
    ...(isCustomer
      ? { customer_id: customer!.id, customer: { name: customer!.name, phone: customer!.phone ?? null }, location_id: locationId }
      : { doctor_id: doctor!.id, location_id: locationId }),
  })
  const pendienteIncierto = intento.current?.incierto ?? false
  const bloqueado = errorPedido?.motivo === 'conflicto'

  const enviar = async (it: Intento) => {
    intento.current = it
    setCreando(true); setErrorPedido(null)
    try {
      const r = await createOrder({ ...it.solicitud, operacion: it.op })
      if (r.ok) {
        void leerApartados(true)   // APARTADO: lo que se acaba de vender ya no sale disponible
        intento.current = null; setRepetido(!!r.repetido); setCobroHecho(cobro)
        setDescPendienteHecho(!!it.solicitud.descuento && !seAplicaAlCrear(it.solicitud.descuento as PeticionDescuento, role))
        if (facturaConExp.current) {
          const f = await pedirFacturaConExpediente(r.order.id)
          setAvisoFactura(f.ok ? { ok: true, texto: 'Factura pedida con los datos fiscales de su expediente.' }
            : { ok: false, texto: `El pedido SÍ se creó, pero la factura no quedó pedida: ${f.error} Pídela desde Facturación o avisa a Dirección.` })
          if (!f.ok) void avisar(`El pedido SÍ se creó, pero la factura no quedó pedida. ${f.error}`)
        }
        const e = (r.order.shipping_meta as { entrega?: { texto?: string; flete?: number; tipo?: string; paqueteria?: string | null; salida?: string; llega_desde?: string; llega_hasta?: string; recoge?: { lugar: string; horario: string }; horario?: { fecha: string; inicio: string; fin: string } | null } } | null)?.entrega
        if (e?.texto && e.tipo && e.salida && e.llega_desde && e.llega_hasta) setPromesa({ texto: resumenPaqueteria({ tipo: e.tipo as 'foraneo', paqueteria: (e.paqueteria ?? null) as 'dhl' | null, llega_desde: e.llega_desde, llega_hasta: e.llega_hasta }, opsEntrega?.corte.hoy) ?? e.texto, flete: Number(e.flete ?? 0), promesa: promesaDe({ tipo: e.tipo as 'recoge', salida: e.salida, llega_desde: e.llega_desde, llega_hasta: e.llega_hasta, recoge: e.recoge, horario: e.horario ?? null }, opsEntrega?.corte.hoy) })   // ENT-H · con horario si es entrega local
        if (porDefinir) {
          const n = await agregarNota(r.order.id, tipoDet === 'guardado' ? textoGuardado() : textoPorConfirmar(tentativa), true)
          setAvisoPorDefinir(n.ok ? null : 'El pedido SÍ se creó, pero no quedó el aviso «No darle salida». Agrégalo desde la ventana del pedido (Notas).')
          if (!n.ok) void avisar('El pedido SÍ se creó, pero no quedó el aviso «No darle salida» para Almacén. Agrégalo desde la ventana del pedido (Notas).')
        }
        borrarBorrador(claveBorrador)
        setFolio(r.order.external_ref ?? it.op.folio); onCreado?.({ id: r.order.id, external_ref: r.order.external_ref ?? null }); return
      }
      const motivo: MotivoFallo = r.incierto ? 'incierto' : (r.motivo ?? (r.ambiguous ? 'incierto' : 'rechazo'))
      // Incierto: se congela la solicitud ORIGINAL y su id; el siguiente clic la reenvía tal cual.
      // Fiscal: el servidor no creó nada; se corrige el receptor y el siguiente envío es una operación nueva.
      intento.current = motivo === 'fiscal' ? null : { ...it, incierto: motivo === 'incierto' }
      if (motivo === 'fiscal') { setShowFiscalErr(true); setEditingFiscal(true) }
      setErrorPedido({ msg: r.error, motivo })
      // 26 nov 2026 (Toño: «metí la venta y no me aparece»): el aviso vivía al FINAL del formulario, fuera de la vista
      // cuando el botón está en el pie fijo, y el pedido parecía enviado. Ahora además sale en una ventana del sistema.
      void avisar(`${motivo === 'incierto' ? 'No se pudo confirmar el pedido.' : motivo === 'conflicto' ? 'No se creó un pedido nuevo.' : 'El pedido NO se creó.'} ${r.error}`)
    } finally {
      setCreando(false); enviando.current = false
    }
  }

  const crear = async () => {
    if (enviando.current || bloqueado) return
    const previo = intento.current
    if (previo?.incierto) { enviando.current = true; await enviar(previo); return }   // MISMA operación, mismo contenido
    if (lines.length === 0 || (entregaNecesitaDireccion && !shipping) || !entregaLista || !cobroListo || faltaExtras || faltaEnDescuento(pideDescuento)) return
    if (invoice && !conExpediente && !fiscalOk) { setShowFiscalErr(true); setEditingFiscal(true); return } // HARD GATE
    enviando.current = true
    facturaConExp.current = conExpediente
    if (invoice && fiscalPermanente && fiscalCustomerId && editingFiscal) {
      setSavingFiscal(true)
      const res = await upsertCustomerFiscal(fiscalCustomerId, fiscal)
      setSavingFiscal(false)
      if (!res.ok) { enviando.current = false; void avisar(res.error ?? 'No se pudieron guardar los datos fiscales.'); return }
    }
    const solicitud = solicitudActual()
    const huella = huellaDe(solicitud)
    // Mismo contenido que un intento anterior ya resuelto sin pedido (rechazo, sesión) ⇒ mismo id; si cambió ⇒ id nuevo.
    await enviar({ op: previo && previo.huella === huella ? previo.op : nuevaOperacion(), huella, solicitud, incierto: false })
  }
  const fleteCobro = (hasSupabase && entrega ? fleteDeEleccion(entrega, opsEntrega) : 0) + costoExtras
  const cobroListo = !hasSupabase || faltaEnCobro(cobro, totalVenta + fleteCobro, 'pedido', tipoEntrega, hoyNegocio()) == null
  const formCambio = pendienteIncierto && intento.current ? huellaDe(solicitudActual()) !== intento.current.huella : false
  const deshabilitado = bloqueado || creando || savingFiscal || (!pendienteIncierto && (lines.length === 0 || (entregaNecesitaDireccion && !shipping) || !entregaLista || !cobroListo || !!faltaExtras || !!faltaEnDescuento(pideDescuento) || (invoice && !conExpediente && !fiscalOk)))
  // PEDIDO POR PASOS (27 nov 2026, «sistema sencillo por rol») · antes era una sola hoja larga con productos, dirección,
  // entrega, pago y factura. Ahora es una pregunta por pantalla. Las tres partes siguen MONTADAS (lo capturado no se
  // pierde al ir y volver; la lógica y lo que se manda no cambian): solo se muestra una. Un botón apagado dice qué falta.
  const faltaPaso: Record<1 | 2 | 3, string | null> = {
    1: lines.length === 0 ? 'Agrega al menos un producto.' : faltasPendientes ? 'No hay existencia suficiente: pregúntale al cliente y elige abajo.' : null,
    2: porDefinir && tipoDet === 'por_confirmar' && !tentativa ? 'Pon la fecha tentativa del envío por confirmar.' : paqBus && !shipping ? `Falta para la terminal: ${faltantesTerminal(terminal).join(', ')}.` : faltaSucursal && shippingBase ? 'Elige la sucursal DHL donde lo recogen (Ocurre).' : entregaNecesitaDireccion && !shipping ? 'Falta la dirección de entrega.' : !entregaLista ? 'Falta elegir cómo se entrega.' : faltaExtras ? 'Revisa los envíos extra.' : null,
    3: faltaEnDescuento(pideDescuento) ?? (!cobroListo ? (cobro ? 'Completa la forma de pago.' : 'Elige cómo paga el cliente.') : invoice && !conExpediente && !fiscalOk ? 'Completa los datos fiscales o quita la factura.' : null),
  }
  // Un envío sin confirmar o un conflicto se resuelven con el botón final, esté donde esté la persona.
  const pasoFinal = paso === 3 || pendienteIncierto || bloqueado
  const faltaAhora = creando || savingFiscal || pendienteIncierto || bloqueado ? null : pasoFinal ? (faltaPaso[1] ?? faltaPaso[2] ?? faltaPaso[3]) : faltaPaso[paso]
  const flete = hasSupabase && entrega ? fleteDeEleccion(entrega, opsEntrega) : 0   // PAQ-SIMPLE · solo la regla (o el ajuste con motivo)
  // RESUMEN AL LADO (27 nov 2026): en computadora el pedido se ve completo mientras se arma (cliente, productos, entrega,
  // pago y total). En el celular y junto al chat no cabe: ahí sigue el total en el pie. Solo muestra; no cambia nada.
  const ancho = useAnchoMinimo(1000)
  const conLado = ancho && !acoplado && !folio
  const opElegida = opcionDe(opsEntrega, entrega?.opcion)

  return (
    <div className={'overlay' + (acoplado ? ' overlay--acoplado' : '')} onClick={acoplado ? undefined : onClose} hidden={oculto}>
      <div className={'modal' + (conLado ? ' np-modal' : '')} onClick={(e) => e.stopPropagation()}>
        {folio ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Plus size={26} /></div>
              <h3>{repetido ? 'Pedido confirmado' : 'Pedido creado'}</h3>
              <p data-testid="np-cobro">El pedido <b>{folio}</b> para <b>{target.name}</b> {descPendienteHecho ? <>quedó con el <b>descuento esperando la aprobación de Dirección</b>. Cuando lo aprueben te llega aviso y lo cobras en «Cobrar pedidos» con el total ya rebajado.</> : cobroHecho ? resultadoCobro(cobroHecho, cobroHecho.vence).texto : <>quedó <b>pendiente de pago</b>: cóbralo en «Cobrar pedidos».</>}</p>
              {promesa && <p data-testid="np-promesa" style={{ fontSize: 13.5 }}><b>{promesa.texto}</b>{promesa.flete > 0 ? ` · flete ${money(promesa.flete)}` : ' · sin flete'}<br />{promesa.promesa}</p>}
              {extras.length > 0 && <p data-testid="np-extras-ok" style={{ fontSize: 13.5 }}>Más <b>{extras.length === 1 ? '1 envío extra' : `${extras.length} envíos extra`}</b> ({money(costoExtras)}): Almacén saca una guía para cada uno y al cliente le llega su número de rastreo.</p>}
              {porDefinir && <p data-testid="np-por-definir-ok" style={{ fontSize: 13.5, color: avisoPorDefinir ? 'var(--warn)' : undefined }}>{avisoPorDefinir ?? <><b>{tipoDet === 'guardado' ? 'Guardado por ahora' : 'Envío por confirmar'}:</b> el producto ya quedó apartado y Almacén no lo ve. {tipoDet === 'guardado' ? 'Cada semana te recordamos revisarlo.' : `Un día antes del ${fechaCorta(tentativa)} te recordamos confirmarlo.`} Cuando se mande, usa «Confirmar envío» con su fecha.</>}</p>}
              {repetido && <p className="ms" data-testid="np-repetido" style={{ color: 'var(--ink-3)' }}>Ya había quedado registrado en el envío anterior; no se creó otro.</p>}
              {avisoFactura && <p className="ms" data-testid="np-factura-expediente" style={{ color: avisoFactura.ok ? 'var(--green-deep)' : 'var(--warn)' }}>{avisoFactura.texto}</p>}
              <button className="btn" type="button" style={{ marginTop: 16 }} onClick={onClose}>Listo</button>
            </div>
          </div>
        ) : (
          <>
            <div className="mhead">
              <div><h3>Levantar pedido</h3><div className="ms">A nombre de {capitalizarNombre(target.name) || target.name}{isCustomer ? ' · cliente comercial' : ''}{esPublico ? ' · compra a precio público' : ''}</div></div>
              <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
            </div>
            <ol className="np-pasos" data-testid="np-pasos" aria-label={`Paso ${paso + 1} de 4`}>
              {['Cliente', 'Productos', 'Entrega', 'Pago'].map((t, i) => (
                <li key={t} className={i < paso ? 'hecho' : i === paso ? 'actual' : undefined} aria-current={i === paso ? 'step' : undefined}>
                  {i > 0 && i < paso ? <button type="button" onClick={() => setPaso(i as 1 | 2)}>{t}</button> : t}
                </li>
              ))}
            </ol>
            <div className={'mbody' + (conLado ? ' np-cuerpo' : '')}>
              <div className="np-main">
              {avisoBorrador && (
                <div className="borrador-aviso" role="status" data-testid="borrador-recuperado">
                  <span>{borradorDe ? 'Recuperamos los cambios que le hiciste a la cotización.' : 'Recuperamos tu borrador de este pedido.'}</span>
                  <button type="button" className="rc-link" onClick={() => { setCart(borradorDe && initialCart ? initialCart : {}); setInvoice(false); borrarBorrador(claveBorrador); setAvisoBorrador(false) }}>{borradorDe ? 'Volver a la cotización original' : 'Empezar de nuevo'}</button>
                </div>
              )}
              <div hidden={paso !== 1} data-testid="np-paso-1">
              <input
                value={buscar}
                onChange={(e) => { setBuscar(e.target.value); setCartIds(new Set(Object.keys(cart).filter((id) => (cart[id] ?? 0) > 0))) }}
                placeholder="Buscar producto por nombre, categoría o SKU…"
                aria-label="Buscar producto"
                data-testid="np-buscar"
                className="np-buscar"
              />
              <div style={{ display: 'grid', gap: 8, maxHeight: '46vh', overflow: 'auto' }}>
                {visibles.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '8px 2px' }}>Ningún producto coincide con “{buscar}”.</div>}
                {visibles.map((p) => {
                  const qty = cart[p.id] ?? 0
                  const stock = stockInfoFor(stockMap, p.id)
                  const sinStock = !stock.tracked || stock.qty <= 0
                  const sp = p.sobre_pedido === true
                  const out = sinStock && !sp
                  const faltanSP = sp ? Math.max(0, qty - (stock.tracked ? stock.qty : 0)) : 0
                  return (
                    <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 12, opacity: out ? 0.55 : 1 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{p.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                          {/* CAJAS-MEDIOS: precio por caja y existencias en cajas para la media caja */}
                          {pubOf(p.id) != null ? <b data-testid="np-precio-publico">{money(precioVista(p, pubOf(p.id) ?? 0))} · público</b> : qty > 0 && (effOf(p, qty) ?? 0) < (p.price ?? 0) ? <b style={{ color: 'var(--green-deep)' }}>{money(precioVista(p, effOf(p, qty) ?? 0))}</b> : money(p.price == null ? p.price : precioVista(p, p.price))}{esMediaCaja(p) ? ' por caja' : ''}{out ? ' · Agotado' : sp && sinStock ? ' · se vende sobre pedido' : stock.status === 'low' ? ` · Quedan ${cantidadVista(p, stock.qty)}` : ''}
                        </div>
                        {/* ANTES DE OFRECER (22 dic 2026, David/Roberto): siempre se ve si hay, si viene en camino y cuándo llega. */}
                        {(() => {
                          const ec = enCamino[p.id]
                          const d = disponibilidad(stock.tracked ? stock.qty : 0, ec, (q) => numeroVista(p, q))
                          const pasa = sinStock && !!ec && faltanSP > ec.libres
                          const color = d.tono === 'ok' ? 'var(--green-deep)' : d.tono === 'aviso' ? 'var(--warn)' : 'var(--danger)'
                          return <div style={{ fontSize: 11.5, color: pasa ? 'var(--danger)' : color, fontWeight: 600 }} data-testid="np-en-camino" data-tono={d.tono}>{d.texto}{pasa ? ' · pide más de lo que viene libre' : ''}</div>
                        })()}
                        {faltanSP > 0 && <div style={{ fontSize: 11, color: 'var(--warn)', fontWeight: 600 }} data-testid="np-sobre-pedido">{stock.tracked && stock.qty > 0 ? `Hay ${numeroVista(p, stock.qty)} para entrega inmediata · ` : 'No hay para entrega inmediata · '}{numeroVista(p, faltanSP)} sobre pedido (se envían cuando lleguen y se facturan al surtir)</div>}
                        {(() => { const promo = etiquetaNivel(p.price, volRules, p.id, qty, vq[p.id]) ?? volumePromoLabel(p.price, volRules, p.id); return promo ? <div style={{ fontSize: 11, color: 'var(--green-deep)', fontWeight: 600 }}>{promo}</div> : null })()}
                      </div>
                      {qty > 0 && <button className="btn ghost sm" type="button" aria-label={`Quitar uno de ${p.name}`} onClick={() => dec(p.id)}><Minus size={14} /></button>}
                      {/* CANTIDAD ESCRITA (27 nov 2026): 20 cajas eran 20 toques. En media caja se sigue con + y − (va en cajas con medios). */}
                      {qty > 0 && (esMediaCaja(p)
                        ? <span className="mono" style={{ minWidth: 18, textAlign: 'center' }}>{numeroVista(p, qty)}</span>
                        : <CampoCantidad qty={qty} etiqueta={`Cantidad de ${p.name}`} onPoner={(t) => ponerCantidad(p.id, t)} />)}
                      <button className="btn sm" type="button" aria-label={`Agregar ${p.name}`} disabled={out} style={out ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => add(p.id)}><Plus size={14} /></button>
                    </div>
                  )
                })}
              </div>

              {savings > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12.5, color: 'var(--green-deep)', fontWeight: 600 }}><span>Descuento por volumen</span><span>−{money(savings)}</span></div>}
              <AvisoAhorroVolumen voz="vendedor" lineas={lines.map((l) => ({ product_id: l.p!.id, qty: l.qty, base: l.p!.price }))} reglas={volRules}
                nombreDe={(id) => lines.find((l) => l.p!.id === id)?.p!.name ?? 'este producto'}
                disponible={(id) => { const i = stockInfoFor(stockMap, id); return i.tracked ? i.qty : 0 }}
                onAgregar={(id, n) => setCart((c) => ({ ...c, [id]: (c[id] ?? 0) + n }))} />
              </div>
              <div hidden={paso !== 3} data-testid="np-resumen">
              {flete > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12.5 }} data-testid="np-flete"><span>Flete</span><span className="mono">{money(flete)}</span></div>}
              {costoExtras > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12.5 }} data-testid="np-extras"><span>{extras.length === 1 ? 'Envío extra' : `${extras.length} envíos extra`}</span><span className="mono">{money(costoExtras)}</span></div>}
              <div className="cototal" style={{ marginTop: 14 }}><span>Total</span><b data-testid="np-total">{money(total + flete + costoExtras)}</b></div>
              </div>
              <div hidden={paso !== 2} data-testid="np-paso-2">
              <label className="sysnote" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, cursor: 'pointer' }} data-testid="np-por-definir">
                <input type="checkbox" checked={porDefinir} onChange={(e) => setPorDefinir(e.target.checked)} data-testid="np-por-definir-check" style={{ marginTop: 3 }} />
                <span><b>Todavía no se manda</b><br /><span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>Se vende y se aparta el producto ya, pero Almacén no lo ve hasta que tú lo confirmes con su fecha. Elige abajo la entrega más probable.</span></span>
              </label>
              {porDefinir && (
                <div className="sysnote" style={{ display: 'grid', gap: 8, marginTop: 6 }} data-testid="np-detener-tipo">
                  <label className="notas-pedido-check"><input type="radio" name="np-detener" checked={tipoDet === 'por_confirmar'} onChange={() => setTipoDet('por_confirmar')} data-testid="np-detener-por-confirmar" />
                    <span><b>Sí se manda, falta confirmar</b> fecha, domicilio o quién recibe. Un día antes de la fecha tentativa te recordamos.</span></label>
                  {tipoDet === 'por_confirmar' && <input className="mod-input" type="date" aria-label="Fecha tentativa" value={tentativa} min={hoyNegocio()} max={sumarDias(hoyNegocio(), 90)} onChange={(e) => setTentativa(e.target.value)} data-testid="np-detener-tentativa" />}
                  <label className="notas-pedido-check"><input type="radio" name="np-detener" checked={tipoDet === 'guardado'} onChange={() => setTipoDet('guardado')} data-testid="np-detener-guardado" />
                    <span><b>Guardar por ahora</b>: el cliente pidió no mandarlo todavía. Sin fecha; cada semana te recordamos.</span></label>
                </div>
              )}

              {/* AUTOBÚS SOLO CIUDAD · con autobús el domicilio se oculta (sigue montado: no se pierde lo elegido) y abajo va la terminal */}
              <div hidden={!!paqBus} data-testid="np-domicilio">
              <div className="eyebrow" style={{ marginTop: 14 }}>Dirección de entrega{opsEntrega && !entregaNecesitaDireccion ? <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}> · opcional para esta entrega</span> : null}</div>
              {isCustomer
                ? <DomicilioClientePicker customerId={customer!.id} onChange={setCustDom} telefonoRespaldo={customer!.phone ?? null} />
                : <DeliveryLocationPicker doctorId={doctor!.id} legacyBase={baseAddr} allowManage={false} onChange={setChoice} />}
              </div>

              {hasSupabase && (
                <>
                  <div className="eyebrow" style={{ marginTop: 14 }}>Entrega</div>
                  <SelectorEntrega preferida={prefEntrega} subtotal={total} cp={shippingBase?.cp ?? null} piezas={Object.values(cart).reduce((a, n) => a + n, 0)} destino={{ ciudad: shippingBase?.city, estado: shippingBase?.state }} value={entrega} onChange={(e, ops) => { setEntrega(e); setOpsEntrega(ops) }} />
                  {paqElegida === 'dhl' && !paqBus && (
                    <div style={{ marginTop: 10 }} data-testid="np-ocurre">
                      <label className="notas-pedido-check"><input type="checkbox" checked={ocurre} onChange={(e) => { setOcurre(e.target.checked); if (!e.target.checked) setSucursal(null) }} data-testid="np-ocurre-check" />
                        <span><b>Lo recogen en sucursal DHL (Ocurre)</b>. Elige la sucursal real de DHL: la guía va a esa sucursal a nombre de quien recoge, con su identificación.</span></label>
                      {ocurreDhl && !ocBase.sucursalId && <div style={{ marginTop: 8 }}><SucursalDhlPicker cp={shippingBase?.cp} city={shippingBase?.city} state={shippingBase?.state} value={sucursal} onChange={setSucursal} testId="np-suc" /></div>}
                      {ocurreDhl && ocBase.sucursalId && !sucursal && <div className="ms" style={{ marginTop: 6 }} data-testid="np-ocurre-guardada">Este domicilio ya es la sucursal DHL {ocBase.sucursalId}.</div>}
                    </div>
                  )}
                  {paqBus && (
                    <div style={{ marginTop: 10 }}>
                      <div className="eyebrow" style={{ marginTop: 0 }}>Terminal donde se recoge</div>
                      <DestinoTerminalForm paqueteria={paqBus} value={terminal} onChange={(t) => { terminalTocada.current = true; setTerminal(t) }} testId="np-terminal" />
                    </div>
                  )}
                  {isCustomer && entrega?.opcion && (() => {
                    // AUTOBÚS SOLO CIUDAD · con autobús la preferencia guarda también la terminal (la próxima vez, sin teclear).
                    const guardarPref = async (nueva: string | null) => {
                      setGuardandoPref(true)
                      const r = await guardarEntregaPreferidaDetalle(customer!.id, nueva, nueva && paqBus ? terminal : null)
                      setGuardandoPref(false)
                      if (r.ok) { setPrefEntrega(nueva); setPrefDestino(nueva && paqBus ? terminal : null) } else void avisar(r.error ?? 'No se pudo guardar.')
                    }
                    const esPref = prefEntrega === entrega.opcion
                    const terminalDistinta = !!paqBus && esPref && terminalCompleta(terminal) && JSON.stringify(prefDestino ? direccionTerminal(prefDestino, paqBus) : null) !== JSON.stringify(direccionTerminal(terminal, paqBus))
                    return (
                      <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8, fontSize: 12.5, color: 'var(--ink-2)' }} data-testid="np-entrega-preferida">
                        <input type="checkbox" checked={esPref} disabled={guardandoPref || (!!paqBus && !esPref && !terminalCompleta(terminal))}
                          onChange={(e) => void guardarPref(e.target.checked ? entrega.opcion : null)} data-testid="np-entrega-preferida-check" />
                        {paqBus ? `Usar siempre esta entrega y esta terminal para ${customer!.name || 'este cliente'}` : `Usar siempre esta entrega para ${customer!.name || 'este cliente'}`}
                        {prefEntrega && esPref && <span className="pill p-ok" style={{ marginLeft: 4 }}>Preferencia del cliente</span>}
                        {terminalDistinta && <button type="button" className="btn ghost sm" disabled={guardandoPref} onClick={(e) => { e.preventDefault(); void guardarPref(entrega.opcion) }} data-testid="np-terminal-actualizar">Guardar esta terminal como la de siempre</button>}
                      </label>
                    )
                  })()}
                  {tipoEntrega === 'foraneo' && (
                    <EnviosExtra cart={cart} value={extras} onChange={setExtras}
                      paqueterias={(opsEntrega?.opciones ?? []).filter((o) => o.tipo === 'foraneo' && o.disponible && esPaqueteriaExtra(o.paqueteria)).map((o) => o.paqueteria as PaqueteriaExtra)}
                      paqueteriaPrincipal={esPaqueteriaExtra(opcionDe(opsEntrega, entrega?.opcion)?.paqueteria) ? opcionDe(opsEntrega, entrega?.opcion)!.paqueteria as PaqueteriaExtra : null}
                      nombreDe={(id) => sellable.find((x) => x.id === id)?.name ?? 'Producto'}
                      vista={(id, q) => { const p = sellable.find((x) => x.id === id); return p ? numeroVista(p, q) : q }}
                      {...(isCustomer ? { customer: { id: customer!.id, phone: customer!.phone ?? null } } : { doctorId: doctor!.id })} />
                  )}
                  {faltaExtras && <div role="alert" style={{ marginTop: 6, fontSize: 12, color: 'var(--warn)' }} data-testid="np-extras-falta">{faltaExtras}</div>}
                </>
              )}
              </div>
              <div hidden={paso !== 3} data-testid="np-paso-3">
              {hasSupabase && (role === 'admin' || role === 'pos') && lines.length > 0 && (
                <DescuentoVenta customerId={customer?.id ?? null} rol={role} subtotal={total} totalConDesc={totalDesc} value={descuento} onChange={setDescuento} productos={lines.map((l) => ({ id: l.p!.id, nombre: l.p!.name }))} />
              )}
              {hasSupabase && (
                <>
                  <div className="eyebrow" style={{ marginTop: 14 }}>Forma de pago</div>
                  <FormaDePago total={totalVenta + fleteCobro} modo="pedido" tipoEntrega={tipoEntrega} value={cobro} onChange={setCobro} testId="np-forma-pago" preguntar />
                </>
              )}

              <AvisoCliente nombre={customer?.name ?? doctor?.name ?? ''} total={totalVenta + fleteCobro} pagado={!!cobro && ['efectivo', 'tarjeta', 'transferencia'].includes(cobro.forma)} value={avisoMedio} onChange={setAvisoMedio} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontSize: 13.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={invoice} onChange={(e) => setInvoice(e.target.checked)} /> Solicitar factura (CFDI)
              </label>
              {invoice && (
                <div style={{ marginTop: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface-2, #fafafa)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div className="eyebrow" style={{ margin: 0 }}>{fiscalPermanente ? 'Datos fiscales del cliente' : 'Datos fiscales para este pedido'}</div>
                    {fiscalPermanente && fiscalOk && !editingFiscal && <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setEditingFiscal(true)}>Editar</button>}
                  </div>
                  {!fiscalPermanente && expediente && fiscalLoaded && <div style={{ marginTop: 8 }}><FiscalDelExpediente info={expediente} usar={usaExp} onCambiar={(v) => { setUsaExp(v); setShowFiscalErr(false) }} testid="np-fiscal-expediente" /></div>}
                  {!fiscalPermanente && !conExpediente && <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 6 }} data-testid="np-fiscal-solo-pedido">Se guardan solo en este pedido. El perfil fiscal del cliente no se modifica.</div>}
                  {!fiscalLoaded ? (
                    <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 8 }}>Cargando…</div>
                  ) : conExpediente ? null : editingFiscal ? (
                    <FiscalFields value={fiscal} onChange={setFiscal} showErrors={showFiscalErr} />
                  ) : (
                    <FiscalSummary value={fiscal} />
                  )}
                  {!fiscalOk && !conExpediente && <div className="ms" style={{ color: 'var(--warn)', marginTop: 8 }}>Completa los datos fiscales para poder solicitar la factura.</div>}
                </div>
              )}

              </div>
              {errorPedido && (
                <div role="alert" data-testid={`np-error-${errorPedido.motivo}`} style={{ marginTop: 14, padding: '10px 12px', borderRadius: 10, background: errorPedido.motivo === 'incierto' ? 'var(--warn-bg, var(--danger-bg))' : 'var(--danger-bg)', color: errorPedido.motivo === 'incierto' ? 'var(--warn, var(--danger))' : 'var(--danger)', fontSize: 13 }}>
                  <b>{errorPedido.motivo === 'incierto' ? 'No se pudo confirmar el pedido.' : errorPedido.motivo === 'conflicto' ? 'No se creó un pedido nuevo.' : errorPedido.motivo === 'fiscal' ? 'El pedido no se creó: revisa los datos fiscales.' : 'El pedido no se creó.'}</b> {errorPedido.msg}
                  {formCambio && <div data-testid="np-reenvio-original" style={{ marginTop: 6 }}>Se reenviará el pedido ORIGINAL; los cambios que hiciste después no se aplican hasta confirmarlo.</div>}
                </div>
              )}
              </div>
              {conLado && (
                <aside className="np-lado" aria-label="Resumen del pedido" data-testid="np-lado">
                  <b className="np-lado-t">Resumen del pedido</b>
                  <dl>
                    <div><dt>Cliente</dt><dd>{capitalizarNombre(target.name) || target.name}</dd></div>
                    <div data-testid="np-lado-productos"><dt>Productos</dt>
                      {lines.length === 0 ? <dd className="np-lado-falta">Todavía ninguno</dd> : (
                        <dd>
                          {/* TODO EL PEDIDO (7 dic 2026, Roberto: «que aparezca todo el pedido para validarlo con el cliente»):
                              cada producto con su precio e importe, sin cortar en 5. */}
                          {lines.map((l) => { const pu = effOf(l.p!, l.qty) ?? l.p!.price ?? 0; const regalo = esRegalo(pideDescuento) && seAplicaAlCrear(pideDescuento, role) && aplicaA(pideDescuento?.productos, l.p!.id); return (
                            <span key={l.p!.id} className="np-lado-linea np-lado-linea--precio" data-testid="np-lado-linea">
                              <span>{cantidadVista(l.p!, l.qty)} × {l.p!.name}<small>{regalo ? <span data-testid="np-lado-regalo">Regalo · normal {money(pu)} c/u</span> : <>{money(pu)} c/u</>}</small></span>
                              <span className="mono">{money(regalo ? 0 : pu * l.qty)}</span>
                            </span>) })}
                        </dd>
                      )}
                    </div>
                    <div data-testid="np-lado-entrega"><dt>Entrega</dt>{opElegida ? <dd>{opElegida.texto || 'Elegida'}</dd> : <dd className="np-lado-falta">{paso < 2 ? 'Se elige en el paso 3' : 'Falta elegirla'}</dd>}</div>
                    <div data-testid="np-lado-pago"><dt>Pago</dt>{cobro ? <dd>{FORMAS.find((f) => f.id === cobro.forma)?.texto ?? 'Elegido'}</dd> : <dd className="np-lado-falta">{paso < 3 ? 'Se elige en el paso 4' : 'Falta elegirlo'}</dd>}</div>
                  </dl>
                  {flete + costoExtras > 0 && <div className="np-lado-renglon"><span>Envío</span><span className="mono">{money(flete + costoExtras)}</span></div>}
                  <div className="np-lado-total"><span>Total</span><b className="mono">{money(total + flete + costoExtras)}</b></div>
                </aside>
              )}
              {/* CALIDAD VISUAL · el total y «Crear pedido» siempre a la vista (pie fijo del modal) */}
              {/* Un botón apagado dice qué falta (antes «Crear pedido» se apagaba sin explicar). */}
              {faltasExistencia.length > 0 && (faltasPendientes ? (
                <div className="sysnote" role="alert" style={{ display: 'grid', gap: 8, background: 'var(--warn-bg, #fff7ed)', borderColor: 'var(--warn, #b45309)', margin: '0 0 8px' }} data-testid="np-existencia-aviso">
                  <b>No hay existencia suficiente. Pregúntale al cliente antes de confirmar:</b>
                  {faltasExistencia.map((x) => (
                    <span key={x.p.id} data-testid="np-existencia-linea">
                      {x.p.name}: pidió <b>{numeroVista(x.p, x.qty)}</b>, hay <b>{numeroVista(x.p, x.hay)}</b> para entrega inmediata y <b>{numeroVista(x.p, x.faltan)}</b> serían sobre pedido (se envían cuando lleguen).
                      {' '}{textoEnCamino(enCamino[x.p.id], (q) => numeroVista(x.p, q)) ?? 'No hay compra a proveedor en camino'}.
                    </span>
                  ))}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {faltasExistencia.some((x) => x.hay > 0) || faltasExistencia.length < lines.length
                      ? <button type="button" className="btn sm" onClick={dejarSoloExistencia} data-testid="np-existencia-solo">Solo lo que hay</button>
                      : null}
                    {hayAlgoYa ? (
                      <>
                        <button type="button" className="btn ghost sm" onClick={() => aceptarFaltas('parcial')} data-testid="np-existencia-parcial">Mandar lo que hay ya y lo demás cuando llegue</button>
                        <button type="button" className="btn ghost sm" onClick={() => aceptarFaltas('completo')} data-testid="np-existencia-completo">Esperar y mandar todo junto</button>
                      </>
                    ) : <button type="button" className="btn ghost sm" onClick={() => aceptarFaltas(null)} data-testid="np-existencia-todo">El cliente espera: mantener todo</button>}
                  </div>
                </div>
              ) : (
                <div className="np-falta" role="status" data-testid="np-existencia-ok">
                  Sobre pedido: {faltasExistencia.map((x) => `${numeroVista(x.p, x.faltan)} ${x.p.name}`).join(', ')}{hayAlgoYa && siFalta === 'parcial' ? ' · se manda lo que hay ya y lo demás cuando llegue' : hayAlgoYa && siFalta === 'completo' ? ' · se espera y sale todo junto' : ' (el cliente acepta esperar)'}.
                  {' '}<button type="button" className="linkbtn" onClick={() => setFaltasAceptadas('')} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }} data-testid="np-existencia-cambiar">Cambiar</button>
                </div>
              ))}
              {faltaAhora && <div className="np-falta" role="status" data-testid="np-falta">{faltaAhora}</div>}
              <div className="barra-accion np-pie">
                <span className="np-pie-total">Total <b className="mono">{money(total + flete + costoExtras)}</b></span>
                {paso > 1 && !pendienteIncierto && !bloqueado
                  ? <button className="btn ghost" type="button" onClick={() => setPaso((paso - 1) as 1 | 2)} data-testid="np-atras">Atrás</button>
                  : <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>}
                {pasoFinal
                  ? <button className="btn" type="button" disabled={deshabilitado} style={deshabilitado ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={crear}>{savingFiscal ? 'Guardando…' : creando ? 'Creando pedido…' : pendienteIncierto ? 'Reintentar envío' : 'Crear pedido'}</button>
                  : <button className="btn" type="button" disabled={!!faltaPaso[paso]} style={faltaPaso[paso] ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => setPaso((paso + 1) as 2 | 3)} data-testid="np-continuar">{paso === 1 ? 'Continuar a entrega' : 'Continuar a pago'}</button>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

