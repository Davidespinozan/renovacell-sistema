// Existencias: stock por producto y por LOTE (lote + caducidad + cantidad).
// INVENTARIO V2 (28 nov 2026, dueño: «inventario aún no está al nivel de lo demás»): cifras arriba que filtran, una fila
// compacta por producto que se abre para ver sus lotes, y el inventario migrado de Odoo («POR CAPTURAR») con su botón
// propio «Capturar lote» en vez de «Invalid Date». Las reglas (FEFO, física vs disponible, merma, ajuste) no cambian.
import { useLineas, nombreLinea } from '../../data/ops/lineas'   // 18 dic 2026: líneas editables
import { useApartados } from '../../data/ops/apartados'
import { useEnCamino, type EnCamino } from '../../data/ops/enCamino'   // 22 dic 2026 (Toño): lo que viene de compras también se ve en Inventario
import { GuiaInventario } from '../../app/GuiaInventario'
import { Vacio } from '../../app/EmptyState'
import React, { useMemo, useState } from 'react'
import { Icon } from '../../app/icons'
import { PageHead } from '../../app/PageHead'
import { ExportButton } from '../../app/ExportButton'
import { fmtDate } from '../../lib/format'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { daysUntil, severity, sevPill, etiquetaCaducidad } from './expiry'
import { MermaModal } from './MermaModal'
import { AjusteModal } from './AjusteModal'
import { useRoleOpcional } from '../../auth/RoleContext'
import { CorregirLoteModal, type LoteACorregir } from './CorregirLoteModal'
import type { Lot, ProductSafe } from '../../data/types'
import { cantidadVista, esMediaCaja, numeroVista } from '../../lib/cajas'

type MermaLot = { id: string; lot_code: string; quantity: number; producto?: string; unit?: string | null }

type Filtro = 'todos' | 'capturar' | 'caducar' | 'caducado' | 'agotados'
type Linea = string   // 'todas' o la clave de una línea (18 dic 2026: líneas editables)
export const esPorCapturar = (l: Pick<Lot, 'lot_code' | 'expiry_date'>) => /^por capturar/i.test(l.lot_code.trim()) || !l.expiry_date
const vendible = (l: Lot) => (daysUntil(l.expiry_date) ?? 1) >= 0
const porCaducar = (l: Lot) => { const d = daysUntil(l.expiry_date); return l.quantity > 0 && d != null && d >= 0 && d <= 120 }
const caducadoL = (l: Lot) => { const d = daysUntil(l.expiry_date); return l.quantity > 0 && d != null && d < 0 }

export function Existencias() {
  const { data: lots } = useLots()
  const { data: products } = useProducts()
  const [mermaLot, setMermaLot] = useState<MermaLot | null>(null)
  const [ajusteLot, setAjusteLot] = useState<MermaLot | null>(null)
  const [corregir, setCorregir] = useState<LoteACorregir | null>(null)
  const [hecho, setHecho] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [linea, setLinea] = useState<Linea>('todas')
  const lineasLista = useLineas()
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())

  // APARTADAS (18 dic 2026, Alberto: «que en inventario diga cuántas están apartadas»): piezas en pedidos vivos que todavía
  // no se surten (por cobrar, pagados, en preparación o detenidos por Ventas). Siguen en el anaquel pero ya tienen dueño.
  // 18 dic 2026 (Toño: «me sigue apareciendo el inventario sin descontar lo que ya se vendió; a Alejandra y Roberto sí les
  // sale»): la misma cuenta que ve Ventas en Herramientas (servidor: apartados_productos), y el número grande es lo disponible.
  const apartadosSrv = useApartados()
  // EN CAMINO EN INVENTARIO (22 dic 2026, Toño: «metimos una factura de un producto que viene pero no me aparece a mi en
  // inventarios esos productos que vienen por llegar; a los vendedores si les aparece»). Misma cuenta que ve Ventas.
  const enCamino = useEnCamino()
  const apartadas = useMemo(() => {
    const m: Record<string, number> = {}
    for (const [pid, a] of Object.entries(apartadosSrv)) if (a.apartado > 0) m[pid] = a.apartado
    return m
  }, [apartadosSrv])
  const groups = useMemo(() => {
    const byProduct = new Map<string, Lot[]>()
    lots.forEach((l) => { const arr = byProduct.get(l.product_id) ?? []; arr.push(l); byProduct.set(l.product_id, arr) })
    return products
      .map((p) => ({ product: p, lots: (byProduct.get(p.id) ?? []).slice().sort(byExpiry) }))
      .filter((g) => g.lots.length > 0)
  }, [lots, products])
  const agotados = useMemo(() => {
    const con = new Set(lots.filter((l) => l.quantity > 0).map((l) => l.product_id))
    return products.filter((p) => !con.has(p.id) && (p as { active?: boolean }).active !== false)
  }, [lots, products])
  const cifras = useMemo(() => {
    const conStock = groups.filter((g) => g.lots.some((l) => l.quantity > 0))
    return {
      productos: conStock.length,
      piezas: groups.reduce((s, g) => s + Math.max(0, g.lots.reduce((t, l) => t + (vendible(l) ? l.quantity : 0), 0) - (apartadas[g.product.id] ?? 0)), 0),
      capturar: lots.filter((l) => l.quantity > 0 && esPorCapturar(l)).length,
      caducar: lots.filter(porCaducar).length,
      caducado: lots.filter(caducadoL).length,
      agotados: agotados.length,
    }
  }, [groups, lots, agotados, apartadas])

  const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const t = norm(q.trim())
  const pasaTexto = (p: ProductSafe, ls: Lot[]) => !t || norm(p.name).includes(t) || ls.some((l) => norm(l.lot_code).includes(t))
  const pasaLinea = (p: ProductSafe) => linea === 'todas' || (p.line ?? 'cosm') === linea
  const visibles = useMemo(() => groups.filter((g) => pasaTexto(g.product, g.lots) && pasaLinea(g.product) && (
    filtro === 'todos' ? true
      : filtro === 'capturar' ? g.lots.some((l) => l.quantity > 0 && esPorCapturar(l))
      : filtro === 'caducar' ? g.lots.some(porCaducar)
      : filtro === 'caducado' ? g.lots.some(caducadoL) : false)), [groups, t, linea, filtro]) // eslint-disable-line react-hooks/exhaustive-deps
  const agotadosVis = useMemo(() => (filtro === 'agotados' ? agotados.filter((p) => pasaTexto(p, []) && pasaLinea(p)) : []), [agotados, filtro, t, linea]) // eslint-disable-line react-hooks/exhaustive-deps
  const alternar = (id: string) => setAbiertos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const kpi = (f: Filtro, titulo: string, valor: string, pie: string, tono = '') => (
    <button type="button" className={'inv-kpi' + (filtro === f ? ' is-on' : '') + (tono ? ` inv-kpi--${tono}` : '')} aria-pressed={filtro === f} onClick={() => setFiltro(filtro === f ? 'todos' : f)} data-testid={`inv-kpi-${f}`}>
      <span className="inv-kpi-t">{titulo}</span><span className="inv-kpi-v">{valor}</span><span className="inv-kpi-p">{pie}</span>
    </button>
  )

  return (
    <div className="grid" style={{ gap: 16 }}>
      <GuiaInventario paso={3} />
      <PageHead title="Inventario">
        Por producto y por lote. Toca un producto para ver sus lotes. <b>Usar primero</b> = el lote que caduca antes.
      </PageHead>
      {(groups.length > 0 || agotados.length > 0) && (
        <div className="inv-kpis" data-testid="inv-kpis">
          {kpi('todos', 'En almacén', String(cifras.productos), `productos · ${cifras.piezas.toLocaleString('es-MX')} pzas para vender`)}
          {kpi('capturar', 'Por capturar', String(cifras.capturar), cifras.capturar === 1 ? 'lote sin código ni caducidad' : 'lotes sin código ni caducidad', cifras.capturar ? 'warn' : '')}
          {kpi('caducar', 'Por caducar', String(cifras.caducar), 'lotes en 4 meses o menos', cifras.caducar ? 'warn' : '')}
          {kpi('caducado', 'Caducado', String(cifras.caducado), 'lotes que ya no se venden', cifras.caducado ? 'dang' : '')}
          {kpi('agotados', 'Agotados', String(cifras.agotados), 'productos sin existencia')}
        </div>
      )}
      {(groups.length > 0 || agotados.length > 0) && (
        <div className="filters inv-filtros">
          <label className="searchbox"><Icon name="search" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto o lote" aria-label="Buscar producto o lote" data-testid="existencias-buscar" /></label>
          <div className="seg" role="group" aria-label="Línea">
            {([['todas', 'Todas'] as const, ...lineasLista.filter((x) => groups.some((g) => (g.product.line ?? 'cosm') === x.clave)).map((x) => [x.clave, x.nombre] as const)]).map(([k, l]) => (
              <button key={k} type="button" className={linea === k ? 'active' : ''} aria-pressed={linea === k} onClick={() => setLinea(k)}>{l}</button>
            ))}
          </div>
          <ExportButton
            name="existencias"
            style={{ marginLeft: 'auto' }}
            rows={groups.flatMap((g) => g.lots.map((l) => ({ producto: g.product.name, linea: g.product.line, lote: l.lot_code, caducidad: l.expiry_date, cantidad: l.quantity, ubicacion: l.location })))}
            columns={[
              { key: 'producto', label: 'Producto' },
              { key: 'linea', label: 'Línea', format: (v) => nombreLinea(lineasLista, v as string) },
              { key: 'lote', label: 'Lote' },
              { key: 'caducidad', label: 'Caducidad', format: (v) => (v ? fmtDate(v as string) : 'Por capturar') },
              { key: 'cantidad', label: 'Cantidad' },
              { key: 'ubicacion', label: 'Ubicación' },
            ]}
          />
        </div>
      )}
      {filtro === 'capturar' && cifras.capturar > 0 && (
        <div className="sysnote" data-testid="inv-nota-capturar"><Icon name="alert" /><span>Estos lotes vienen de Odoo sin código ni caducidad. Al tenerlos a la mano, toca <b>Capturar lote</b> y escribe lo que dice la caja: así el sistema sabe cuál usar primero y avisa antes de que caduquen.</span></div>
      )}
      {filtro !== 'agotados' && visibles.length === 0 && (q.trim() || filtro !== 'todos' || linea !== 'todas') && <Vacio icono="search" titulo="Sin resultados." pista={q.trim() ? `Ningún producto ni lote coincide con «${q.trim()}».` : 'Nada en este filtro.'} />}
      {filtro !== 'agotados' && visibles.length > 0 && (
        <div className="inv-lista card" data-testid="inv-lista">
          {visibles.map((g) => (
            <ProductStock key={g.product.id} product={g.product} lots={g.lots} apartadas={apartadas[g.product.id] ?? 0} camino={enCamino[g.product.id]} abierto={abiertos.has(g.product.id) || !!t}
              onAlternar={() => alternar(g.product.id)} onMerma={setMermaLot} onAjuste={setAjusteLot} onCorregir={(l) => { setHecho(null); setCorregir(l) }} />
          ))}
        </div>
      )}
      {filtro === 'agotados' && (
        <div className="inv-lista card" data-testid="inv-agotados">
          {agotadosVis.map((p) => (
            <div key={p.id} className="inv-row inv-row--cero">
              <div className="inv-row-main"><div className="inv-row-nom">{p.name}</div><div className="inv-row-sub">{nombreLinea(lineasLista, p.line)} · sin existencia · {(() => { const c = enCamino[p.id]; return c && c.en_camino > 0 ? <b data-testid="inv-agotado-camino">vienen {numeroVista(p, c.en_camino)} en camino{c.vendidas > 0 ? ` (${numeroVista(p, c.vendidas)} ya vendidas)` : ''}</b> : 'no hay compra en camino' })()}</div></div>
              <div className="inv-row-tot"><b>0</b></div>
            </div>
          ))}
          {agotadosVis.length === 0 && <div className="inv-row"><div className="inv-row-sub">No hay productos agotados.</div></div>}
        </div>
      )}
      {groups.length === 0 && agotados.length === 0 && (
        <Vacio icono="box" titulo="Todavía no hay producto en almacén." pista="Entra al recibir la mercancía de una compra (“Recibir mercancía”)." />
      )}

      {mermaLot && <MermaModal lot={mermaLot} onClose={() => setMermaLot(null)} />}
      {ajusteLot && <AjusteModal lot={ajusteLot} onClose={() => setAjusteLot(null)} />}
      {corregir && <CorregirLoteModal key={corregir.id} lote={corregir} onClose={() => setCorregir(null)} onListo={(t2) => { setCorregir(null); setHecho(t2) }} />}
      {hecho && <div className="pc-msg ok" role="status" data-testid="corregir-lote-ok">{hecho}</div>}
    </div>
  )
}

function ProductStock({ product, lots, apartadas = 0, camino, abierto, onAlternar, onMerma, onAjuste, onCorregir }: { product: ProductSafe; lots: Lot[]; apartadas?: number; camino?: EnCamino; abierto: boolean; onAlternar: () => void; onMerma: (l: MermaLot) => void; onAjuste: (l: MermaLot) => void; onCorregir: (l: LoteACorregir) => void }) {
  const rol = useRoleOpcional()?.role
  const puedeCorregir = rol === 'admin' || rol === 'warehouse'
  // Existencia FÍSICA = todo (incl. caducado, trazable). DISPONIBLE = no caducado (misma semántica que product_stock).
  const fisica = lots.reduce((s, l) => s + l.quantity, 0)
  const disponible = lots.reduce((s, l) => s + (vendible(l) ? l.quantity : 0), 0)
  const caducado = fisica - disponible
  const libres = Math.max(0, disponible - apartadas)
  const lineasFila = useLineas()
  const mc = esMediaCaja(product)   // CAJAS-MEDIOS
  const pzas = (n: number) => (mc ? cantidadVista(product, n) : `${n} ${n === 1 ? 'pza' : 'pzas'}`)
  const conStock = lots.filter((l) => l.quantity > 0)
  const fefo = conStock.find((l) => vendible(l))
  const fefoId = conStock.length > 1 ? fefo?.id : undefined
  const capturar = conStock.filter(esPorCapturar).length
  const dFefo = fefo && !esPorCapturar(fefo) ? daysUntil(fefo.expiry_date) : null
  const cadAviso = dFefo != null && severity(dFefo) !== 'ok'   // la caducidad ya va en el texto: se pinta de su color, no se repite
  const sub = [`${conStock.length || lots.length} lote${(conStock.length || lots.length) === 1 ? '' : 's'}`,
    dFefo != null ? <span key="c" className={cadAviso ? 'inv-row-aviso ' + sevPill(severity(dFefo)) : undefined}>el próximo {etiquetaCaducidad(dFefo, fefo?.expiry_date).replace(/^Caduca/, 'caduca')}</span> : null,
    caducado > 0 ? <span key="x" className="inv-row-aviso p-dang">caducado {numeroVista(product, caducado)}</span> : null,
    capturar > 0 ? <span key="p" className="inv-row-aviso p-warn">{capturar === conStock.length ? 'lote por capturar' : `${capturar} por capturar`}</span> : null,
    camino && camino.en_camino > 0 ? <span key="cam" data-testid="inv-row-camino"><b>vienen {numeroVista(product, camino.en_camino)} en camino</b></span> : null].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))

  return (
    <div className={'inv-prod' + (abierto ? ' is-open' : '')} data-testid="inv-prod">
      <button type="button" className="inv-row" aria-expanded={abierto} onClick={onAlternar}>
        <div className="inv-row-main">
          {/* 15 dic 2026 (David: «demasiado ruido»): sin etiquetas de colores en cada renglón; la línea y el aviso van en
              texto en el segundo renglón (el aviso en su color) y las piezas siempre en la misma columna. */}
          <div className="inv-row-nom">{product.name}</div>
          <div className="inv-row-sub">{nombreLinea(lineasFila, product.line)} · {sub}</div>
        </div>
        <div className={'inv-row-tot' + (libres === 0 ? ' inv-row-tot--cero' : '')} title="Disponible para vender: lo del almacén (sin caducado) menos lo ya vendido que aún no sale"><b data-testid="inv-disponibles">{pzas(libres)} {libres === 1 ? 'disponible' : 'disponibles'}</b>{apartadas > 0 && <small className={'inv-row-apart' + (apartadas > disponible ? ' inv-row-apart--falta' : '')} data-testid="inv-apartadas">{numeroVista(product, apartadas)} ya {apartadas === 1 ? 'vendida' : 'vendidas'}, por salir{apartadas > disponible ? ` · ${apartadas - disponible === 1 ? 'falta' : 'faltan'} ${numeroVista(product, apartadas - disponible)}` : ''}</small>}{(apartadas > 0 || caducado > 0) && <small>{numeroVista(product, fisica)} en almacén{caducado > 0 ? ` (${numeroVista(product, caducado)} caducado)` : ''}</small>}</div>
        <span className="inv-chev" aria-hidden><Icon name="chevronRight" /></span>
      </button>
      {abierto && (
        <div className="inv-lotes">
          {lots.map((l) => {
            const pc = esPorCapturar(l)
            const d = pc ? null : daysUntil(l.expiry_date)
            const sev = severity(d)
            return (
              <div key={l.id} className={'inv-lote' + (l.quantity === 0 ? ' is-cero' : '')}>
                <div className="inv-lote-info">
                  {pc ? <span className="pill p-warn">Lote por capturar</span> : <span className="lc" title="Código de lote">Lote {l.lot_code}</span>}
                  {l.id === fefoId && <span className="fefo"><Icon name="check" /> Usar primero</span>}
                  {!pc && l.expiry_date && <span className={'pill ' + sevPill(sev)} title={fmtDate(l.expiry_date)}>{etiquetaCaducidad(d, l.expiry_date)}</span>}
                  {l.location && <span className="inv-lote-loc">{l.location}</span>}
                </div>
                <span className="lq">{pzas(l.quantity)}</span>
                <span className="inv-acc">
                  {pc && puedeCorregir && <button className="btn sm" type="button" data-testid="btn-capturar-lote"
                    onClick={() => onCorregir({ id: l.id, lot_code: l.lot_code, expiry_date: l.expiry_date, producto: product.name, captura: true })}><Icon name="edit" /> Capturar lote</button>}
                  <button className="btn ghost sm" type="button" title="Corregir conteo (cuadrar contra el físico)"
                    onClick={() => onAjuste({ id: l.id, lot_code: l.lot_code, quantity: l.quantity, producto: product.name, unit: product.unit })}><Icon name="edit" /> Ajustar</button>
                  {!pc && puedeCorregir && <button className="btn ghost sm" type="button" title="Corregir caducidad o código de lote mal capturado" data-testid="btn-corregir-lote"
                    onClick={() => onCorregir({ id: l.id, lot_code: l.lot_code, expiry_date: l.expiry_date, producto: product.name })}><Icon name="clock" /> Corregir</button>}
                  {l.quantity > 0 && <button className="btn ghost sm inv-merma" type="button" title="Dar de baja por merma (parcial o total)"
                    onClick={() => onMerma({ id: l.id, lot_code: l.lot_code, quantity: l.quantity, producto: product.name, unit: product.unit })}><Icon name="trash" /> Merma</button>}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function byExpiry(a: Lot, b: Lot): number {
  if (!a.expiry_date) return 1
  if (!b.expiry_date) return -1
  return a.expiry_date < b.expiry_date ? -1 : a.expiry_date > b.expiry_date ? 1 : 0
}
