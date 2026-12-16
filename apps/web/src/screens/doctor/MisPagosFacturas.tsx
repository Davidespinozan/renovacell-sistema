// MIS PAGOS Y FACTURAS (15 dic 2026, David): el doctor ve sus pagos uno por uno (fecha, pedido, forma, autorización del
// banco en los de tarjeta en línea) y sus facturas (folio REN, estado) con descarga de PDF y XML.
// Solo lectura: la RPC mis_pagos_y_facturas devuelve únicamente lo de sus pedidos.
import React, { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '../../lib/supabase'
import { Vacio, Cargando } from '../../app/EmptyState'
import { ListaInicio } from '../home/primitives'
import { money, fmtDate } from '../../lib/format'
import { downloadCfdi, type CfdiFormat } from '../../data/ops/cfdiDownload'

export interface PagoDoctor { id: string; order_id: string; pedido: string | null; tipo: 'pago' | 'devolucion'; forma: string; importe: number; fecha: string; autorizacion: string | null; en_linea: boolean }
export interface FacturaDoctor { id: string; order_id: string; pedido: string | null; folio: string | null; uuid: string | null; total: number; fecha: string; es_parte: boolean; estado: 'vigente' | 'cancelada' | 'cancelacion_en_proceso' }
export interface PagosFacturas { pagos: PagoDoctor[]; facturas: FacturaDoctor[] }

const FORMA: Record<string, string> = { tarjeta: 'Tarjeta', transferencia: 'Transferencia', efectivo: 'Efectivo', otro: 'Otro' }
export const textoForma = (p: Pick<PagoDoctor, 'forma' | 'en_linea'>) => p.en_linea ? 'Tarjeta en línea' : (FORMA[p.forma] ?? p.forma)
const ESTADO_FACTURA: Record<FacturaDoctor['estado'], string> = { vigente: 'Vigente', cancelada: 'Cancelada', cancelacion_en_proceso: 'Cancelación en proceso' }

async function leerPorDefecto(): Promise<PagosFacturas> {
  if (!hasSupabase) return { pagos: [], facturas: [] }
  const { data, error } = await supabase.rpc('mis_pagos_y_facturas' as never)
  if (error) throw error
  const d = (data ?? {}) as Partial<PagosFacturas>
  return { pagos: d.pagos ?? [], facturas: d.facturas ?? [] }
}

export function MisPagosFacturas({ leer = leerPorDefecto, descargar = downloadCfdi }: { leer?: () => Promise<PagosFacturas>; descargar?: (orderId: string, f: CfdiFormat, docId?: string) => Promise<boolean> }) {
  const [d, setD] = useState<PagosFacturas | null>(null)
  const [error, setError] = useState(false)
  const [bajando, setBajando] = useState<string | null>(null)
  useEffect(() => { let vivo = true; leer().then((r) => { if (vivo) setD(r) }, () => { if (vivo) setError(true) }); return () => { vivo = false } }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const bajar = async (f: FacturaDoctor, formato: CfdiFormat) => {
    const k = `${f.id}-${formato}`; if (bajando) return
    setBajando(k)
    try { await descargar(f.order_id, formato, f.es_parte ? f.id : undefined) } finally { setBajando(null) }
  }

  if (error) return <Vacio icono="x" titulo="No pudimos cargar tus pagos y facturas." pista="Revisa tu conexión y vuelve a abrir esta pestaña." />
  if (!d) return <Cargando etiqueta="Cargando tus pagos y facturas…" />

  return (
    <div className="grid" style={{ gap: 16 }} data-testid="mis-pagos-facturas">
      <p className="ms" style={{ margin: 0, color: 'var(--ink-3)' }}>Aquí ves cada pago que has hecho y tus facturas. Descarga el PDF o el XML cuando lo necesites.</p>

      <section className="grid" style={{ gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Pagos</h3>
        {d.pagos.length === 0 ? <Vacio icono="receipt" titulo="Aún no hay pagos registrados." pista="Cuando pagues un pedido aparecerá aquí." /> : (
          <ListaInicio testid="mpf-pagos">
            {d.pagos.map((p) => (
              <div key={p.id} className="taskrow" data-testid="mpf-pago" style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div><b>{p.tipo === 'devolucion' ? 'Devolución' : textoForma(p)}</b> · pedido <span className="mono">{p.pedido ?? '—'}</span></div>
                  <div className="ms" style={{ color: 'var(--ink-3)' }}>{fmtDate(p.fecha)}{p.autorizacion && <> · autorización <span className="mono">{p.autorizacion}</span></>}</div>
                </div>
                <b style={{ fontVariantNumeric: 'tabular-nums', color: p.tipo === 'devolucion' ? 'var(--danger)' : undefined }}>{p.tipo === 'devolucion' ? '−' : ''}{money(p.importe)}</b>
              </div>
            ))}
          </ListaInicio>
        )}
      </section>

      <section className="grid" style={{ gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Facturas</h3>
        {d.facturas.length === 0 ? <Vacio icono="receipt" titulo="Aún no tienes facturas." pista="Si pediste factura, aparecerá aquí cuando esté lista." /> : (
          <ListaInicio testid="mpf-facturas">
            {d.facturas.map((f) => (
              <div key={f.id} className="taskrow" data-testid="mpf-factura" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <div><b className="mono">{f.folio ?? 'Factura'}</b> · pedido <span className="mono">{f.pedido ?? '—'}</span> · {money(f.total)}</div>
                  <div className="ms" style={{ color: f.estado === 'vigente' ? 'var(--ink-3)' : 'var(--danger)' }}>{fmtDate(f.fecha)} · {ESTADO_FACTURA[f.estado]}</div>
                  {f.uuid && <div className="ms mono" style={{ color: 'var(--ink-3)', fontSize: 11, wordBreak: 'break-all' }} data-testid="mpf-uuid">Folio fiscal: {f.uuid}</div>}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void bajar(f, 'pdf')} data-testid="mpf-pdf">{bajando === `${f.id}-pdf` ? 'Bajando…' : 'PDF'}</button>
                  <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void bajar(f, 'xml')} data-testid="mpf-xml">{bajando === `${f.id}-xml` ? 'Bajando…' : 'XML'}</button>
                </div>
              </div>
            ))}
          </ListaInicio>
        )}
      </section>
    </div>
  )
}
