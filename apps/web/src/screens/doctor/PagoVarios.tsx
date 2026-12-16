// ESTADO DE CUENTA + UNA TRANSFERENCIA PARA VARIOS PEDIDOS (16 dic 2026, David · auditoría del portal del doctor).
// El doctor elige qué pedidos cubre su transferencia; se avisa UN aviso por pedido (report-transfer, uno por pedido con su saldo
// y el mismo comprobante) para que Facturación los valide como siempre. op_id estable por pedido: reintentar no duplica.
import React, { useMemo, useRef, useState } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { hasSupabase, supabase } from '../../lib/supabase'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'

export interface PedidoPorPagar { id: string; folio: string; saldo: number }

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file) })
}
const nuevoId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)

type Enviar = (body: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>
const enviarPorDefecto: Enviar = async (body) => {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el sistema.' }
  const { error } = await supabase.functions.invoke('report-transfer', { body })
  if (!error) return { ok: true }
  try { const b = await (error as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json?.(); return { ok: false, error: b?.error ?? 'No se pudo registrar.' } } catch { return { ok: false, error: 'No se pudo registrar.' } }
}

export function PagoVarios({ pedidos, onClose, enviar = enviarPorDefecto }: { pedidos: PedidoPorPagar[]; onClose: () => void; enviar?: Enviar }) {
  const { data: bankAll } = useBankAccounts()
  const banks = bankAll.filter((b) => b.active).sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.display_order - b.display_order)
  const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(pedidos.map((p) => p.id)))
  const [bankId, setBankId] = useState('')
  const [proof, setProof] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [listo, setListo] = useState<string[] | null>(null)
  const ops = useRef(new Map<string, string>())   // op_id por pedido, estable mientras la ventana esté abierta
  const sel = pedidos.filter((p) => elegidos.has(p.id))
  const total = useMemo(() => sel.reduce((s, p) => s + p.saldo, 0), [sel])
  const banco = banks.find((b) => b.id === bankId) ?? (banks.length === 1 ? banks[0] : null)
  const folios = sel.map((p) => p.folio).join(', ')

  const alternar = (id: string) => setElegidos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const avisar = async () => {
    if (!sel.length) { setError('Elige al menos un pedido.'); return }
    if (banks.length > 1 && !banco) { setError('Selecciona a qué cuenta transferiste.'); return }
    setBusy(true); setError(null)
    const hechos: string[] = []; const fallas: string[] = []
    for (const p of sel) {
      if (!ops.current.has(p.id)) ops.current.set(p.id, nuevoId())
      const r = await enviar({ orderId: p.id, opId: ops.current.get(p.id), reference: folios, proof, method: 'transferencia', amount: p.saldo, bank_account_id: banco?.id ?? null })
      if (r.ok) hechos.push(p.folio); else fallas.push(`${p.folio}: ${r.error ?? 'no se pudo'}`)
    }
    setBusy(false)
    if (fallas.length) { setError(`No se registró: ${fallas.join(' · ')}. Vuelve a intentar; lo ya avisado no se duplica.`); if (hechos.length) setListo(hechos); return }
    setListo(hechos)
    void import('../../data/store/refrescar').then((m) => m.refrescarDatos()).catch(() => {})
  }

  return (
    <div className="overlay" onClick={busy ? undefined : onClose} data-testid="pago-varios">
      <div className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3 className="mtitle">Pagar varios pedidos</h3><div className="ms">Una sola transferencia por lo que debes</div></div>
          <button className="mclose" type="button" onClick={onClose} disabled={busy}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          {listo && !error ? (
            <div className="sysnote" style={{ background: 'var(--ok-bg)', borderColor: 'var(--ok-line)', color: 'var(--green-deep)' }} data-testid="pago-varios-listo">
              <Icon name="check" /><span>Recibimos tu aviso de transferencia para {listo.join(', ')}. En cuanto verifiquemos que el dinero llegó, tus pedidos pasan a preparación y te avisamos.</span>
            </div>
          ) : (
            <>
              <div className="ms" style={{ color: 'var(--ink-3)' }}>Elige los pedidos que cubre tu transferencia:</div>
              <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                {pedidos.map((p) => (
                  <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', border: '1px solid var(--line)', borderRadius: 10, cursor: 'pointer' }} data-testid="pago-varios-pedido">
                    <input type="checkbox" checked={elegidos.has(p.id)} onChange={() => alternar(p.id)} />
                    <span className="mono" style={{ flex: 1 }}>{p.folio}</span>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>{money(p.saldo)}</b>
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 15 }}>
                <span>Total a transferir</span><b data-testid="pago-varios-total" style={{ fontVariantNumeric: 'tabular-nums' }}>{money(total)}</b>
              </div>
              {sel.length > 0 && <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 4 }}>Pon como referencia: <b className="mono">{folios}</b></div>}
              {banks.length === 0 ? (
                <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 10 }}>Los datos bancarios los confirma Renovacell; escríbenos por el chat para recibirlos.</div>
              ) : (
                <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                  {banks.map((b) => {
                    const activo = banco?.id === b.id
                    return (
                      <label key={b.id} style={{ border: '1px solid ' + (activo ? 'var(--green, #2f9e69)' : 'var(--line)'), background: activo ? 'var(--ok-bg)' : 'var(--cp-surface)', borderRadius: 11, padding: '10px 12px', cursor: banks.length > 1 ? 'pointer' : 'default', fontSize: 12.5, lineHeight: 1.7 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {banks.length > 1 && <input type="radio" name="banco-varios" checked={activo} onChange={() => setBankId(b.id)} />}
                          <b>{b.bank_name}</b>
                        </div>
                        Beneficiario: <b>{b.beneficiary_name}</b>{b.clabe && <><br />CLABE: <b className="mono">{b.clabe}</b></>}{b.account_number && <><br />Cuenta: <b className="mono">{b.account_number}</b></>}
                      </label>
                    )
                  })}
                </div>
              )}
              <label style={{ display: 'block', marginTop: 12 }}>
                <span className="ms" style={{ color: 'var(--ink-3)' }}>Adjunta el comprobante (opcional · agiliza la confirmación)</span>
                <input type="file" accept="image/*,application/pdf" style={{ display: 'block', marginTop: 6, fontSize: 12.5 }} onChange={async (e) => { const f = e.target.files?.[0]; if (f) setProof(await fileToDataUrl(f)) }} />
              </label>
            </>
          )}
          {error && <div className="sysnote" style={{ marginTop: 12, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="pago-varios-error"><Icon name="x" /><span>{error}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>{listo && !error ? 'Cerrar' : 'Cancelar'}</button>
            {!(listo && !error) && <button className="btn" type="button" onClick={() => void avisar()} disabled={busy || !sel.length} data-testid="pago-varios-avisar"><Icon name="check" /> {busy ? 'Enviando…' : 'Ya realicé la transferencia'}</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
