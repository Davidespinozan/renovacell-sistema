// Catálogo del Portal del Doctor + flujo "armar pedido".
// Catálogo (products_safe) -> agregar al pedido -> revisar -> crear (contra pedido).
// CC-7 · Con backend, el carrito de esta pantalla ES el carrito canónico del servidor (el mismo del
// Chat): cada +/− es un comando idempotente, el primer artículo dispara el handoff comercial en el
// servidor y la compra se confirma con revisión + confirmación canónicas (CC-6). Sin backend (demo)
// se conserva el carrito local.
// Sin costo/margen (forma products_safe). Todos los productos tienen precio.
import { useLineas, nombreLinea } from '../../data/ops/lineas'   // 18 dic 2026: líneas editables
import { useRole } from '../../auth/RoleContext'
import { confirmar } from '../../app/dialogos'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { useProducts, isActiveProduct, isPortalProduct } from '../../data/hooks/useProducts'
import { catalogEntries, esRegaloSuelto, isSellableVariant, type CatalogEntry } from '../../data/ops/productVariants'
import { useOrders } from '../../data/hooks/useOrders'
import { usePricing } from '../../data/hooks/usePricing'
import { useReglasPrecio } from '../../data/hooks/useReglasPrecio'   // PROMO-1 · volumen + promociones vigentes
import { cantidadesVolumen, effectiveUnitPrice, etiquetaNivel, volumePromoLabel, volumeSavings, type VolumeRule } from '../../data/ops/volumePricing'
import { useInfoMayoreo } from '../../data/hooks/useInfoMayoreo'
import { AvisoAhorroVolumen } from '../../app/AvisoAhorroVolumen'
import { useStock } from '../../data/hooks/useStock'
import { stockInfoFor, type StockInfo } from '../../data/ops/stock'
import { takeReorderSeed } from '../../data/store/reorderStore'
import { oirCatalogo, tomarBusqueda, tomarCatalogo, tomarRevisarPedido, type IntentoCatalogo } from '../../data/store/catalogoIntento'
import { publicarPiezas, publicarTotalCarrito } from '../../data/store/carritoConteo'
import { useMasPedidos } from '../../data/ops/masPedidos'
import { SlidersHorizontal, Star, Trash2, X } from 'lucide-react'
import { hasSupabase } from '../../lib/supabase'
import type { ProductSafe } from '../../data/types'
import { cantidadVista, esMediaCaja, numeroVista, precioVista, aVista } from '../../lib/cajas'
import type { PedidoCreado } from '../../data/store/ordersStore'
import { reloadOrders } from '../../data/store/ordersStore'
import { useCarritoCanonico } from '../../data/hooks/useCarritoCanonico'
import { CheckoutCanonico, domicilioLegadoDelDoctor, type MotorLocal } from '../checkout/CheckoutCanonico'
import { BarraCarrito } from './BarraCarrito'
import { FichaProducto } from './FichaProducto'   // IA-VENDEDORA · ficha + precio por cantidad + preguntar
import { registrarActividad } from '../../data/ops/actividadCatalogo'
import { AvisoEnvioGratisVista, useAvisoEnvioGratis } from '../../app/AvisoEnvioGratis'   // ENT-P · mismo aviso en todas las ventas
import type { AvisoEnvioGratis as AvisoEnvio } from '../../data/ops/entrega'
import type { ConfigServidor, ResultadoPedido } from '../checkout/checkoutMotor'


type LineFilter = string   // 'all' o la clave de una línea (18 dic 2026: líneas editables)
type Cart = Record<string, number>

interface CartLine {
  product: ProductSafe
  qty: number
}

// Montaje en el portal: la verificación sale de la sesión.
export function CatalogoPantalla() { const { verified } = useRole(); return <Catalogo verified={verified} /> }

// CUENTA ≠ VERIFICACIÓN: pendiente = conoce el catálogo, sin precios ni carrito (el servidor tampoco los da).
export function Catalogo({ verified = true }: { verified?: boolean }) {
  const { data: products, loading } = useProducts()
  const { createOrder, payOrder } = useOrders()
  const { priceFor } = usePricing()
  const volRules = useReglasPrecio()   // PROMO-3 · el servidor ya devuelve solo las promos de SU lista
  // Precio de LISTA del doctor (su tarifa/base). El descuento por VOLUMEN se previsualiza
  // aparte con `effOf(qty)`; el servidor (precio_de) es la autoridad del cobro final.
  const priceOf = (p: ProductSafe): number | null => (verified ? priceFor(p.id, p.price) : null)
  // Precio unitario EFECTIVO previsto para una cantidad = LEAST(lista, volumen aplicable).
  const effOf = (p: ProductSafe, qty: number): number | null => effectiveUnitPrice(priceOf(p), volRules, p.id, qty, vq[p.id])

  // TIENDA (16 dic 2026) · lo que pidió la cabecera de la tienda antes de abrir el catálogo (buscar, una categoría, el carrito).
  const inicial = useRef<IntentoCatalogo | null>(tomarCatalogo()).current
  const [filter, setFilter] = useState<LineFilter>(inicial?.linea ?? 'all')
  const lineas = useLineas()
  const [busca, setBusca] = useState(() => inicial?.busca ?? tomarBusqueda() ?? '')   // UX MODERNO · búsqueda que viene del Inicio
  const canon = useCarritoCanonico(hasSupabase)            // CC-7 · carrito canónico (servidor)
  const [cartLocal, setCartLocal] = useState<Cart>({})      // solo modo demo (sin backend)
  const cart: Cart = hasSupabase ? canon.qty : cartLocal
  const infoMayoreo = useInfoMayoreo()   // MAYOREO-50 · 50 cajas del pedido
  // MAYOREO-REGLAS · piezas que cuentan para el volumen con TODO el pedido (juntar 10 / uno en mayoreo → todo a mayoreo).
  const vq = useMemo(() => cantidadesVolumen(Object.entries(cart).map(([product_id, qty]) => ({ product_id, qty })), volRules, infoMayoreo), [cart, volRules, infoMayoreo])
  const setQty = (id: string, n: number) => {
    if (hasSupabase) { void canon.fijar(id, n); return }
    setCartLocal((c) => { if (n <= 0) { const { [id]: _d, ...rest } = c; return rest } return { ...c, [id]: n } })
  }
  const [checkout, setCheckout] = useState(false)
  const [verCarrito, setVerCarrito] = useState(!!inicial?.carrito)   // carrito deslizable: hoja en celular, cajón a la derecha en computadora
  const revisarAlCargar = useRef(tomarRevisarPedido())   // UX MODERNO · "Ver pedido" desde el Inicio: se abre en cuanto carga el carrito
  const [reorderNote, setReorderNote] = useState<string | null>(null)

  const stockMap = useStock()

  // "Volver a pedir": si venimos de Historial/Mis pedidos con una siembra, rearmar
  // el carrito una sola vez —cuando ya cargó el catálogo—, capando cada renglón al
  // stock disponible y descartando productos dados de baja o sin precio publicado.
  const seedRef = useRef(takeReorderSeed())
  useEffect(() => {
    const seed = seedRef.current
    if (!seed || products.length === 0 || (hasSupabase && !canon.listo)) return
    seedRef.current = null
    const next: Cart = {}
    let dropped = 0
    let capped = 0
    seed.forEach(({ product_id, qty }) => {
      const prod = products.find((p) => p.id === product_id)
      if (!prod || !isActiveProduct(prod) || prod.price == null) { dropped += 1; return }
      if (esRegaloSuelto(prod)) return // el regalo lo agrega el equipo; no cuenta como producto que ya no está
      const info = stockInfoFor(stockMap, product_id)
      const max = info.tracked ? info.qty : 0
      const q = Math.min(qty, max)
      if (q <= 0) { dropped += 1; return }
      if (q < qty) capped += 1
      next[product_id] = q
    })
    // VOLVER A PEDIR SIN BORRAR (27 nov 2026): si ya había algo en el carrito, antes se reemplazaba en silencio. Ahora
    // se pregunta y, si acepta, lo del pedido anterior se SUMA (con tope de existencia); si no, el carrito queda igual.
    const yaHabia = Object.values(cart).some((n) => n > 0)
    if (Object.keys(next).length > 0 && yaHabia) {
      void (async () => {
        const ok = await confirmar('Ya tienes productos en tu carrito. ¿Agrego también los de tu pedido anterior?', { aceptar: 'Agregar' })
        if (!ok) return
        const suma: Cart = { ...cart }
        for (const [pid, q] of Object.entries(next)) { const info = stockInfoFor(stockMap, pid); suma[pid] = Math.min((cart[pid] ?? 0) + q, info.tracked ? info.qty : 0) }
        if (hasSupabase) { for (const pid of Object.keys(next)) await canon.fijar(pid, suma[pid]) } else setCartLocal(suma)
        setReorderNote('Agregamos tu pedido anterior a lo que ya tenías. Revísalo y confírmalo.')
      })()
      return
    }
    if (Object.keys(next).length > 0) {
      // Carrito vacío: rearmar (canónico: vaciar y fijar cada renglón, serializado).
      if (hasSupabase) void (async () => { await canon.vaciar(); for (const [pid, q] of Object.entries(next)) await canon.fijar(pid, q) })()
      else setCartLocal(next)
    }
    if (dropped > 0 || capped > 0) {
      const parts: string[] = []
      if (dropped > 0) parts.push(dropped === 1 ? '1 producto ya no está disponible' : `${dropped} productos ya no están disponibles`)
      if (capped > 0) parts.push(`${capped} se ajustaron al stock actual`)
      setReorderNote(`Rearmamos tu pedido anterior · ${parts.join(' y ')}.`)
    } else if (Object.keys(next).length > 0) {
      setReorderNote('Rearmamos tu pedido anterior. Revísalo y confírmalo.')
    }
  }, [products, stockMap, canon.listo]) // eslint-disable-line react-hooks/exhaustive-deps

  // Agrupa producto→variantes: una tarjeta por familia (padre con hijas) + productos standalone.
  // Las variantes NUNCA se listan sueltas; se eligen dentro del modal de la familia.
  const entries = useMemo(
    () => catalogEntries(
      products,
      (p) => isPortalProduct(p) && !esRegaloSuelto(p) && (filter === 'all' ? true : p.line === filter), // los regalos en $0 no se ofrecen
      (v) => isPortalProduct(v), // variantes visibles (incl. sin precio → "No disponible")
    ),
    [products, filter],
  )
  const [openFamily, setOpenFamily] = useState<ProductSafe | null>(null)
  const [fichaDe, setFichaDe] = useState<ProductSafe | null>(null)   // IA-VENDEDORA · ficha abierta
  // IA-VENDEDORA · "Promociones": productos (o familias con alguna presentación) en una promoción vigente.
  const [soloPromos, setSoloPromos] = useState(!!inicial?.promos)
  // UX · categorías como chips (referencia: menú de STRYV Restaurant) y "Más pedido" en la tarjeta.
  const [cat, setCat] = useState<string | null>(inicial?.cat ?? null)
  const categorias = useMemo(() => [...new Set(entries.map((e) => e.product.category).filter((c): c is string => !!c && !!c.trim()))].sort((a, b) => a.localeCompare(b, 'es')), [entries])
  useEffect(() => { if (cat && categorias.length > 0 && !categorias.includes(cat)) setCat(null) }, [categorias, cat])
  // TIENDA · con el catálogo ya abierto, la cabecera (buscador, categorías, carrito) lo mueve en vivo.
  const fichaPedida = useRef<string | null>(inicial?.ficha ?? null)
  useEffect(() => oirCatalogo((i) => {
    if (i.linea !== undefined) setFilter(i.linea)
    if (i.busca !== undefined) setBusca(i.busca)
    if (i.cat !== undefined) setCat(i.cat)
    if (i.promos !== undefined) setSoloPromos(i.promos)
    if (i.carrito) setVerCarrito(true)
    if (i.ficha) { const f = products.find((x) => x.id === i.ficha); if (f) setFichaDe(f) }
  }), [products])
  useEffect(() => {
    if (!fichaPedida.current || products.length === 0) return
    const f = products.find((x) => x.id === fichaPedida.current); fichaPedida.current = null
    if (f) setFichaDe(f)
  }, [products])
  const cuantosPorCategoria = useMemo(() => { const m: Record<string, number> = {}; for (const e of entries) { const c = e.product.category; if (c) m[c] = (m[c] ?? 0) + 1 } return m }, [entries])
  const masPedidos = useMasPedidos()
  const enPromo = useMemo(() => new Set(volRules.filter((r) => r.promo && r.active).map((r) => r.product_id)), [volRules])
  const tienePromo = (e: CatalogEntry) => enPromo.has(e.product.id) || (e.kind === 'family' && e.variants.some((v) => enPromo.has(v.id)))
  // Búsqueda por nombre o categoría (sin acentos), también DENTRO de las presentaciones de una familia ("golden v" encuentra
  // Ultrafiltrados); cada palabra debe aparecer, en cualquier orden. Disponibles primero; lo agotado va aparte y compacto.
  const plano = (t: string | null | undefined) => (t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const visibles = useMemo(() => {
    const palabras = plano(busca.trim()).split(/\s+/).filter(Boolean)
    const base0 = soloPromos ? entries.filter(tienePromo) : entries
    const base = cat ? base0.filter((e) => e.product.category === cat) : base0
    if (!palabras.length) return base
    return base.filter((e) => {
      const t = plano([e.product.name, e.product.category, ...(e.kind === 'family' ? e.variants.map((v) => v.name) : [])].join(' '))
      return palabras.every((w) => t.includes(w))
    })
  }, [entries, busca, soloPromos, enPromo, cat]) // eslint-disable-line react-hooks/exhaustive-deps
  // IA-VENDEDORA · la búsqueda es señal: al dejar de escribir (1.5 s), se registra; sin resultados avisa a la IA.
  const sinResultados = busca.trim().length >= 3 && visibles.length === 0
  useEffect(() => {
    const t = busca.trim()
    if (!verified || t.length < 3) return
    const id = window.setTimeout(() => registrarActividad(sinResultados ? 'sin_resultados' : 'busqueda', { termino: t }), 1500)
    return () => window.clearTimeout(id)
  }, [busca, sinResultados, verified])
  const hayExistencia = (e: CatalogEntry): boolean => {
    if (e.kind === 'family') return e.variants.some((v) => isSellableVariant(v) && stockInfoFor(stockMap, v.id).qty > 0)
    const st = stockInfoFor(stockMap, e.product.id)
    return st.tracked && st.qty > 0
  }
  // ORDENAR (16 dic 2026, fase 4): más pedidos primero (como antes), precio o nombre.
  const [orden, setOrden] = useState<'relevancia' | 'precio_asc' | 'precio_desc' | 'nombre'>('relevancia')
  const precioDe = (e: CatalogEntry) => priceOf(e.product) ?? Number.POSITIVE_INFINITY
  const ordenar = (xs: CatalogEntry[]) => orden === 'relevancia' ? xs : [...xs].sort((a, b) =>
    orden === 'nombre' ? a.product.name.localeCompare(b.product.name, 'es')
    : orden === 'precio_asc' ? precioDe(a) - precioDe(b) : (priceOf(b.product) ?? -1) - (priceOf(a.product) ?? -1))
  const disponibles = ordenar(visibles.filter(hayExistencia))
  const agotados = visibles.filter((e) => !hayExistencia(e))
  const tarjeta = (e: CatalogEntry) => e.kind === 'family' ? (
    <FamilyCard key={e.product.id} entry={e} cart={cart} priceOf={priceOf} onOpen={() => setOpenFamily(e.product)} />
  ) : (
    <ProductCard key={e.product.id} masPedido={masPedidos.has(e.product.id)} onVer={() => setFichaDe(e.product)} pendiente={!verified} p={e.product} price={priceOf(e.product)} qty={cart[e.product.id] ?? 0} stock={stockInfoFor(stockMap, e.product.id)} promo={volumePromoLabel(priceOf(e.product), volRules, e.product.id)} nivel={etiquetaNivel(priceOf(e.product), volRules, e.product.id, cart[e.product.id] ?? 0, vq[e.product.id])} effPrice={effOf(e.product, cart[e.product.id] ?? 0)} onAdd={() => add(e.product.id)} onDec={() => dec(e.product.id)} />
  )

  const lines: CartLine[] = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => ({ product: products.find((p) => p.id === id), qty }))
        .filter((l): l is CartLine => Boolean(l.product)),
    [cart, products],
  )
  useEffect(() => { if (revisarAlCargar.current && verified && lines.length > 0) { revisarAlCargar.current = false; setCheckout(true) } }, [lines.length, verified])

  // Total con descuento por volumen previsualizado (el servidor recalcula al crear el pedido).
  const total = lines.reduce((sum, l) => sum + (effOf(l.product, l.qty) ?? 0) * l.qty, 0)
  const savings = lines.reduce((sum, l) => sum + volumeSavings(priceOf(l.product), volRules, l.product.id, l.qty, vq[l.product.id]), 0)
  // TIENDA · el botón del carrito de la cabecera: piezas y el MISMO total estimado del panel (con volumen).
  const cartServidor = canon.cart
  useEffect(() => {
    if (!verified) return
    if (!hasSupabase) publicarPiezas(lines.reduce((n, l) => n + l.qty, 0))
    publicarTotalCarrito(lines.length ? total : null)
  }, [lines, total, verified, cartServidor])
  useEffect(() => { if (!verCarrito) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setVerCarrito(false) }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc) }, [verCarrito])
  // ENT-P · cuánto falta para el envío gratis (regla y zona del servidor, con la dirección predeterminada del doctor).
  const envio = useAvisoEnvioGratis(lines.length ? total : null, { activo: verified && hasSupabase })

  // No se puede pedir más de lo disponible en inventario. Ni un producto sin
  // precio publicado (price null = "a consultar"): evita un pedido con renglón a $0.
  const add = (id: string) => {
    const prod = products.find((p) => p.id === id)
    if (!prod || priceOf(prod) == null) return
    const info = stockInfoFor(stockMap, id)
    const max = info.tracked ? info.qty : 0
    const next = (cart[id] ?? 0) + 1
    if (next > max) return
    setQty(id, next)
  }
  const dec = (id: string) => setQty(id, (cart[id] ?? 0) - 1)
  const clear = () => { if (hasSupabase) void canon.vaciar(); else setCartLocal({}) }

  // Domicilio base del doctor (si lo tiene registrado). Si no, el checkout pide la
  // dirección de entrega — el pedido siempre viaja con una dirección.
  const baseAddr = domicilioLegadoDelDoctor()

  // MC-1 · el checkout es el CANÓNICO compartido (screens/checkout): revisión del servidor (importes, precio por
  // volumen, disponibilidad, dirección) → confirmación idempotente → pedido W1 en la misma transacción que
  // convierte el carrito. Con factura, el receptor es el PERFIL FISCAL elegido (lo valida y congela el servidor).
  const servidor: ConfigServidor | null = hasSupabase ? {
    obtenerCartId: async () => { await canon.esperar(); return canon.cart?.cart_id ?? null },
    nombreDe: (id: string) => products.find((p) => p.id === id)?.name ?? 'producto',
    onPedido: () => { void canon.recargar(); reloadOrders() },
  } : null
  // Solo modo demo (sin backend): pedido local con el precio efectivo previsto (volumen incluido).
  const local: MotorLocal = {
    lineas: lines.map((l) => { const u = effOf(l.product, l.qty); return { product_id: l.product.id, nombre: l.product.name, qty: l.qty, unitario: u, subtotal: u == null ? null : u * l.qty } }),
    total,
    confirmar: (invoice, choice, receiver) => createOrder({
      lines: lines.map((l) => ({ product_id: l.product.id, qty: l.qty, unit_price: effOf(l.product, l.qty) })),
      total,
      invoice_requested: invoice,
      shipping: choice.address ?? null,
      location_id: choice.locationId ?? null,
      receiver: invoice ? receiver : null,
    }).then((r: PedidoCreado): ResultadoPedido => (r.ok ? { ok: true, order: r.order } : { ok: false, error: r.error })),
  }

  if (loading) return <div className="card">Cargando catálogo…</div>
  const lineasConProductos = lineas.filter((l) => products.some((p) => isPortalProduct(p) && !esRegaloSuelto(p) && p.line === l.clave))

  const filtrosActivos = (cat ? 1 : 0) + (soloPromos ? 1 : 0) + (filter !== 'all' ? 1 : 0) + (busca.trim() ? 1 : 0)
  const limpiar = () => { setCat(null); setSoloPromos(false); setFilter('all'); setBusca('') }
  const titulo = busca.trim() ? `Resultados de “${busca.trim()}”` : cat ?? (soloPromos ? 'Promociones' : filter !== 'all' ? nombreLinea(lineas, filter) : 'Todo el catálogo')

  return (
    <div className="t-catalogo" data-testid="catalogo">
      {/* IZQUIERDA (computadora) / ARRIBA (celular): buscar y filtrar */}
      <aside className="dcat-barra t-filtros" aria-label="Filtros del catálogo">
        <label className="dcat-buscar">
          <Icon name="search" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar producto" aria-label="Buscar producto" data-testid="catalogo-buscar" />
        </label>
        <div className="t-filtro">
          <div className="t-filtro-t">Línea</div>
          <div className="seg" role="group" aria-label="Línea">
            {([['all', 'Todos'] as const, ...lineasConProductos.map((l) => [l.clave, l.nombre] as const)]).map(([k, lbl]) => (
              <button key={k} type="button" className={filter === k ? 'active' : undefined} onClick={() => setFilter(k)}>
                {lbl}
              </button>
            ))}
          </div>
        </div>
        {enPromo.size > 0 && (
          <button type="button" className={'fchip' + (soloPromos ? ' on' : '')} aria-pressed={soloPromos} onClick={() => setSoloPromos((v) => !v)} data-testid="catalogo-promos">
            <Icon name="megaphone" /> Promociones
          </button>
        )}
        {categorias.length > 1 && (
          <div className="t-filtro">
            <div className="t-filtro-t">Categoría</div>
            <div className="dcat-cats" role="group" aria-label="Categoría" data-testid="catalogo-categorias">
              <button type="button" aria-pressed={cat === null} onClick={() => setCat(null)}>Todas<span className="t-n">{entries.length}</span></button>
              {categorias.map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)}>{c}<span className="t-n">{cuantosPorCategoria[c] ?? 0}</span></button>)}
            </div>
          </div>
        )}
      </aside>

      <div className="t-cat-main">
        {reorderNote && (
          <div className="sysnote" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="cart" />
            <span style={{ flex: 1 }}>{reorderNote}</span>
            <button className="mclose" type="button" aria-label="Cerrar" onClick={() => setReorderNote(null)}><Icon name="x" /></button>
          </div>
        )}
        <div className="t-cat-cab">
          <div className="t-cat-cab-t">
            <h2>{titulo}</h2>
            <span data-testid="catalogo-cuantos">{disponibles.length} disponible{disponibles.length === 1 ? '' : 's'}{agotados.length > 0 ? ` · ${agotados.length} agotado${agotados.length === 1 ? '' : 's'}` : ''}</span>
          </div>
          {filtrosActivos > 0 && <button type="button" className="t-limpiar" onClick={limpiar} data-testid="catalogo-limpiar"><X size={14} aria-hidden /> Quitar filtros</button>}
          {verified && (
            <label className="t-orden"><SlidersHorizontal size={15} aria-hidden /><span>Ordenar</span>
              <span className="fsel"><select value={orden} onChange={(e) => setOrden(e.target.value as typeof orden)} aria-label="Ordenar productos" data-testid="catalogo-orden">
                <option value="relevancia">Más pedidos</option>
                <option value="precio_asc">Precio: menor a mayor</option>
                <option value="precio_desc">Precio: mayor a menor</option>
                <option value="nombre">Nombre (A–Z)</option>
              </select></span>
            </label>
          )}
        </div>

        {visibles.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--ink-3)' }}>
            {busca.trim() ? `No encontramos productos que digan «${busca.trim()}».` : 'No hay productos disponibles en este momento.'}
          </div>
        ) : (<>
          {disponibles.length > 0 && <div className="pgrid dcat-grid">{disponibles.map(tarjeta)}</div>}
          {agotados.length > 0 && (
            <section className="dcat-agotados" aria-label="Agotados por ahora">
              <div className="dcat-sub">Agotados por ahora <span>{agotados.length}</span></div>
              <div className="pgrid dcat-grid dcat-grid--agotados">{agotados.map(tarjeta)}</div>
            </section>
          )}
        </>)}
      </div>

      {fichaDe && (
        <FichaProducto p={fichaDe} precio={priceOf(fichaDe)} verificado={verified} reglas={volRules} qty={cart[fichaDe.id] ?? 0}
          puedeAgregar={fichaDe.sellable !== false && stockInfoFor(stockMap, fichaDe.id).qty > 0 && !products.some((v) => v.parent_product_id === fichaDe.id)}
          onAdd={() => add(fichaDe.id)} onDec={() => dec(fichaDe.id)} onClose={() => setFichaDe(null)} />
      )}
      {openFamily && (
        <VariantModal onVerFicha={() => { const f = openFamily; setOpenFamily(null); setFichaDe(f) }}
          parent={openFamily}
          variants={products.filter((v) => v.parent_product_id === openFamily.id && isPortalProduct(v))}
          cart={cart} priceOf={priceOf} stockMap={stockMap}
          onAdd={add} onDec={dec} onClose={() => setOpenFamily(null)}
        />
      )}

      {hasSupabase && canon.error && <div role="alert" className="sysnote t-cat-error">{canon.error}</div>}
      {/* EL CARRITO · un solo panel: cajón a la derecha en computadora (lo abre el carrito de la cabecera), hoja de abajo en
          celular (lo abre «Ver carrito»). Siempre montado: mismo carrito, mismo checkout. */}
      {verified && (
        <div className={'t-carrito' + (verCarrito && !checkout ? ' t-carrito--abierto' : '')} data-testid="carrito-hoja" onClick={() => setVerCarrito(false)}>
          <div className="t-carrito-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Tu pedido">
            <button type="button" className="t-carrito-x" onClick={() => setVerCarrito(false)} aria-label="Cerrar carrito" data-testid="carrito-cerrar"><X size={18} aria-hidden /></button>
            <CartPanel lines={lines} total={total} savings={savings} envio={envio} priceOf={priceOf} onInc={add} onDec={dec} onClear={clear} onReview={() => { setVerCarrito(false); setCheckout(true) }}
              reglas={volRules} onAgregar={(id, n) => setQty(id, (cart[id] ?? 0) + n)} disponible={(id) => { const i = stockInfoFor(stockMap, id); return i.tracked ? i.qty : 0 }} />
          </div>
        </div>
      )}
      {/* MC-3 · barra contextual en móvil: mismo carrito, mismo checkout. Se oculta con checkout/modal abierto y con un
          carrito que no es el activo del servidor (convertido o inaccesible). Total = el mismo estimado del panel. */}
      {verified && <BarraCarrito
        unidades={lines.reduce((n, l) => n + Math.ceil(aVista(l.product, l.qty)), 0)}   // CAJAS-MEDIOS · media caja cuenta como 1
        totalEstimado={lines.length ? total : null}
        bloqueada={checkout || !!openFamily || (hasSupabase && (!canon.cart || canon.cart.estado !== 'active'))}
        onRevisar={() => setCheckout(true)}
        onVerCarrito={() => setVerCarrito(true)}
        envio={envio?.titulo ?? null}
      />}

      {checkout && (
        <CheckoutCanonico
          base={baseAddr}
          servidor={servidor}
          local={local}
          previas={lines.map((l) => ({ product_id: l.product.id, nombre: l.product.name, qty: l.qty }))}
          onPay={(orderId, r) => payOrder(orderId, { method: r.method, ref: r.id, actor: 'Portal del Doctor' })}
          onDone={hasSupabase ? undefined : clear}   // canónico: el servidor ya convirtió el carrito (onPedido recarga)
          onClose={() => setCheckout(false)}
        />
      )}
    </div>
  )
}

// Tarjeta de producto del portal: foto completa en un cuadro limpio, línea y categoría como texto discreto, precio
// al frente y la promoción como un chip. Lo agotado se ve compacto y sin botón (no hay nada que hacer ahí).
function ProductCard({ p, price, qty, stock, promo, nivel, effPrice, onAdd, onDec, onVer, pendiente = false, masPedido = false }: { masPedido?: boolean; onVer?: () => void; pendiente?: boolean; p: ProductSafe; price: number | null; qty: number; stock: StockInfo; promo?: string | null; nivel?: string | null; effPrice?: number | null; onAdd: () => void; onDec: () => void }) {
  const isProf = p.line === 'prof'
  const lineasCard = useLineas()
  const sellable = stock.tracked && stock.qty > 0
  const atMax = qty >= stock.qty
  const discounted = effPrice != null && price != null && effPrice < price // volumen aplicado a esta cantidad
  return (
    <div className={'pcard dcat-card' + (sellable ? '' : ' dcat-card--agotado')}>
      <div className="dcat-foto" role={onVer ? 'button' : undefined} tabIndex={onVer ? 0 : undefined} aria-label={onVer ? `Ver ficha de ${p.name}` : undefined}
        onClick={onVer} onKeyDown={onVer ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onVer() } } : undefined} style={onVer ? { cursor: 'pointer' } : undefined} data-testid="ver-ficha">
        {p.image_url ? <img src={p.image_url} alt={p.name} loading="lazy" /> : <Icon name="leaf" />}
        {!sellable && <span className="dcat-estado">Agotado</span>}
        {sellable && masPedido && <span className="dcat-mas" data-testid="mas-pedido"><Star size={12} aria-hidden /> Más pedido</span>}
        {sellable && stock.status === 'low' && <span className="dcat-estado dcat-estado--pocas">Quedan {cantidadVista(p, stock.qty)}</span>}
      </div>
      <div className="pb">
        <div className={'dcat-linea ' + (isProf ? 'prof' : 'cosm')}>{p.category?.trim() || nombreLinea(lineasCard, p.line)}</div>
        <h5>{onVer ? <button type="button" className="dcat-nombre" onClick={onVer}>{p.name}</button> : p.name}</h5>
        {!pendiente && price != null && (
          <div className="pr dcat-precio">
            {/* CAJAS-MEDIOS · media caja: el precio se ve por caja */}
            {discounted ? (<><span>{money(precioVista(p, effPrice!))}</span><s>{money(precioVista(p, price))}</s></>) : money(precioVista(p, price))}
            {esMediaCaja(p) && <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--ink-3)' }}> por caja</span>}
          </div>
        )}
        {sellable && !pendiente && (promo || discounted || nivel) && (
          <div className="dcat-promo">{nivel ?? (discounted ? 'Precio por volumen aplicado' : promo)}</div>
        )}
        {pendiente ? (
          <button className="addb" type="button" disabled style={{ cursor: 'not-allowed' }} title="Los precios se habilitan al aprobar tu verificación" data-testid="precio-al-verificar">
            Precio al verificar tu cuenta
          </button>
        ) : price == null ? (
          // Precio "a consultar": estado claro y no engañoso (add() no agrega sin precio).
          <button className="addb" type="button" disabled style={{ cursor: 'not-allowed' }} title="Este producto se cotiza aparte">
            Precio a consultar
          </button>
        ) : !sellable ? (
          <div className="dcat-nodisp">{stock.tracked ? 'Sin existencias por ahora' : 'No disponible'}</div>
        ) : qty === 0 ? (
          <button className="addb" type="button" onClick={onAdd}>
            <Icon name="plus" /> Agregar
          </button>
        ) : (
          <div className="dcat-cant">
            <button className="btn ghost sm" type="button" aria-label={qty === 1 ? 'Quitar del carrito' : 'Quitar uno'} onClick={onDec}>{qty === 1 ? <Trash2 size={15} aria-hidden /> : <Icon name="minus" />}</button>
            <span className="mono">{numeroVista(p, qty)}</span>{/* CAJAS-MEDIOS */}
            <button className="btn sm" type="button" aria-label="Agregar uno" onClick={onAdd} disabled={atMax} style={atMax ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}><Icon name="plus" /></button>
          </div>
        )}
        {qty > 0 && atMax && <div style={{ fontSize: 10.5, color: 'var(--warn)', marginTop: 5 }}>Máximo disponible</div>}
      </div>
    </div>
  )
}

// Tarjeta de FAMILIA: una sola imagen (del padre) + resumen de variantes. Abre el selector.
function FamilyCard({ entry, cart, onOpen, priceOf }: { entry: CatalogEntry; cart: Cart; onOpen: () => void; priceOf?: (p: ProductSafe) => number | null }) {
  const p = entry.product
  const disponibles = entry.variants.filter(isSellableVariant).length
  // Precio mínimo con lo que ya está en memoria (priceOf es síncrono; sin verificar devuelve null).
  // CAJAS-MEDIOS · «desde» por caja en variantes que se venden por media caja
  const precios = priceOf ? entry.variants.filter(isSellableVariant).map((v) => { const x = priceOf(v); return x == null ? null : precioVista(v, x) }).filter((x): x is number => x != null) : []
  const desde = precios.length ? Math.min(...precios) : null
  const enCarrito = entry.variants.reduce((s, v) => s + (cart[v.id] ?? 0), 0)
  const isProf = p.line === 'prof'
  const lineasCard = useLineas()
  return (
    <div className={'pcard dcat-card' + (disponibles > 0 ? '' : ' dcat-card--agotado')}>
      <div className="dcat-foto">
        {p.image_url ? <img src={p.image_url} alt={p.name} loading="lazy" /> : <Icon name="leaf" />}
      </div>
      <div className="pb">
        <div className={'dcat-linea ' + (isProf ? 'prof' : 'cosm')}>{p.category?.trim() || nombreLinea(lineasCard, p.line)}</div>
        <h5>{p.name}</h5>
        {/* Una sola línea en el lugar del precio: cuántas presentaciones y, si ya hay precios
            cargados (doctor verificado), "desde" el más barato que se puede vender. */}
        <div className="pr pp-fam-pr" data-testid="familia-resumen">
          {desde != null && <span className="pp-fam-desde"><small>Desde</small> {money(desde)}</span>}
          <span className="pp-fam-n">{entry.variants.length} {entry.variants.length === 1 ? 'presentación' : 'presentaciones'}</span>
        </div>
        <button className="addb" type="button" onClick={onOpen}>
          <Icon name="grid" /> Ver variantes{enCarrito > 0 ? ` (${enCarrito})` : ''}
        </button>
      </div>
    </div>
  )
}

// Selector de variantes de una familia. Al agregar, SIEMPRE usa el id de la VARIANTE.
function VariantModal({ parent, variants, cart, priceOf, stockMap, onAdd, onDec, onClose, onVerFicha }: {
  onVerFicha?: () => void
  parent: ProductSafe
  variants: ProductSafe[]
  cart: Cart
  priceOf: (p: ProductSafe) => number | null
  stockMap: ReturnType<typeof useStock>
  onAdd: (id: string) => void
  onDec: (id: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const shown = q.trim() ? variants.filter((v) => v.name.toLowerCase().includes(q.trim().toLowerCase())) : variants
  // Etiqueta de la variante: el nombre sin el prefijo del padre cuando aplica.
  const variantLabel = (v: ProductSafe) => {
    const n = v.name.trim()
    const pre = parent.name.trim()
    return n.toLowerCase().startsWith(pre.toLowerCase()) && n.length > pre.length ? n.slice(pre.length).trim() : n
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {parent.image_url && <img src={parent.image_url} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'contain', backgroundColor: 'var(--cp-surface)', border: '1px solid var(--line)' }} />}
            <div><h3 style={{ margin: 0 }}>{parent.name}</h3><div className="ms">{variants.length} {variants.length === 1 ? 'presentación' : 'presentaciones'} · elige una{onVerFicha && <> · <button type="button" className="dcat-nombre" onClick={onVerFicha} data-testid="variantes-ver-ficha">Ver ficha</button></>}</div></div>
          </div>
          <button className="mclose" type="button" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          {variants.length > 8 && (
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar variante…"
              style={{ width: '100%', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', marginBottom: 10 }} />
          )}
          <div style={{ display: 'grid', gap: 8, maxHeight: '52vh', overflow: 'auto' }}>
            {shown.map((v) => {
              const price = priceOf(v)
              const stock = stockInfoFor(stockMap, v.id)
              const disponible = isSellableVariant(v) && price != null
              const qty = cart[v.id] ?? 0
              const atMax = stock.tracked && qty >= stock.qty
              return (
                <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 12, opacity: disponible ? 1 : 0.6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{variantLabel(v)}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{disponible ? `${money(precioVista(v, price!))}${esMediaCaja(v) ? ' por caja' : ''}` : 'No disponible'}</div>{/* CAJAS-MEDIOS */}
                  </div>
                  {!disponible ? (
                    <span className="pill p-neu" style={{ whiteSpace: 'nowrap' }}>No disponible</span>
                  ) : qty === 0 ? (
                    <button className="btn sm" type="button" disabled={stock.tracked && stock.qty <= 0} onClick={() => onAdd(v.id)}><Icon name="plus" /> Agregar</button>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button className="btn ghost sm" type="button" aria-label="Quitar uno" onClick={() => onDec(v.id)}><Icon name="minus" /></button>
                      <span className="mono" style={{ minWidth: 18, textAlign: 'center' }}>{numeroVista(v, qty)}</span>{/* CAJAS-MEDIOS */}
                      <button className="btn sm" type="button" aria-label="Agregar uno" disabled={atMax} style={atMax ? { opacity: 0.4, cursor: 'not-allowed' } : undefined} onClick={() => onAdd(v.id)}><Icon name="plus" /></button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
            <button className="btn" type="button" onClick={onClose}>Listo</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function CartPanel({
  lines, total, savings = 0, priceOf, onInc, onDec, onClear, onReview, envio = null, reglas = [], onAgregar, disponible,
}: {
  reglas?: readonly VolumeRule[]
  onAgregar?: (id: string, piezas: number) => void
  disponible?: (id: string) => number | null
  lines: CartLine[]
  total: number
  savings?: number
  envio?: AvisoEnvio | null
  priceOf: (p: ProductSafe) => number | null
  onInc: (id: string) => void
  onDec: (id: string) => void
  onClear: () => void
  onReview: () => void
}) {
  const empty = lines.length === 0
  return (
    <div className="card ticket">
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 6 }}>
        <Icon name="cart" style={{ width: 18, height: 18, color: 'var(--green-deep)' }} />
        <h3 style={{ fontSize: 16, fontWeight: 600 }}>Tu pedido</h3>
        {!empty && (
          <button className="rc-link dcat-vaciar" type="button" onClick={onClear}>
            Vaciar
          </button>
        )}
      </div>

      {empty && <div className="empty">Agrega productos del catálogo para armar tu pedido.</div>}

      {lines.map((l) => (
        <LineRow key={l.product.id} l={l} price={priceOf(l.product)} onInc={() => onInc(l.product.id)} onDec={() => onDec(l.product.id)} />
      ))}

      {!empty && (
        <>
          {savings > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 12.5, color: 'var(--green-deep)', fontWeight: 600 }}>
              <span>Ahorro por volumen</span><span>−{money(savings)}</span>
            </div>
          )}
          {/* AVISO DE AHORRO · cuántas piezas más bajan el precio y cuánto se ahorra */}
          <AvisoAhorroVolumen lineas={lines.map((l) => ({ product_id: l.product.id, qty: l.qty, base: priceOf(l.product) }))} reglas={reglas}
            nombreDe={(id) => lines.find((l) => l.product.id === id)?.product.name ?? 'este producto'} onAgregar={onAgregar} disponible={disponible} />
          {/* MAYOREO-REGLAS · cómo se arma el precio por cantidad del pedido */}
          <details style={{ marginTop: 8, fontSize: 11.5, color: 'var(--ink-3)' }} data-testid="reglas-mayoreo">
            <summary style={{ cursor: 'pointer' }}>¿Cómo funciona el precio de mayoreo?</summary>
            Puedes juntar piezas de distintos productos para llegar al medio mayoreo de 10. Con 50 cajas en tu pedido (juntando productos distintos), o si un producto llega a su mayoreo, todo tu pedido va a precio de mayoreo. No cuentan las microagujas H24/H36/HR ni Mounjaro, Wegovy y Saxenda.
          </details>
          <div className="tket-total" style={{ marginTop: 12, borderTop: '1px solid var(--line)' }}>
            <span>Total</span>
            <b>{money(total)}</b>
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-3)', textAlign: 'right' }} data-testid="carrito-iva">Precio final · incluye IVA cuando aplica</div>
          <AvisoEnvioGratisVista aviso={envio} />
          <button className="btn" type="button" style={{ width: '100%', marginTop: 14 }} onClick={onReview}>
            <Icon name="check" /> Revisar y crear pedido
          </button>
        </>
      )}
    </div>
  )
}

function LineRow({ l, price, onInc, onDec }: { l: CartLine; price: number | null; onInc: () => void; onDec: () => void }) {
  return (
    <div className="titem t-linea">
      <span className="t-linea-foto" aria-hidden>{l.product.image_url ? <img src={l.product.image_url} alt="" loading="lazy" /> : <Icon name="leaf" />}</span>
      <div className="t-linea-tx">
        <div>{l.product.name}</div>
        {/* CAJAS-MEDIOS · precio por caja y cantidad en cajas con medios */}
        <div className="tl">{money(price == null ? price : precioVista(l.product, price))}{esMediaCaja(l.product) ? ' c/caja' : ' c/u'}{price != null && <> · <b>{money(price * l.qty)}</b></>}</div>
      </div>
      <div className="t-linea-cant">
        <button className="btn ghost sm" type="button" aria-label="Quitar uno" onClick={onDec}><Icon name="minus" /></button>
        <span className="mono">{numeroVista(l.product, l.qty)}</span>
        <button className="btn ghost sm" type="button" aria-label="Agregar uno" onClick={onInc}><Icon name="plus" /></button>
      </div>
    </div>
  )
}
