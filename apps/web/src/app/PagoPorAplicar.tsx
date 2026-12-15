// USAR EL PAGO DE UN PEDIDO CANCELADO (15 dic 2026, David). Cuando un pedido pagado se cancela y se vuelve a capturar,
// el pago NO se registra otra vez: el pedido nuevo ofrece pasar el dinero del cancelado (mismo cliente).
import React, { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { money, fmtDate } from '../lib/format'
import { leerPagosPorAplicar, pasarPago, type PagoPorAplicar as Pago } from '../data/ops/revisionEconomica'
import { confirmar } from './dialogos'

export function PagoPorAplicar({ orderId, folio, saldo, onCambio }: { orderId: string; folio: string; saldo: number; onCambio?: () => void }) {
  const [pagos, setPagos] = useState<Pago[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  useEffect(() => {
    if (saldo <= 0.009) { setPagos([]); return }
    let vivo = true
    void leerPagosPorAplicar(orderId).then((p) => { if (vivo) setPagos(p) })
    return () => { vivo = false }
  }, [orderId, saldo])
  if (!pagos.length && !msg) return null
  const usar = async (p: Pago) => {
    if (!(await confirmar(`Usar los ${money(p.dinero)} que el cliente pagó en ${p.folio} (cancelado) para ${folio}. No se registra dinero nuevo: el pago pasa de un pedido al otro.`, { aceptar: 'Usar ese pago' }))) return
    setBusy(true); setMsg(null)
    const r = await pasarPago({ desde: p.order_id, hacia: orderId, modo: 'pasar', motivo: `Se recapturó ${p.folio} como ${folio}` })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, t: r.error }); return }
    setMsg({ ok: true, t: `Listo: ${money(r.monto)} pasaron de ${p.folio}.${r.queda > 0.009 ? ` En ${p.folio} quedan ${money(r.queda)}.` : ''}` })
    setPagos((xs) => xs.filter((x) => x.order_id !== p.order_id))
    onCambio?.()
  }
  return (
    <div className="sysnote" style={{ display: 'grid', gap: 8, marginTop: 8 }} data-testid="pago-por-aplicar">
      {pagos.map((p) => (
        <div key={p.order_id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 200 }}>Este cliente pagó <b>{money(p.dinero)}</b> en <b className="mono">{p.folio}</b>, que se canceló el {fmtDate(p.fecha)}. Si este pedido lo reemplaza, usa ese pago en lugar de registrarlo otra vez.</span>
          <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void usar(p)} data-testid="usar-pago-cancelado"><ArrowRight size={14} /> Usar el pago de {p.folio}</button>
        </div>
      ))}
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 13, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }}>{msg.t}</div>}
    </div>
  )
}

// Al cancelar un pedido que ya tiene pago: ¿se va a volver a capturar? Si sí, el pago NO se registra otra vez.
export const MARCA_RECAPTURA = ' · se va a volver a capturar (el pago pasa al pedido nuevo)'
export function PreguntaRecaptura({ cobrado, folio, valor, onCambio }: { cobrado: number; folio: string; valor: boolean | null; onCambio: (v: boolean) => void }) {
  if (cobrado <= 0.009) return null
  return (
    <div className="sysnote" style={{ display: 'grid', gap: 8, marginTop: 12 }} data-testid="pregunta-recaptura">
      <span>Este pedido ya tiene <b>{money(cobrado)}</b> pagados. ¿Lo vas a volver a capturar?</span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className={'fchip' + (valor === true ? ' on' : '')} onClick={() => onCambio(true)} data-testid="recaptura-si">Sí, lo voy a capturar de nuevo</button>
        <button type="button" className={'fchip' + (valor === false ? ' on' : '')} onClick={() => onCambio(false)} data-testid="recaptura-no">No, hay que devolverle el dinero</button>
      </div>
      {valor === true && <span style={{ fontSize: 13 }}><b>No registres el pago otra vez.</b> En el pedido nuevo sale «Usar el pago de {folio}»: con eso el dinero pasa solo.</span>}
      {valor === false && <span style={{ fontSize: 13 }}>Dirección autoriza la devolución en Cobros › Revisión económica.</span>}
    </div>
  )
}
