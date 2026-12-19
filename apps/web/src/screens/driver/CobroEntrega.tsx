// COBRO AL ENTREGAR (19 nov 2026) · en la puerta: cuánto se debe, cuánto cobró y cómo. No bloquea la entrega (a veces
// no se cobra: crédito o ya pagado); lo que cobre queda en el libro de dinero de Dirección a su nombre.
import React, { useEffect, useRef, useState } from 'react'
import { cobroEntrega as crear, type EstadoCobro } from '../../data/ops/cobroEntrega'
import { newOpId } from '../../data/ops/w1Command'
import { textoConAlRecibir } from '../../data/ops/cobro'
import { money } from '../../lib/format'

/** POR DEFINIR (19 dic 2026, Roberto vía David): «el cliente dice que paga con efectivo… y al final cambia», o paga parte y
 *  parte ($3,500 en efectivo y $100 por transferencia) y el repartidor «no lo quería cerrar». Lo que anotó el vendedor es
 *  solo una pista; aquí se registra lo que el cliente dé de verdad, cada parte con su botón. Un pedido «paga al recibir»
 *  trae crédito técnico hasta el día de entrega: a ese NO se le dice «tiene crédito», porque sí hay que cobrarlo. */
export function avisoCobro(con: string | null | undefined, credito: boolean): string {
  if (con === 'por_definir') return 'El cliente decide cómo pagar: efectivo, terminal o transferencia, o parte y parte. Registra cada pago con su botón.'
  if (con === 'efectivo' || con === 'tarjeta' || con === 'transferencia') return `Dijo que pagaría${textoConAlRecibir(con)}. Registra lo que de verdad te dé: si paga de otra forma o parte y parte, cada pago con su botón.`
  if (credito) return 'Tiene crédito autorizado: cobra solo si el cliente quiere pagar. Si paga una parte, registra esa parte.'
  return 'Si paga parte y parte, registra cada pago con su botón.'
}

export function CobroEntrega({ shipmentId, cliente: inyectado, con }: { shipmentId: string; cliente?: ReturnType<typeof crear>
  /** Cómo dijo que iba a pagar al recibir (lo eligió el vendedor). */ con?: string | null }) {
  const api = useRef(inyectado ?? crear()).current
  const [e, setE] = useState<EstadoCobro | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [monto, setMonto] = useState('')
  const [ref, setRef] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  // CRÉDITO O DÉBITO (2 dic 2026, Claudia): con terminal o Clip se anota el tipo de tarjeta.
  const [tipo, setTipo] = useState<'credito' | 'debito' | null>(null)
  const op = useRef(newOpId())   // mismo id en cada reintento: sin señal, reintentar NUNCA cobra doble
  useEffect(() => {
    let vivo = true
    void api.estado(shipmentId).then((r) => { if (!vivo) return; if (r.ok) { setE(r.data); setMonto(r.data.saldo > 0 ? String(r.data.saldo) : '') } else setError(r.error) })
    return () => { vivo = false }
  }, [api, shipmentId])
  if (!e) return error ? <div className="cobro-ent cobro-ent--err" data-testid="cobro-error">{error}</div> : null
  if (e.cancelado) return <div className="cobro-ent cobro-ent--err" data-testid="cobro-cancelado">Pedido cancelado: no cobres ni entregues. Avisa a Almacén.</div>
  if (e.saldo <= 0) return <div className="cobro-ent cobro-ent--ok" data-testid="cobro-pagado">{hecho ?? 'Pagado: no cobres nada.'}</div>
  const cobrar = async (metodo: 'efectivo' | 'transferencia' | 'tarjeta', canal: 'terminal' | 'clip' | null = null) => {
    const n = Number(monto.replace(/[$,\s]/g, ''))
    if (!Number.isFinite(n) || n <= 0) { setError('Escribe cuánto cobraste.'); return }
    if (metodo === 'tarjeta' && !tipo) { setError('Antes elige si la tarjeta fue de crédito o de débito.'); return }
    setOcupado(true); setError(null)
    const r = await api.registrar(shipmentId, metodo, n, ref.trim() || null, op.current, canal, metodo === 'tarjeta' ? tipo : null)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    op.current = newOpId()
    setHecho(`Cobraste ${money(n)} ${metodo === 'tarjeta' ? (canal === 'clip' ? 'con Clip' : 'con terminal BanBajío') + (tipo ? ` (${tipo === 'credito' ? 'crédito' : 'débito'})` : '') : metodo === 'efectivo' ? 'en efectivo' : 'por transferencia'}.${r.data.saldo > 0 ? ` Aún debe ${money(r.data.saldo)}: si te lo paga de otra forma, regístralo abajo con su botón.` : ' Quedó pagado.'}`)
    setE({ ...e, saldo: Math.max(0, r.data.saldo), cobrado: (e.cobrado ?? 0) + n })
    setMonto(r.data.saldo > 0 ? String(r.data.saldo) : ''); setRef('')
  }
  return (
    <div className="cobro-ent" data-testid="cobro-entrega">
      <div className="cobro-ent-h"><b>Cobrar {money(e.saldo)}{textoConAlRecibir(con)}</b><small data-testid="cobro-aviso">{avisoCobro(con, e.credito)}</small></div>
      {hecho && <div className="cobro-ent--ok" data-testid="cobro-hecho">{hecho}</div>}
      <label className="cobro-ent-campo">¿Cuánto cobraste?
        <input inputMode="decimal" value={monto} onChange={(ev) => setMonto(ev.target.value)} aria-label="Monto cobrado" data-testid="cobro-monto" />
      </label>
      <input className="cobro-ent-ref" value={ref} onChange={(ev) => setRef(ev.target.value)} placeholder="Referencia o número de voucher (opcional)" aria-label="Referencia" maxLength={80} />
      <div className="cobro-ent-tipo" role="group" aria-label="Si cobras con tarjeta" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <span>Si es con tarjeta, ¿fue de</span>
        <button type="button" className={tipo === 'credito' ? 'btn sm' : 'btn ghost sm'} aria-pressed={tipo === 'credito'} onClick={() => setTipo('credito')} data-testid="cobro-tipo-credito">crédito</button>
        <span>o de</span>
        <button type="button" className={tipo === 'debito' ? 'btn sm' : 'btn ghost sm'} aria-pressed={tipo === 'debito'} onClick={() => setTipo('debito')} data-testid="cobro-tipo-debito">débito</button>
        <span>?</span>
      </div>
      <div className="cobro-ent-botones">
        <button type="button" className="btn" disabled={ocupado} onClick={() => void cobrar('efectivo')} data-testid="cobro-efectivo">{ocupado ? 'Guardando…' : 'Cobré en efectivo'}</button>
        {/* Los cuatro con el mismo peso: cualquier forma vale, diga lo que diga el pedido (los apagados parecían «no se puede»). */}
        <button type="button" className="btn" disabled={ocupado} onClick={() => void cobrar('tarjeta', 'terminal')} data-testid="cobro-tarjeta">Cobré con terminal BanBajío</button>
        <button type="button" className="btn" disabled={ocupado} onClick={() => void cobrar('tarjeta', 'clip')} data-testid="cobro-clip">Cobré con Clip</button>
        <button type="button" className="btn" disabled={ocupado} onClick={() => void cobrar('transferencia')} data-testid="cobro-transferencia">Cobré por transferencia</button>
      </div>
      {error && <div className="cobro-ent--err" role="alert" data-testid="cobro-error">{error}</div>}
    </div>
  )
}
