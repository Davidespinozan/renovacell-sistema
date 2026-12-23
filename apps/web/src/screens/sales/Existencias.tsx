// EXISTENCIAS PARA VENTAS (8 dic 2026, Toño: «necesitan ver el inventario antes de la venta para que no se repita vender
// un producto no disponible sin estar enterados»). Solo consulta: cuántas piezas hay en almacén para entrega inmediata.
// Es la misma cuenta que usa «Levantar pedido» (lotes vigentes, sin caducados). Lo demás se vende sobre pedido.
import { useApartados, restarApartados } from '../../data/ops/apartados'
import React, { useMemo, useState } from 'react'
import { PageHead } from '../../app/PageHead'
import { Cargando } from '../../app/EmptyState'
import { useProducts, isActiveProduct } from '../../data/hooks/useProducts'
import { useLots } from '../../data/hooks/useLots'
import { stockByProduct, stockInfoFor } from '../../data/ops/stock'
import { numeroVista } from '../../lib/cajas'
import { useEnCamino, textoEnCamino, disponibilidad } from '../../data/ops/enCamino'   // 15 dic · lo que viene de proveedor

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function Existencias() {
  const { data: products, loading } = useProducts() as { data: ReturnType<typeof useProducts>['data']; loading?: boolean }
  const { data: lots } = useLots()
  const enCamino = useEnCamino()
  const apartados = useApartados()   // APARTADO (16 dic 2026): disponible = existencia − lo vendido que aún no sale
  const stock = useMemo(() => restarApartados(stockByProduct(lots), apartados), [lots, apartados])
  const [buscar, setBuscar] = useState('')
  const [soloSin, setSoloSin] = useState(false)
  const filas = useMemo(() => {
    const q = sinAcentos(buscar.trim())
    return products
      .filter((p) => p.price != null && isActiveProduct(p) && p.sellable !== false)
      .filter((p) => !q || sinAcentos(`${p.name} ${p.category ?? ''} ${p.sku ?? ''}`).includes(q))
      .map((p) => { const i = stockInfoFor(stock, p.id); return { p, hay: i.tracked ? Math.max(0, i.qty) : 0 } })
      .filter((x) => !soloSin || x.hay <= 0)
      .sort((a, b) => a.p.name.localeCompare(b.p.name, 'es'))
  }, [products, stock, buscar, soloSin])

  return (
    <div className="grid" style={{ gap: 16 }} data-testid="existencias">
      <PageHead title="Existencias">
        Cuántas piezas hay <b>disponibles para entrega inmediata</b> (lo del almacén menos lo ya vendido que aún no sale). Revísalo antes de vender: si el cliente pide más de lo
        que hay, lo que falta se vende <b>sobre pedido</b> y se envía cuando llegue. Si ya se pidió al proveedor, abajo dice
        cuántas <b>vienen en camino</b>, cuántas ya se vendieron esperándolas y cuántas quedan <b>libres para vender</b>.
      </PageHead>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="np-buscar" style={{ flex: '1 1 240px' }} placeholder="Buscar producto…" aria-label="Buscar producto"
          value={buscar} onChange={(e) => setBuscar(e.target.value)} data-testid="existencias-buscar" />
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={soloSin} onChange={(e) => setSoloSin(e.target.checked)} data-testid="existencias-solo-sin" /> Solo los que no hay
        </label>
      </div>
      {loading && products.length === 0 ? <Cargando /> : (
        <div className="card" style={{ padding: 0 }}>
          {filas.length === 0 && <div style={{ padding: 16, color: 'var(--ink-3)', fontSize: 13 }}>Ningún producto coincide.</div>}
          {filas.map(({ p, hay }) => (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', borderBottom: '1px solid var(--line)' }} data-testid="existencias-fila">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}</div>
                {p.category && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{p.category}</div>}
                {/* 22 dic 2026 (David/Roberto): en los que no hay, siempre si viene compra en camino y cuándo llega. */}
                {(() => { const t = hay > 0 ? textoEnCamino(enCamino[p.id], (q) => numeroVista(p, q)) : disponibilidad(0, enCamino[p.id], (q) => numeroVista(p, q)).texto; return t ? <div style={{ fontSize: 12, color: hay > 0 ? 'var(--ink-2)' : enCamino[p.id]?.en_camino ? 'var(--warn)' : 'var(--danger)', fontWeight: 600 }} data-testid="existencias-en-camino">{t}</div> : null })()}
                {(apartados[p.id]?.apartado ?? 0) > 0 && <div style={{ fontSize: 12, color: 'var(--ink-3)' }} data-testid="existencias-apartado">{numeroVista(p, apartados[p.id].apartado)} ya vendidas, por salir de Almacén{apartados[p.id].existencia > 0 ? ` · ${numeroVista(p, apartados[p.id].existencia)} en almacén` : ''}</div>}
              </div>
              {hay > 0
                ? <span className={'pill ' + (hay <= 10 ? 'p-warn' : 'p-ok')} data-testid="existencias-hay"><b className="mono">{numeroVista(p, hay)}</b>&nbsp;disponibles</span>
                : <span className="pill p-dang" data-testid="existencias-no-hay">No hay · sobre pedido</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
