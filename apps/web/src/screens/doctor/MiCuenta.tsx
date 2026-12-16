// MI CUENTA (16 dic 2026, tienda del doctor) · lo suyo en un lugar, como en cualquier tienda: quién es y con qué cuenta
// entró, en qué va su verificación, accesos a sus pedidos, pagos y facturas, direcciones y datos de factura, avisos, su
// asesor y cerrar sesión. No inventa datos: reutiliza las piezas que ya existían (perfil, ajustes, direcciones, datos
// fiscales, verificación), que antes estaban repartidas entre el menú lateral y un modal.
import React, { useState } from 'react'
import { Bell, ChevronRight, FileText, LogOut, MapPin, MessageCircle, Package, Receipt, ShieldCheck, UserRound } from 'lucide-react'
import { useRole } from '../../auth/RoleContext'
import { confirmar } from '../../app/dialogos'
import { pedirPestana } from '../../app/Pestanas'
import { ProfileModal } from '../MiPerfil'
import { Ajustes } from '../Ajustes'
import { DeliveryLocationsManager } from '../../app/DeliveryLocationsManager'
import { AutoservicioCliente } from '../../app/AutoservicioCliente'
import { Recomendar } from '../home/Recomendar'
import { pedirAbrirChat } from '../../data/store/chatUiStore'
import { useOrders } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { hasSupabase } from '../../lib/supabase'
import { initials, money } from '../../lib/format'
import { isPast } from './orderStatus'

function Fila({ icono, titulo, detalle, onClick, testid, extra }: { icono: React.ReactNode; titulo: string; detalle: string; onClick: () => void; testid?: string; extra?: React.ReactNode }) {
  return (
    <button type="button" className="tcta-fila" onClick={onClick} data-testid={testid}>
      <span className="tcta-fila-ic" aria-hidden>{icono}</span>
      <span className="tcta-fila-tx"><b>{titulo}</b><small>{detalle}</small></span>
      {extra}
      <ChevronRight size={18} aria-hidden className="tcta-fila-ch" />
    </button>
  )
}

export function MiCuenta() {
  const { user, verified, setScreen, logout, vistaPrevia } = useRole()
  const { data: orders } = useOrders()
  const { byOrder } = useOrderMoney()
  const [perfil, setPerfil] = useState(false)
  const [ajustes, setAjustes] = useState(false)
  const enCurso = orders.filter((o) => !isPast(o.status) && o.status !== 'draft')
  const entregados = orders.filter((o) => o.status === 'delivered' || o.status === 'fulfilled').length
  const porPagar = enCurso.reduce((s, o) => s + Math.max(0, byOrder[o.id]?.saldo ?? 0), 0)
  const ir = (grupo: string, pestana: string) => { pedirPestana(grupo, pestana); setScreen(grupo) }
  const salir = async () => { if (vistaPrevia) { logout(); return } if (await confirmar('¿Cerrar sesión? Se perderá lo que no hayas guardado (por ejemplo, el carrito).')) logout() }

  return (
    <div className="tcta" data-testid="mi-cuenta">
      <section className="tcta-perfil">
        {user?.avatarUrl ? <img className="tcta-av" src={user.avatarUrl} alt="" /> : <span className="tcta-av" aria-hidden>{initials(user?.name ?? 'R')}</span>}
        <div className="tcta-perfil-tx">
          <h2>{user?.name ?? 'Tu cuenta'}</h2>
          <p>{user?.email ?? ''}</p>
          <span className={'pill ' + (verified ? 'p-ok' : 'p-warn')} data-testid="mi-cuenta-verificacion"><span className="d" /> {verified ? 'Cuenta verificada' : 'Verificación pendiente'}</span>
        </div>
        <button type="button" className="btn ghost" onClick={() => setPerfil(true)} data-testid="mi-cuenta-editar">Editar perfil y contraseña</button>
      </section>

      <div className="tcta-cifras">
        <button type="button" onClick={() => ir('g_pedidosdr', 'pedidosdr')}><b>{enCurso.length}</b><span>{enCurso.length === 1 ? 'pedido en curso' : 'pedidos en curso'}</span></button>
        <button type="button" onClick={() => ir('g_pedidosdr', 'pedidosdr')} className={porPagar > 0.009 ? 'tcta-debe' : undefined}><b>{money(porPagar)}</b><span>por pagar</span></button>
        <button type="button" onClick={() => ir('g_pedidosdr', 'hist')}><b>{entregados}</b><span>{entregados === 1 ? 'pedido entregado' : 'pedidos entregados'}</span></button>
      </div>

      <div className="tcta-cols">
        <section className="tcta-lista" aria-label="Tus compras">
          <h3>Tus compras</h3>
          <Fila icono={<Package size={19} />} titulo="Mis pedidos" detalle="Sigue tus envíos, paga y vuelve a pedir" onClick={() => ir('g_pedidosdr', 'pedidosdr')} testid="mi-cuenta-pedidos" />
          <Fila icono={<Receipt size={19} />} titulo="Pagos y facturas" detalle="Tus pagos uno por uno y tus facturas en PDF y XML" onClick={() => ir('g_pedidosdr', 'pagosdr')} testid="mi-cuenta-pagos" />
          <Fila icono={<FileText size={19} />} titulo="Historial" detalle="Pedidos entregados y cancelados" onClick={() => ir('g_pedidosdr', 'hist')} />
        </section>
        <section className="tcta-lista" aria-label="Tus datos">
          <h3>Tus datos</h3>
          <Fila icono={<MapPin size={19} />} titulo="Direcciones y facturación" detalle="A dónde te enviamos y a nombre de quién facturamos" onClick={() => ir('g_cuenta', 'mi_datos')} testid="mi-cuenta-datos" />
          <Fila icono={<ShieldCheck size={19} />} titulo="Verificación" detalle={verified ? 'Tu cédula está aprobada' : 'Revisa en qué va y completa tu cédula'} onClick={() => ir('g_cuenta', 'mi_verificacion')} testid="mi-cuenta-ir-verificacion" />
          <Fila icono={<UserRound size={19} />} titulo="Perfil y contraseña" detalle="Tu nombre, tu foto y tu contraseña" onClick={() => setPerfil(true)} />
        </section>
        <section className="tcta-lista" aria-label="Ayuda y avisos">
          <h3>Ayuda y avisos</h3>
          <Fila icono={<MessageCircle size={19} />} titulo="Habla con tu asesor" detalle="Dudas, cotizaciones y seguimiento por chat" onClick={() => pedirAbrirChat()} testid="mi-cuenta-chat" />
          <Fila icono={<Bell size={19} />} titulo="Avisos en este dispositivo" detalle="Te avisamos de tus pedidos, pagos y respuestas" onClick={() => setAjustes(true)} testid="mi-cuenta-avisos" />
          <Fila icono={<LogOut size={19} />} titulo="Cerrar sesión" detalle={user?.email ?? ''} onClick={() => void salir()} testid="mi-cuenta-salir" />
        </section>
      </div>

      <Recomendar />
      {perfil && <ProfileModal onClose={() => setPerfil(false)} />}
      {ajustes && <Ajustes onClose={() => setAjustes(false)} />}
    </div>
  )
}

/** Direcciones de entrega y datos de factura, a la vista (antes solo dentro del modal «Mi perfil»). */
export function MisDatos() {
  return (
    <div className="tcta-datos" data-testid="mis-datos">
      <section className="card tcta-bloque"><h3>Direcciones de entrega</h3><p className="tcta-nota">La que marques como principal es la que te proponemos al hacer tu pedido.</p><DeliveryLocationsManager /></section>
      <section className="card tcta-bloque"><h3>Teléfonos y datos de factura</h3><p className="tcta-nota">Con estos datos emitimos tus facturas. Puedes tener más de una razón social.</p>
        {hasSupabase ? <AutoservicioCliente /> : <div className="tcta-nota">Disponible con tu cuenta en línea.</div>}
      </section>
    </div>
  )
}
