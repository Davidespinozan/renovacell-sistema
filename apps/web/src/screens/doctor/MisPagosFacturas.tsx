// MIS PAGOS Y FACTURAS (15 dic 2026, David): el doctor ve sus pagos uno por uno (fecha, pedido, forma, autorización del
// banco en los de tarjeta en línea) y sus facturas (folio REN, estado) con descarga de PDF y XML.
// Solo lectura: la RPC mis_pagos_y_facturas devuelve únicamente lo de sus pedidos.
import React, { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '../../lib/supabase'
import { Vacio, Cargando } from '../../app/EmptyState'
import { ListaInicio } from '../home/primitives'
import { money, fmtDate } from '../../lib/format'
import { downloadCfdi, type CfdiFormat } from '../../data/ops/cfdiDownload'
import { getSnapshot } from '../../data/store/ordersStore'
import { useRoleOpcional } from '../../auth/RoleContext'
import { pedirPestana } from '../../app/Pestanas'
import { CreditCard, FileText, Landmark, Undo2 } from 'lucide-react'

export interface PagoDoctor { id: string; order_id: string; pedido: string | null; tipo: 'pago' | 'devolucion'; forma: string; importe: number; fecha: string; autorizacion: string | null; en_linea: boolean }
export interface FacturaDoctor { id: string; order_id: string; pedido: string | null; folio: string | null; uuid: string | null; total: number; fecha: string; es_parte: boolean; estado: 'vigente' | 'cancelada' | 'cancelacion_en_proceso' }
export interface PagosFacturas { pagos: PagoDoctor[]; facturas: FacturaDoctor[] }

const FORMA: Record<string, string> = { tarjeta: 'Tarjeta', transferencia: 'Transferencia', efectivo: 'Efectivo', otro: 'Otro' }
export const textoForma = (p: Pick<PagoDoctor, 'forma' | 'en_linea'>) => p.en_linea ? 'Tarjeta en línea' : (FORMA[p.forma] ?? p.forma)
const ESTADO_FACTURA: Record<FacturaDoctor['estado'], string> = { vigente: 'Vigente', cancelada: 'Cancelada', cancelacion_en_proceso: 'Cancelación en proceso' }

// Modo demostración (sin servidor): los pagos y facturas salen de los pedidos de muestra ya pagados.
function deMuestra(): PagosFacturas {
  const pagados = getSnapshot().filter((o) => o.payment_status === 'paid' && o.status !== 'cancelled')
  const tarjeta = (m: string | null) => /tarj|card/i.test(m ?? '')
  return {
    pagos: pagados.map((o) => ({ id: `pg-${o.id}`, order_id: o.id, pedido: o.external_ref, tipo: 'pago' as const, forma: tarjeta(o.payment_method) ? 'tarjeta' : 'transferencia', importe: o.total ?? 0, fecha: o.created_at, autorizacion: tarjeta(o.payment_method) ? o.payment_ref : null, en_linea: tarjeta(o.payment_method) })),
    facturas: pagados.filter((o) => o.invoice_requested && o.status === 'delivered').map((o) => ({ id: `fc-${o.id}`, order_id: o.id, pedido: o.external_ref, folio: `REN-${(o.external_ref ?? '').replace(/\D/g, '').slice(-3)}`, uuid: null, total: o.total ?? 0, fecha: o.created_at, es_parte: false, estado: 'vigente' as const })),
  }
}

async function leerPorDefecto(): Promise<PagosFacturas> {
  if (!hasSupabase) return deMuestra()
  const { data, error } = await supabase.rpc('mis_pagos_y_facturas' as never)
  if (error) throw error
  const d = (data ?? {}) as Partial<PagosFacturas>
  return { pagos: d.pagos ?? [], facturas: d.facturas ?? [] }
}

export function MisPagosFacturas({ leer = leerPorDefecto, descargar = downloadCfdi }: { leer?: () => Promise<PagosFacturas>; descargar?: (orderId: string, f: CfdiFormat, docId?: string) => Promise<boolean> }) {
  const [d, setD] = useState<PagosFacturas | null>(null)
  const [error, setError] = useState(false)
  const [bajando, setBajando] = useState<string | null>(null)
  const rol = useRoleOpcional()
  useEffect(() => { let vivo = true; leer().then((r) => { if (vivo) setD(r) }, () => { if (vivo) setError(true) }); return () => { vivo = false } }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const bajar = async (f: FacturaDoctor, formato: CfdiFormat) => {
    const k = `${f.id}-${formato}`; if (bajando) return
    setBajando(k)
    try { await descargar(f.order_id, formato, f.es_parte ? f.id : undefined) } finally { setBajando(null) }
  }

  if (error) return <Vacio icono="x" titulo="No pudimos cargar tus pagos y facturas." pista="Revisa tu conexión y vuelve a abrir esta pestaña." />
  if (!d) return <Cargando etiqueta="Cargando tus pagos y facturas…" />

  const pagado = d.pagos.reduce((t, p) => t + (p.tipo === 'devolucion' ? -p.importe : p.importe), 0)
  const vigentes = d.facturas.filter((f) => f.estado === 'vigente')

  return (
    <div className="t-pagos" data-testid="mis-pagos-facturas">
      <div className="t-pagos-cifras">
        <div className="card t-cifra"><span>Pagado en total</span><b>{money(pagado)}</b><small>{d.pagos.length === 1 ? '1 movimiento' : `${d.pagos.length} movimientos`}</small></div>
        <div className="card t-cifra"><span>Facturas vigentes</span><b>{vigentes.length}</b><small>{vigentes.length ? `por ${money(vigentes.reduce((t, f) => t + f.total, 0))}` : 'Genérala desde tu pedido'}</small></div>
        <div className="card t-cifra t-cifra--nota">
          <span>Tus datos de factura</span>
          <small>Aquí ves cada pago que has hecho y tus facturas. Descarga el PDF o el XML cuando lo necesites.</small>
          {rol && <button type="button" className="t-lado-liga" onClick={() => { pedirPestana('g_cuenta', 'mi_datos'); rol.setScreen('g_cuenta') }} data-testid="mpf-datos">Revisar mis datos de factura</button>}
        </div>
      </div>

      <div className="t-pagos-cols">
        <section className="card t-pagos-sec">
          <h3>Pagos</h3>
          {d.pagos.length === 0 ? <Vacio icono="receipt" titulo="Aún no hay pagos registrados." pista="Cuando pagues un pedido aparecerá aquí." /> : (
            <ListaInicio inicial={8} testid="mpf-pagos">
              {d.pagos.map((p) => (
                <div key={p.id} className="t-mov" data-testid="mpf-pago">
                  <span className={'t-mov-ico' + (p.tipo === 'devolucion' ? ' t-mov-ico--dev' : '')} aria-hidden="true">{p.tipo === 'devolucion' ? <Undo2 size={17} /> : p.forma === 'tarjeta' || p.en_linea ? <CreditCard size={17} /> : <Landmark size={17} />}</span>
                  <div className="t-mov-tx">
                    <div><b>{p.tipo === 'devolucion' ? 'Devolución' : textoForma(p)}</b> · pedido <span className="mono">{p.pedido ?? '—'}</span></div>
                    <small>{fmtDate(p.fecha)}{p.autorizacion && <> · autorización <span className="mono">{p.autorizacion}</span></>}</small>
                  </div>
                  <b className={'t-mov-monto' + (p.tipo === 'devolucion' ? ' t-mov-monto--dev' : '')}>{p.tipo === 'devolucion' ? '−' : ''}{money(p.importe)}</b>
                </div>
              ))}
            </ListaInicio>
          )}
        </section>

        <section className="card t-pagos-sec">
          <h3>Facturas</h3>
          {d.facturas.length === 0 ? <Vacio icono="receipt" titulo="Aún no tienes facturas." pista="Si pediste factura, aparecerá aquí cuando esté lista." /> : (
            <ListaInicio inicial={8} testid="mpf-facturas">
              {d.facturas.map((f) => (
                <div key={f.id} className="t-mov" data-testid="mpf-factura">
                  <span className="t-mov-ico" aria-hidden="true"><FileText size={17} /></span>
                  <div className="t-mov-tx">
                    <div><b className="mono">{f.folio ?? 'Factura'}</b> · pedido <span className="mono">{f.pedido ?? '—'}</span> · {money(f.total)}</div>
                    <small className={f.estado === 'vigente' ? undefined : 't-mov-mal'}>{fmtDate(f.fecha)} · {ESTADO_FACTURA[f.estado]}</small>
                    {f.uuid && <small className="mono t-mov-uuid" data-testid="mpf-uuid">Folio fiscal: {f.uuid}</small>}
                  </div>
                  <div className="t-mov-acc">
                    <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void bajar(f, 'pdf')} data-testid="mpf-pdf">{bajando === `${f.id}-pdf` ? 'Bajando…' : 'PDF'}</button>
                    <button type="button" className="btn ghost sm" disabled={!!bajando} onClick={() => void bajar(f, 'xml')} data-testid="mpf-xml">{bajando === `${f.id}-xml` ? 'Bajando…' : 'XML'}</button>
                  </div>
                </div>
              ))}
            </ListaInicio>
          )}
        </section>
      </div>
    </div>
  )
}
