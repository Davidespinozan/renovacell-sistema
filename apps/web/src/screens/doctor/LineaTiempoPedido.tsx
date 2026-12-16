// LÍNEA DE TIEMPO DEL PEDIDO (16 dic 2026, David · fase 3 del portal del doctor): cada paso con su fecha y hora.
// Se carga al abrirla (RPC mi_pedido_linea_tiempo: solo pedidos suyos).
import React, { useState } from 'react'
import { supabase, hasSupabase } from '../../lib/supabase'
import { fmtDateHora } from '../../lib/format'

export interface EventoPedido { fecha: string | null; tipo: string; texto: string }
const leerPorDefecto = async (orderId: string): Promise<EventoPedido[]> => {
  if (!hasSupabase) return []
  const { data, error } = await supabase.rpc('mi_pedido_linea_tiempo' as never, { p_order: orderId } as never)
  if (error) throw error
  return (data ?? []) as EventoPedido[]
}
const COLOR: Record<string, string> = { pago_rechazado: 'var(--danger)', cancelado: 'var(--danger)', devolucion: 'var(--danger)', entregado: 'var(--green-deep)', recogido: 'var(--green-deep)', pago: 'var(--green-deep)' }
const texto = (e: EventoPedido) => (e.tipo === 'creado' ? 'Pedido registrado' : e.texto)

export function LineaTiempoPedido({ orderId, leer = leerPorDefecto }: { orderId: string; leer?: (id: string) => Promise<EventoPedido[]> }) {
  const [abierta, setAbierta] = useState(false)
  const [ev, setEv] = useState<EventoPedido[] | null>(null)
  const [error, setError] = useState(false)
  const abrir = () => {
    const nueva = !abierta; setAbierta(nueva)
    if (nueva && ev === null) leer(orderId).then(setEv, () => setError(true))
  }
  return (
    <div style={{ marginTop: 10 }} data-testid="linea-tiempo">
      <button type="button" className="btn ghost sm" onClick={abrir} aria-expanded={abierta} data-testid="linea-tiempo-abrir">{abierta ? 'Ocultar historial del pedido' : 'Ver historial del pedido'}</button>
      {abierta && (
        error ? <div className="ms" style={{ color: 'var(--danger)', marginTop: 8 }}>No pudimos cargar el historial. Intenta de nuevo.</div>
        : ev === null ? <div className="ms" style={{ color: 'var(--ink-3)', marginTop: 8 }}>Cargando…</div>
        : (
          <ol style={{ listStyle: 'none', margin: '10px 0 0', padding: '0 0 0 14px', borderLeft: '2px solid var(--line)', display: 'grid', gap: 10 }} data-testid="linea-tiempo-lista">
            {ev.map((e, i) => (
              <li key={i} style={{ position: 'relative', fontSize: 13 }} data-testid="linea-tiempo-evento">
                <span aria-hidden="true" style={{ position: 'absolute', left: -20, top: 4, width: 10, height: 10, borderRadius: 999, background: COLOR[e.tipo] ?? 'var(--ink-3)' }} />
                <div style={{ color: COLOR[e.tipo] ?? 'inherit', fontWeight: 600 }}>{texto(e)}</div>
                {e.fecha && <div className="ms" style={{ color: 'var(--ink-3)', fontSize: 12 }}>{fmtDateHora(e.fecha)}</div>}
              </li>
            ))}
          </ol>
        )
      )}
    </div>
  )
}
