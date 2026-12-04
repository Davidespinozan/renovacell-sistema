// HISTORIAL DE COMISIONES (4 dic 2026, dueño: «que les salgan sus comisiones pagadas históricas y las que aún no se han
// pagado»). Por mes: la comisión calculada (mismas reglas que Metas y comisiones) y si ya se pagó. El pago se registra
// como siempre: el vendedor (o Dirección por él) sube la factura del mes y Dirección la paga (fecha, forma y cuenta).
//  · HistorialComisionesDireccion — en Metas y comisiones: todos los vendedores, mes por mes, y lo que se le debe a cada uno.
//  · MiHistorialComisiones — en el Inicio del vendedor: sus meses, pagados y por pagar.
import React, { useEffect, useMemo, useState } from 'react'
import { money2 } from '../lib/format'
import { capitalizarNombre } from '../lib/nombres'
import { estimarComisiones, vendedorDe } from '../data/comisiones'
import { leerComisionesEquipo, metasDe } from '../data/ops/comisionesEquipo'
import { isSale, isVentaCobrada } from '../data/metrics'
import { diaNegocio, hoyNegocio, mesDe, nombreMes, primerDiaMes, sumarMeses, ultimoDiaMes } from '../data/periodo'
import { useAllOrders } from '../data/hooks/useOrders'
import { hasSupabase } from '../lib/supabase'
import { useRole } from '../auth/RoleContext'
import { leerMiTasa, type MiTasa } from '../screens/home/PanelVentas'
import { useFacturasComision, facturaDelMes } from './FacturasComision'
import type { FacturaComision } from '../data/ops/facturaComision'

/** Inicio oficial de operación (23 nov 2026): antes no hay comisiones que pagar. */
export const MES_INICIO_COMISIONES = '2026-11'

/** Meses del historial, del más reciente al más antiguo (YYYY-MM). */
export function mesesHistorial(hoy: string, inicio = MES_INICIO_COMISIONES): string[] {
  const out: string[] = []
  for (let m = mesDe(hoy); m >= inicio && out.length < 36; m = sumarMeses(m, -1)) out.push(m)
  return out
}

export type EstadoPago = 'pagada' | 'revision' | 'por_pagar' | 'en_curso' | 'sin_comision'
export function estadoDelMes(f: FacturaComision | null, mes: string, calculada: number, hoy: string): EstadoPago {
  if (f?.estado === 'pagada') return 'pagada'
  if (f?.estado === 'recibida') return 'revision'
  if (calculada <= 0.009) return 'sin_comision'
  return mes === mesDe(hoy) ? 'en_curso' : 'por_pagar'
}
const ETIQUETA: Record<EstadoPago, { t: string; c: string }> = {
  pagada: { t: 'Pagada', c: 'var(--green-deep)' },
  revision: { t: 'Factura en revisión', c: 'var(--warn, #b45309)' },
  por_pagar: { t: 'Por pagar', c: 'var(--danger)' },
  en_curso: { t: 'Mes en curso', c: 'var(--ink-3)' },
  sin_comision: { t: 'Sin comisión', c: 'var(--ink-3)' },
}
const fechaCorta = (d: string | null) => (d ? d.split('-').reverse().join('/') : '')

export interface CalculadaMes { id: string | null; email: string; nombre: string; comision: number }

/** Comisión calculada de cada vendedor, mes por mes (lectura del servidor: Dirección y jefe de ventas). */
export function useCalculadasPorMes(meses: string[], activo: boolean, leer = leerComisionesEquipo) {
  const [porMes, setPorMes] = useState<Record<string, CalculadaMes[]> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const clave = meses.join(',')
  useEffect(() => {
    if (!activo || (!hasSupabase && leer === leerComisionesEquipo)) return
    let vivo = true
    void Promise.all(meses.map(async (m) => {
      const desde = primerDiaMes(m), hasta = ultimoDiaMes(m)
      const r = await leer(desde, hasta)
      if (!r.ok) throw new Error(r.error)
      const reglas = metasDe(r.data.metas)
      const est = estimarComisiones({ orders: r.data.pedidos as never, entries: r.data.asientos, vendedores: r.data.vendedores, tasaDe: reglas.rateFor, jefe: reglas.jefe }, { desde, hasta })
      return [m, est.filas.map((f) => ({ id: r.data.vendedores.find((v) => v.email === f.email)?.id ?? null, email: f.email, nombre: capitalizarNombre(f.nombre), comision: Math.round(f.comisionEstimada * 100) / 100 }))] as const
    })).then((xs) => { if (vivo) { setPorMes(Object.fromEntries(xs)); setError(null) } })
      .catch((e: Error) => { if (vivo) setError(e.message || 'No se pudo cargar el historial.') })
    return () => { vivo = false }
  }, [clave, activo, leer])   // eslint-disable-line react-hooks/exhaustive-deps
  return { porMes, error }
}

function Pill({ e, f }: { e: EstadoPago; f: FacturaComision | null }) {
  return (
    <span style={{ fontSize: 12.5, fontWeight: 700, color: ETIQUETA[e].c }}>
      {ETIQUETA[e].t}{e === 'pagada' && f ? ` el ${fechaCorta(f.pagada_el)} · ${money2(f.total)}` : ''}
    </span>
  )
}

export function HistorialComisionesDireccion({ leer }: { leer?: typeof leerComisionesEquipo } = {}) {
  const hoy = hoyNegocio()
  const meses = useMemo(() => mesesHistorial(hoy), [hoy])
  const { porMes, error } = useCalculadasPorMes(meses, true, leer)
  const { lista } = useFacturasComision()
  if (error) return <div role="alert" className="sysnote" data-testid="hc-error">{error}</div>
  if (!porMes || !lista) return null
  // Resumen por vendedor: lo pagado (histórico) y lo que se le debe (meses cerrados sin pagar).
  const resumen = new Map<string, { nombre: string; pagado: number; debe: number; meses: string[] }>()
  for (const m of meses) for (const v of porMes[m] ?? []) {
    if (!v.id) continue
    const f = facturaDelMes(lista, v.id, primerDiaMes(m))
    const e = estadoDelMes(f, m, v.comision, hoy)
    const r = resumen.get(v.id) ?? { nombre: v.nombre, pagado: 0, debe: 0, meses: [] }
    if (e === 'pagada' && f) r.pagado += f.total
    if (e === 'por_pagar' || e === 'revision') { r.debe += v.comision; r.meses.push(nombreMes(m)) }
    resumen.set(v.id, r)
  }
  const filasResumen = [...resumen.entries()].filter(([, r]) => r.pagado > 0 || r.debe > 0)
  return (
    <div className="card" data-testid="hc-direccion">
      <div className="eyebrow" style={{ margin: 0 }}>Historial de comisiones</div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '4px 0 10px' }}>
        Mes por mes: la comisión calculada de cada vendedor y si ya se pagó. Para pagar un mes, sube su factura y págala en «Facturas de comisión» (elige «Este mes» o «Mes pasado», o el mes con «Elegir fechas»).
      </div>
      {filasResumen.length > 0 && (
        <div style={{ display: 'grid', gap: 6, marginBottom: 12 }} data-testid="hc-resumen">
          {filasResumen.map(([id, r]) => (
            <div key={id} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'baseline', fontSize: 13 }}>
              <b style={{ flex: '1 1 160px' }}>{r.nombre}</b>
              <span>Pagado: <b className="mono">{money2(r.pagado)}</b></span>
              <span style={{ color: r.debe > 0 ? 'var(--danger)' : 'var(--ink-3)' }}>Por pagar: <b className="mono">{money2(r.debe)}</b>{r.meses.length ? ` (${r.meses.join(', ')})` : ''}</span>
            </div>
          ))}
        </div>
      )}
      <div className="tbl-scroll">
        <table className="tbl" data-testid="hc-tabla">
          <thead><tr><th>Mes</th><th>Vendedor</th><th style={{ textAlign: 'right' }}>Calculada</th><th>Pago</th></tr></thead>
          <tbody>
            {meses.flatMap((m) => (porMes[m] ?? []).filter((v) => v.id && (v.comision > 0.009 || facturaDelMes(lista, v.id, primerDiaMes(m)))).map((v) => {
              const f = facturaDelMes(lista, v.id!, primerDiaMes(m))
              const e = estadoDelMes(f, m, v.comision, hoy)
              return (
                <tr key={`${m}:${v.id}`} data-testid={`hc-${m}-${v.id}`}>
                  <td>{nombreMes(m)} {m.slice(0, 4)}</td><td>{v.nombre}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money2(v.comision)}</td>
                  <td><Pill e={e} f={f} /></td>
                </tr>
              )
            }))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Comisión propia del vendedor en un mes, con sus pedidos (misma cuenta que su panel de Inicio). */
export function miComisionDelMes(pedidos: Parameters<typeof vendedorDe>[0][], email: string, nombre: string, tasa: number | null, mes: string): number {
  const yo = [{ email, name: nombre }]
  const delMes = (pedidos as never as Array<{ created_at: string; items: Array<{ unit_price: number | null; qty: number }> }>)
    .filter((o) => vendedorDe(o as never, yo) === email && isSale(o as never) && diaNegocio(o.created_at).startsWith(mes))
  const base = delMes.filter((o) => isVentaCobrada(o as never)).reduce((t, o) => t + o.items.reduce((s, it) => s + (it.unit_price == null ? 0 : it.unit_price * it.qty), 0), 0)
  return Math.round(base * (tasa ?? 0) * 100) / 100
}

export function MiHistorialComisiones({ vendedorId, nombre, leer = leerMiTasa }: { vendedorId: string; nombre: string; leer?: () => Promise<MiTasa | null> }) {
  const { user, capabilities } = useRole()
  const [mia, setMia] = useState<MiTasa | null>(null)
  useEffect(() => { let vivo = true; void leer().then((t) => { if (vivo) setMia(t) }); return () => { vivo = false } }, [leer])
  const tasa = mia?.tasa ?? null
  const email = (mia?.email ?? user?.email ?? '').toLowerCase()
  const esJefe = capabilities.includes('jefe_ventas') && (mia?.tasa_jefe ?? 0) > 0
  const hoy = hoyNegocio()
  const meses = useMemo(() => mesesHistorial(hoy), [hoy])
  const { data: pedidos } = useAllOrders()
  const { lista } = useFacturasComision()
  const equipo = useCalculadasPorMes(meses, esJefe)   // el jefe de ventas suma su % sobre lo de los demás: lectura del servidor
  if (!lista || tasa == null || tasa === 0) return null
  const filas = meses.map((m) => {
    const delEquipo = esJefe ? equipo.porMes?.[m]?.find((v) => v.email.toLowerCase() === email.toLowerCase())?.comision : undefined
    const calculada = delEquipo ?? miComisionDelMes(pedidos as never, email.toLowerCase(), nombre, tasa, m)
    const f = facturaDelMes(lista, vendedorId, primerDiaMes(m))
    return { m, calculada, f, e: estadoDelMes(f, m, calculada, hoy) }
  })
  const pagado = filas.reduce((t, x) => t + (x.e === 'pagada' && x.f ? x.f.total : 0), 0)
  const debe = filas.reduce((t, x) => t + (x.e === 'por_pagar' || x.e === 'revision' ? x.calculada : 0), 0)
  return (
    <div className="card" data-testid="hc-mio">
      <div className="eyebrow" style={{ margin: 0 }}>Mis comisiones por mes</div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, margin: '6px 0 10px' }}>
        <span>Ya te pagaron: <b className="mono">{money2(pagado)}</b></span>
        <span style={{ color: debe > 0 ? 'var(--danger)' : 'var(--ink-3)' }}>Por pagarte: <b className="mono">{money2(debe)}</b></span>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        {filas.map((x) => (
          <div key={x.m} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline', fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--line)' }} data-testid={`hc-mio-${x.m}`}>
            <b style={{ flex: '1 1 120px' }}>{nombreMes(x.m)} {x.m.slice(0, 4)}</b>
            <span className="mono">{money2(x.calculada)}</span>
            <Pill e={x.e} f={x.f} />
          </div>
        ))}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8 }}>La comisión del mes se calcula sobre lo ya cobrado de tus ventas de ese mes. Para que te la paguen, sube tu factura del mes; Dirección la revisa y te paga.</div>
    </div>
  )
}
