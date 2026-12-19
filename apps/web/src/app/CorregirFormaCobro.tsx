// CORREGIR FORMA DE PAGO DE UN COBRO (10 dic 2026, David). Si en la venta se capturó mal cómo pagó el cliente (p. ej.
// transferencia y fue tarjeta), se corrige aquí y la factura que aún no se timbra sale con la forma correcta.
// MONTO (19 dic 2026, Roberto, S330931: «deja corregir forma pero no monto»; capturó $2,400 en efectivo y fueron $1,800):
// la misma ventana corrige también cuánto fue. Si solo cambia el monto, la forma se queda como estaba.
// El servidor no edita el cobro: lo reversa y lo vuelve a registrar con la forma correcta, con el motivo (trazabilidad).
import React, { useState } from 'react'
import { X } from 'lucide-react'
import { hasSupabase, supabase } from '../lib/supabase'
import { newOpId } from '../data/ops/w1Command'
import { money2 } from '../lib/format'
import { useBankAccounts } from '../data/hooks/useBankAccounts'
import { TIPOS_TARJETA, type TipoTarjeta } from '../data/ops/cobro'

type Forma = 'efectivo' | 'transferencia' | 'tarjeta'
type Canal = 'terminal' | 'clip' | 'link'
const FORMAS: Array<[Forma, string]> = [['efectivo', 'Efectivo'], ['transferencia', 'Transferencia'], ['tarjeta', 'Tarjeta']]
const CANALES: Array<[Canal, string]> = [['terminal', 'Terminal'], ['clip', 'Clip'], ['link', 'Link de pago']]

export interface ResultadoCorreccion { antes: string; despues: string; factura_timbrada: boolean; factura_en_partes: boolean; facturas_actualizadas: number; saldo?: number | null }

export async function corregirFormaCobro(opId: string, entryId: string, cobro: Record<string, unknown>, motivo: string): Promise<{ ok: true; r: ResultadoCorreccion } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await supabase.rpc('corregir_forma_cobro' as never, { p_op_id: opId, p_entry_id: entryId, p_cobro: cobro, p_motivo: motivo } as never)
  if (error) {
    const m = error.message ?? ''
    const i = m.indexOf(':')
    return { ok: false, error: /^[A-Z_]+:/.test(m) && i > 0 ? m.slice(i + 1).trim() : 'No se pudo corregir. Intenta de nuevo.' }
  }
  return { ok: true, r: data as unknown as ResultadoCorreccion }
}

export function textoResultado(r: ResultadoCorreccion): string {
  const debe = Number(r.saldo ?? 0) > 0.009 ? ` El pedido ahora debe ${money2(Number(r.saldo))}.` : ''
  const base = `Listo: el cobro quedó como ${r.despues} (antes ${r.antes}).${debe}`
  if (r.factura_timbrada) return `${base} La factura ya estaba timbrada y no cambia: para que diga la forma correcta hay que cancelarla y volver a facturar.`
  if (r.factura_en_partes) return `${base} La factura está dividida en partes: corrige la forma en cada parte antes de timbrar.`
  if (r.facturas_actualizadas > 0) return `${base} La factura pendiente ya toma la forma corregida.`
  return `${base} Cuando se facture saldrá con esta forma.`
}

export function CorregirFormaCobro({ entryId, monto, formaActual, metodo = null, onListo, onCerrar, corregir = corregirFormaCobro }: {
  entryId: string; monto: number; formaActual: string; /** forma guardada (efectivo, transferencia…): si solo cambia el monto, se queda. */ metodo?: string | null
  onListo: (msg: string) => void; onCerrar: () => void; corregir?: typeof corregirFormaCobro
}) {
  const { data: cuentasTodas } = useBankAccounts()
  const cuentas = cuentasTodas.filter((c) => c.active)
  const principal = cuentas.find((c) => c.is_default) ?? cuentas[0] ?? null
  const banbajio = cuentas.find((c) => /baj[ií]o/i.test(c.bank_name)) ?? null
  // Efectivo y transferencia vienen ya marcados (para corregir solo el monto); tarjeta pide otra vez dónde y de qué tipo.
  const [forma, setForma] = useState<Forma | null>(metodo === 'efectivo' || metodo === 'transferencia' ? metodo : null)
  const [montoTxt, setMontoTxt] = useState(String(monto))
  const [canal, setCanal] = useState<Canal | null>(null)
  const [tipo, setTipo] = useState<TipoTarjeta | null>(null)
  const [cuenta, setCuenta] = useState<string>('')
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [opId] = useState(newOpId)
  const motivoOk = motivo.trim().length >= 10
  const nuevoMonto = Math.round(Number(montoTxt.replace(/[$,\s]/g, '')) * 100) / 100
  const montoOk = Number.isFinite(nuevoMonto) && nuevoMonto > 0
  const cambiaMonto = montoOk && Math.abs(nuevoMonto - monto) > 0.009
  const falta = !montoOk ? 'Escribe cuánto pagó realmente.' : !forma ? 'Elige cómo pagó realmente.' : forma === 'tarjeta' && !canal ? 'Elige dónde se pasó la tarjeta.' : forma === 'tarjeta' && !tipo ? 'Elige crédito o débito.' : !motivoOk ? 'Escribe qué pasó (al menos 10 letras).' : null

  const elegirForma = (f: Forma) => {
    setForma(f); setErr('')
    if (f === 'transferencia') setCuenta(principal?.id ?? '')
    if (f !== 'tarjeta') { setCanal(null); setTipo(null) }
  }
  const elegirCanal = (c: Canal) => { setCanal(c); setCuenta((c === 'clip' ? principal?.id : banbajio?.id) ?? '') }

  const guardar = async () => {
    if (falta || busy || !forma) return
    setBusy(true); setErr('')
    const cobro: Record<string, unknown> = { forma }
    if (forma === 'transferencia') cobro.cuenta = cuenta || null
    if (forma === 'tarjeta') { cobro.canal = canal; cobro.tipo_tarjeta = tipo; cobro.cuenta = cuenta || null }
    if (cambiaMonto) cobro.monto = nuevoMonto
    const r = await corregir(opId, entryId, cobro, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    onListo(textoResultado(r.r))
  }

  const pill = (activo: boolean): React.CSSProperties => ({ padding: '8px 14px', borderRadius: 999, border: '1px solid ' + (activo ? 'var(--green-deep, #0f5132)' : 'var(--line)'), background: activo ? 'var(--green-bg, #e8f3ec)' : 'var(--cp-surface, #fff)', fontWeight: activo ? 700 : 500, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 })
  const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14, marginBottom: 6 }

  return (
    <div className="overlay" onClick={busy ? undefined : onCerrar} style={{ zIndex: 110 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }} data-testid="corregir-forma-cobro">
        <div className="mhead">
          <div>
            <h3>Corregir pago</h3>
            <div className="ms">Cobro de {money2(monto)} registrado como {formaActual}</div>
          </div>
          <button className="mclose" type="button" onClick={onCerrar} disabled={busy} aria-label="Cerrar"><X size={16} /></button>
        </div>
        <div className="mbody">
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>Corrige cuánto pagó o cómo pagó. Se guarda quién lo corrigió y por qué, y la factura que aún no se timbra sale con lo correcto.</div>
          <label style={lbl} htmlFor="cfc-monto">¿Cuánto pagó realmente?</label>
          <input id="cfc-monto" className="mod-input" inputMode="decimal" value={montoTxt} onChange={(e) => { setMontoTxt(e.target.value); setErr('') }} data-testid="cfc-monto" />
          {cambiaMonto && <div className="ms" style={{ marginTop: 4, color: 'var(--ink-2)' }} data-testid="cfc-monto-aviso">Antes {money2(monto)}, ahora {money2(nuevoMonto)}.{nuevoMonto < monto ? ' Si con esto el pedido queda debiendo, aparece en «Cobrar pedidos».' : ''}</div>}
          <label style={lbl}>¿Cómo pagó realmente?</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {FORMAS.map(([f, t]) => <button key={f} type="button" style={pill(forma === f)} onClick={() => elegirForma(f)} data-testid={`cfc-forma-${f}`}>{t}</button>)}
          </div>
          {forma === 'tarjeta' && (
            <>
              <label style={lbl}>¿Dónde se pasó?</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {CANALES.map(([c, t]) => <button key={c} type="button" style={pill(canal === c)} onClick={() => elegirCanal(c)} data-testid={`cfc-canal-${c}`}>{t}</button>)}
              </div>
              <label style={lbl}>Tipo de tarjeta</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {TIPOS_TARJETA.map(([t, txt]) => <button key={t} type="button" style={pill(tipo === t)} onClick={() => setTipo(t)} data-testid={`cfc-tipo-${t}`}>{txt}</button>)}
              </div>
            </>
          )}
          {(forma === 'transferencia' || forma === 'tarjeta') && cuentas.length > 0 && (
            <>
              <label style={lbl} htmlFor="cfc-cuenta">¿A qué cuenta cayó?</label>
              <select id="cfc-cuenta" className="mod-input" value={cuenta} onChange={(e) => setCuenta(e.target.value)} data-testid="cfc-cuenta">
                <option value="">Sin cuenta</option>
                {cuentas.map((c) => <option key={c.id} value={c.id}>{c.bank_name} ·{(c.clabe ?? c.account_number ?? '').slice(-4)}</option>)}
              </select>
            </>
          )}
          <label style={lbl} htmlFor="cfc-motivo">¿Qué pasó?</label>
          <input id="cfc-motivo" className="mod-input" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. se capturó $2,400 y fueron $1,800 en efectivo" data-testid="cfc-motivo" />
          {err && <div className="ms" style={{ color: 'var(--danger)', marginTop: 10 }} data-testid="cfc-error">{err}</div>}
          {falta && !err && <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 10 }}>{falta}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button className="btn ghost" type="button" onClick={onCerrar} disabled={busy}>Cancelar</button>
          <button className="btn" type="button" onClick={guardar} disabled={!!falta || busy} data-testid="cfc-guardar">{busy ? 'Guardando…' : 'Guardar corrección'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
