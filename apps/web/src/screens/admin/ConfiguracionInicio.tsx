// TODA LA CONFIGURACIÓN (15 dic 2026, David, referencia Fukuroll): una portada con todo lo que se ajusta una vez,
// agrupado y con buscador. Cada renglón abre SOLO su parte ahí mismo (no la página larga de antes) y dice cómo está
// ahora («4 cuentas activas», «falta el C.P.»…); arriba, «Todo en orden» o lo que falta.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, Landmark, CreditCard, Megaphone, Package, PackageCheck, Tags, Percent, BookOpen, GraduationCap, Bot, Clock, CalendarClock, Truck, CalendarRange, Users, Wallet, Target, Globe, ScrollText, AlertTriangle, ClipboardCheck, ChevronRight, ChevronLeft, Search, MapPin, Boxes, Upload, Check, type LucideIcon } from 'lucide-react'
import { tomarPedida } from '../../app/Pestanas'
import { SUBPANTALLAS } from '../../app/roles'
import { useCompany } from '../../data/hooks/useCompany'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import type { SeccionConfig } from './Configuracion'

export interface ItemConfig { key: string; titulo: string; detalle: string; icono: LucideIcon; seccion?: SeccionConfig }
export interface GrupoConfig { titulo: string; items: ItemConfig[] }

export const GRUPOS_CONFIG: GrupoConfig[] = [
  { titulo: 'Tu empresa', items: [
    { key: 'av_config', seccion: 'empresa', titulo: 'Datos de la empresa', detalle: 'Razón social, RFC, régimen y domicilio fiscal', icono: Building2 },
    { key: 'av_config', seccion: 'cuentas', titulo: 'Cuentas y tarjetas', detalle: 'Cuentas para transferencia y tarjetas de la empresa', icono: Landmark },
    { key: 'av_config', seccion: 'pagos_linea', titulo: 'Pagos en línea', detalle: 'Si el doctor puede pagar con tarjeta en el portal', icono: CreditCard },
    { key: 'av_sitio', titulo: 'Sitio web', detalle: 'Textos e imágenes de renovacell.mx', icono: Globe },
  ] },
  { titulo: 'Lo que vendes', items: [
    { key: 'av_catalogo', titulo: 'Productos', detalle: 'Catálogo, presentaciones y fotos', icono: Package },
    { key: 'av_precios', titulo: 'Precios', detalle: 'Listas de precios y escalones de mayoreo', icono: Tags },
    { key: 'av_promociones', titulo: 'Promociones', detalle: 'Precios especiales por periodo y flyers del portal', icono: Percent },
    { key: 'av_conocimiento', titulo: 'Conocimiento de producto', detalle: 'Fichas aprobadas que la IA puede decir', icono: BookOpen },
  ] },
  { titulo: 'La IA y la atención', items: [
    { key: 'av_manual_ventas', titulo: 'Manual de ventas', detalle: 'Cómo vende Renovacell: reglas y respuestas', icono: GraduationCap },
    { key: 'av_ia', titulo: 'Asesora IA', detalle: 'Cómo atiende la IA, su examen y su modelo', icono: Bot },
    { key: 'av_config', seccion: 'aviso', titulo: 'Aviso para el asistente', detalle: 'Un aviso del momento que la IA dice a los clientes', icono: Megaphone },
    { key: 'conv_horario', titulo: 'Horario y reparto', detalle: 'Horario de atención, alertas por espera y reparto', icono: Clock },
  ] },
  { titulo: 'Cómo entregas', items: [
    { key: 'av_config', seccion: 'entrega', titulo: 'Reglas de entrega', detalle: 'Hora de corte, envío gratis, C.P. locales y paqueterías', icono: PackageCheck },
    { key: 'agenda_entregas', titulo: 'Horarios de entrega', detalle: 'Días y horarios para entregas locales', icono: CalendarClock },
    { key: 'horarios_libres', titulo: 'Horarios libres', detalle: 'Espacios disponibles para agendar', icono: CalendarRange },
  ] },
  { titulo: 'Paquetería', items: [
    { key: 'av_config', seccion: 'origen', titulo: 'Origen de envíos', detalle: 'Dirección de donde salen los paquetes (remitente)', icono: MapPin },
    { key: 'av_config', seccion: 'empaques', titulo: 'Empaques', detalle: 'Hieleras y cajas con sus medidas', icono: Boxes },
    { key: 'costos_envio', titulo: 'Costos de envío', detalle: 'Gastos de ruta y costo de cada envío', icono: Truck },
  ] },
  { titulo: 'Tu equipo', items: [
    { key: 'av_equipo', titulo: 'Personas', detalle: 'Quién entra al sistema y qué puede hacer', icono: Users },
    { key: 'av_cartera', titulo: 'Carteras', detalle: 'Qué clientes atiende cada vendedor', icono: Wallet },
    { key: 'av_comisiones', titulo: 'Metas y comisiones', detalle: 'Metas del mes y cómo se pagan comisiones', icono: Target },
  ] },
  { titulo: 'Control', items: [
    { key: 'av_audit', titulo: 'Bitácora', detalle: 'Quién hizo qué y cuándo', icono: ScrollText },
    { key: 'sistema_errores', titulo: 'Errores', detalle: 'Fallas que el sistema registró', icono: AlertTriangle },
    { key: 'examen_robot', titulo: 'Examen del robot', detalle: 'Qué tan bien contesta el asistente del equipo', icono: ClipboardCheck },
    { key: 'av_config', seccion: 'importar', titulo: 'Importar datos', detalle: 'Cargar Excel o CSV de catálogo, clientes o inventario', icono: Upload },
  ] },
]

export const idItem = (i: ItemConfig) => i.key + (i.seccion ? `:${i.seccion}` : '')
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function filtrarConfig(grupos: GrupoConfig[], q: string): GrupoConfig[] {
  const t = sinAcentos(q.trim())
  if (!t) return grupos
  return grupos.map((g) => ({ ...g, items: g.items.filter((i) => sinAcentos(`${g.titulo} ${i.titulo} ${i.detalle}`).includes(t)) })).filter((g) => g.items.length)
}

// ── Cómo está cada cosa (lo que el sistema ya sabe) ────────────────────────────────────────────────────────────────
export interface Estado { texto: string; falta?: boolean }
interface DatosEmpresa { razon_social?: string; rfc?: string; regimen_fiscal?: string; cp?: string; shipping_street?: string; shipping_ext_number?: string; shipping_cp?: string; shipping_city?: string; shipping_address?: string }
interface Cuenta { bank_name: string; active: boolean; is_default?: boolean }

export function estadosConfig(c: DatosEmpresa | null | undefined, cuentas: Cuenta[] | null | undefined, tarjetas: Cuenta[] | null | undefined): Record<string, Estado> {
  const e: Record<string, Estado> = {}
  // Todo vacío = aún no carga (no se alarma de más).
  const cargada = !!c && !!(c.razon_social || c.rfc || c.cp || c.shipping_cp || c.shipping_city)
  if (c && cargada) {
    const faltan = [!c.razon_social && 'razón social', !c.rfc && 'RFC', !c.regimen_fiscal && 'régimen', !c.cp && 'C.P.'].filter(Boolean) as string[]
    e['av_config:empresa'] = faltan.length ? { texto: `Falta: ${faltan.join(', ')}`, falta: true } : { texto: `${c.razon_social} · RFC ${c.rfc}` }
    const faltaO = [!(c.shipping_street || c.shipping_address) && 'calle', !c.shipping_cp && 'C.P.', !c.shipping_city && 'ciudad'].filter(Boolean) as string[]
    e['av_config:origen'] = faltaO.length
      ? { texto: `Falta: ${faltaO.join(', ')} (sin esto no salen guías)`, falta: true }
      : { texto: [c.shipping_street ? `${c.shipping_street} ${c.shipping_ext_number ?? ''}`.trim() : c.shipping_address, c.shipping_city].filter(Boolean).join(', ') }
  }
  if (cuentas && cuentas.length) {
    const activas = cuentas.filter((x) => x.active)
    const principal = activas.find((x) => x.is_default)
    const tarj = (tarjetas ?? []).filter((x) => x.active).length
    e['av_config:cuentas'] = activas.length
      ? { texto: `${activas.length} ${activas.length === 1 ? 'cuenta activa' : 'cuentas activas'}${principal ? ` · principal ${principal.bank_name}` : ''}${tarj ? ` · ${tarj} ${tarj === 1 ? 'tarjeta' : 'tarjetas'}` : ''}` }
      : { texto: 'Falta: ninguna cuenta activa (el doctor no ve a dónde transferir)', falta: true }
  }
  return e
}

export function ConfiguracionInicio({ pantalla }: { pantalla?: (key: string, seccion?: SeccionConfig) => React.ReactNode }) {
  const [q, setQ] = useState('')
  const { company } = useCompany()
  const { data: cuentas, tarjetas } = useBankAccounts()
  const estados = useMemo(() => estadosConfig(company as DatosEmpresa, cuentas as Cuenta[], tarjetas as Cuenta[]), [company, cuentas, tarjetas])
  // Un aviso, la búsqueda o un enlace que pide «Bitácora», «Asesora IA»…: se abre aquí mismo.
  const [abierto, setAbierto] = useState<ItemConfig | null>(() => {
    const k = tomarPedida('g_sistema')
    if (!k || k === 'cfg_inicio') return null
    if (k === 'av_config') return { key: k, titulo: 'Empresa y pagos', detalle: '', icono: Building2 }   // enlace viejo: todo junto
    const item = GRUPOS_CONFIG.flatMap((g) => g.items).find((i) => i.key === k)
    if (item) return item
    const sub = SUBPANTALLAS.g_sistema?.find((x) => x.key === k)
    return sub ? { key: k, titulo: sub.label, detalle: '', icono: ChevronRight } : null
  })
  const grupos = useMemo(() => filtrarConfig(GRUPOS_CONFIG, q), [q])
  const pendientes = GRUPOS_CONFIG.flatMap((g) => g.items).filter((i) => estados[idItem(i)]?.falta)
  const montado = useRef(false)
  useEffect(() => {
    if (!montado.current) { montado.current = true; return }   // solo al abrir o regresar
    window.scrollTo?.({ top: 0 })
  }, [abierto])

  if (abierto) {
    return (
      <div className="cfg-dentro" data-testid="cfg-dentro">
        <div className="cfg-migas">
          <button type="button" className="cfg-volver" onClick={() => setAbierto(null)} data-testid="cfg-volver"><ChevronLeft size={16} /> Toda la configuración</button>
          <span className="cfg-migas-sep">/</span>
          <b>{abierto.titulo}</b>
        </div>
        {pantalla?.(abierto.key, abierto.seccion)}
      </div>
    )
  }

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
      {!q && Object.keys(estados).length > 0 && (pendientes.length === 0
        ? <div className="cfg-estado cfg-estado--ok" data-testid="cfg-todo-bien"><Check size={16} /><div><b>Todo en orden</b><span>Empresa, cuentas y origen de envíos tienen lo necesario.</span></div></div>
        : <div className="cfg-estado cfg-estado--falta" data-testid="cfg-faltan"><AlertTriangle size={16} /><div><b>{pendientes.length === 1 ? 'Falta 1 cosa' : `Faltan ${pendientes.length} cosas`}</b>
            <span>{pendientes.map((i) => <button key={idItem(i)} type="button" className="cfg-link" onClick={() => setAbierto(i)}>{i.titulo}: {estados[idItem(i)]?.texto.replace(/^Falta: /, 'falta ')}</button>)}</span></div></div>)}
      <div className="cfg-grid">
        {grupos.map((g) => (
          <section key={g.titulo} className="cfg-grupo">
            <div className="cfg-grupo-tit"><span className="cfg-n">{GRUPOS_CONFIG.findIndex((x) => x.titulo === g.titulo) + 1}</span>{g.titulo}</div>
            <div className="cfg-tarjeta">
              {g.items.map((i) => {
                const Icono = i.icono
                const est = estados[idItem(i)]
                return (
                  <button key={idItem(i)} type="button" className="cfg-item" onClick={() => setAbierto(i)} data-testid={`cfg-item-${idItem(i)}`}>
                    <span className="cfg-ico"><Icono size={17} /></span>
                    <span className="cfg-txt"><b>{i.titulo}</b><span className={est?.falta ? 'cfg-falta' : undefined}>{est?.texto ?? i.detalle}</span></span>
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
