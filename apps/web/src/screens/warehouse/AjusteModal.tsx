// Corregir conteo de un lote: el almacenista teclea el CONTEO FÍSICO real y el sistema
// calcula la diferencia (sobrante o faltante) y escribe UN movimiento 'ajuste' con motivo
// → queda en la trazabilidad. Antes solo se podía RESTAR (merma) o crear un lote nuevo
// (entrada); no había forma de corregir hacia arriba ni de cuadrar un conteo mal capturado.
import React, { useState } from 'react'
import { Icon } from '../../app/icons'
import { ajustarLote } from '../../data/store/lotsStore'
import { useOpId } from '../../data/hooks/useOpId'
import { toast } from '../../app/Toast'
import { PENDIENTE_AUTORIZACION, TEXTO_ENVIADA, recargarAutorizaciones } from '../../data/ops/autorizacionesInv'
import { useRole } from '../../auth/RoleContext'
import { hasSupabase } from '../../lib/supabase'
import { aInterno, aVista, cantidadVista, esMediaCaja } from '../../lib/cajas'

const MOTIVOS = ['Conteo físico', 'Entrada mal capturada', 'Devolución no registrada', 'Otro']
const PISTA = 'Ej. conté 0 en anaquel; el S295882-2 se surtió sin producto'

export function AjusteModal({ lot, onClose }: {
  lot: { id: string; lot_code: string; quantity: number; producto?: string; unit?: string | null }
  onClose: () => void
}) {
  // CAJAS-MEDIOS: en media caja se cuenta y escribe en cajas (acepta ½); el delta se calcula en internas.
  const mc = esMediaCaja(lot)
  const u = (n: number) => (mc ? cantidadVista(lot, n) : `${n} u`)
  const [real, setReal] = useState<string>(String(aVista(lot, lot.quantity)))
  const [motivo, setMotivo] = useState(MOTIVOS[0])
  const [detalle, setDetalle] = useState('')
  const detalleOk = detalle.trim().length >= 10
  const realN = mc ? aInterno(lot, Number(real) || 0) : Math.max(0, Math.floor(Number(real) || 0))
  const delta = realN - lot.quantity
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { opId } = useOpId()
  const { role } = useRole()
  // W1 · D-06: el ajuste NEGATIVO lo registra Almacén (inmediato, auditado); el POSITIVO
  // (crea stock) es solo de Dirección — el servidor lo impone igual.
  const pideAutorizacion = hasSupabase && role !== 'admin'   // 10 dic 2026: Almacén pide autorización a Dirección
  const positivoBloqueado = hasSupabase && delta > 0 && role !== 'admin' && role !== 'warehouse'   // Almacén también registra sobrantes

  const aplicar = async () => {
    if (delta === 0 || busy || positivoBloqueado || !detalleOk) return
    setBusy(true); setErr(null)
    const r = await ajustarLote({ op_id: opId, lot_id: lot.id, delta, kind: 'ajuste', reason: `${motivo} · ${lot.lot_code} · ${detalle.trim()}` })
    setBusy(false)
    if (!r.ok) { setErr(r.error ?? 'No se pudo ajustar.'); return }
    // AUTORIZACIÓN (10 dic 2026): si lo pidió Almacén queda esperando a Dirección.
    if (r.status === PENDIENTE_AUTORIZACION) { toast(TEXTO_ENVIADA, 'info'); recargarAutorizaciones() }
    onClose()
  }

  const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
  const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Corregir conteo</h3><div className="ms">{lot.producto ? `${lot.producto} · ` : ''}Lote {lot.lot_code} · sistema marca {u(lot.quantity)}</div></div>
          <button className="mclose" type="button" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Motivo</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>
            {MOTIVOS.map((m) => (
              <button key={m} type="button" onClick={() => setMotivo(m)} className={'fchip' + (motivo === m ? ' on' : '')}>{m}</button>
            ))}
          </div>

          {/* TRAZABILIDAD (10 dic 2026, David): cada movimiento dice qué pasó, para que nadie se pregunte después. */}
          <label style={label}>¿Qué pasó?</label>
          <input style={input} value={detalle} maxLength={240} onChange={(e) => setDetalle(e.target.value)} placeholder={PISTA} data-testid="inv-detalle" />
          {!detalleOk && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>Obligatorio: queda en la trazabilidad del lote para que cualquiera sepa por qué se hizo.</div>}
          <label style={label}>Conteo físico real</label>
          <input style={input} type="number" min={0} step={mc ? 0.5 : 1} value={real} onChange={(e) => setReal(e.target.value)} />
          {delta !== 0 && (
            <div style={{ fontSize: 12.5, marginTop: 8, color: delta > 0 ? 'var(--green-deep)' : 'var(--danger)' }}>
              {delta > 0 ? `Sobran ${u(delta)} — se sumarán al lote.` : `Faltan ${u(-delta)} — se restarán del lote.`}
            </div>
          )}

          {positivoBloqueado && <div className="sysnote" style={{ marginTop: 12 }}><span>Un ajuste que <b>suma</b> unidades lo registra <b>Dirección</b>. Pídeselo con el conteo.</span></div>}
          {pideAutorizacion && !positivoBloqueado && <div className="sysnote" style={{ marginTop: 12 }} data-testid="inv-pide-autorizacion"><span>La corrección la <b>autoriza Dirección</b>: se manda como solicitud y el inventario cambia cuando la aprueben.</span></div>}
          {err && <div className="sysnote" role="alert" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" onClick={aplicar} disabled={delta === 0 || busy || positivoBloqueado || !detalleOk} style={delta === 0 || busy || positivoBloqueado || !detalleOk ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
              <Icon name="check" /> {busy ? 'Registrando…' : err ? 'Reintentar' : pideAutorizacion ? `Pedir autorización (a ${u(realN)})` : `Ajustar a ${u(realN)}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
