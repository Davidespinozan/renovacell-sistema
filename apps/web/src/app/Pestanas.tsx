// MENÚ (dueño, 17 oct 2026): "juntar pestañas innecesarias sin perder nada". Varias pantallas de Dirección se agrupan en
// UNA entrada del menú con pestañas internas; cada pestaña renderiza la pantalla existente tal cual (misma lógica, mismos
// permisos). La pestaña elegida se recuerda por grupo. Las claves originales siguen en el registro para los avisos y
// enlaces profundos (abren la pantalla sola, como antes).
import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { registrarUso } from '../data/ops/usoPantallas'   // MEDIDOR DE USO (auditoría de UX)
import { Cargando } from './EmptyState'
import { CONTEOS_POR_GRUPO, pestanaConTrabajo, type Conteos } from './conteosPestanas'   // PESTAÑAS CON SU NÚMERO

export interface PestanaDef { key: string; label: string; render?: () => React.ReactNode; conteo?: number
  /** ETAPAS (1 dic 2026): una pestaña puede agrupar otras (segunda fila). Las claves de los hijos siguen siendo las de
   *  siempre: un aviso o la pestaña recordada que apunta a un hijo abre su etapa con ese hijo elegido. */
  hijos?: PestanaDef[]
  /** MENOS PESTAÑAS (5 dic 2026, botones con lógica parte 3, aprobado por el dueño grupo por grupo): va dentro de «Más ▾»;
   *  se abre igual, con la misma clave (avisos, enlaces y pestaña recordada siguen funcionando). */
  mas?: boolean }
const CLAVE = (grupo: string) => `rc_pestana_${grupo}`
const leer = (grupo: string): string | null => { try { return localStorage.getItem(CLAVE(grupo)) } catch { return null } }
const guardar = (grupo: string, k: string) => { try { localStorage.setItem(CLAVE(grupo), k) } catch { /* sin almacenamiento */ } }
// Pestaña pedida por un aviso/enlace profundo (resolverDestino): se consume una vez al montar el grupo.
const pedidas: Record<string, string> = {}
// TIENDA (16 dic 2026) · si el grupo YA está en pantalla (la cabecera de la tienda pide «Pagos y facturas» estando en
// Mis pedidos), cambia en vivo; si no, queda pedida y la toma al montarse.
const oyentes: Record<string, Set<(k: string) => void>> = {}
export function pedirPestana(grupo: string, pestana: string) { const o = oyentes[grupo]; if (o?.size) o.forEach((f) => f(pestana)); else pedidas[grupo] = pestana }
export const tomarPedida = (grupo: string): string | null => { const p = pedidas[grupo] ?? null; delete pedidas[grupo]; return p }

/** 15 dic 2026 (David): dentro de una pestaña el nombre ya está en la pestaña; PageHead no lo repite. */
export const EnPestanaCtx = React.createContext(false)
type Props = { grupo: string; pestanas: PestanaDef[]; inicial?: string; sub?: boolean }
// Los grupos con trabajo contable (Pedidos de Almacén) muestran cuántos hay en cada pestaña. El conteo es un hook, así
// que vive en su propio componente: el resto de los grupos no cargan nada extra.
export function Pestanas(props: Props) {
  const usar = CONTEOS_POR_GRUPO[props.grupo] ?? (props.sub ? CONTEOS_POR_GRUPO[props.grupo.split('.')[0]] : undefined)
  return usar ? <ConConteos {...props} usar={usar} /> : <Barra {...props} />
}
function ConConteos({ usar, ...p }: Props & { usar: () => Conteos }) {
  const conteos = usar()
  return <Barra {...p} conteos={conteos} />
}

/** La etapa que contiene a `k` (o null si `k` es de primer nivel o no existe). */
const etapaDe = (pestanas: PestanaDef[], k: string | null) => (k ? pestanas.find((p) => p.hijos?.some((h) => h.key === k)) ?? null : null)

function Barra({ grupo, pestanas, inicial, conteos, sub }: Props & { conteos?: Conteos }) {
  const [activa, setActiva] = useState<string>(() => {
    const existe = (k: string | null): k is string => !!k && pestanas.some((p) => p.key === k)
    // Un aviso, enlace o la pestaña recordada que apunta a una pantalla DENTRO de una etapa: abre la etapa con ella.
    const aEtapa = (k: string | null): string | null => {
      const e = etapaDe(pestanas, k); if (!e || !k) return null
      pedirPestana(`${grupo}.${e.key}`, k); return e.key
    }
    // 18 dic 2026: se LEE aquí y se borra ya montado (efecto de abajo). Si se borraba al dibujar, un segundo dibujo de React
    // (modo estricto, o una parte que tarda en cargar) ya no la encontraba y el grupo abría en otra pestaña.
    const pedida = pedidas[grupo] ?? null
    if (existe(pedida)) return pedida                       // un aviso o enlace pidió ESA pestaña: manda
    const pedidaEnEtapa = aEtapa(pedida); if (pedidaEnEtapa) return pedidaEnEtapa
    const guardadaCruda = leer(grupo)
    const guardada = aEtapa(guardadaCruda) ?? guardadaCruda
    const recordada = existe(guardada) ? guardada : null
    const conTrabajo = conteos ? pestanaConTrabajo(pestanas.map((p) => p.key), recordada, conteos) : null
    return conTrabajo ?? recordada ?? inicial ?? pestanas[0].key
  })
  const actual = pestanas.find((p) => p.key === activa) ?? pestanas[0]
  useEffect(() => { delete pedidas[grupo] }, [grupo])
  useEffect(() => {
    const f = (k: string) => { if (pestanas.some((p) => p.key === k)) { setActiva(k); guardar(grupo, k) } else pedidas[grupo] = k }
    const o = (oyentes[grupo] ??= new Set()); o.add(f)
    return () => { o.delete(f) }
  }, [grupo, pestanas])
  const cuenta = (p: PestanaDef) => p.conteo ?? conteos?.[p.key]
  useEffect(() => { registrarUso(grupo, actual.key) }, [grupo, actual.key])
  return (
    <div className="grid" style={{ gap: 14 }} data-testid={`pestanas-${grupo}`}>
      <div className={sub ? 'seg seg--pestanas seg--sub' : 'seg seg--pestanas'} role="tablist" aria-label={sub ? 'Pantallas de esta etapa' : 'Secciones'}>
        {pestanas.filter((p) => !p.mas).map((p) => (
          <button key={p.key} type="button" role="tab" aria-selected={p.key === actual.key} className={p.key === actual.key ? 'active' : undefined} data-testid={`pestana-${p.key}`}
            onClick={() => { setActiva(p.key); guardar(grupo, p.key) }}>
            {p.label}{cuenta(p) ? <span className="seg-conteo" data-testid={`conteo-${p.key}`}>{cuenta(p)}</span> : null}
          </button>
        ))}
        {pestanas.some((p) => p.mas) && (
          <MasPestanas opciones={pestanas.filter((p) => !!p.mas)} actual={actual.key} cuenta={cuenta} onElegir={(k) => { setActiva(k); guardar(grupo, k) }} />
        )}
      </div>
      {/* PERF · las pestañas cargan bajo demanda: mientras llega una, la barra de pestañas se queda. */}
      <div role="tabpanel" key={actual.key}><EnPestanaCtx.Provider value={true}>
        {actual.hijos
          ? <Pestanas grupo={`${grupo}.${actual.key}`} pestanas={actual.hijos} sub />
          : <React.Suspense fallback={<Cargando />}>{actual.render?.()}</React.Suspense>}
      </EnPestanaCtx.Provider></div>
    </div>
  )
}

/** «Más ▾»: las pestañas menos usadas del grupo. Si la elegida está aquí, el botón dice su nombre y se ve activo. */
function MasPestanas({ opciones, actual, cuenta, onElegir }: { opciones: PestanaDef[]; actual: string; cuenta: (p: PestanaDef) => number | undefined; onElegir: (k: string) => void }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // El menú va al <body> (la barra de pestañas se desliza y lo recortaba) y se coloca bajo el botón.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useEffect(() => {
    if (!abierto) return
    const colocar = () => {
      const r = caja.current?.getBoundingClientRect(); if (!r) return
      const ancho = Math.min(260, window.innerWidth - 24)
      setPos({ top: r.bottom + 6, left: Math.max(12, Math.min(r.right - ancho, window.innerWidth - ancho - 12)) })
    }
    colocar()
    const fuera = (e: MouseEvent) => { const t = e.target as Node; if (!caja.current?.contains(t) && !menu.current?.contains(t)) setAbierto(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false) }
    const cerrar = () => setAbierto(false)
    document.addEventListener('mousedown', fuera); document.addEventListener('keydown', esc)
    window.addEventListener('resize', cerrar); window.addEventListener('scroll', colocar, true)
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', esc); window.removeEventListener('resize', cerrar); window.removeEventListener('scroll', colocar, true) }
  }, [abierto])
  const elegida = opciones.find((p) => p.key === actual)
  const pendientes = opciones.reduce((n, p) => n + (p.key === actual ? 0 : cuenta(p) ?? 0), 0)
  return (
    <div className="pest-mas" ref={caja}>
      <button type="button" role="tab" aria-selected={!!elegida} aria-haspopup="menu" aria-expanded={abierto} className={elegida ? 'active' : undefined}
        onClick={() => setAbierto((v) => !v)} data-testid="pestana-mas">
        {elegida ? <>Más: {elegida.label}</> : 'Más'}{pendientes ? <span className="seg-conteo">{pendientes}</span> : null} <span className="pest-mas-flecha" aria-hidden>▾</span>
      </button>
      {typeof document !== 'undefined' && createPortal(
      <div ref={menu} className="pest-mas-menu" role="menu" hidden={!abierto} style={pos ? { top: pos.top, left: pos.left } : undefined} data-testid="pestana-mas-menu">
        {opciones.map((p) => (
          <button key={p.key} type="button" role="menuitem" aria-current={p.key === actual ? 'true' : undefined} data-testid={`pestana-${p.key}`}
            onClick={() => { setAbierto(false); onElegir(p.key) }}>
            <span>{p.label}</span>{cuenta(p) ? <span className="seg-conteo" data-testid={`conteo-${p.key}`}>{cuenta(p)}</span> : null}
          </button>
        ))}
      </div>, document.body)}
    </div>
  )
}
