// Historial: pedidos pasados del doctor (entregados / cancelados).
import { Vacio, Cargando } from '../../app/EmptyState'
import React, { useMemo, useState } from 'react'
import { useOrders } from '../../data/hooks/useOrders'
import { useProducts } from '../../data/hooks/useProducts'
import { useRole } from '../../auth/RoleContext'
import { seedReorder } from '../../data/store/reorderStore'
import { OrderCard } from './OrderCard'
import { Icon } from '../../app/icons'
import { useFacturasPedidos } from './FacturaDelPedido'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { isPast } from './orderStatus'
import type { ProductSafe } from '../../data/types'
import type { OrderWithItems } from '../../data/hooks/useOrders'

export function Historial() {
  const { data: orders, loading } = useOrders()
  const { byOrder } = useOrderMoney()
  const { data: products } = useProducts()
  const facturas = useFacturasPedidos()
  const { setScreen } = useRole()

  const reorder = (o: OrderWithItems) => {
    seedReorder(o.items.map((it) => ({ product_id: it.product_id ?? '', qty: it.qty })))
    setScreen('catalogo')
  }

  const byId = useMemo(() => {
    const m: Record<string, ProductSafe | undefined> = {}
    products.forEach((p) => (m[p.id] = p))
    return m
  }, [products])

  const past = orders.filter((o) => isPast(o.status))
  // BUSCAR Y FILTRAR (16 dic 2026, fase 3): por folio o producto; entregados / cancelados; de 10 en 10.
  const [q, setQ] = useState('')
  const [filtro, setFiltro] = useState<'todos' | 'entregados' | 'cancelados'>('todos')
  const [ver, setVer] = useState(10)
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const visibles = past.filter((o) => (filtro === 'todos' || (filtro === 'cancelados' ? o.status === 'cancelled' : o.status !== 'cancelled'))
    && (!q.trim() || norm([o.external_ref ?? '', ...o.items.map((it) => byId[it.product_id ?? '']?.name ?? '')].join(' ')).includes(norm(q.trim()))))

  return (
    <div className="grid t-historial" style={{ gap: 12 }}>
      <div className="eyebrow crumb">Portal del Doctor · Historial</div>
      {loading ? (
        <Cargando etiqueta="Cargando tu historial…" />
      ) : past.length === 0 ? (
        <Vacio icono="clock" titulo="Aún no hay pedidos en tu historial." pista="Aquí verás los pedidos ya entregados o cerrados." />
      ) : (
        <>
          <div className="t-hist-barra">
            <label className="t-busca"><Icon name="search" /><input value={q} onChange={(e) => { setQ(e.target.value); setVer(10) }} placeholder="Buscar por folio o producto" aria-label="Buscar en mi historial" data-testid="historial-buscar" /></label>
            <div className="seg" role="tablist">
              {(['todos', 'entregados', 'cancelados'] as const).map((f) => (
                <button key={f} type="button" className={filtro === f ? 'active' : undefined} onClick={() => { setFiltro(f); setVer(10) }} data-testid={`historial-${f}`}>{f === 'todos' ? 'Todos' : f === 'entregados' ? 'Entregados' : 'Cancelados'}</button>
              ))}
            </div>
          </div>
          {visibles.length === 0 ? <Vacio icono="search" titulo="No encontramos pedidos con esa búsqueda." pista="Prueba con el folio (por ejemplo S100041) o el nombre del producto." /> : (
            visibles.slice(0, ver).map((o) => <OrderCard key={o.id} compacta order={o} productsById={byId} showTracking={false} dinero={byOrder[o.id] ?? null} onReorder={() => reorder(o)} factura={facturas[o.id]} />)
          )}
          {visibles.length > ver && <button type="button" className="rh-mas" onClick={() => setVer((v) => v + 10)} data-testid="historial-mas">Ver los {visibles.length - ver} restantes</button>}
        </>
      )}
    </div>
  )
}
