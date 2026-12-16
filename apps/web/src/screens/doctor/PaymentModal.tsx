// Modal de PAGO del Portal del Doctor. Cobra por tarjeta (proveedor) o registra que el
// cliente ya transfirió.
//
// W2 · una transferencia INFORMADA no es un pago: crea una declaración
// (`reportar_pago`, vía la Edge Function report-transfer) que Facturación verifica. El
// pedido NO queda pagado aquí, y el texto que ve el cliente lo dice así.
import React, { useEffect, useState } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { processPayment, type PayMethod, type PayResult } from '../../data/payments/provider'
import { startStripeCheckout } from '../../lib/stripe'
import { hasSupabase, supabase } from '../../lib/supabase'
import { notify } from '../../data/store/notificationsStore'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import { useOpId } from '../../data/hooks/useOpId'
import { Copy } from 'lucide-react'
// CS-1A.3 · Microform de CyberSource detrás de una bandera LOCAL (apagada por defecto). Con la bandera encendida, la rama de
// tarjeta captura en campos seguros de CyberSource y entrega un token transitorio al siguiente paso (3DS); NO cobra todavía.
import { CS_MICROFORM_HABILITADO } from '../../data/payments/flags'
import { MicroformTarjeta, type TokenTarjeta } from './MicroformTarjeta'
import { useTarjetaEnLinea } from '../../data/ops/pagosEnLinea'   // PAGOS EN LÍNEA · interruptor de Dirección
import { Autenticacion3DS, type Fase } from './Autenticacion3DS'
import { ConfirmacionPago, type FasePago } from './ConfirmacionPago'
import { LinkPagoTarjeta } from './LinkPagoTarjeta'   // LINK DE PAGO (2 nov 2026) · tarjeta por link de BanBajío

// Mensaje real de la Edge Function (su cuerpo trae `error`), no un genérico.
async function motivoDeFalla(e: unknown): Promise<string> {
  try {
    const body = await (e as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json?.()
    if (body?.error) return body.error
  } catch { /* sin cuerpo legible */ }
  return 'No se pudo registrar tu transferencia. Intenta de nuevo.'
}

// Lee un archivo de imagen como data-URL (para mandar el comprobante a la función).
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file) })
}

const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

export function PaymentModal({
  folio, amount, orderId, onPaid, onClose, metodoInicial, onDespues, antes,
}: {
  folio: string
  amount: number
  orderId?: string
  onPaid: (r: PayResult) => void
  onClose: () => void
  /** CHECKOUT (16 dic 2026) · el método que el doctor eligió en «¿Cómo quieres pagar?» antes de registrar su pedido. */
  metodoInicial?: PayMethod
  /** Viene del checkout: salir sin pagar NO cancela nada (el pedido ya quedó registrado). El botón dice «Pagar después». */
  onDespues?: () => void
  /** Aviso que va arriba del formulario (p. ej. «Pedido S… registrado»). */
  antes?: React.ReactNode
}) {
  const { data: bankAll } = useBankAccounts()
  // op_id estable de ESTA intención: reintentar no crea dos comprobantes en cola.
  const { opId, renew } = useOpId()
  // Cuentas ACTIVAS (principal primero) — el doctor elige a cuál transfirió.
  const banks = bankAll.filter((b) => b.active).sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.display_order - b.display_order)
  // PAGOS EN LÍNEA · con el interruptor de Dirección apagado no se ofrece "Tarjeta": solo transferencia (y en sucursal).
  const tarjetaEnLinea = useTarjetaEnLinea()
  const [method, setMethod] = useState<PayMethod>(metodoInicial && (metodoInicial !== 'tarjeta' || tarjetaEnLinea) ? metodoInicial : tarjetaEnLinea ? 'tarjeta' : 'transferencia')
  useEffect(() => { if (!tarjetaEnLinea && method === 'tarjeta') setMethod('transferencia') }, [tarjetaEnLinea, method])
  const [card, setCard] = useState({ number: '', name: '', exp: '', cvc: '' })
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<PayResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [proof, setProof] = useState<string | null>(null) // comprobante de transferencia (data-URL)
  const [bankId, setBankId] = useState<string>('') // cuenta seleccionada (a cuál transfirió)
  const [copied, setCopied] = useState<string>('')
  const selectedBank = banks.find((b) => b.id === bankId) ?? (banks.length === 1 ? banks[0] : null)
  // CS-1A.3 · Microform activo solo con bandera + backend + pedido real. El token transitorio se recibe aquí (en memoria) y
  // queda a la espera de CS-1A.4 (3DS); mientras tanto NO hay botón de pagar ni ninguna llamada de cobro.
  // 30 nov 2026: la tarjeta en línea es SIEMPRE BanBajío (Microform + 3DS) y la controla solo «Pagos en línea» (Configuración);
  // ya no depende de una variable de Netlify. La cuenta interna de pruebas la ve con llaves de prueba aunque esté apagado.
  const microformActivo = (CS_MICROFORM_HABILITADO || tarjetaEnLinea) && hasSupabase && !!orderId
  const [tokenTarjeta, setTokenTarjeta] = useState<TokenTarjeta | null>(null)
  const [recuperar, setRecuperar] = useState<string | null>(null)   // CS-1A.4: reto 3DS en curso tras una interrupción → solo validar
  const [fase3ds, setFase3ds] = useState<Fase | null>(null)
  const [fasePago, setFasePago] = useState<FasePago | null>(null)   // CS-1A.5: solo 'confirmado' = posted (asiento registrado)

  const cardOk = method !== 'tarjeta' || (card.number.replace(/\D/g, '').length >= 15 && card.name.trim().length > 2)
  // Salir sin haber pagado: desde el checkout es «Pagar después» (el pedido sigue registrado); con el pago ya confirmado, cerrar.
  const salir = () => { (fasePago === 'confirmado' || !onDespues ? onClose : onDespues)() }

  const pay = async () => {
    setBusy(true); setError(null)

    // TRANSFERENCIA: no se cobra en línea. El cliente DECLARA el pago y Facturación lo
    // verifica al ver el dinero en la cuenta — hasta entonces no hay cobro registrado.
    if (method === 'transferencia') {
      // Si hay varias cuentas, el doctor DEBE indicar a cuál transfirió (no se elige
      // en silencio) para poder auditar Pedido → cuenta → comprobante.
      if (banks.length > 1 && !selectedBank) { setError('Selecciona a qué cuenta transferiste.'); setBusy(false); return }
      // Con backend: la función servidor marca el pedido, guarda el comprobante y avisa
      // a Dirección (el doctor no puede insertar avisos por RLS). En demo: notify local.
      if (hasSupabase && orderId) {
        const { error: e } = await supabase.functions.invoke('report-transfer', {
          body: {
            orderId, opId, reference: folio, proof, method: 'transferencia',
            amount: amount > 0 ? amount : undefined,
            bank_account_id: selectedBank?.id ?? null,
          },
        })
        if (e) { setError(await motivoDeFalla(e)); setBusy(false); return }
        renew()
        // La tarjeta del pedido pasa a "Pago en revisión" sin recargar la página (import diferido: no arrastra los stores).
        void import('../../data/store/refrescar').then((m) => m.refrescarDatos()).catch(() => {})
      } else {
        notify({ text: `Transferencia informada · pedido ${folio} · confírmala al recibirla`, roles: ['admin'], screen: 'av_fin' })
      }
      setDone({ ok: true, method: 'transferencia' } as PayResult)
      setBusy(false)
      return
    }

    try {
      // Con Stripe habilitado, cobra de VERDAD (redirige a su página). Si NO redirige
      // y estamos en producción, Stripe aún no está configurado → NO se finge el cobro.
      // En demo (sin backend) sí se simula para poder mostrar el flujo.
      if (orderId) {
        const { redirected } = await startStripeCheckout(orderId)
        if (redirected) return // el navegador se va a Stripe; el webhook marca pagado
        if (hasSupabase) {
          setError('El pago con tarjeta en línea aún no está disponible. Por favor usa Transferencia.')
          setBusy(false); return
        }
      }
      const r = await processPayment({ orderRef: folio, amount, currency: 'MXN', method, card: { number: card.number, name: card.name } })
      if (!r.ok) { setError(r.error ?? 'No se pudo procesar el pago.'); setBusy(false); return }
      onPaid(r)        // actualiza el pedido en el store
      setDone(r)
    } catch {
      setError('No se pudo procesar el pago. Intenta de nuevo.')
    }
    setBusy(false)
  }

  return (
    <div className="overlay" onClick={busy ? undefined : salir}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {done ? (
          <div className="mbody">
            <div className="success">
              <div className="ck"><Icon name={done.method === 'transferencia' ? 'receipt' : 'check'} /></div>
              {done.method === 'transferencia' ? (
                <>
                  <h3>Pago informado</h3>
                  <p>
                    Recibimos tu aviso de transferencia por <b>{money(amount)}</b> del pedido <b>{folio}</b>.
                    En cuanto <b>verifiquemos</b> que el dinero llegó, tu pedido pasa a preparación y te avisamos.
                  </p>
                </>
              ) : (
                <>
                  <h3>Pago confirmado</h3>
                  <p>
                    Pagaste <b>{money(amount)}</b> del pedido <b>{folio}</b>
                    {done.last4 ? <> con {done.brand} ···· {done.last4}</> : ''}.
                    Tu pedido ya pasó a <b>preparación</b>.
                  </p>
                </>
              )}
              <button className="btn" type="button" style={{ marginTop: 16 }} onClick={onClose}>Listo</button>
            </div>
          </div>
        ) : (
          <>
            <div className="mhead">
              <div>
                <h3>Pagar pedido {folio}</h3>
                <div className="ms">Pago seguro · {money(amount)}</div>
              </div>
              <button className="mclose" type="button" onClick={salir} disabled={busy} aria-label={onDespues ? 'Pagar después' : 'Cerrar'}><Icon name="x" /></button>
            </div>
            <div className="mbody">
              {antes}
              {!tarjetaEnLinea && (
                <div className="ms" style={{ color: 'var(--ink-3)', margin: '2px 0 8px' }} data-testid="pago-sin-tarjeta">
                  Por ahora el pago es por <b>transferencia</b>, o en efectivo o con tarjeta en sucursal. El pago con tarjeta en línea estará disponible pronto.
                </div>
              )}
              {!tarjetaEnLinea && hasSupabase && orderId && <LinkPagoTarjeta orderId={orderId} />}
              <div className="seg" style={{ marginBottom: 4, overflow: 'visible', WebkitMaskImage: 'none', maskImage: 'none', ...(tarjetaEnLinea ? {} : { display: 'none' }) }}>
                <button type="button" className={method === 'tarjeta' ? 'active' : undefined} onClick={() => setMethod('tarjeta')}>Tarjeta</button>
                <button type="button" className={method === 'transferencia' ? 'active' : undefined} onClick={() => setMethod('transferencia')}>Transferencia</button>
              </div>

              {method === 'tarjeta' && microformActivo ? (
                <>
                  {!tokenTarjeta && !recuperar && <MicroformTarjeta orderId={orderId!} onToken={(t) => setTokenTarjeta(t)} onRecuperar={(id) => setRecuperar(id)} />}
                  {(tokenTarjeta || recuperar) && fase3ds !== 'completada' && (
                    <Autenticacion3DS attemptId={tokenTarjeta?.attemptId ?? recuperar!} token={tokenTarjeta?.token ?? null} titular={tokenTarjeta?.titular as Record<string, string> | undefined} modo={tokenTarjeta ? 'completo' : 'validar'}
                      onFin={(f) => { setFase3ds(f); if (f === 'recapturar') { setTokenTarjeta(null); setRecuperar(null) } }} />
                  )}
                  {(tokenTarjeta || recuperar) && fase3ds === 'completada' && (
                    // CS-1A.5: una sola solicitud de cobro; el estado lo decide el servidor. Recuperar (sin token) solo consulta.
                    <ConfirmacionPago attemptId={tokenTarjeta?.attemptId ?? recuperar!} token={tokenTarjeta?.token ?? null} titular={tokenTarjeta?.titular as Record<string, string> | undefined} amount={tokenTarjeta?.amount ?? amount}
                      onFin={(f) => { setFasePago(f); if (f === 'recuperable') { setTokenTarjeta(null); setRecuperar(null); setFase3ds(null) } if (f === 'confirmado') void import('../../data/store/refrescar').then((m) => m.refrescarDatos()).catch(() => {}) }} />
                  )}
                </>
              ) : method === 'tarjeta' ? (
                <>
                  <label style={{ ...label, marginTop: 16 }}>Número de tarjeta</label>
                  <input style={input} inputMode="numeric" placeholder="4242 4242 4242 4242" value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} />
                  <label style={label}>Nombre en la tarjeta</label>
                  <input style={input} placeholder="Como aparece en la tarjeta" value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} />
                  <div className="form-grid-2" style={{ marginTop: 0 }}>
                    <div>
                      <label style={label}>Vence</label>
                      <input style={input} placeholder="MM/AA" value={card.exp} onChange={(e) => setCard({ ...card, exp: e.target.value })} />
                    </div>
                    <div>
                      <label style={label}>CVC</label>
                      <input style={input} inputMode="numeric" placeholder="123" value={card.cvc} onChange={(e) => setCard({ ...card, cvc: e.target.value })} />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="sysnote" style={{ background: 'var(--ok-bg)', borderColor: 'var(--ok-line)', color: 'var(--green-deep)', marginTop: 16 }}>
                    <Icon name="receipt" />
                    <span>Transfiere <b>{money(amount)}</b> e indica el folio <b>{folio}</b> como referencia.
                      {banks.length > 1 && <> Elige la cuenta a la que transferiste:</>}
                      <b style={{ display: 'block', marginTop: 8 }}>Cuando recibamos la transferencia, activamos tu pedido.</b>
                    </span>
                  </div>

                  {banks.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10 }}>Los datos bancarios los confirma Renovacell; comunícate para recibirlos.</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                      {banks.map((b) => {
                        const sel = (selectedBank?.id === b.id)
                        return (
                          <div key={b.id} onClick={() => setBankId(b.id)} style={{ border: '1px solid ' + (sel ? 'var(--green, #2f9e69)' : 'var(--line)'), background: sel ? 'var(--ok-bg, #f0faf4)' : '#fff', borderRadius: 11, padding: '10px 12px', cursor: banks.length > 1 ? 'pointer' : 'default' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              {banks.length > 1 && <input type="radio" name="bank" checked={sel} onChange={() => setBankId(b.id)} />}
                              <b>{b.bank_name}</b>
                              {b.is_default && <span className="pill p-ok" style={{ fontSize: 10 }}>Principal</span>}
                            </div>
                            <div style={{ fontSize: 12.5, lineHeight: 1.7, marginTop: 4 }}>
                              Beneficiario: <b>{b.beneficiary_name}</b><br />
                              {b.clabe && (
                                <>CLABE: <b className="mono">{b.clabe}</b>
                                  <button type="button" className="btn ghost sm" style={{ marginLeft: 8, padding: '2px 8px' }}
                                    onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(b.clabe ?? ''); setCopied(b.id); setTimeout(() => setCopied(''), 1500) }}>
                                    <Copy size={12} /> {copied === b.id ? 'Copiada' : 'Copiar'}
                                  </button><br /></>
                              )}
                              {b.account_number && <>Cuenta: <b className="mono">{b.account_number}</b></>}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  <label style={{ display: 'block', marginTop: 12 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Adjunta el comprobante <span style={{ opacity: .7 }}>(opcional · agiliza la confirmación)</span></span>
                    <input type="file" accept="image/*,application/pdf" style={{ display: 'block', marginTop: 6, fontSize: 12.5 }}
                      onChange={async (e) => { const f = e.target.files?.[0]; if (f) setProof(await fileToDataUrl(f)) }} />
                    {proof && <span style={{ fontSize: 12, color: 'var(--green-deep)', display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 4 }}><Icon name="check" style={{ width: 13, height: 13 }} /> Comprobante adjunto</span>}
                  </label>
                </>
              )}

              {error && (
                <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)', marginTop: 12 }}>
                  <Icon name="x" /><span>{error}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
                {method === 'tarjeta' && microformActivo && !error && <span className="ms" style={{ marginRight: 'auto', color: 'var(--ink-3)' }} data-testid="pm-cs-espera">{fasePago === 'confirmado' ? 'Pago confirmado' : fasePago ? 'Resultado del pago: ver arriba' : fase3ds === 'completada' ? 'Procesando el pago' : (tokenTarjeta || recuperar) ? 'Autenticación bancaria en curso' : 'Captura tu tarjeta y oprime Continuar'}</span>}
                {method === 'tarjeta' && microformActivo && (fasePago === 'rechazado' || fase3ds === 'rechazada') && (
                  <button className="btn" type="button" onClick={() => { setTokenTarjeta(null); setRecuperar(null); setFase3ds(null); setFasePago(null) }} data-testid="pm-otra-tarjeta">Intentar con otra tarjeta</button>
                )}
                <button className="btn ghost" type="button" onClick={salir} disabled={busy} data-testid={onDespues ? 'pago-despues' : undefined}>{fasePago === 'confirmado' ? 'Cerrar' : onDespues ? 'Pagar después' : 'Cancelar'}</button>
                {method === 'tarjeta' && microformActivo ? null : (
                  <button className="btn" type="button" onClick={pay} disabled={busy || !cardOk} style={(busy || !cardOk) ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}>
                    <Icon name="check" /> {busy ? 'Procesando…' : method === 'transferencia' ? 'Ya realicé la transferencia' : `Pagar ${money(amount)}`}
                  </button>
                )}
              </div>

              {method === 'tarjeta' && !microformActivo && (
                <p style={{ fontSize: 11, color: 'var(--ink-3)', textAlign: 'center', marginTop: 12 }}>
                  Tus datos de tarjeta se procesan de forma segura; no pasan por nuestros servidores.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
