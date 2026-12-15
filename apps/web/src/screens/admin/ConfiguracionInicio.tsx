// TODA LA CONFIGURACIÓN (15 dic 2026, David, referencia Fukuroll): una portada con todo lo que se ajusta una vez,
// agrupado y en orden, con buscador. Cada renglón abre la pantalla de siempre; aquí no se edita nada.
import React, { useMemo, useState } from 'react'
import { Building2, Landmark, Megaphone, Package, PackageCheck, Tags, Percent, BookOpen, GraduationCap, Bot, Clock, CalendarClock, Truck, CalendarRange, Users, Wallet, Target, Globe, ScrollText, AlertTriangle, ClipboardCheck, ChevronRight, Search, type LucideIcon } from 'lucide-react'
import { useRole } from '../../auth/RoleContext'

export interface ItemConfig { key: string; titulo: string; detalle: string; icono: LucideIcon }
export interface GrupoConfig { titulo: string; items: ItemConfig[] }

export const GRUPOS_CONFIG: GrupoConfig[] = [
  { titulo: 'Tu empresa', items: [
    { key: 'av_config', titulo: 'Datos de la empresa', detalle: 'Datos fiscales y dirección de donde salen los envíos', icono: Building2 },
    { key: 'av_config', titulo: 'Cuentas y tarjetas', detalle: 'Cuentas para transferencia y tarjetas de la empresa', icono: Landmark },
    { key: 'av_config', titulo: 'Aviso para el asistente', detalle: 'Un aviso del momento que la IA dice a los clientes', icono: Megaphone },
  ] },
  { titulo: 'Lo que vendes', items: [
    { key: 'av_catalogo', titulo: 'Productos', detalle: 'Catálogo, presentaciones y fotos', icono: Package },
    { key: 'av_precios', titulo: 'Precios', detalle: 'Listas de precios y escalones de mayoreo', icono: Tags },
    { key: 'av_promociones', titulo: 'Promociones', detalle: 'Precios especiales por periodo y flyers del portal', icono: Percent },
  ] },
  { titulo: 'Lo que sabe la IA', items: [
    { key: 'av_conocimiento', titulo: 'Conocimiento de producto', detalle: 'Fichas aprobadas que la IA puede decir', icono: BookOpen },
    { key: 'av_manual_ventas', titulo: 'Manual de ventas', detalle: 'Cómo vende Renovacell: reglas y respuestas', icono: GraduationCap },
    { key: 'av_ia', titulo: 'Asesora IA', detalle: 'Cómo atiende la IA, su examen y su modelo', icono: Bot },
  ] },
  { titulo: 'Cómo atiendes', items: [
    { key: 'conv_horario', titulo: 'Horario y reparto', detalle: 'Horario de atención, alertas por espera y reparto de conversaciones', icono: Clock },
  ] },
  { titulo: 'Cómo entregas', items: [
    { key: 'av_config', titulo: 'Reglas de entrega', detalle: 'Hora de corte, envío gratis, C.P. locales y paquetería', icono: PackageCheck },
    { key: 'agenda_entregas', titulo: 'Horarios de entrega', detalle: 'Días y horarios para entregas locales', icono: CalendarClock },
    { key: 'horarios_libres', titulo: 'Horarios libres', detalle: 'Espacios disponibles para agendar', icono: CalendarRange },
    { key: 'costos_envio', titulo: 'Costos de envío', detalle: 'Gastos de ruta y costo de cada envío', icono: Truck },
  ] },
  { titulo: 'Tu equipo', items: [
    { key: 'av_equipo', titulo: 'Personas', detalle: 'Quién entra al sistema y qué puede hacer', icono: Users },
    { key: 'av_cartera', titulo: 'Carteras', detalle: 'Qué clientes atiende cada vendedor', icono: Wallet },
    { key: 'av_comisiones', titulo: 'Metas y comisiones', detalle: 'Metas del mes y cómo se pagan comisiones', icono: Target },
  ] },
  { titulo: 'Tu página', items: [
    { key: 'av_sitio', titulo: 'Sitio web', detalle: 'Textos e imágenes de renovacell.mx', icono: Globe },
  ] },
  { titulo: 'Control', items: [
    { key: 'av_audit', titulo: 'Bitácora', detalle: 'Quién hizo qué y cuándo', icono: ScrollText },
    { key: 'sistema_errores', titulo: 'Errores', detalle: 'Fallas que el sistema registró', icono: AlertTriangle },
    { key: 'examen_robot', titulo: 'Examen del robot', detalle: 'Qué tan bien contesta el asistente del equipo', icono: ClipboardCheck },
  ] },
]

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function filtrarConfig(grupos: GrupoConfig[], q: string): GrupoConfig[] {
  const t = sinAcentos(q.trim())
  if (!t) return grupos
  return grupos.map((g) => ({ ...g, items: g.items.filter((i) => sinAcentos(`${g.titulo} ${i.titulo} ${i.detalle}`).includes(t)) })).filter((g) => g.items.length)
}

export function ConfiguracionInicio() {
  const { setScreen } = useRole()
  const [q, setQ] = useState('')
  const grupos = useMemo(() => filtrarConfig(GRUPOS_CONFIG, q), [q])
  return (
    <div className="cfg-inicio" data-testid="cfg-inicio">
      <div className="cfg-cab">
        <h3>Toda la configuración</h3>
        <p>Cómo funciona Renovacell. Se ajusta una vez; lo de todos los días está en el menú.</p>
        <label className="searchbox op-search cfg-buscar">
          <Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en Configuración" aria-label="Buscar en Configuración" data-testid="cfg-buscar" />
        </label>
      </div>
      <div className="cfg-grid">
        {grupos.map((g) => (
          <section key={g.titulo} className="cfg-grupo">
            <div className="cfg-grupo-tit"><span className="cfg-n">{GRUPOS_CONFIG.findIndex((x) => x.titulo === g.titulo) + 1}</span>{g.titulo}</div>
            <div className="cfg-tarjeta">
              {g.items.map((i) => {
                const Icono = i.icono
                return (
                  <button key={i.titulo} type="button" className="cfg-item" onClick={() => setScreen(i.key)} data-testid={`cfg-item-${i.key}`}>
                    <span className="cfg-ico"><Icono size={17} /></span>
                    <span className="cfg-txt"><b>{i.titulo}</b><span>{i.detalle}</span></span>
                    <ChevronRight size={16} className="cfg-flecha" />
                  </button>
                )
              })}
            </div>
          </section>
        ))}
        {grupos.length === 0 && <div className="cfg-vacio">Nada coincide con «{q}».</div>}
      </div>
    </div>
  )
}
