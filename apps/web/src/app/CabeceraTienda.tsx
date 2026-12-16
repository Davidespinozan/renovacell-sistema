// TIENDA (16 dic 2026, David: «no se siente de primer nivel») · cabecera de la tienda del doctor en computadora: marca,
// buscador con sugerencias, su asesor, sus pedidos, campana, su cuenta y el carrito con piezas y total; debajo, las
// categorías del catálogo. Reemplaza al menú lateral del sistema interno (el doctor es cliente, no personal).
// En celular no se muestra: ahí siguen la barra de arriba con el logo y la barra de abajo.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, LogOut, MapPin, MessageCircle, Package, Receipt, Search, ShieldCheck, ShoppingCart, UserRound } from 'lucide-react'
import { BrandLogo } from './BrandLogo'
import { NotifBell } from './TopBar'
import { confirmar } from './dialogos'
import { pedirPestana } from './Pestanas'
import { useRole } from '../auth/RoleContext'
import { useProducts, isPortalProduct } from '../data/hooks/useProducts'
import { esRegaloSuelto } from '../data/ops/productVariants'
import { useCategoriasTienda } from '../data/hooks/useCategoriasTienda'
import { usePricing } from '../data/hooks/usePricing'
import { usePiezasCarrito, useTotalCarrito } from '../data/store/carritoConteo'
import { pedirCatalogo } from '../data/store/catalogoIntento'
import { pedirAbrirChat } from '../data/store/chatUiStore'
import { initials, money } from '../lib/format'
import { primerNombre } from '../lib/nombres'
import { precioVista } from '../lib/cajas'

const plano = (t: string | null | undefined) => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function CabeceraTienda() {
  const { user, screen, setScreen, verified, logout, vistaPrevia } = useRole()
  const { data: products } = useProducts()
  const { priceFor } = usePricing()
  const piezas = usePiezasCarrito()
  const total = useTotalCarrito()
  const categorias = useCategoriasTienda()
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState(false)
  const [cuenta, setCuenta] = useState(false)
  const cajaBusca = useRef<HTMLFormElement>(null)
  const cajaCuenta = useRef<HTMLDivElement>(null)

  // Cierre fiable (también en táctil): tocar fuera o Escape.
  useEffect(() => {
    if (!abierto && !cuenta) return
    const fuera = (e: Event) => {
      if (cajaBusca.current && !cajaBusca.current.contains(e.target as Node)) setAbierto(false)
      if (cajaCuenta.current && !cajaCuenta.current.contains(e.target as Node)) setCuenta(false)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAbierto(false); setCuenta(false) } }
    document.addEventListener('pointerdown', fuera); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', fuera); document.removeEventListener('keydown', esc) }
  }, [abierto, cuenta])

  // Sugerencias mientras escribe: productos del portal por nombre o categoría (cada palabra debe aparecer).
  const sugeridos = useMemo(() => {
    const palabras = plano(q.trim()).split(/\s+/).filter(Boolean)
    if (!palabras.length || q.trim().length < 2) return []
    return products.filter((p) => isPortalProduct(p) && !esRegaloSuelto(p) && !p.parent_product_id && palabras.every((w) => plano(`${p.name} ${p.category ?? ''}`).includes(w))).slice(0, 6)
  }, [q, products])

  const irCatalogo = (i: Parameters<typeof pedirCatalogo>[0]) => { pedirCatalogo(i); setScreen('catalogo'); setAbierto(false) }
  const buscar = (e: React.FormEvent) => { e.preventDefault(); irCatalogo({ busca: q.trim(), cat: null }) }
  const irPedidos = (pestana: 'pedidosdr' | 'hist' | 'pagosdr') => { pedirPestana('g_pedidosdr', pestana); setScreen('g_pedidosdr'); setCuenta(false) }
  const salir = async () => { setCuenta(false); if (vistaPrevia) { logout(); return } if (await confirmar('¿Cerrar sesión? Se perderá lo que no hayas guardado (por ejemplo, el carrito).')) logout() }
  const nombre = primerNombre(user?.name) || 'Mi cuenta'

  return (
    <header className="tcab" data-testid="cabecera-tienda">
      <div className="tcab-1">
        <button type="button" className="tcab-marca" onClick={() => setScreen('inicio')} aria-label="Renovacell · ir al inicio">
          <span className="tcab-logo"><BrandLogo alt="" /></span>
          <span className="tcab-marca-tx"><b>Renovacell</b><small>Tecnologías Antiedad</small></span>
        </button>

        <form className="tcab-buscar" role="search" onSubmit={buscar} ref={cajaBusca}>
          <Search size={18} aria-hidden />
          <input value={q} onChange={(e) => { setQ(e.target.value); setAbierto(true) }} onFocus={() => setAbierto(true)} placeholder="Buscar productos por nombre o categoría" aria-label="Buscar en el catálogo" data-testid="tcab-buscar" />
          <button type="submit" className="tcab-buscar-btn">Buscar</button>
          {abierto && q.trim().length >= 2 && (
            <div className="tcab-sug" data-testid="tcab-sugerencias">
              {sugeridos.length === 0 ? <div className="tcab-sug-vacio">No encontramos productos que digan “{q.trim()}”.</div> : sugeridos.map((p) => {
                const precio = verified ? priceFor(p.id, p.price) : null
                return (
                  <button key={p.id} type="button" className="tcab-sug-fila" onClick={() => { setQ(''); irCatalogo({ busca: p.name, cat: null, ficha: p.id }) }}>
                    <span className="tcab-sug-foto">{p.image_url ? <img src={p.image_url} alt="" loading="lazy" /> : null}</span>
                    <span className="tcab-sug-tx"><b>{p.name}</b><small>{p.category ?? ''}</small></span>
                    {precio != null && <span className="tcab-sug-precio">{money(precioVista(p, precio))}</span>}
                  </button>
                )
              })}
              {sugeridos.length > 0 && <button type="submit" className="tcab-sug-todos">Ver todos los resultados de “{q.trim()}”</button>}
            </div>
          )}
        </form>

        <nav className="tcab-acc" aria-label="Tu cuenta">
          <button type="button" className="tcab-btn" onClick={() => pedirAbrirChat()} data-testid="tcab-asesor">
            <MessageCircle size={20} aria-hidden /><span><small>¿Necesitas ayuda?</small><b>Habla con tu asesor</b></span>
          </button>
          <button type="button" className={'tcab-btn' + (screen === 'g_pedidosdr' ? ' on' : '')} onClick={() => irPedidos('pedidosdr')} data-testid="tcab-pedidos">
            <Package size={20} aria-hidden /><span><small>Seguimiento y facturas</small><b>Mis pedidos</b></span>
          </button>
          <div className="tcab-cuenta" ref={cajaCuenta}>
            <button type="button" className={'tcab-btn' + (screen === 'g_cuenta' ? ' on' : '')} aria-expanded={cuenta} aria-haspopup="menu" onClick={() => setCuenta((v) => !v)} data-testid="tcab-cuenta">
              {user?.avatarUrl ? <img className="tcab-av" src={user.avatarUrl} alt="" /> : <span className="tcab-av" aria-hidden>{initials(user?.name ?? 'R')}</span>}
              <span><small>Hola, {nombre}</small><b>Mi cuenta <ChevronDown size={14} aria-hidden /></b></span>
            </button>
            {cuenta && (
              <div className="tcab-menu" role="menu" data-testid="tcab-menu">
                <div className="tcab-menu-cab"><b>{user?.name ?? ''}</b><small>{user?.email ?? ''}</small></div>
                <button type="button" role="menuitem" onClick={() => { setScreen('g_cuenta'); setCuenta(false) }}><UserRound size={17} aria-hidden /> Mi cuenta</button>
                <button type="button" role="menuitem" onClick={() => irPedidos('pedidosdr')}><Package size={17} aria-hidden /> Mis pedidos</button>
                <button type="button" role="menuitem" onClick={() => irPedidos('pagosdr')}><Receipt size={17} aria-hidden /> Pagos y facturas</button>
                <button type="button" role="menuitem" onClick={() => { pedirPestana('g_cuenta', 'mi_datos'); setScreen('g_cuenta'); setCuenta(false) }}><MapPin size={17} aria-hidden /> Direcciones y datos de factura</button>
                <button type="button" role="menuitem" onClick={() => { pedirPestana('g_cuenta', 'mi_verificacion'); setScreen('g_cuenta'); setCuenta(false) }}><ShieldCheck size={17} aria-hidden /> Verificación{verified ? <span className="tcab-menu-ok">Verificada</span> : <span className="tcab-menu-pend">Pendiente</span>}</button>
                <button type="button" role="menuitem" className="tcab-menu-salir" onClick={() => void salir()} data-testid="tcab-salir"><LogOut size={17} aria-hidden /> Cerrar sesión</button>
              </div>
            )}
          </div>
          <NotifBell />
          {verified && (
            <button type="button" className="tcab-carrito" onClick={() => irCatalogo({ carrito: true })} aria-label={piezas ? `Carrito, ${piezas} piezas` : 'Carrito vacío'} data-testid="tcab-carrito">
              <span className="tcab-carrito-ic"><ShoppingCart size={21} aria-hidden />{piezas > 0 && <span className="tcab-carrito-n" data-testid="tcab-carrito-n">{piezas > 99 ? '99+' : piezas}</span>}</span>
              <span className="tcab-carrito-tx"><small>Tu carrito</small><b>{piezas > 0 && total != null ? money(total) : piezas > 0 ? `${piezas} pieza${piezas === 1 ? '' : 's'}` : 'Vacío'}</b></span>
            </button>
          )}
        </nav>
      </div>

      <nav className="tcab-2" aria-label="Catálogo">
        <button type="button" className={screen === 'inicio' ? 'on' : undefined} onClick={() => setScreen('inicio')}>Inicio</button>
        <button type="button" className={screen === 'catalogo' ? 'on' : undefined} onClick={() => irCatalogo({ busca: '', cat: null, linea: 'all', promos: false })} data-testid="tcab-catalogo">Todo el catálogo</button>
        <span className="tcab-2-sep" aria-hidden />
        {categorias.slice(0, 9).map((c) => (
          <button key={c.nombre} type="button" onClick={() => irCatalogo({ busca: '', cat: c.nombre, linea: 'all', promos: false })} data-testid="tcab-categoria">{c.nombre}</button>
        ))}
      </nav>
    </header>
  )
}
