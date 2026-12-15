// CS-1A.5 · Confirmación del cobro con tarjeta tras la autenticación 3DS. Envía UNA sola solicitud de pago por intento (guardas
// contra doble montaje y doble clic), y muestra el estado que decide el servidor: "Pago confirmado" SOLO cuando el intento está
// `posted` (asiento registrado). Recargar o cerrar el modal nunca dispara un segundo cargo: al volver, solo se consulta el estado.
import React, { useEffect, useRef, useState } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { csPago as csPagoReal, mensajeSeguroPago, type RespPago } from '../../data/payments/cybersourcePago'

export type FasePago = 'procesando' | 'confirmado' | 'rechazado' | 'pendiente' | 'autorizado_sin_captura' | 'recuperable' | 'consultando'
export interface DepsPago { csPago?: typeof csPagoReal }

const TEXTO: Record<FasePago, string> = {
  consultando: 'Consultando el estado de tu pago…',
  procesando: 'Procesando tu pago con el banco… no cierres esta ventana.',
  confirmado: 'Pago confirmado y registrado.',
  rechazado: 'Tu banco rechazó el pago.',
  pendiente: 'Pago pendiente de verificación. No vuelvas a intentar: te avisamos en cuanto se resuelva.',
  autorizado_sin_captura: 'Tu banco autorizó el pago, pero la captura quedó pendiente de confirmación. No se realizará otro cargo.',
  recuperable: 'No se envió ningún cargo.',
}
const faseDe = (estado: string): FasePago =>
  estado === 'posted' ? 'confirmado' : estado === 'declined' ? 'rechazado' : estado === 'authorized' ? 'autorizado_sin_captura'
  : estado === 'captured' || estado === 'unknown_requires_reconciliation' || estado === 'authz_sent' ? 'pendiente' : 'recuperable'

/** Errores del servidor ANTES de enviar la venta (sin cargo posible): el doctor puede volver a capturar la tarjeta. */
export const SIN_CARGO: readonly string[] = ['token_invalido', 'tarjeta_expirada', 'reautenticar', 'sin_autenticacion', 'estado_invalido', 'datos_incompletos', 'not_configured', 'configuracion', 'solicitud_invalida', 'pagos_en_linea_apagados']
// Un intento solo se envía UNA vez por sesión del navegador, aunque el componente se monte dos veces (StrictMode) o se recargue el modal.
const enviados = new Set<string>()
export function _reiniciarEnviadosPago(): void { enviados.clear() }

export function ConfirmacionPago({ attemptId, token, titular, amount, onFin, deps }: {
  attemptId: string
  /** Nombre y domicilio de la tarjeta (los mismos que en 3DS). */
  titular?: Record<string, string>
  /** Token transitorio en memoria; null si se está recuperando un intento ya enviado (solo consulta). */
  token: string | null
  amount: number
  onFin?: (f: FasePago, r?: RespPago) => void
  deps?: DepsPago
}) {
  const cs = deps?.csPago ?? csPagoReal
  const [fase, setFase] = useState<FasePago>(token && !enviados.has(attemptId) ? 'procesando' : 'consultando')
  const [detalle, setDetalle] = useState('')
  const [resp, setResp] = useState<RespPago | null>(null)
  const corriendo = useRef(false)

  useEffect(() => {
    if (corriendo.current) return
    corriendo.current = true
    let vivo = true
    ;(async () => {
      const yaEnviado = enviados.has(attemptId)
      let r
      if (token && !yaEnviado) { enviados.add(attemptId); setFase('procesando'); r = await cs.pagar(attemptId, token, titular) }
      else { setFase('consultando'); r = await cs.estado(attemptId) }
      if (!vivo) return
      if (!r.ok) {
        if (r.error === 'importe_cambio') { setFase('recuperable'); setDetalle(`${r.message} Saldo vigente: ${money(r.saldo_vigente ?? 0)}.`); enviados.delete(attemptId); onFin?.('recuperable'); return }
        if (r.error === 'en_proceso') { setFase('pendiente'); setDetalle(r.message); onFin?.('pendiente'); return }
        // Sin cargo (el servidor no llegó a enviar la venta): token caducado, tarjeta distinta de la autenticada, configuración, datos.
        if (SIN_CARGO.includes(r.error)) { setFase('recuperable'); setDetalle(mensajeSeguroPago(r.message)); enviados.delete(attemptId); onFin?.('recuperable'); return }
        // error tras enviar (red): no se sabe si el banco cobró → consultar, nunca reenviar
        const e = await cs.estado(attemptId)
        if (!vivo) return
        if (e.ok) { setResp(e.data); const f = faseDe(e.data.estado); setFase(f); setDetalle(mensajeSeguroPago(e.data.message)); onFin?.(f, e.data); return }
        setFase('pendiente'); setDetalle('No pudimos confirmar el resultado con el banco. Consulta tu pedido más tarde; no se enviará otro cargo.'); onFin?.('pendiente'); return
      }
      setResp(r.data); const f = faseDe(r.data.estado); setFase(f); setDetalle(mensajeSeguroPago(r.data.detalle ?? r.data.message)); onFin?.(f, r.data)
    })().catch(() => { if (vivo) { setFase('pendiente'); setDetalle('No pudimos confirmar el resultado. Consulta tu pedido más tarde; no se enviará otro cargo.'); onFin?.('pendiente') } })
    return () => { vivo = false; corriendo.current = false }
  }, [attemptId, token])   // eslint-disable-line react-hooks/exhaustive-deps

  const icono = fase === 'confirmado' ? 'check' : fase === 'rechazado' ? 'x' : fase === 'recuperable' ? 'x' : 'clock'
  const tono = fase === 'confirmado' ? { background: 'var(--ok-bg)', borderColor: 'var(--ok-line)', color: 'var(--green-deep)' }
             : fase === 'rechazado' || fase === 'recuperable' ? { background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' } : {}
  return (
    <div data-testid="cpago" data-fase={fase}>
      <div className="sysnote" style={{ marginTop: 12, ...tono }}>
        <Icon name={icono} />
        <span><b>{TEXTO[fase]}</b>{detalle && fase !== 'confirmado' && <> {detalle}</>}{fase === 'confirmado' && resp && <> Importe: <b>{money(amount)}</b>{resp.payment_status === 'paid' && <> · pedido pagado</>}</>}</span>
      </div>
      {fase === 'confirmado' && resp?.comprobante && (
        <dl className="cpago-recibo" data-testid="cpago-recibo" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', margin: '12px 0 0', padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 12, fontSize: 13 }}>
          <dt style={{ color: 'var(--ink-3)' }}>Importe</dt><dd style={{ margin: 0 }}><b>{money(amount)}</b></dd>
          {resp.comprobante.autorizacion && <><dt style={{ color: 'var(--ink-3)' }}>Autorización</dt><dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{resp.comprobante.autorizacion}</dd></>}
          {resp.comprobante.referencia && <><dt style={{ color: 'var(--ink-3)' }}>Referencia</dt><dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-all' }}>{resp.comprobante.referencia}</dd></>}
          {resp.comprobante.fecha && <><dt style={{ color: 'var(--ink-3)' }}>Fecha</dt><dd style={{ margin: 0 }}>{new Date(resp.comprobante.fecha).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mazatlan' })}</dd></>}
          <dd style={{ gridColumn: '1 / -1', margin: '4px 0 0', color: 'var(--ink-3)', fontSize: 12 }}>Guarda estos datos: con la autorización tu banco identifica el cargo.</dd>
        </dl>
      )}
    </div>
  )
}
