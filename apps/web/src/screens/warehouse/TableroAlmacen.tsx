// TABLERO DE ALMACÉN (18 dic 2026, Alberto: «mi Inicio y el de Pedidos ES LO MISMO. El dashboard principal debe mostrar
// información importante: cuántos paquetes van, qué está pendiente, cuántos pedidos han salido, los costos de los envíos,
// qué paqueterías se usan más, cuántos paquetes por paquetería, qué está bajo en el inventario»).
// La fila de trabajo (preparar, dar salida) vive en Pedidos → Hoy. Aquí van los números, y cada número lleva a su lista.
//
// Gestalt: Prägnanz (cada cifra es la forma principal de su tarjeta), Similitud (todas las tarjetas con el mismo
// esqueleto: título, cifra o barras, enlace «Ver…»), Región común (cada tema en su tarjeta) y Proximidad (el periodo se
// elige junto a lo que cambia con él: paquetes, paqueterías y costos).
import React, { useEffect, useMemo, useState } from 'react'
import { useRole } from '../../auth/RoleContext'
import { useAllOrders } from '../../data/hooks/useOrders'
import { useShipments } from '../../data/hooks/useShipments'
import { useLots } from '../../data/hooks/useLots'
import { useProducts } from '../../data/hooks/useProducts'
import { useOrderMoney } from '../../data/hooks/useMoney'
import { useCorteEntrega } from '../../data/hooks/useCorteEntrega'
import { useNivelesStock } from '../../data/store/nivelesStockStore'
import { ocultoEnAlmacen, useNotasAbiertas } from '../../data/ops/notasPedido'
import { diagnoseShipment, envioVigente, isSurtible } from '../../data/ops/seguimiento'
import { costosEnvio, type ResumenEnvios } from '../../data/ops/costosEnvio'
import { hoyNegocio, sumarDias, primerDiaMes, mesDe } from '../../data/periodo'
import { bajosEnInventario, porCaducar, proximasSalidas, resumenPaquetes, type Rango } from '../../data/ops/tableroAlmacen'
import { money } from '../../lib/format'
import { Icon } from '../../app/icons'
import { getNav, getRole, pantallasAlcanzables, type RoleKey } from '../../app/roles'

/** Lo que este rol puede abrir. AUXILIAR (Blanca, 18 dic 2026, Alberto: «ella solo debe ver paquetes que han salido y cómo
 *  van, nada de costos»): sin la tarjeta de costos, y una cifra cuyo destino no tiene en su menú se muestra sin enlace. */
function usePuedeAbrir() {
  const { role, capabilities, setScreen } = useRole()
  const alcanzables = useMemo(() => pantallasAlcanzables(getNav(getRole(role as RoleKey), undefined, capabilities)), [role, capabilities])
  return { verCostos: role !== 'packing', puede: (k: string) => alcanzables.has(k), ir: setScreen }
}

type ClavePeriodo = 'hoy' | 'semana' | 'mes'
const PERIODOS: Array<{ k: ClavePeriodo; t: string }> = [{ k: 'hoy', t: 'Hoy' }, { k: 'semana', t: '7 días' }, { k: 'mes', t: 'Este mes' }]
const rangoDe = (k: ClavePeriodo, hoy: string): Rango =>
  k === 'hoy' ? { desde: hoy, hasta: hoy } : k === 'semana' ? { desde: sumarDias(hoy, -6), hasta: hoy } : { desde: primerDiaMes(mesDe(hoy)), hasta: hoy }
const pl = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Las cifras del día que van en la franja verde, junto al saludo. */
export function useKpisAlmacen() {
  const { data: orders } = useAllOrders()
  const { data: shipments } = useShipments()
  const { byOrder } = useOrderMoney()
  const notas = useNotasAbiertas()
  const { data: lots } = useLots()
  const { data: products } = useProducts()
  const niveles = useNivelesStock()
  const hoy = hoyNegocio()
  return useMemo(() => {
    const visibles = orders.filter((o) => !ocultoEnAlmacen(notas[o.id], o.status))
    const liberado = (o: (typeof orders)[number]) => byOrder[o.id]?.liberado ?? o.payment_status === 'paid'
    const pendientes = visibles.filter((o) => liberado(o) && !['shipped', 'delivered', 'fulfilled', 'cancelled'].includes(o.status ?? ''))
    const porPreparar = visibles.filter((o) => isSurtible(o, byOrder[o.id]))   // la misma regla que Pedidos → Preparar
    const porEnviar = pendientes.filter((o) => o.status === 'packed')
    const enCamino = orders.filter((o) => o.status === 'shipped' && envioVigente(shipments, o.id)?.status !== 'delivered')
    const atrasados = enCamino.filter((o) => diagnoseShipment(o, envioVigente(shipments, o.id)).stuck).length
    const hoyR = { desde: hoy, hasta: hoy }
    const entregadosHoy = resumenPaquetes(shipments, orders, hoyR).entregados
    const bajos = bajosEnInventario(products, lots, niveles)
    return { pendientes, porPreparar: porPreparar.length, porEnviar: porEnviar.length, enCamino: enCamino.length, atrasados, entregadosHoy, bajos, caducan: porCaducar(lots, hoy) }
  }, [orders, shipments, byOrder, notas, lots, products, niveles, hoy])
}

export function KpisAlmacen({ k }: { k: ReturnType<typeof useKpisAlmacen> }) {
  const { puede, ir } = usePuedeAbrir()
  const tarjeta = (id: string, titulo: string, n: number, pie: string, destino: string, tono = '') => {
    const cuerpo = <><span className="pd-kpi-t">{titulo}</span><b className="pd-kpi-v">{n}</b><span className="pd-kpi-p">{pie}</span></>
    return puede(destino)
      ? <button type="button" className={'pd-kpi' + tono} onClick={() => ir(destino)} data-testid={`tab-kpi-${id}`}>{cuerpo}</button>
      : <div className={'pd-kpi' + tono} data-testid={`tab-kpi-${id}`}>{cuerpo}</div>
  }
  return (
    <section className="pd-kpis pd-kpis--5" aria-label="Cómo va hoy" data-testid="tab-kpis">
      {tarjeta('preparar', 'Por preparar', k.porPreparar, 'listos para empacar', 'surtido')}
      {tarjeta('enviar', 'Por enviar', k.porEnviar, 'preparados, sin salir', 'cola')}
      {tarjeta('camino', 'En camino', k.enCamino, k.atrasados ? `${k.atrasados} atrasado${k.atrasados === 1 ? '' : 's'}` : 'ninguno atrasado', 'seguimiento', k.atrasados ? ' pd-kpi--warn' : '')}
      {tarjeta('entregados', 'Entregados hoy', k.entregadosHoy, 'paquetes', 'entregados')}
      {tarjeta('bajos', 'Bajo en inventario', k.bajos.length, k.bajos.length ? 'en su mínimo o menos' : 'todo arriba del mínimo', 'stock', k.bajos.length ? ' pd-kpi--dang' : '')}
    </section>
  )
}

export function TableroAlmacen({ k }: { k: ReturnType<typeof useKpisAlmacen> }) {
  const { puede, ir: setScreen, verCostos } = usePuedeAbrir()
  const { data: orders } = useAllOrders()
  const { data: shipments } = useShipments()
  const corte = useCorteEntrega()
  const hoy = hoyNegocio()
  const [periodo, setPeriodo] = useState<ClavePeriodo>(() => (localStorage.getItem('rc_tablero_periodo') as ClavePeriodo | null) ?? 'semana')
  const elegir = (p: ClavePeriodo) => { setPeriodo(p); try { localStorage.setItem('rc_tablero_periodo', p) } catch { /* sin almacenamiento */ } }
  const rango = useMemo(() => rangoDe(periodo, hoy), [periodo, hoy])
  const paq = useMemo(() => resumenPaquetes(shipments, orders, rango), [shipments, orders, rango])
  const salidas = useMemo(() => proximasSalidas(k.pendientes, hoy, corte), [k.pendientes, hoy, corte])
  const [costos, setCostos] = useState<ResumenEnvios | null | 'cargando'>('cargando')
  useEffect(() => {
    if (!verCostos) return   // la auxiliar no consulta costos
    let vivo = true
    setCostos('cargando')
    void costosEnvio.resumen(rango.desde, rango.hasta).then((r) => { if (vivo) setCostos(r) })
    return () => { vivo = false }
  }, [rango.desde, rango.hasta, verCostos])
  const maxPaq = Math.max(1, ...paq.porPaqueteria.map((x) => x.paquetes))
  const etiquetaPeriodo = PERIODOS.find((p) => p.k === periodo)!.t.toLowerCase()

  const Ver = ({ a, children }: { a: string; children: React.ReactNode }) => (puede(a)
    ? <button type="button" className="tab-ver" onClick={() => setScreen(a)}>{children} <Icon name="chevronRight" /></button>
    : null)

  return (
    <div className="tablero" data-testid="tablero-almacen">
      <div className="tablero-cab">
        <h3 className="tablero-t">Envíos</h3>
        <div className="seg tablero-periodo" role="group" aria-label="Periodo">
          {PERIODOS.map((p) => (
            <button key={p.k} type="button" className={periodo === p.k ? 'active' : undefined} aria-pressed={periodo === p.k} onClick={() => elegir(p.k)} data-testid={`tab-periodo-${p.k}`}>{p.t}</button>
          ))}
        </div>
      </div>

      <div className="tablero-grid">
        {/* PAQUETES · Prägnanz: tres cifras grandes, una idea cada una. */}
        <section className="card tab-card" data-testid="tab-paquetes">
          <div className="tab-card-h"><h4>Paquetes</h4><Ver a="seguimiento">Ver en camino</Ver></div>
          <div className="tab-cifras">
            <div><b data-testid="tab-salieron">{paq.salieron}</b><span>salieron</span></div>
            <div><b data-testid="tab-entregados">{paq.entregados}</b><span>se entregaron</span></div>
            <div><b>{paq.diasPromedio == null ? '—' : paq.diasPromedio}</b><span>{paq.diasPromedio === 1 ? 'día' : 'días'} en llegar (promedio)</span></div>
          </div>
          <div className="tab-pie">{paq.salieron ? `${pl(paq.porMedio.paqueteria, 'por paquetería', 'por paquetería')} · ${pl(paq.porMedio.chofer, 'con chofer propio', 'con chofer propio')}` : `Nada salió ${periodo === 'hoy' ? 'hoy' : `en ${etiquetaPeriodo}`}.`}</div>
        </section>

        {/* POR PAQUETERÍA · Similitud: una barra por paquetería, mismo largo = misma cantidad. */}
        <section className="card tab-card" data-testid="tab-paqueterias">
          <div className="tab-card-h"><h4>Por paquetería</h4><span className="tab-sub">{pl(paq.salieron, 'paquete', 'paquetes')}</span></div>
          {paq.porPaqueteria.length === 0
            ? <div className="tab-vacio">Sin envíos {periodo === 'hoy' ? 'hoy' : `en ${etiquetaPeriodo}`}.</div>
            : <div className="tab-barras">
                {paq.porPaqueteria.map((x) => (
                  <div key={x.nombre} className="tab-barra" data-testid="tab-barra">
                    <span className="tab-barra-n">{x.nombre}</span>
                    <span className="tab-barra-pista" aria-hidden><span style={{ width: `${(x.paquetes / maxPaq) * 100}%` }} /></span>
                    <span className="tab-barra-v">{x.paquetes} <small>{Math.round((x.paquetes / Math.max(1, paq.salieron)) * 100)}%</small></span>
                  </div>
                ))}
              </div>}
        </section>

        {/* COSTOS · lo cobrado al cliente contra lo pagado; la diferencia es la cifra principal. */}
        {verCostos && <section className="card tab-card" data-testid="tab-costos">
          <div className="tab-card-h"><h4>Costos de envío</h4><Ver a="costos_envio">Ver detalle</Ver></div>
          {costos === 'cargando' ? <div className="tab-vacio">Cargando…</div>
            : costos == null ? <div className="tab-vacio">Los costos se ven con los datos reales del sistema.</div>
            : (() => {
                const pagado = costos.pagado_paqueterias + costos.gastos_ruta
                const dif = costos.cobrado_envio - pagado
                return <>
                  <div className="tab-dinero">
                    <div><span>Cobrado a clientes</span><b>{money(costos.cobrado_envio)}</b></div>
                    <div><span>Pagado a paqueterías</span><b>{money(costos.pagado_paqueterias)}</b></div>
                    <div><span>Gastos de ruta</span><b>{money(costos.gastos_ruta)}</b></div>
                    <div className={'tab-dinero-total' + (dif < 0 ? ' tab-neg' : '')}><span>{dif < 0 ? 'Nos costó de más' : 'Diferencia a favor'}</span><b data-testid="tab-diferencia">{money(Math.abs(dif))}</b></div>
                  </div>
                  {costos.guias_sin_costo > 0 && <div className="tab-pie tab-aviso">{pl(costos.guias_sin_costo, 'guía sin costo capturado', 'guías sin costo capturado')}: la diferencia puede cambiar.</div>}
                </>
              })()}
        </section>}

        {/* PRÓXIMAS SALIDAS · Continuidad: los días en orden, de lo atrasado a lo más lejano. */}
        <section className="card tab-card" data-testid="tab-salidas">
          <div className="tab-card-h"><h4>Pendientes de salir</h4><Ver a="alm_hoy">Ir a Pedidos</Ver></div>
          {salidas.length === 0 ? <div className="tab-vacio">Nada pendiente de salir.</div> : (
            <div className="tab-dias">
              {salidas.map((d) => (
                <button key={d.clave} type="button" className={'tab-dia' + (d.atrasado ? ' tab-dia--atrasado' : '')} onClick={() => setScreen('alm_hoy')} data-testid="tab-dia">
                  <b>{d.pedidos}</b><span>{d.titulo}</span>
                </button>
              ))}
            </div>
          )}
          <div className="tab-pie">{pl(k.pendientes.length, 'pedido pagado sin salir', 'pedidos pagados sin salir')}{k.caducan ? ` · ${pl(k.caducan, 'lote caduca', 'lotes caducan')} en 60 días o menos` : ''}</div>
        </section>
      </div>

      {/* BAJO EN INVENTARIO · lo que urge arriba; la barra muestra cuánto falta para el mínimo. */}
      <section className="card tab-card" data-testid="tab-bajos">
        <div className="tab-card-h"><h4>Bajo en inventario</h4><Ver a="stock">Ver inventario</Ver></div>
        {k.bajos.length === 0 ? <div className="tab-vacio">Todo está arriba de su mínimo.</div> : (
          <div className="tab-bajos">
            {k.bajos.slice(0, 8).map((p) => (
              <div key={p.id} className="tab-bajo" data-testid="tab-bajo">
                <span className="tab-bajo-n">{p.nombre}</span>
                <span className="tab-barra-pista tab-barra-pista--aviso" aria-hidden><span style={{ width: `${Math.min(100, (p.existencia / Math.max(1, p.minimo)) * 100)}%` }} /></span>
                <span className="tab-bajo-v"><b className={p.existencia === 0 ? 'tab-cero' : undefined}>{p.existencia}</b> / mín. {p.minimo}</span>
              </div>
            ))}
            {k.bajos.length > 8 && <div className="tab-pie">y {pl(k.bajos.length - 8, 'producto más', 'productos más')}</div>}
          </div>
        )}
      </section>
    </div>
  )
}
