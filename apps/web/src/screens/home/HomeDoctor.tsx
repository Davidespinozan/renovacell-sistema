// CHV2-B · INICIO del doctor: ligero, nada de KPIs. CHV2-B.1: NO es un segundo menú — Catálogo, Mis
// pedidos, Historial y Habla con Renovacell ya están en la navegación, y la burbuja flotante es LA
// superficie de conversación. Inicio solo muestra contexto real SUYO que importa ahora:
//   · su atención (una línea informativa: quién lo atiende; la acción vive en la burbuja),
//   · su carrito activo (proyección canónica del servidor; nunca se crea uno desde aquí),
//   · su pedido en curso o "volver a pedir" el último entregado (RLS: solo sus pedidos).
// 15 oct 2026 (dueño: "se ve vacío"): además, quién lo atiende (la acción sigue en la burbuja), productos DISPONIBLES del
// catálogo real (foto y precio; nunca promociones inventadas) y, si aún no compra, "Haz tu primer pedido".
// 18 oct 2026 (dueño: "se ve muy triste" / "buen diseño estamos muy lejos"): composición tipo CuboPolar en móvil:
//   recepción (saludo + quién lo atiende + avisos como chip), tira de flyers (PROMO-9, piezas 9:16), "Continúa" como
//   LISTA en una tarjeta (filas con ícono, chevron; sin botones gigantes), promociones vigentes densas y productos
//   disponibles en tira deslizable. Todo con los verdes de marca y los tokens cp.
// Sin nada de eso, un Inicio limpio está bien. La composición es una lista de BLOQUES: cuando existan
// autoridades de lanzamientos, seguimiento posventa o envíos activos, se agregan como bloques aquí sin rehacer la pantalla.
// Nunca lee colas de staff: el chat responde solo la conversación propia (JWT del doctor).
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { pedirAbrirChat } from '../../data/store/chatUiStore'
import { BadgePercent, ChevronRight, FileText, MessageCircle, Minus, Package, Plus, RotateCcw, Search, ShoppingBag, Sparkles, Star, Trash2, Truck, Wallet } from 'lucide-react'
import { useMasPedidos } from '../../data/ops/masPedidos'
import { hasSupabase } from '../../lib/supabase'
import { useCarritoCanonico } from '../../data/hooks/useCarritoCanonico'
import { BarraCarrito } from '../doctor/BarraCarrito'
import { pedirBusqueda, pedirCatalogo, pedirRevisarPedido } from '../../data/store/catalogoIntento'
import { useCategoriasTienda } from '../../data/hooks/useCategoriasTienda'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { pedirPestana } from '../../app/Pestanas'
import { promesaDe, type EntregaPedido } from '../../data/ops/entrega'
import type { ProductSafe } from '../../data/types'
import { BotonAvisos } from '../../app/BotonAvisos'   // PROMO-8 · el doctor puede activar avisos (promos y respuestas del chat)
import { useRole } from '../../auth/RoleContext'
import { chat as chatPorDefecto, type ClienteChat, type Conversacion } from '../../data/ops/chat'
import { carrito as carritoPorDefecto, formatoMXN, type Carrito, type ClienteCarrito } from '../../data/ops/carrito'
import { useOrders } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { seedReorder } from '../../data/store/reorderStore'
import { isPast, statusView, seSurteSinPago } from '../doctor/orderStatus'
import { esRecoge } from '../../data/ops/seguimiento'   // MISMO IDIOMA: quien recoge ve «Listo para recoger» también en Inicio
import { subtituloDe } from '../chat/ChatCanonico'
import { Bienvenida, Seccion } from './primitives'
import { primerNombre, saludo } from '../../lib/nombres'
import { usePricing } from '../../data/hooks/usePricing'
import { useStock } from '../../data/hooks/useStock'
import { stockInfoFor } from '../../data/ops/stock'
import { isPortalProduct } from '../../data/hooks/useProducts'
import { esRegaloSuelto } from '../../data/ops/productVariants'
import { money } from '../../lib/format'
import { cantidadVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'
import { flyersVigentes as flyersPorDefecto, type Flyer } from '../../data/ops/flyers'   // PROMO-9 · flyers del portal
import { subscribePromos, getPromosSnapshot } from '../../data/store/promosStore'
import { promoTarjeta as promoTarjetaPorDefecto, type DatosPromoDifusion } from '../../data/ops/promociones'
import { TarjetaPromo } from '../../app/TarjetaPromo'
import { Recomendar } from './Recomendar'
import { miEnlace, type MiEnlace } from '../../data/ops/enlaces'

// Solo el estado de la conversación: se pide desde un seq muy alto para no traer el historial.
const SIN_HISTORIAL = 2_000_000_000
// Pruebas / vista previa local: clientes por defecto inyectables (en producción, los reales).
let porDefecto: { chat: ClienteChat; carrito: ClienteCarrito; flyers: typeof flyersPorDefecto; promoTarjeta: typeof promoTarjetaPorDefecto; recomendar: () => Promise<MiEnlace | null> } = { chat: chatPorDefecto, carrito: carritoPorDefecto, flyers: flyersPorDefecto, promoTarjeta: promoTarjetaPorDefecto, recomendar: () => miEnlace() }
export function configurarClientesInicioDoctor(c: Partial<typeof porDefecto>) { porDefecto = { ...porDefecto, ...c } }

/** Cuántas columnas caben en una rejilla (ancho mínimo + separación): para enseñar renglones COMPLETOS, sin huecos al final. */
function useColumnas(minimo: number, hueco: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const medir = () => setN(Math.max(1, Math.floor((el.clientWidth + hueco) / (minimo + hueco))))
    medir()
    const ro = new ResizeObserver(medir); ro.observe(el)
    return () => ro.disconnect()
  }, [minimo, hueco])
  return [ref, n]
}

/** Fila de "Continúa donde te quedaste": ícono, título, detalle, estado opcional y chevron; toda la fila navega. */
function Fila({ icono, titulo, detalle, estado, pill, onClick, testid }: { icono: React.ReactNode; titulo: string; detalle?: string | null; estado?: string; pill?: string; onClick: () => void; testid?: string }) {
  return (
    <button type="button" className="taskrow rh-fila" onClick={onClick} data-testid={testid}>
      <span className="taskrow-ic rh-fila-ic" aria-hidden>{icono}</span>
      <span className="taskrow-tx">
        <span className="taskrow-t">{titulo}</span>
        {detalle && <span className="taskrow-d">{detalle}</span>}
      </span>
      {estado && <span className={`pill ${pill ?? 'p-neu'}`}>{estado}</span>}
      <span className="taskrow-ch" aria-hidden><ChevronRight /></span>
    </button>
  )
}

export function HomeDoctor({ cliente = porDefecto.chat, clienteCarrito = porDefecto.carrito, flyers = porDefecto.flyers, promoTarjeta = porDefecto.promoTarjeta, recomendar = porDefecto.recomendar }: { cliente?: ClienteChat; clienteCarrito?: ClienteCarrito; flyers?: typeof flyersPorDefecto; promoTarjeta?: typeof promoTarjetaPorDefecto; recomendar?: () => Promise<MiEnlace | null> }) {
  const { user, setScreen, verified } = useRole()
  const { priceFor } = usePricing()
  const stockMap = useStock()
  const { data: orders } = useOrders()
  const { data: products } = useProducts()
  const porId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const [conv, setConv] = useState<Conversacion | null>(null)
  const [cart, setCart] = useState<Carrito | null>(null)
  // PROMO-9 · flyers vigentes para este doctor (el servidor filtra por lista y vigencia) y el visor a pantalla completa.
  const [lista, setLista] = useState<Flyer[]>([])
  const [abierto, setAbierto] = useState<Flyer | null>(null)
  useEffect(() => { let vivo = true; void flyers().then((f) => { if (vivo) setLista(f) }); return () => { vivo = false } }, [flyers])
  useEffect(() => {
    if (!abierto) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(null) }
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc)
  }, [abierto])
  // PROMO-9 · promociones vigentes (las mismas que aplica el servidor) como tarjetas con fotos y precios.
  const promos = useSyncExternalStore(subscribePromos, getPromosSnapshot)
  const promoIds = useMemo(() => [...new Set(promos.map((p) => p.promocion_id))], [promos])
  const [tarjetas, setTarjetas] = useState<DatosPromoDifusion[]>([])
  useEffect(() => {
    let vivo = true
    if (promoIds.length === 0) { setTarjetas([]); return }
    void Promise.all(promoIds.map((id) => promoTarjeta(id).catch(() => null))).then((ts) => { if (vivo) setTarjetas(ts.filter((t): t is DatosPromoDifusion => !!t)) })
    return () => { vivo = false }
  }, [promoIds, promoTarjeta])

  useEffect(() => {
    let vivo = true
    void (async () => {
      const a = await cliente.abrir()   // idempotente: la misma conversación que abre el lanzador
      if (!vivo || !a.ok) return
      const l = await cliente.leer(a.data.conversation_id, SIN_HISTORIAL)
      if (!vivo || !l.ok) return
      setConv(l.data)
      if (l.data.cart_id) { const k = await clienteCarrito.ver(l.data.cart_id); if (vivo && k.ok) setCart(k.data) }
    })()
    return () => { vivo = false }
  }, [cliente, clienteCarrito])

  const enCurso = useMemo(() => orders.filter((o) => !isPast(o.status)), [orders])
  // TIENDA (16 dic 2026) · lo suyo a la vista en la portada: cuánto debe hoy y cuándo llega lo que viene en camino.
  const { byOrder } = useOrderMoney()
  const categorias = useCategoriasTienda()
  const porPagar = useMemo(() => enCurso.filter((o) => o.status !== 'draft' && (byOrder[o.id]?.saldo ?? 0) > 0.009), [enCurso, byOrder])
  const debe = porPagar.reduce((t, o) => t + (byOrder[o.id]?.saldo ?? 0), 0)
  const promesa = (o: (typeof orders)[number]): string | null => {
    const e = (o.shipping_meta && typeof o.shipping_meta === 'object' ? (o.shipping_meta as { entrega?: EntregaPedido | null }).entrega : null) ?? null
    return e ? promesaDe(e) : null
  }
  const irPedidos = (pestana: string) => { pedirPestana('g_pedidosdr', pestana); setScreen('pedidosdr') }
  const irCategoria = (cat: string) => { pedirCatalogo({ busca: '', cat, linea: 'all', promos: false }); setScreen('catalogo') }
  const ultimo = useMemo(() => orders.filter((o) => o.status === 'delivered' || o.status === 'fulfilled').sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0], [orders])
  const modo = conv?.modo
  const conAsesor = modo === 'human_requested' || modo === 'human_assigned' || modo === 'human_active'
  const nombre = primerNombre(user?.name)

  // Filas de contexto, en orden de relevancia. Cada una aparece solo si hay un dato real que la respalde.
  const filas: React.ReactNode[] = []
  if (cart && cart.n_items > 0) filas.push(
    <Fila key="carrito" testid="doctor-carrito" icono={<ShoppingBag />} titulo={`Tu carrito${cart.total.estado === 'completo' && cart.total.monto != null ? ` · ${formatoMXN(cart.total.monto)}` : ''}`}
      detalle={`${cart.n_items} producto${cart.n_items === 1 ? '' : 's'}${cart.items[0]?.nombre ? ` · ${cart.items[0].nombre}` : ''} · Continuar compra`} onClick={() => setScreen('catalogo')} />)
  enCurso.slice(0, 1).forEach((o) => filas.push(
    <Fila key="pedido" testid="doctor-pedido" icono={<Package />} titulo={`Pedido ${o.external_ref ?? ''}`.trim()} estado={statusView(o.status, { recoge: esRecoge(o), liberado: seSurteSinPago(o) }).label} pill={statusView(o.status, { recoge: esRecoge(o), liberado: seSurteSinPago(o) }).pill}
      detalle={enCurso.length > 1 ? `Ver seguimiento · ${enCurso.length - 1} más en curso` : 'Ver seguimiento'} onClick={() => setScreen('pedidosdr')} />))
  // El verificado ya tiene el botón «Volver a pedir lo de siempre» arriba: el renglón queda solo para quien no lo ve.
  if (ultimo && enCurso.length === 0 && !verified) filas.push(
    <Fila key="reorden" testid="doctor-ultimo" icono={<RotateCcw />} titulo="Volver a pedir tu último pedido"
      // CAJAS-MEDIOS · la cantidad se lee en cajas con medios
      detalle={ultimo.items.slice(0, 2).map((it) => { const p = porId.get(it.product_id ?? ''); return `${cantidadVista(p, it.qty)} × ${p?.name ?? 'producto'}` }).join(' · ') || null}
      onClick={() => { seedReorder(ultimo.items.map((it) => ({ product_id: it.product_id ?? '', qty: it.qty }))); setScreen('catalogo') }} />)
  if (orders.length === 0 && !(cart && cart.n_items > 0)) filas.push(
    <Fila key="primero" testid="doctor-primer-pedido" icono={<Sparkles />} titulo="Haz tu primer pedido"
      detalle={verified ? 'Elige del catálogo y te lo enviamos a tu consultorio.' : 'Conoce el catálogo; los precios se habilitan al verificar tu cuenta.'} onClick={() => setScreen('catalogo')} />)
  // Productos con existencia del catálogo real (los primeros 6): foto, nombre y su precio si ya está verificado.
  const destacados = useMemo(() => products
    .filter((p) => isPortalProduct(p) && !esRegaloSuelto(p) && !p.parent_product_id && p.image_url && stockInfoFor(stockMap, p.id).qty > 0)
    .slice(0, 24), [products, stockMap])
  // CALIDAD VISUAL · accesos por línea (siempre hay algo útil y con presencia de marca, aunque no haya promociones)
  const porLinea = useMemo(() => {
    const vis = products.filter((p) => isPortalProduct(p) && !esRegaloSuelto(p) && !p.parent_product_id)
    return { prof: vis.filter((p) => p.line === 'prof').length, cosm: vis.filter((p) => p.line !== 'prof').length }
  }, [products])
  // (futuro) lanzamientos / contenido personalizado / envío activo / seguimiento posventa.

  // UX MODERNO · Fase 1 (15 nov 2026, auditoría: "el portal parece un sistema interno, no una tienda"). El Inicio es la
  // vitrina: buscador, "Vuelve a comprar" (lo que ya pide, con + directo al carrito), su pedido en curso, promociones y
  // productos con +. El carrito es el canónico del servidor (el mismo del catálogo y del chat).
  const canon = useCarritoCanonico(hasSupabase && verified)
  const masPedidos = useMasPedidos()
  const enCarrito = (id: string) => (hasSupabase ? canon.qty[id] ?? 0 : 0)
  const agregar = (id: string, delta: number) => {
    if (!verified) { setScreen('catalogo'); return }
    if (!hasSupabase) { seedReorder([{ product_id: id, qty: 1 }]); setScreen('catalogo'); return }   // demo sin servidor: lo arma el catálogo
    canon.fijar(id, Math.max(0, enCarrito(id) + delta))
  }
  const unidades = hasSupabase ? Object.values(canon.qty).reduce((a, b) => a + b, 0) : 0
  const totalCarrito = canon.cart?.total.estado === 'completo' ? canon.cart.total.monto ?? null : null
  // Lo que más pide (por número de pedidos en que aparece), con foto y disponible en el portal.
  const deSiempre = useMemo(() => {
    const veces = new Map<string, number>()
    for (const o of orders) { if (o.status === 'cancelled') continue; for (const it of o.items) if (it.product_id) veces.set(it.product_id, (veces.get(it.product_id) ?? 0) + 1) }
    return products.filter((p) => veces.has(p.id) && isPortalProduct(p) && !esRegaloSuelto(p) && p.image_url).sort((a, b) => (veces.get(b.id) ?? 0) - (veces.get(a.id) ?? 0)).slice(0, 10)
  }, [orders, products])
  const [q, setQ] = useState('')
  const buscar = (e: React.FormEvent) => { e.preventDefault(); pedirBusqueda(q); setScreen('catalogo') }
  const producto = (p: ProductSafe) => {
    const precio = verified ? priceFor(p.id, p.price) : null
    const n = enCarrito(p.id)
    const agotado = stockInfoFor(stockMap, p.id).tracked && stockInfoFor(stockMap, p.id).qty <= 0
    return (
      <div className="tienda-prod" data-testid="tienda-producto">
        <div className="tienda-prod-media">
          {agotado && <span className="tienda-agotado">Agotado</span>}
          {!agotado && masPedidos.has(p.id) && <span className="dcat-mas"><Star size={12} aria-hidden /> Más pedido</span>}
          <button type="button" className="tienda-prod-foto" onClick={() => { pedirBusqueda(p.name); setScreen('catalogo') }} aria-label={`Ver ${p.name}`}>
            <img src={p.image_url!} alt="" loading="lazy" />
          </button>
          {verified && !agotado && (n > 0
            ? <span className="tienda-cant" data-testid="tienda-cantidad">
                <button type="button" onClick={() => agregar(p.id, -1)} aria-label={n === 1 ? `Quitar ${p.name} del carrito` : `Quitar uno de ${p.name}`}>{n === 1 ? <Trash2 size={15} /> : <Minus size={16} />}</button>
                <b>{numeroVista(p, n)}</b>{/* CAJAS-MEDIOS */}
                <button type="button" onClick={() => agregar(p.id, 1)} aria-label={`Agregar otro de ${p.name}`}><Plus size={16} /></button>
              </span>
            : <button type="button" className="tienda-mas" onClick={() => agregar(p.id, 1)} aria-label={`Agregar ${p.name}`} data-testid="tienda-agregar"><Plus size={18} /></button>)}
        </div>
        <span className="tienda-prod-precio">{precio != null ? `${money(precioVista(p, precio))}${esMediaCaja(p) ? ' por caja' : ''}` : verified ? '' : 'Precio al verificarte'}</span>
        <span className="tienda-prod-nombre">{p.name}</span>
      </div>
    )
  }

  // Dos renglones completos de «Disponibles para ti» (en celular, tres de a dos).
  const [refRejilla, columnas] = useColumnas(168, 12)
  const cuantos = columnas ? Math.min(destacados.length, columnas * (columnas <= 2 ? 3 : 2)) : 6
  const repetir = () => { if (ultimo) { seedReorder(ultimo.items.map((it) => ({ product_id: it.product_id ?? '', qty: it.qty }))); setScreen('catalogo') } }
  const arte = (deSiempre.length >= 3 ? deSiempre : destacados).slice(0, 3)
  const conCarrito = verified && unidades > 0
  const hayActividad = enCurso.length > 0 || conCarrito

  return (
    <div className="rh rh--doctor tienda t-inicio" data-testid="home-doctor">
      <div className={'t-portada' + (hayActividad ? ' t-portada--actividad' : '')}>
        {/* PORTADA · saludo (la recepción de siempre) + lo que más hace: repetir su pedido, ver el catálogo, hablar con su asesor. */}
        <section className="t-hero">
          <div className="t-hero-tx">
            <Bienvenida nombre={user?.name ?? ''} avatarUrl={user?.avatarUrl} titulo={saludo(user?.name)} detalle={nombre ? '¿Qué necesitas hoy?' : 'Bienvenido a Renovacell. ¿Qué necesitas hoy?'}>
              {conAsesor && conv && (
                <span className="rh-chip rh-chip--estado" role="status" data-testid="doctor-atencion">
                  <span className={`rh-chip-dot${modo === 'human_active' ? ' rh-chip-dot--on' : ''}`} aria-hidden />
                  <span>{primerNombre(conv.asesor_nombre)
                    ? <>Te atiende <b>{primerNombre(conv.asesor_nombre)}</b>{modo === 'human_active' ? ' · en conversación' : ''}</>
                    : <><b>Tu atención</b> · {subtituloDe(conv, false)}</>}</span>
                </span>
              )}
              <span data-testid="home-doctor-avisos" className="rh-chip-slot"><BotonAvisos className="rh-chip rh-chip--btn" /></span>
            </Bienvenida>
            {/* LO DE SIEMPRE Y MI ASESOR, A LA VISTA (27 nov 2026, «sistema sencillo por rol»). */}
            <div className="tienda-acciones" data-testid="doctor-acciones">
              {verified && ultimo && <button type="button" className="btn" onClick={repetir} data-testid="doctor-repetir"><RotateCcw size={17} aria-hidden /> Volver a pedir lo de siempre</button>}
              <button type="button" className="btn ghost" onClick={() => setScreen('catalogo')} data-testid="doctor-ver-catalogo">Ver catálogo</button>
              <button type="button" className="btn ghost" onClick={() => pedirAbrirChat()} data-testid="doctor-hablar"><MessageCircle size={17} aria-hidden /> {conAsesor && conv && primerNombre(conv.asesor_nombre) ? `Hablar con ${primerNombre(conv.asesor_nombre)}` : 'Hablar con Renovacell'}</button>
            </div>
          </div>
          {arte.length === 3 && (
            <div className="t-hero-arte" aria-hidden>
              {arte.map((p) => <span key={p.id}><img src={p.image_url!} alt="" loading="lazy" /></span>)}
            </div>
          )}
        </section>

        {/* TU ACTIVIDAD · lo que tiene pendiente hoy: su pedido en camino, lo que debe y su carrito sin terminar. */}
        {hayActividad && (
          <section className="t-actividad" aria-label="Tu actividad">
            <h3>Tu actividad</h3>
            {enCurso.slice(0, 2).map((o, i) => {
              const sv = statusView(o.status, { recoge: esRecoge(o), liberado: seSurteSinPago(o) })
              return (
                <button key={o.id} type="button" className="t-act-fila tienda-pedido" onClick={() => irPedidos('pedidosdr')} data-testid={i === 0 ? 'doctor-pedido' : 'doctor-pedido-otro'}>
                  <span className="t-act-ic" aria-hidden>{o.status === 'shipped' ? <Truck size={19} /> : <Package size={19} />}</span>
                  <span className="t-act-tx"><b>{i === 0 ? 'Tu pedido' : 'Pedido'} {o.external_ref ?? ''}</b><small>{promesa(o) ?? `${o.items.length} producto${o.items.length === 1 ? '' : 's'}`}{i === 0 && enCurso.length > 2 ? ` · ${enCurso.length - 1} más en curso` : ''}</small></span>
                  <span className={`pill ${sv.pill}`}>{sv.label}</span>
                  <ChevronRight size={18} aria-hidden className="t-act-ch" />
                </button>
              )
            })}
            {debe > 0.009 && (
              <button type="button" className="t-act-fila t-act-fila--debe" onClick={() => irPedidos('pedidosdr')} data-testid="doctor-por-pagar">
                <span className="t-act-ic" aria-hidden><Wallet size={19} /></span>
                <span className="t-act-tx"><b>{money(debe)} por pagar</b><small>{porPagar.length === 1 ? `Pedido ${porPagar[0].external_ref ?? ''}` : `${porPagar.length} pedidos`} · paga con transferencia o tarjeta</small></span>
                <span className="t-act-cta">Pagar</span>
              </button>
            )}
            {conCarrito && (
              <button type="button" className="t-act-fila" onClick={() => { pedirCatalogo({ carrito: true }); setScreen('catalogo') }} data-testid="doctor-carrito-actividad">
                <span className="t-act-ic" aria-hidden><ShoppingBag size={19} /></span>
                <span className="t-act-tx"><b>Tu carrito{totalCarrito != null ? ` · ${money(totalCarrito)}` : ''}</b><small>{unidades} pieza{unidades === 1 ? '' : 's'} · termina tu pedido</small></span>
                <span className="t-act-cta">Continuar</span>
              </button>
            )}
          </section>
        )}
      </div>

      <form className="tienda-buscar" role="search" onSubmit={buscar}>
        <Search size={18} aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar productos" aria-label="Buscar en el catálogo" enterKeyHint="search" data-testid="tienda-buscar" />
      </form>

      {/* POR QUÉ COMPRAR AQUÍ · solo lo que ya hace el portal (nada prometido de más). */}
      <ul className="t-benef" aria-label="Lo que tienes en tu portal">
        <li><BadgePercent size={20} aria-hidden /><span><b>Precio por volumen</b><small>Medio mayoreo y mayoreo</small></span></li>
        <li><Truck size={20} aria-hidden /><span><b>Sigue tu envío</b><small>Con la guía de tu paquete</small></span></li>
        <li><FileText size={20} aria-hidden /><span><b>Tu factura en cada pedido</b><small>PDF y XML para descargar</small></span></li>
        <li><MessageCircle size={20} aria-hidden /><span><b>Tu asesor por chat</b><small>Dudas y cotizaciones</small></span></li>
      </ul>

      {categorias.length > 1 && (
        <Seccion titulo="Compra por categoría" nivel="info" id="categorias" accion={{ label: 'Ver todo el catálogo', onClick: () => setScreen('catalogo') }}>
          <div className="t-cats" data-testid="doctor-categorias">
            {(categorias.filter((c) => c.n >= 2).length > 1 ? categorias.filter((c) => c.n >= 2) : categorias).slice(0, 10).map((c) => (
              <button key={c.nombre} type="button" className="t-cat" onClick={() => irCategoria(c.nombre)}>
                <span className="t-cat-foto">{c.foto ? <img src={c.foto} alt="" loading="lazy" /> : <Package size={22} aria-hidden />}</span>
                <span className="t-cat-tx"><b>{c.nombre}</b><small>{c.n} producto{c.n === 1 ? '' : 's'}</small></span>
              </button>
            ))}
          </div>
        </Seccion>
      )}

      {verified && deSiempre.length > 0 && (
        <Seccion titulo="Vuelve a comprar" nivel="continuar" id="de-siempre">
          <div className="tienda-tira" data-testid="doctor-de-siempre">{deSiempre.map((p) => <React.Fragment key={p.id}>{producto(p)}</React.Fragment>)}</div>
        </Seccion>
      )}

      {lista.length > 0 && (
        <Seccion titulo="Novedades" nivel="info" id="flyers">
          <div className="rh-flyers" data-testid="doctor-flyers">
            {lista.map((f) => (
              <button key={f.id} type="button" className="rh-flyer" onClick={() => setAbierto(f)} aria-label={`Ver flyer: ${f.titulo}`} data-testid={`doctor-flyer-${f.id}`}>
                <img src={f.imagen_url} alt={f.titulo} loading="lazy" />
              </button>
            ))}
          </div>
        </Seccion>
      )}
      {abierto && (
        <div className="rh-visor" role="dialog" aria-modal="true" aria-label={abierto.titulo} onClick={() => setAbierto(null)} data-testid="doctor-flyer-visor">
          <button type="button" className="rh-visor-x" aria-label="Cerrar" onClick={() => setAbierto(null)} data-testid="doctor-flyer-x">×</button>
          <div className="rh-visor-cuerpo" onClick={(e) => e.stopPropagation()}>
            <img src={abierto.imagen_url} alt={abierto.titulo} />
            <div className="rh-visor-acciones">
              <button type="button" className="btn" onClick={() => { setAbierto(null); setScreen('catalogo') }} data-testid="doctor-flyer-catalogo">Ver en el catálogo y pedir</button>
              <button type="button" className="btn ghost" onClick={() => setAbierto(null)} data-testid="doctor-flyer-cerrar">Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {tarjetas.length > 0 && (
        <Seccion titulo="Promociones" nivel="info" id="promos">
          <div className="rh-promos" data-testid="doctor-promos">
            {tarjetas.map((t, i) => <TarjetaPromo key={promoIds[i] ?? i} datos={{ ...t, flyer_url: null }} onCatalogo={() => setScreen('catalogo')} compacta densa />)}
          </div>
        </Seccion>
      )}

      {/* Sin pedidos ni carrito: el primer paso, en una fila (antes una lista de "Continúa"). */}
      {filas.length > 0 && !(verified && deSiempre.length > 0) && enCurso.length === 0 && !conCarrito && (
        <div className="tasklist" data-testid="doctor-continuar">{filas}</div>
      )}

      {destacados.length > 0 && (
        <Seccion titulo="Disponibles para ti" nivel="info" id="destacados" accion={{ label: 'Ver catálogo', onClick: () => setScreen('catalogo') }}>
          <div className="tienda-rejilla" data-testid="doctor-destacados" ref={refRejilla}>{destacados.slice(0, cuantos).map((p) => <React.Fragment key={p.id}>{producto(p)}</React.Fragment>)}</div>
        </Seccion>
      )}

      {/* REFERIDOS · recomendar con su enlace del chat (con su asesor), en vez de pasar un WhatsApp. */}
      <Recomendar cargar={recomendar} />

      {verified && <BarraCarrito unidades={unidades} totalEstimado={totalCarrito} bloqueada={false} onRevisar={() => { pedirRevisarPedido(); setScreen('catalogo') }} />}
    </div>
  )
}
