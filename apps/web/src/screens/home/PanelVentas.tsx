// PANEL DE VENTAS (28 nov 2026, dueño: «sigue con Ventas y rehaz las comisiones»). Lo que la vendedora ve en 5 segundos:
// lo que vendió en el mes, SU comisión estimada (con las reglas del dueño: su % sobre su total; el jefe de ventas suma
// su % sobre lo de los demás), lo que tiene por cobrar y su meta. Mismas cuentas que Metas y comisiones y el Tablero.
import React, { useEffect, useMemo, useState } from 'react'
import { useRole } from '../../auth/RoleContext'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { estimarComisiones, vendedorDe } from '../../data/comisiones'
import { metasDe, useComisionesEquipo } from '../../data/ops/comisionesEquipo'
import { isSale, isVentaCobrada } from '../../data/metrics'
import { diaNegocio, esteMes, hoyNegocio } from '../../data/periodo'
import { hasSupabase, supabase } from '../../lib/supabase'
import { money, money2, fmtDate } from '../../lib/format'

export interface MiTasa { email: string; tasa: number | null; meta: number | null; tasa_jefe: number | null }
export async function leerMiTasa(): Promise<MiTasa | null> {
  if (!hasSupabase) return null
  try {
    const { data, error } = await supabase.rpc('mi_tasa_comision' as never)
    if (error || !data) return null
    const d = data as MiTasa
    return { ...d, tasa: d.tasa == null ? null : Number(d.tasa), meta: d.meta == null ? null : Number(d.meta), tasa_jefe: d.tasa_jefe == null ? null : Number(d.tasa_jefe) }
  } catch { return null }
}

export function PanelVentas({ onVer, leer = leerMiTasa }: { onVer: (a: 'mes' | 'cobrar' | 'comisiones') => void; leer?: typeof leerMiTasa }) {
  const { user, capabilities } = useRole()
  const { data: pedidos, loading: cargaP } = useAllOrders()
  const { byOrder, loading: cargaM } = useOrderMoney()
  const cargando = cargaP || cargaM   // 15 dic 2026: al recargar salían $0 un momento
  const [mia, setMia] = useState<MiTasa | null>(null)
  useEffect(() => { let vivo = true; void leer().then((t) => { if (vivo) setMia(t) }); return () => { vivo = false } }, [leer])
  const periodo = esteMes()
  const esJefe = capabilities.includes('jefe_ventas') && (mia?.tasa_jefe ?? 0) > 0
  // El jefe de ventas necesita lo de los demás: la misma lectura del panel de comisiones.
  const equipo = useComisionesEquipo(esJefe ? periodo.desde : null, esJefe ? periodo.hasta : null)
  const email = (mia?.email ?? user?.email ?? '').toLowerCase()
  const yo = useMemo(() => [{ email, name: user?.name ?? '' }], [email, user?.name])   // shipping_meta.seller lleva el correo

  const c = useMemo(() => {
    const mes = hoyNegocio().slice(0, 7)
    const mios = pedidos.filter((o) => vendedorDe(o, yo) === email)
    const delMes = mios.filter((o) => isSale(o) && diaNegocio(o.created_at).startsWith(mes))
    const vendido = delMes.reduce((t, o) => t + Number(o.total ?? 0), 0)   // igual que Inicio y Comisiones (con envío)
    const conSaldo = mios.filter((o) => o.status !== 'cancelled' && o.status !== 'draft' && Number(byOrder[o.id]?.saldo ?? 0) > 0.009)
    const porCobrar = conSaldo.reduce((t, o) => t + Number(byOrder[o.id]?.saldo ?? 0), 0)
    // La comisión se calcula sobre lo COBRADO de lo vendido (igual que la pantalla de Comisiones).
    const comisionable = delMes.filter(isVentaCobrada).reduce((t, o) => t + o.items.reduce((s, it) => s + (it.unit_price == null ? 0 : it.unit_price * it.qty), 0), 0)
    let comision = Math.round(comisionable * (mia?.tasa ?? 0) * 100) / 100
    let deJefe = 0
    if (esJefe && equipo.datos) {
      const m = metasDe(equipo.datos.metas)
      const est = estimarComisiones({ orders: equipo.datos.pedidos as never, entries: [], vendedores: equipo.datos.vendedores, tasaDe: m.rateFor, jefe: m.jefe }, periodo)
      const f = est.filas.find((x) => x.email.toLowerCase() === email)
      if (f) { comision = f.comisionEstimada; deJefe = f.comisionJefe }
    }
    return { vendido, pedidos: delMes.length, porCobrar, nCobrar: conSaldo.length, comision, deJefe }
  }, [pedidos, byOrder, yo, email, mia, esJefe, equipo.datos, periodo])

  const meta = mia?.meta ?? 0
  const avance = meta > 0 ? Math.min(100, Math.round((c.vendido / meta) * 100)) : 0
  const nombreMes = periodo.etiqueta.replace(/^Este mes · /, '').split(' ')[0]
  return (
    <section className="pd-kpis pd-kpis--4" aria-label="Tu mes" data-testid="pv-kpis">
      <button type="button" className="pd-kpi" onClick={() => onVer('mes')} data-testid="cifra-vendido">
        <span className="pd-kpi-t">Vendiste en {nombreMes}</span>
        <b className="pd-kpi-v">{cargando ? '…' : money(c.vendido)}</b>
        <span className="pd-kpi-p">{cargando ? 'cargando…' : `${c.pedidos} pedido${c.pedidos === 1 ? '' : 's'}`}</span>
      </button>
      <div className="pd-kpi pd-kpi--ok" data-testid="pv-comision" title={`Ventas del ${fmtDate(periodo.desde!)} a hoy · estimada, sube conforme te pagan`}>
        <span className="pd-kpi-t">Tu comisión de {nombreMes}</span>
        <b className="pd-kpi-v">{cargando ? '…' : mia?.tasa == null ? '—' : money2(c.comision)}</b>
        <span className="pd-kpi-p">
          {mia?.tasa == null ? 'Dirección aún no define tu %' : mia.tasa === 0 ? 'no generas comisión' : `${+(mia.tasa * 100).toFixed(2)} % de lo cobrado`}
          {c.deJefe > 0 ? ` + ${money2(c.deJefe)} como jefe de ventas` : ''}
        </span>
        {/* 4 dic 2026 (dueño): «les dice su comisión pero no es claro de cuándo es». */}
        <span className="pd-kpi-p" data-testid="pv-comision-cuando">Ventas del {fmtDate(periodo.desde!)} a hoy · estimada, sube conforme te pagan</span>
      </div>
      <button type="button" className="pd-kpi" onClick={() => onVer('cobrar')} data-testid="cifra-por-cobrar">
        <span className="pd-kpi-t">Por cobrar</span>
        <b className="pd-kpi-v">{cargando ? '…' : money(c.porCobrar)}</b>
        <span className="pd-kpi-p">{cargando ? 'cargando…' : `${c.nCobrar} pedido${c.nCobrar === 1 ? '' : 's'}`}</span>
        <span className="pd-kpi-link">Ver a quién cobrar →</span>
      </button>
      <div className="pd-kpi" data-testid="pv-meta">
        <span className="pd-kpi-t">Meta del mes</span>
        <b className="pd-kpi-v">{meta > 0 ? money(meta) : 'Sin meta'}</b>
        {meta > 0 ? <><span className="pd-barra" aria-hidden><i style={{ width: `${avance}%` }} /></span><span className="pd-kpi-p">{avance} % · te faltan {money(Math.max(0, meta - c.vendido))}</span></>
          : <span className="pd-kpi-p" title="Dirección la pone en Metas y comisiones">La pone Dirección</span>}
      </div>
    </section>
  )
}
