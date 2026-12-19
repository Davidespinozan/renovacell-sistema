// PAGOS DEL PEDIDO (28 nov 2026, dueño: «los abonos tienen que tener trazabilidad de a dónde cayó el dinero»). Cada pago
// y devolución del pedido: fecha, monto, forma, a qué cuenta (o caja) cayó y quién lo registró. Lee el libro de dinero
// (payment_entries; RLS: Dirección, Facturación y la vendedora de ese pedido).
import React, { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../lib/supabase'
import { money2, fmtDate } from '../lib/format'
import { useBankAccounts } from '../data/hooks/useBankAccounts'
import { CorregirFormaCobro } from './CorregirFormaCobro'   // CORREGIR FORMA DE PAGO (10 dic 2026)

interface Pago { id: string; value_date: string; direction: 'in' | 'out'; method: string | null; amount: number; evidence_ref: string | null; bank_account_id: string | null; recorded_by: string | null; reversal_of?: string | null; refund_id?: string | null; notes?: string | null }
const FORMA: Record<string, string> = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transferencia', stripe: 'Tarjeta en línea', cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
const CANAL: Record<string, string> = { caja: 'Caja (efectivo)', clip: 'Clip', terminal: 'Terminal BanBajío', link: 'Link BanBajío', link_clip: 'Link Clip', transferencia: 'Transferencia' }

export function PagosDelPedido({ orderId, recargar = 0, puedeCorregir = true, onCambio }: { orderId: string; recargar?: number; puedeCorregir?: boolean; onCambio?: () => void }) {
  const [pagos, setPagos] = useState<Pago[] | null>(null)
  const [corrigiendo, setCorrigiendo] = useState<Pago | null>(null)
  const [aviso, setAviso] = useState('')
  const [vuelta, setVuelta] = useState(0)
  const [nombres, setNombres] = useState<Record<string, string>>({})
  const { data: cuentas } = useBankAccounts()
  useEffect(() => {
    if (!hasSupabase) { setPagos([]); return }
    let vivo = true
    void (async () => {
      const { data } = await supabase.from('payment_entries').select('id, value_date, direction, method, amount, evidence_ref, bank_account_id, recorded_by, reversal_of, refund_id, notes').eq('order_id', orderId).order('created_at')
      if (!vivo) return
      const lista = (data ?? []) as unknown as Pago[]
      setPagos(lista.map((p) => ({ ...p, amount: Number(p.amount) })))
      const ids = [...new Set(lista.map((p) => p.recorded_by).filter(Boolean))] as string[]
      if (ids.length) { const { data: ps } = await supabase.from('profiles').select('id, full_name').in('id', ids); if (vivo) setNombres(Object.fromEntries(((ps ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]))) }
    })()
    return () => { vivo = false }
  }, [orderId, recargar, vuelta])
  if (!pagos || pagos.length === 0) return null
  const destino = (p: Pago) => {
    const canal = /canal=([a-z_]+)/.exec(p.evidence_ref ?? '')?.[1]
    // Crédito o débito (2 dic 2026, Claudia): «Terminal BanBajío · crédito».
    const tipo = /tarjeta=(credito|debito)/.exec(p.evidence_ref ?? '')?.[1]
    const medio = canal ? (CANAL[canal] ?? canal) + (tipo ? ` · ${tipo === 'credito' ? 'crédito' : 'débito'}` : '') : null
    const c = cuentas.find((x) => x.id === p.bank_account_id)
    const cuenta = c ? `${c.bank_name} ·${(c.clabe ?? c.account_number ?? '').slice(-4)}` : null
    if (canal === 'caja') return 'Caja (efectivo)'
    if (medio && cuenta) return `${medio} → ${cuenta}`
    return cuenta ?? medio ?? 'Sin cuenta registrada'
  }
  const reversados = new Set(pagos.map((p) => p.reversal_of).filter(Boolean) as string[])
  const esCorreccion = (p: Pago) => !!p.reversal_of && /^Corrección de forma de pago/.test(p.notes ?? '')
  const corregible = (p: Pago) => puedeCorregir && p.direction === 'in' && !p.reversal_of && !p.refund_id && !reversados.has(p.id) && p.method !== 'stripe'
  const nombreForma = (p: Pago) => FORMA[p.method ?? ''] ?? p.method ?? '—'
  return (
    <div className="pdp" data-testid="pagos-del-pedido">
      <div className="pdp-t">Pagos de este pedido</div>
      {pagos.map((p) => (
        // 15 dic 2026 (David: «ahí está estorbando»): cinco columnas no cabían y la cuenta, el nombre y el botón se
        // encimaban. Ahora dos renglones: monto y forma arriba; fecha, a dónde llegó y quién lo registró abajo; botón a la derecha.
        <div key={p.id} className="pdp-fila" data-testid="pago-fila">
          <div className="pdp-tx">
            <div className="pdp-l1">
              <b className="pdp-m" style={p.direction === 'out' ? { color: 'var(--danger)' } : undefined}>{p.direction === 'out' ? '−' : ''}{money2(p.amount)}</b>
              <span style={reversados.has(p.id) ? { textDecoration: 'line-through', color: 'var(--ink-3)' } : undefined}>{esCorreccion(p) ? 'Corrección' : p.direction === 'out' ? 'Devolución' : nombreForma(p)}</span>
            </div>
            <div className="pdp-l2">
              <span className="pdp-f">{fmtDate(p.value_date)}</span>
              {' · '}<span className={'pdp-d' + (destino(p) === 'Sin cuenta registrada' && !esCorreccion(p) ? ' is-sin' : '')} title={p.notes ?? undefined}>{esCorreccion(p) ? (p.notes ?? '').replace(/^Corrección de forma de pago /, '') : destino(p)}</span>
              {p.recorded_by && nombres[p.recorded_by] ? <span className="pdp-q"> · registró {nombres[p.recorded_by]}</span> : null}
            </div>
          </div>
          {corregible(p) && <button type="button" className="btn ghost sm" onClick={() => { setAviso(''); setCorrigiendo(p) }} data-testid="pago-corregir-forma">Corregir</button>}
        </div>
      ))}
      {aviso && <div className="ms" style={{ marginTop: 6, color: 'var(--green-deep)' }} data-testid="pago-corregido">{aviso}</div>}
      {corrigiendo && (
        <CorregirFormaCobro entryId={corrigiendo.id} monto={corrigiendo.amount} formaActual={nombreForma(corrigiendo)} metodo={corrigiendo.method}
          onCerrar={() => setCorrigiendo(null)}
          onListo={(msg) => { setCorrigiendo(null); setAviso(msg); setVuelta((v) => v + 1); onCambio?.() }} />
      )}
    </div>
  )
}
