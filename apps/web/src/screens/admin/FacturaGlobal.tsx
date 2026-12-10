// FACTURA GLOBAL MENSUAL A PÚBLICO EN GENERAL (26 nov 2026, dueño/Toño). Lo que nadie facturó a su nombre en el mes se
// timbra en UNA factura a público en general. Vista previa sin escribir; timbrar reserva folio y congela las ventas;
// si Facturama no contesta claro, queda «incierto» y se concilia (nunca se timbra dos veces).
// SELECCIÓN (10 dic 2026, David): ellos MARCAN qué ventas entran; la global lleva solo esas y un mes puede tener varias.
// Nada se factura solo.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileCheck2, RefreshCw } from 'lucide-react'
import { money, fmtDate } from '../../lib/format'
import { avisar, confirmar } from '../../app/dialogos'
import { cfdiTimbrado as clientePorDefecto, FORMAS_TARJETA, type RespuestaCfdi, type ClienteCfdiTimbrado } from '../../data/ops/cfdiTimbrado'
import { hoyNegocio } from '../../data/periodo'
import { useAllOrders, type OrderWithItems } from '../../data/hooks/useOrders'
import { clienteDePedido } from '../../data/mock/profiles'
import { capitalizarNombre } from '../../lib/nombres'

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const ESTADO: Record<string, { t: string; pill: string }> = {
  timbrado: { t: 'Timbrada', pill: 'p-ok' }, en_proceso: { t: 'En proceso', pill: 'p-warn' }, incierto: { t: 'Por conciliar', pill: 'p-warn' },
  fallido: { t: 'Rechazada', pill: 'p-dang' }, cancelado: { t: 'Cancelada', pill: 'p-neu' },
}
/** Mes anterior al de hoy (el que normalmente toca facturar). */
export function mesAnterior(hoy: string): { anio: number; mes: number } {
  const [y, m] = hoy.split('-').map(Number)
  return m === 1 ? { anio: y - 1, mes: 12 } : { anio: y, mes: m - 1 }
}

export function FacturaGlobal({ cliente = clientePorDefecto, pedidos = [] }: { cliente?: ClienteCfdiTimbrado; pedidos?: OrderWithItems[] }) {
  const porId = useMemo(() => new Map(pedidos.map((o) => [o.id, o])), [pedidos])
  const [marcadas, setMarcadas] = useState<string[]>([])
  const ini = mesAnterior(hoyNegocio())
  const [anio, setAnio] = useState(ini.anio)
  const [mes, setMes] = useState(ini.mes)
  const [forma, setForma] = useState<string | null>(null)
  const [r, setR] = useState<RespuestaCfdi | null>(null)
  const [cargando, setCargando] = useState(false)
  const [timbrando, setTimbrando] = useState(false)

  // La lista de elegibles se guarda aparte: la vista previa con la selección recalcula total y faltantes sin perderla.
  const [elegibles, setElegibles] = useState<NonNullable<RespuestaCfdi['elegibles']>>([])
  const pide = useRef(0)
  const cargar = async (sel: string[] = marcadas) => {
    const n = ++pide.current
    setCargando(true)
    const res = await cliente.globalPreparar(anio, mes, forma, sel)
    if (n !== pide.current) return
    setR(res); if (res.elegibles) setElegibles(res.elegibles); setCargando(false)
  }
  useEffect(() => { setMarcadas([]); void cargar([]) }, [anio, mes, forma])   // eslint-disable-line react-hooks/exhaustive-deps
  const cambiar = (sel: string[]) => { setMarcadas(sel); void cargar(sel) }
  const marcar = (id: string) => cambiar(marcadas.includes(id) ? marcadas.filter((x) => x !== id) : [...marcadas, id])
  const todas = elegibles.length > 0 && marcadas.length === elegibles.length
  const totalMarcado = elegibles.filter((e) => marcadas.includes(e.order_id)).reduce((s, e) => s + Number(e.total), 0)

  const timbrar = async () => {
    if (!r?.resumen) return
    if (!(await confirmar(`¿Timbrar una factura global de ${MESES[mes - 1]} ${anio} a público en general con las ${marcadas.length} ventas marcadas por ${money(r.resumen.total)}? Esas ventas ya no se podrán facturar a nombre del cliente. Las que no marcaste se quedan sin factura.`))) return
    setTimbrando(true)
    const t = await cliente.globalTimbrar(anio, mes, forma, marcadas)
    setTimbrando(false)
    void avisar(t.message ?? (t.status === 'timbrado' ? 'Factura global timbrada.' : 'No se pudo timbrar.'))
    setMarcadas([]); void cargar([])
  }
  const conciliar = async (id: string) => { const c = await cliente.globalConciliar(id); void avisar(c.message ?? 'Listo.'); void cargar() }

  const anios = [ini.anio - 1, ini.anio, ini.anio + 1].filter((a, i, xs) => xs.indexOf(a) === i)
  return (
    <section className="card" style={{ padding: 16 }} data-testid="factura-global">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <FileCheck2 size={18} aria-hidden />
        <h3 style={{ margin: 0, fontSize: 16 }}>Factura global del mes · público en general</h3>
        <select className="input" style={{ width: 'auto', marginLeft: 'auto' }} value={mes} onChange={(e) => setMes(Number(e.target.value))} aria-label="Mes" data-testid="fg-mes">
          {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select className="input" style={{ width: 'auto' }} value={anio} onChange={(e) => setAnio(Number(e.target.value))} aria-label="Año">
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <button type="button" className="btn ghost sm" onClick={() => void cargar()} disabled={cargando} aria-label="Actualizar"><RefreshCw size={14} /></button>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '8px 0 12px' }}>
        Marca las ventas <b>pagadas</b> del mes que nadie facturó a su nombre y que quieres meter a una factura a público en general
        (RFC XAXX010101000). Solo entran las que marques; nada se factura solo. Se emite cuando el mes ya cerró y puedes hacer más de una
        en el mismo mes. Las ventas que entren ya no se facturan al cliente.
      </p>
      {cargando && !r ? <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Revisando el mes…</div> : r && (
        <div style={{ display: 'grid', gap: 10 }}>
          {elegibles.length > 0 && (
            <div className="fg-lista" data-testid="fg-lista">
              <label className="fg-fila fg-fila--cab">
                <input type="checkbox" checked={todas} onChange={() => cambiar(todas ? [] : elegibles.map((e) => e.order_id))} data-testid="fg-todas" />
                <span>Marcar todas ({elegibles.length})</span>
              </label>
              {elegibles.map((e) => {
                const o = porId.get(e.order_id)
                return (
                  <label key={e.order_id} className={'fg-fila' + (marcadas.includes(e.order_id) ? ' fg-fila--si' : '')} data-testid="fg-venta">
                    <input type="checkbox" checked={marcadas.includes(e.order_id)} onChange={() => marcar(e.order_id)} />
                    <span className="fg-fila-tx">
                      <b>{e.folio ?? 'Venta'}{o ? ` · ${capitalizarNombre(clienteDePedido(o).name || '') || 'Cliente'}` : ''}</b>
                      <small>{o ? fmtDate(o.created_at) : ''}{o?.invoice_requested ? ' · el cliente pidió factura' : ''}</small>
                    </span>
                    <span className="mono">{money(Number(e.total))}</span>
                  </label>
                )
              })}
            </div>
          )}
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13.5 }} data-testid="fg-resumen">
            <span><b>{marcadas.length}</b> de {elegibles.length} ventas marcadas</span>
            <span>Total marcado <b className="mono">{money(totalMarcado)}</b></span>
            {r.resumen && <span>Subtotal {money(r.resumen.subtotal)} · IVA {money(r.resumen.iva)} · forma {r.resumen.forma_pago}</span>}
            {r.entorno && <span className="pill p-neu">{r.entorno === 'produccion' ? 'Facturama: producción' : 'Facturama: pruebas'}</span>}
          </div>
          {r.requiere_forma_tarjeta && (
            <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}>La mayor parte se cobró con tarjeta:
              <select className="input" style={{ width: 'auto' }} value={forma ?? ''} onChange={(e) => setForma(e.target.value || null)}>
                <option value="">elige…</option>{FORMAS_TARJETA.map((f) => <option key={f.v} value={f.v}>{f.t}</option>)}
              </select>
            </label>
          )}
          {(r.faltantes?.length ?? 0) > 0 && (
            <div className="sysnote" style={{ color: 'var(--warn)' }} data-testid="fg-faltantes">
              <b>Antes de timbrar:</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{r.faltantes!.slice(0, 12).map((f) => <li key={f}>{f}</li>)}</ul>
              {r.faltantes!.length > 12 && <div>… y {r.faltantes!.length - 12} más.</div>}
            </div>
          )}
          <div>
            <button type="button" className="btn" disabled={!r.listo || timbrando || !r.configurado || !marcadas.length} onClick={() => void timbrar()} data-testid="fg-timbrar">
              {timbrando ? 'Timbrando…' : `Timbrar global con ${marcadas.length} venta${marcadas.length === 1 ? '' : 's'}`}
            </button>
            {r.listo && !r.configurado && <span style={{ marginLeft: 8, fontSize: 12.5, color: 'var(--ink-3)' }}>Falta conectar Facturama.</span>}
          </div>
          {(r.globales?.length ?? 0) > 0 && (
            <div style={{ marginTop: 6 }} data-testid="fg-historial">
              <div className="eyebrow">Facturas globales emitidas</div>
              {r.globales!.map((g) => (
                <div key={g.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                  <b>{MESES[g.mes - 1]} {g.anio}</b>
                  <span className="mono">{g.serie}-{g.folio}</span>
                  <span className={'pill ' + (ESTADO[g.status]?.pill ?? 'p-neu')}>{ESTADO[g.status]?.t ?? g.status}</span>
                  <span>{g.pedidos} ventas · {money(g.total ?? 0)}</span>
                  <span style={{ color: 'var(--ink-3)' }}>{fmtDate(g.created_at)}</span>
                  {g.uuid && <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{g.uuid}</span>}
                  {g.status === 'fallido' && g.error_message && <span style={{ color: 'var(--danger)' }}>{g.error_message}</span>}
                  {(g.status === 'incierto' || g.status === 'en_proceso') && <button type="button" className="btn ghost sm" onClick={() => void conciliar(g.id)}>Conciliar con Facturama</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** PESTAÑA «Factura global» (10 dic 2026, David: «la facturación del mes pudiéramos convertirla en una pestaña aparte»). */
export function FacturaGlobalPantalla() {
  const { data: pedidos } = useAllOrders()
  return <FacturaGlobal pedidos={pedidos} />
}
