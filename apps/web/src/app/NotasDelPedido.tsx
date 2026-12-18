// NOTAS DEL PEDIDO (7 dic 2026, Roberto). Se ve dentro de la venta (Ventas) y en el pedido que Almacén prepara o despacha.
// Arriba van las que siguen abiertas; si una pide «esperar», sale en rojo: «No darle salida». Cualquiera la marca resuelta.
import React, { useEffect, useState } from 'react'
import { agregarNota, leerNotas, puedeLiberar, resolverNota, useCambiosNotas, type NotaPedido, type ResumenNotas } from '../data/ops/notasPedido'
import { useRoleOpcional } from '../auth/RoleContext'
import { useTeam } from '../data/hooks/useTeam'
import { currentUserId } from '../lib/supabase'

const cuandoFmt = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mazatlan', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
const cuando = (iso: string | null): string => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : cuandoFmt.format(d) }

export function NotasDelPedido({ orderId, abrirForm = false }: { orderId: string; abrirForm?: boolean }) {
  const cambio = useCambiosNotas()
  const { data: team } = useTeam()
  const role = useRoleOpcional()?.role
  const liberador = puedeLiberar(role)
  const yo = currentUserId() ?? 'demo'   // en el demo las notas se guardan con autor «demo»
  const nombre = (id: string | null, guardado?: string | null) => guardado || (id && team.find((u) => u.id === id)?.name) || 'Alguien del equipo'
  const [notas, setNotas] = useState<NotaPedido[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(abrirForm)
  const [texto, setTexto] = useState('')
  const [esperar, setEsperar] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    let vivo = true
    void leerNotas(orderId).then((r) => { if (!vivo) return; if (r.ok) { setNotas(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [orderId, cambio])

  const guardar = async () => {
    if (ocupado) return
    setOcupado(true)
    const r = await agregarNota(orderId, texto, esperar)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setTexto(''); setEsperar(false); setForm(false); setError(null)
  }
  const resolver = async (id: string) => {
    const r = await resolverNota(id)
    if (!r.ok) setError(r.error)
  }

  const abiertas = (notas ?? []).filter((n) => !n.resuelta_at)
  const resueltas = (notas ?? []).filter((n) => n.resuelta_at)
  const pideEsperar = abiertas.some((n) => n.esperar)

  // 15 dic 2026 (David): sin notas no ocupa una tarjeta; queda un renglón chico con «+ Agregar nota».
  if ((!notas || notas.length === 0) && !form && !error) return (
    <div className="notas-pedido notas-pedido--vacia" data-testid="notas-pedido">
      <span>Sin notas del pedido</span>
      <button type="button" className="btn ghost sm" onClick={() => setForm(true)} data-testid="notas-agregar">+ Agregar nota</button>
    </div>
  )
  return (
    <div className={'notas-pedido' + (pideEsperar ? ' notas-pedido--esperar' : '')} data-testid="notas-pedido">
      <div className="notas-pedido-cab">
        <b>Notas del pedido</b>
        {pideEsperar && <span className="pill p-dang" data-testid="notas-esperar">No darle salida</span>}
        {!form && <button type="button" className="btn ghost sm" onClick={() => setForm(true)} data-testid="notas-agregar">+ Agregar nota</button>}
      </div>
      {notas && notas.length === 0 && !form && <div className="notas-pedido-vacio">Sin notas. Úsalas para avisarle algo a Almacén o al vendedor sobre este pedido.</div>}
      {abiertas.map((n) => (
        <div key={n.id} className={'notas-pedido-fila' + (n.esperar ? ' notas-pedido-fila--esperar' : '')} data-testid="notas-fila">
          <div className="notas-pedido-texto">{n.esperar && <b>Esperar: no darle salida. </b>}{n.texto}</div>
          <div className="notas-pedido-pie">
            <span>{nombre(n.autor_id, n.autor_nombre)} · {cuando(n.created_at)}</span>
            {/* DETENIDOS (18 dic 2026, Alberto): «No darle salida» ya no se cierra con un botón; se libera cuando Ventas o
                Dirección confirman la entrega con su fecha. Almacén no tiene nada que hacer con esta nota. */}
            {/* 18 dic 2026 (Alberto): quien detuvo el pedido desde Almacén puede quitar SU detención (y lo sigue viendo mientras). */}
            {n.esperar && !liberador && n.autor_id === yo
              ? <button type="button" className="btn ghost sm" onClick={() => void resolver(n.id)} data-testid="notas-quitar-mia">Quitar «No darle salida»</button>
              : n.esperar
              ? (liberador && <span className="notas-pedido-libera" data-testid="notas-como-liberar">Se libera al confirmar la entrega con su fecha («Cambiar entrega u horario»).</span>)
              : <button type="button" className="btn ghost sm" onClick={() => void resolver(n.id)} data-testid="notas-resolver">Marcar resuelta</button>}
          </div>
        </div>
      ))}
      {form && (
        <div className="notas-pedido-form" data-testid="notas-form">
          <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={1000} placeholder="Ej.: no le den salida, el cliente va a aumentar el pedido" aria-label="Nota del pedido" data-testid="notas-texto" />
          <label className="notas-pedido-check">
            <input type="checkbox" checked={esperar} onChange={(e) => setEsperar(e.target.checked)} data-testid="notas-check-esperar" />
            <span>Detener el pedido: <b>que no le den salida</b> hasta que se confirme la entrega</span>
          </label>
          <div className="notas-pedido-botones">
            <button type="button" className="btn ghost sm" onClick={() => { setForm(false); setTexto(''); setEsperar(false) }}>Cancelar</button>
            <button type="button" className="btn sm" disabled={ocupado || !texto.trim()} onClick={() => void guardar()} data-testid="notas-guardar">{ocupado ? 'Guardando…' : 'Guardar nota'}</button>
          </div>
          <div className="notas-pedido-ayuda">{esperar ? (liberador ? 'Almacén deja de ver el pedido hasta que se confirme la entrega con su fecha.' : 'Tú lo sigues viendo, marcado en rojo, hasta que quites la nota. Los demás de Almacén dejan de verlo.') : 'Le llega un aviso a Almacén y al vendedor del pedido.'}</div>
        </div>
      )}
      {error && <div role="alert" className="notas-pedido-error">{error}</div>}
      {resueltas.length > 0 && (
        <details className="notas-pedido-resueltas">
          <summary>{resueltas.length} resuelta{resueltas.length === 1 ? '' : 's'}</summary>
          {resueltas.map((n) => (
            <div key={n.id} className="notas-pedido-fila notas-pedido-fila--resuelta">
              <div className="notas-pedido-texto">{n.esperar && <b>Esperar: </b>}{n.texto}</div>
              <div className="notas-pedido-pie"><span>{nombre(n.autor_id, n.autor_nombre)} · {cuando(n.created_at)} — resuelta por {nombre(n.resuelta_por, n.resuelta_por_nombre)} · {cuando(n.resuelta_at)}</span></div>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}

/** Marca corta para los renglones de Almacén: «No darle salida» (rojo) o «Nota» (ámbar). */
export function MarcaNota({ r }: { r?: ResumenNotas }) {
  if (!r) return null
  return r.esperar
    ? <span className="pill p-dang" title={r.ultima} data-testid="marca-nota-esperar">No darle salida</span>
    : <span className="pill p-warn" title={r.ultima} data-testid="marca-nota">Nota</span>
}
