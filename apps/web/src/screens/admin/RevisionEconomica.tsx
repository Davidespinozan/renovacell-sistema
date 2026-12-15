// PAY-EXP-01A-3 · DIRECCIÓN/FACTURACIÓN · "Revisión económica": los pedidos cuyo dinero requiere una decisión
// (lectura canónica revision_economica, PAY-EXP-01A-2). UNA tarjeta por pedido con todas sus incidencias; montos y
// estado del caso tal cual los entrega el servidor (sin recalcular). Las acciones son las CANÓNICAS existentes:
// verificar/rechazar la declaración (revisar_pago) y, para reembolsos, el detalle del pedido en Ventas. No hay
// reparaciones, reembolsos automáticos ni mutaciones directas. La autorización la decide el servidor.
import React, { useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, Copy, Undo2, Ban, ChevronDown, ChevronUp, Scale, Check, X, ExternalLink } from 'lucide-react'
import { money, fmtDate } from '../../lib/format'
import { useRole } from '../../auth/RoleContext'
import { useRevisionEconomica } from '../../data/hooks/useRevisionEconomica'
import { ETIQUETA_INCIDENCIA, ORIENTACION_INCIDENCIA, accionesDestino, anularReembolso, cobroNoEntro, leerMovVentas, aceptarMovVentas, ETIQUETA_MOV_VENTAS, type MovVentas, leerDestinos, pasarPago, textoCobro, type CasoRevision, type ClienteRevisionEconomica, type Destinos, type ModoPago, type PedidoDestino } from '../../data/ops/revisionEconomica'
import { autorizarReembolso, pagarReembolso, type PaymentMethod } from '../../data/ops/money'
import { confirmar, pedirTexto } from '../../app/dialogos'
import { revisarDeclaracion as revisarPorDefecto, reloadOrders } from '../../data/store/ordersStore'
import { reloadMoney } from '../../data/store/moneyStore'
import { pedirAbrirPedido } from '../../data/store/ventasIntentStore'
import { pedirFiltro } from '../../data/store/filtroInicial'
import { Vacio, Cargando } from '../../app/EmptyState'
import { ConciliacionTarjeta } from './ConciliacionTarjeta'   // CS-1A.6 · cobros con tarjeta (CyberSource) pendientes de conciliación

type Revisar = typeof revisarPorDefecto
const ESTADO_PEDIDO: Record<string, string> = { cancelled: 'Cancelado', pending_payment: 'Pendiente de pago', paid: 'Pagado', picking: 'En surtido', packed: 'Empacado', shipped: 'Enviado', delivered: 'Entregado', fulfilled: 'Completado', draft: 'Borrador' }

export function RevisionEconomica({ cliente, revisar = revisarPorDefecto }: { cliente?: ClienteRevisionEconomica; revisar?: Revisar }) {
  const { role, setScreen } = useRole()
  // 15 dic 2026 (dueño): Ventas también, solo con los casos de SUS pedidos (el servidor filtra y vuelve a validar).
  const autorizado = role === 'admin' || role === 'pos'
  const vendedor = role === 'pos'
  const rev = useRevisionEconomica(autorizado, cliente)

  // 15 dic 2026 (David: «desde Dirección se corrigió pero Ventas no»): al resolver un caso también se refrescan los
  // pedidos y su dinero, para que «Mis ventas» y «Ventas» enseñen el cambio sin recargar la página.
  const recargarTodo = async () => { reloadOrders(); reloadMoney(); await rev.recargar() }
  if (!autorizado) return <Aviso testid="revision-no-autorizado">Solo Dirección, Facturación y Ventas pueden consultar la revisión económica.</Aviso>
  return (
    <div className="grid" style={{ gap: 16 }} data-testid="revision-economica">
      <div className="card">
        <div className="promo-cab">
          <div>
            <h4 className="promo-titulo" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Scale size={18} /> Revisión económica</h4>
            <div className="promo-sub">Pedidos donde el dinero no cuadra: cancelados que ya estaban pagados y devoluciones autorizadas que no se han entregado. En cada uno di qué pasó y se cierra ahí mismo.</div>
          </div>
          {rev.estado === 'listo' && <span className={'pill ' + (rev.data.resumen.abiertos ? 'p-warn' : 'p-ok')} data-testid="revision-contador">{rev.data.resumen.abiertos} {rev.data.resumen.abiertos === 1 ? 'caso abierto' : 'casos abiertos'}</span>}
        </div>
      </div>

      {!vendedor && <MovimientosDeVentas />}   {/* 15 dic 2026: lo que hizo Ventas, para aceptar */}
      {!vendedor && <ConciliacionTarjeta />}

      {rev.estado === 'cargando' || rev.estado === 'inactivo' ? <div data-testid="revision-cargando"><Cargando filas={2} etiqueta="Cargando revisión económica…" /></div>
        : rev.estado === 'no_autorizado' ? <Aviso testid="revision-no-autorizado">{rev.mensaje}</Aviso>
        : rev.estado === 'error' ? (
          <div className="sysnote" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }} data-testid="revision-error">
            <span style={{ flex: 1 }}>{rev.mensaje}</span>
            <button type="button" className="btn ghost sm" onClick={() => void rev.recargar()}>Reintentar</button>
          </div>
        ) : rev.data.casos.length === 0 ? <Vacio icono="check" titulo="Sin casos abiertos" pista="No hay dinero ni declaraciones pendientes de decisión." data-testid="revision-vacia" />
        : <>
            {rev.data.casos.map((c) => <Caso key={c.order_id} caso={c} revisar={revisar} recargar={recargarTodo} abrirEnVentas={() => { if (vendedor) { pedirFiltro('mis_ventas', 'buscar:' + (c.folio ?? '')); setScreen('mis_ventas') } else { pedirAbrirPedido(c.order_id, c.folio); setScreen('av_ventas') } }} />)}
            <div className="ms" style={{ color: 'var(--ink-3)' }} data-testid="revision-nota-stripe">Anomalías de pago en línea (Stripe): todavía no disponibles en esta vista.</div>
          </>}
    </div>
  )
}

function Aviso({ children, testid }: { children: React.ReactNode; testid: string }) {
  return <div className="card" style={{ textAlign: 'center', color: 'var(--ink-3)' }} data-testid={testid}>{children}</div>
}

function Caso({ caso: c, revisar, recargar, abrirEnVentas }: { caso: CasoRevision; revisar: Revisar; recargar: () => Promise<void>; abrirEnVentas: () => void }) {
  const { role } = useRole()
  const [abierto, setAbierto] = useState(false)
  const [modo, setModo] = useState<null | 'verificar' | 'rechazar'>(null)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const declAbierta = c.declaraciones.find((d) => d.estado === 'reportado') ?? null
  const conDeclaracion = c.incidencias.includes('declaracion_abierta_en_cancelado') && declAbierta
  const conReembolso = c.incidencias.includes('dinero_sin_reembolso_autorizado') || c.incidencias.includes('reembolso_autorizado_pendiente')
  const cancelado = c.estado_pedido === 'cancelled'

  // La advertencia se basa en el estado ACTUAL: se relee la revisión antes de mostrar la confirmación.
  const prepararVerificacion = async () => { setMsg(null); await recargar(); setModo('verificar') }
  const ejecutar = async (accion: 'verificar' | 'rechazar') => {
    if (!declAbierta || busy) return
    if (accion === 'rechazar' && !motivo.trim()) { setMsg({ ok: false, texto: 'El rechazo necesita un motivo.' }); return }
    setBusy(true); setMsg(null)
    const r = await revisar(declAbierta.claim_id, accion, accion === 'rechazar' ? motivo.trim() : null)
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error ?? 'No se pudo completar.' }); return }
    setModo(null); setMotivo('')
    setMsg({ ok: true, texto: accion === 'verificar' ? 'Declaración verificada: el dinero quedó registrado.' : 'Declaración rechazada.' })
    await recargar()
  }

  return (
    <div className="card" data-testid="revision-caso" data-order={c.order_id}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b className="mono">{c.folio ?? c.order_id.slice(0, 8)}</b>
            <span className={'pill ' + (cancelado ? 'p-dang' : 'p-neu')}>{ESTADO_PEDIDO[c.estado_pedido] ?? c.estado_pedido}</span>
            <span style={{ color: 'var(--ink-2)' }}>{c.cliente.nombre ?? 'Cliente sin nombre'}</span>
          </div>
          <div style={{ marginTop: 6, fontWeight: 600 }} data-testid="revision-principal">{ETIQUETA_INCIDENCIA[c.incidencia_principal]}</div>
          {c.incidencias.length > 1 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }} data-testid="revision-incidencias">
              {c.incidencias.slice(1).map((i) => <span key={i} className="pill p-warn">{ETIQUETA_INCIDENCIA[i]}</span>)}
            </div>
          )}
          <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 4 }}>{ORIENTACION_INCIDENCIA[c.incidencia_principal]}</div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 13 }} data-testid="revision-montos">
          <div>Cobrado neto <b className="mono">{money(c.montos.cobrado_neto)}</b></div>
          {c.montos.sin_reembolso_autorizado > 0 && <div style={{ color: 'var(--danger)' }}>Sin reembolso autorizado <b className="mono">{money(c.montos.sin_reembolso_autorizado)}</b></div>}
          {c.montos.reembolso_pendiente > 0 && <div style={{ color: 'var(--warn)' }}>Reembolso por pagar <b className="mono">{money(c.montos.reembolso_pendiente)}</b></div>}
          <div style={{ color: 'var(--ink-3)' }}>Total del pedido {money(c.montos.total)}</div>
          {c.fecha_relevante && <div style={{ color: 'var(--ink-3)' }}>Último movimiento {fmtDate(c.fecha_relevante)}</div>}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {conDeclaracion && role === 'admin' && <>
          <button type="button" className="btn sm" disabled={busy} onClick={() => void prepararVerificacion()} data-testid="revision-verificar"><Check size={14} /> Verificar comprobante…</button>
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { setMsg(null); setModo('rechazar') }} data-testid="revision-rechazar"><X size={14} /> Rechazar…</button>
        </>}
        {conReembolso && <button type="button" className="btn ghost sm" onClick={abrirEnVentas} data-testid="revision-ir-ventas"><ExternalLink size={14} /> Ver pedido</button>}
        <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setAbierto((a) => !a)} aria-expanded={abierto} data-testid="revision-detalle-toggle">
          {abierto ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Evidencia
        </button>
      </div>

      {c.incidencias.includes('dinero_sin_reembolso_autorizado') && <QuePasoConElDinero caso={c} recargar={recargar} />}
      {c.incidencias.includes('reembolso_autorizado_pendiente') && <DevolucionesPendientes caso={c} recargar={recargar} />}

      {modo === 'verificar' && declAbierta && (
        <div className="sysnote" style={{ marginTop: 10, background: 'var(--warn-bg)', borderColor: 'var(--warn)', display: 'grid', gap: 8 }} role="alertdialog" aria-label="Confirmar verificación" data-testid="revision-advertencia">
          {cancelado
            ? <span><b>Este pedido está CANCELADO.</b> Verificar el comprobante de {money(declAbierta.monto_declarado)} <b>registrará dinero sobre un pedido cancelado</b>. El pedido seguirá cancelado y el caso quedará por <b>revisar y reembolsar</b> — no se reembolsa automáticamente. Verifica solo si el dinero realmente llegó a la cuenta.</span>
            : <span>Verificar registrará {money(declAbierta.monto_declarado)} en el libro de este pedido.</span>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void ejecutar('verificar')} data-testid="revision-confirmar-verificar">{busy ? 'Registrando…' : 'Sí, el dinero llegó: verificar'}</button>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setModo(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {modo === 'rechazar' && declAbierta && (
        <div className="sysnote" style={{ marginTop: 10, display: 'grid', gap: 8 }} data-testid="revision-panel-rechazo">
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>Motivo del rechazo (obligatorio)
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={400} style={{ padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit' }} data-testid="revision-motivo" />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void ejecutar('rechazar')} data-testid="revision-confirmar-rechazo">Rechazar declaración</button>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { setModo(null); setMotivo('') }}>Cancelar</button>
          </div>
        </div>
      )}
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ marginTop: 8, fontSize: 13, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }} data-testid="revision-mensaje">{msg.texto}</div>}

      {abierto && (
        <div style={{ marginTop: 12, display: 'grid', gap: 10, fontSize: 13 }} data-testid="revision-evidencia">
          {c.cancelacion && <div><b>Cancelación</b> · {fmtDate(c.cancelacion.fecha)}{c.cancelacion.motivo ? ` · ${c.cancelacion.motivo}` : ''}{c.cancelacion.money_signal ? ` · señal: ${c.cancelacion.money_signal}` : ''}</div>}
          <Lista titulo="Declaraciones" vacio="Sin declaraciones." items={c.declaraciones.map((d) => `${fmtDate(d.declarada_at)} · ${d.metodo} · ${money(d.monto_declarado)} · ${d.estado}${d.referencia ? ` · ref. ${d.referencia}` : ''}${d.motivo_rechazo ? ` · rechazo: ${d.motivo_rechazo}` : ''}`)} />
          <Lista titulo="Asientos en el libro" vacio="Sin asientos." items={c.asientos.map((a) => `${a.fecha_valor} · ${a.direccion === 'in' ? 'entrada' : 'salida'} · ${a.metodo} · ${money(a.monto)}${a.reversal_of ? ' · reversa' : ''}`)} />
          <Lista titulo="Reembolsos" vacio="Sin reembolsos autorizados." items={c.reembolsos.map((r) => `${fmtDate(r.autorizado_at)} · ${r.tipo} · ${money(r.monto)} · ${r.pagado ? 'pagado' : 'por pagar'}`)} />
        </div>
      )}
    </div>
  )
}

function Lista({ titulo, items, vacio }: { titulo: string; items: string[]; vacio: string }) {
  return (
    <div>
      <b>{titulo}</b>
      {items.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <div style={{ color: 'var(--ink-3)' }}>{vacio}</div>}
    </div>
  )
}

// ── ¿QUÉ PASÓ CON ESTE DINERO? (15 dic 2026, David) ─────────────────────────────────────────────────────────────────
// Lo que antes había que averiguar en la base: pedidos del mismo cliente de esos días, su monto y cómo se pagaron.
function QuePasoConElDinero({ caso: c, recargar }: { caso: CasoRevision; recargar: () => Promise<void> }) {
  const { role } = useRole()
  const [d, setD] = useState<Destinos | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  const dinero = c.montos.sin_reembolso_autorizado
  useEffect(() => {
    let vivo = true
    void leerDestinos(c.order_id).then((r) => { if (vivo) { if (r.ok) setD(r.data); else setErr(r.error) } })
    return () => { vivo = false }
  }, [c.order_id])

  const aplicar = async (p: PedidoDestino, modo: ModoPago) => {
    const folio = p.folio ?? 'el pedido'
    const texto = modo === 'pasar'
      ? `Pasar ${money(dinero)} de ${c.folio} a ${folio}. ${folio} queda pagado con ese dinero y ${c.folio} se cierra. No se registra dinero nuevo.`
      : `${folio} ya tiene registrado ese mismo pago. Se quita de ${c.folio} para que el dinero no cuente dos veces. ${folio} no cambia.`
    if (!(await confirmar(texto, { aceptar: modo === 'pasar' ? 'Pasar el pago' : 'Quitar el duplicado' }))) return
    const motivo = await pedirTexto('¿Qué pasó? (por ejemplo «se recapturó con folio nuevo»)', modo === 'pasar' ? `Se recapturó como ${folio}` : `Se recapturó como ${folio} y el pago se registró en los dos`)
    if (!motivo || motivo.trim().length < 10) { if (motivo != null) setErr('Escribe qué pasó (al menos 10 letras).'); return }
    setBusy(true); setErr(null)
    const r = await pasarPago({ desde: c.order_id, hacia: p.order_id, modo, motivo: motivo.trim() })
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho(modo === 'pasar' ? `Listo: ${money(r.monto)} pasaron a ${r.hacia}.` : `Listo: se quitó el duplicado; el pago queda solo en ${r.hacia}.`)
    await recargar()
  }
  const noEntro = async () => {
    if (!(await confirmar(`Ese cobro de ${money(dinero)} nunca entró (por ejemplo, la tarjeta no pasó). Se quita del pedido y queda en $0, sin devolución porque no salió dinero.`, { aceptar: 'No entró' }))) return
    const motivo = await pedirTexto('¿Qué pasó? (por ejemplo «la tarjeta no pasó; pagó por transferencia en el pedido nuevo»)')
    if (!motivo || motivo.trim().length < 10) { if (motivo != null) setErr('Escribe qué pasó (al menos 10 letras).'); return }
    setBusy(true); setErr(null)
    const r = await cobroNoEntro(c.order_id, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho(`Listo: se quitó el cobro de ${money(r.monto)} que no entró.`)
    await recargar()
  }
  const devolver = async () => {
    if (!(await confirmar(`Autorizar devolverle ${money(dinero)} al cliente. Después se registra cuando se le entregue el dinero.`, { aceptar: 'Autorizar devolución' }))) return
    const motivo = await pedirTexto('Motivo de la devolución', c.cancelacion?.motivo?.replace(/^Solicitado \([a-z]+\):\s*/, '') ?? 'Pedido cancelado')
    if (!motivo?.trim()) return
    setBusy(true); setErr(null)
    const r = await autorizarReembolso(globalThis.crypto?.randomUUID?.() ?? String(Date.now()), { orderId: c.order_id, tipo: 'devolucion', monto: dinero, motivo: motivo.trim() })
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho('Devolución autorizada. Cuando se le entregue el dinero, regístralo aquí mismo.')
    await recargar()
  }

  return (
    <div className="rev-panel" data-testid="rev-que-paso">
      <div className="rev-panel-tit">¿Qué pasó con estos {money(dinero)}?</div>
      {d && d.cobros.length > 0 && <div className="rev-cobros">Se cobraron: {d.cobros.map((x) => textoCobro(x, money, fmtDate)).join(' · ')}</div>}
      {!d && !err && <div className="rev-cobros">Buscando pedidos del mismo cliente…</div>}
      {d && (d.pedidos.length > 0 ? (
        <>
          <div className="rev-sub">Pedidos del mismo cliente en esos días:</div>
          <div className="rev-destinos">
            {d.pedidos.map((p) => {
              const acc = accionesDestino(p, dinero)
              return (
                <div key={p.order_id} className={'rev-destino' + (p.coincide ? ' rev-destino--igual' : '')} data-testid="rev-destino">
                  <div className="rev-destino-txt">
                    <div><b className="mono">{p.folio}</b> · {fmtDate(p.fecha)} · total {money(p.total)}{p.coincide && <span className="pill p-ok" style={{ marginLeft: 6 }}>Mismo monto</span>}</div>
                    <div className="rev-cobros">{p.cobros.length ? `Cobros: ${p.cobros.map((x) => textoCobro(x, money, fmtDate)).join(' · ')}` : 'Sin cobros registrados'}{p.debe > 0.009 ? ` · debe ${money(p.debe)}` : ' · pagado'}</div>
                  </div>
                  <div className="rev-destino-btns">
                    {acc.includes('duplicado') && <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void aplicar(p, 'duplicado')} data-testid="rev-duplicado"><Copy size={14} /> Es el mismo pago</button>}
                    {acc.includes('pasar') && <button type="button" className={'btn sm ' + (acc.includes('duplicado') ? 'ghost' : 'btn-primary')} disabled={busy} onClick={() => void aplicar(p, 'pasar')} data-testid="rev-pasar"><ArrowRight size={14} /> Pasar el pago aquí</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      ) : <div className="rev-sub">No hay otros pedidos de este cliente en esas fechas.</div>)}
      <div className="rev-otra">
        {(role === 'admin' || role === 'pos') && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void noEntro()} data-testid="rev-no-entro"><Ban size={14} /> Ese cobro no entró</button>}
        {(role === 'admin' || role === 'pos')   // 15 dic 2026 (David): el vendedor también, en sus pedidos
          ? <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void devolver()} data-testid="rev-devolver"><Undo2 size={14} /> No se recapturó: hay que devolvérselo</button>
          : <span className="ms" style={{ color: 'var(--ink-3)' }} data-testid="rev-devolver-direccion">Si no se recapturó y hay que devolverle el dinero, la devolución la autoriza Dirección.</span>}
      </div>
      {err && <div role="alert" className="rev-err">{err}</div>}
      {hecho && <div role="status" className="rev-ok">{hecho}</div>}
    </div>
  )
}

// Devoluciones autorizadas sin entregar: registrar que ya se entregó, o anularla si no había que devolver nada.
function DevolucionesPendientes({ caso: c, recargar }: { caso: CasoRevision; recargar: () => Promise<void> }) {
  const { role } = useRole()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hecho, setHecho] = useState<string | null>(null)
  const [metodo, setMetodo] = useState<Record<string, PaymentMethod>>({})
  const pendientes = c.reembolsos.filter((r) => !r.pagado)
  const entregar = async (id: string, monto: number) => {
    const m = metodo[id] ?? 'transferencia'
    if (!(await confirmar(`Registrar que ya se le entregaron ${money(monto)} por ${m}.`, { aceptar: 'Sí, ya se le devolvió' }))) return
    setBusy(true); setErr(null)
    const r = await pagarReembolso(globalThis.crypto?.randomUUID?.() ?? String(Date.now()), { refundId: id, method: m, motivoVia: 'Registrado desde Revisión económica' })
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho('Listo: la devolución quedó registrada.'); await recargar()
  }
  const anular = async (id: string, monto: number) => {
    const motivo = await pedirTexto(`Anular la devolución de ${money(monto)}. ¿Por qué no hay que devolver nada? (por ejemplo «fue error de captura, el cliente no pagó de más»)`)
    if (!motivo?.trim()) return
    setBusy(true); setErr(null)
    const r = await anularReembolso(id, motivo.trim())
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    setHecho('Listo: la devolución se anuló.'); await recargar()
  }
  return (
    <div className="rev-panel" data-testid="rev-devoluciones">
      <div className="rev-panel-tit">Devoluciones autorizadas que no se han entregado</div>
      {pendientes.map((r) => (
        <div key={r.refund_id} className="rev-destino" data-testid="rev-devolucion">
          <div className="rev-destino-txt">
            <div><b className="mono">{money(r.monto)}</b> · {r.tipo === 'correccion' ? 'Corrección' : r.tipo === 'cortesia' ? 'Cortesía' : 'Devolución'} · autorizada el {fmtDate(r.autorizado_at)}</div>
            {r.motivo && <div className="rev-cobros">Motivo: {r.motivo}</div>}
          </div>
          <div className="rev-destino-btns">
            {(role === 'admin' || role === 'pos') && <select value={metodo[r.refund_id] ?? 'transferencia'} onChange={(e) => setMetodo({ ...metodo, [r.refund_id]: e.target.value as PaymentMethod })} aria-label="Cómo se le devolvió" className="rev-select">
              <option value="transferencia">Por transferencia</option><option value="efectivo">En efectivo</option><option value="tarjeta">A su tarjeta</option>
            </select>}
            {(role === 'admin' || role === 'pos') && <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void entregar(r.refund_id, r.monto)} data-testid="rev-entregada"><Check size={14} /> Ya se le devolvió</button>}
            {(role === 'admin' || role === 'pos') && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void anular(r.refund_id, r.monto)} data-testid="rev-anular"><Ban size={14} /> No había que devolver</button>}
          </div>
        </div>
      ))}
      {err && <div role="alert" className="rev-err">{err}</div>}
      {hecho && <div role="status" className="rev-ok">{hecho}</div>}
    </div>
  )
}

/** MOVIMIENTOS DE VENTAS POR ACEPTAR (15 dic 2026, David): el vendedor hizo la devolución o corrección en su pedido y
 *  explicó por qué; Dirección solo lo ve y lo acepta. Aceptar no cambia el dinero: es el visto bueno. */
function MovimientosDeVentas() {
  const [movs, setMovs] = useState<MovVentas[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const cargar = async () => { const r = await leerMovVentas(); if (r.ok) { setMovs(r.data); setErr(null) } else setErr(r.error) }
  useEffect(() => { void cargar() }, [])
  const aceptar = async (ids: string[]) => {
    setBusy(true)
    const r = await aceptarMovVentas(ids)
    setBusy(false)
    if (!r.ok) { setErr(r.error); return }
    await cargar()
  }
  if (err) return <div role="alert" className="rev-err">{err}</div>
  if (!movs || movs.length === 0) return null
  return (
    <div className="card" data-testid="rev-movs-ventas">
      <div className="promo-cab">
        <div>
          <h4 className="promo-titulo">Lo que hizo Ventas · por aceptar</h4>
          <div className="promo-sub">Devoluciones y correcciones de dinero que hicieron los vendedores en sus pedidos, con su explicación. Ya están hechas: revísalas y acéptalas.</div>
        </div>
        {movs.length > 1 && <button type="button" className="btn sm" disabled={busy} onClick={() => void aceptar(movs.map((m) => m.id))} data-testid="rev-movs-todos"><Check size={14} /> Aceptar todos ({movs.length})</button>}
      </div>
      <div className="rev-movs">
        {movs.map((m) => (
          <div key={m.id} className="rev-mov" data-testid="rev-mov">
            <div className="rev-mov-txt">
              <div><b className="mono">{m.folio}</b> · {m.cliente} · <b>{money(m.monto)}</b></div>
              <div>{m.quien ?? 'Ventas'} · {ETIQUETA_MOV_VENTAS[m.tipo] ?? m.tipo} · {fmtDate(m.fecha)}</div>
              {m.motivo && <div className="rev-cobros">Por qué: {m.motivo}</div>}
            </div>
            <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void aceptar([m.id])} data-testid="rev-mov-aceptar"><Check size={14} /> Aceptar</button>
          </div>
        ))}
      </div>
    </div>
  )
}
