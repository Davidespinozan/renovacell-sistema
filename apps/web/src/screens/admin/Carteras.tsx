// CARTERAS (28 nov 2026, dueño: «no entiendo la razón de ser de esta sección… analiza bien estas secciones»). Antes:
// una lista doctor por doctor con un selector cada uno (eso se cambia en la ficha del cliente) + horario repetido.
// Ahora, solo lo que sirve aquí: la cartera de CADA vendedor, cuántos clientes no tienen vendedor (y asignarlos de una
// vez) y pasar la cartera completa de un vendedor a otro. El horario y el reparto viven en Conversaciones.
import React, { useCallback, useEffect, useState } from 'react'
import { Hoja } from '../../app/Hoja'
import { avatarColor } from '../../lib/format'
import { inicialesDe } from '../chat/Asesorias'
import { useRole } from '../../auth/RoleContext'
import { hasSupabase, supabase } from '../../lib/supabase'
import { atencion, type Vendedor } from '../../data/ops/atencion'

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>
const limpio = (m?: string) => (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim() || 'No se pudo completar.'
const n = (x: number) => x.toLocaleString('es-MX')

function Pasar({ titulo, explica, cuantos, destinos, permitirReparto, onCerrar, onConfirmar }: {
  titulo: string; explica: string; cuantos: number; destinos: Vendedor[]; permitirReparto?: boolean
  onCerrar: () => void; onConfirmar: (a: string | null, motivo: string) => Promise<string | null>
}) {
  const [a, setA] = useState(permitirReparto ? '__parejo__' : '')
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ok = (a !== '') && motivo.trim().length >= 3 && !ocupado
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={titulo} testid="cartera-pasar"
      pie={<button type="button" className="btn" disabled={!ok} onClick={async () => { setOcupado(true); setError(null); const e = await onConfirmar(a === '__parejo__' ? null : a, motivo.trim()); setOcupado(false); if (e) setError(e) }} data-testid="cartera-pasar-confirmar">{ocupado ? 'Pasando…' : `Pasar ${n(cuantos)} cliente${cuantos === 1 ? '' : 's'}`}</button>}>
      <div style={{ display: 'grid', gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-2)' }}>{explica}</p>
        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>¿A quién?
          <select value={a} onChange={(e) => setA(e.target.value)} data-testid="cartera-pasar-a">
            {!permitirReparto && <option value="">Elige vendedor…</option>}
            {permitirReparto && <option value="__parejo__">Repartirlos parejo entre los vendedores de Ventas</option>}
            {destinos.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>Motivo<input value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="p. ej. Roberto sale de vacaciones" data-testid="cartera-pasar-motivo" /></label>
        <small style={{ color: 'var(--ink-3)' }}>Cada cliente queda con su historial (quién lo tenía, quién lo pasó y por qué). Sus conversaciones abiertas pasan a la nueva persona sin cortar una plática en curso.</small>
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

export function Carteras() {
  const { setScreen } = useRole()
  const [vend, setVend] = useState<Vendedor[] | null>(null)
  const [res, setRes] = useState<{ sin_vendedor: number; clientes: number } | null>(null)
  const [pasando, setPasando] = useState<Vendedor | 'sin' | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    const v = await atencion.vendedores(); if (v.ok) setVend(v.data); else setError(v.error)
    if (hasSupabase) { const { data } = await rpc('carteras_resumen'); if (data) setRes(data as { sin_vendedor: number; clientes: number }) }
  }, [])
  useEffect(() => { void cargar() }, [cargar])
  const destinos = (excluir?: string) => (vend ?? []).filter((v) => v.elegible_nuevos && v.id !== excluir)
  const total = (vend ?? []).reduce((t, v) => t + v.clientes, 0)
  return (
    <div className="grid" style={{ gap: 14 }} data-testid="carteras">
      <div className="ct-head">
        <div><b className="ct-tit">Carteras</b><span className="ct-sub">Qué clientes tiene cada vendedor. El vendedor de un cliente en particular se cambia en su ficha (Clientes → Comercial).</span></div>
        <button type="button" className="btn ghost sm" onClick={() => setScreen('av_equipo')}>Permisos del equipo</button>
      </div>
      {aviso && <div className="pc-msg ok" role="status" data-testid="carteras-aviso">{aviso}</div>}
      {error && <div className="pc-msg" role="alert">{error}</div>}
      <div className="card ct-lista">
        {(vend ?? []).map((v) => {
          const pct = total > 0 ? Math.round((v.clientes / total) * 100) : 0
          return (
            <div key={v.id} className="ct-fila" data-testid="cartera-vendedor">
              <span className="ct-av" style={{ background: avatarColor(v.nombre) }} aria-hidden>{inicialesDe(v.nombre)}</span>
              <div className="ct-info">
                <b>{v.nombre}</b>
                <span className="ct-tags">
                  {!v.activo && <span className="pill p-dang">Inactivo</span>}
                  <span className={'pill ' + (v.conversaciones ? 'p-ok' : 'p-neu')}>{v.conversaciones ? 'Atiende conversaciones' : 'No atiende conversaciones'}</span>
                  <span className={'pill ' + (v.nuevos_clientes ? 'p-ok' : 'p-neu')}>{v.nuevos_clientes ? 'Recibe clientes nuevos' : 'No recibe nuevos'}</span>
                </span>
              </div>
              <div className="ct-num"><b>{n(v.clientes)}</b><span>clientes · {pct} %</span><i className="ct-barra"><i style={{ width: `${pct}%` }} /></i></div>
              <button type="button" className="btn ghost sm" disabled={v.clientes === 0} onClick={() => { setAviso(null); setPasando(v) }} data-testid="cartera-pasar-abrir">Pasar su cartera a…</button>
            </div>
          )
        })}
        {res && (
          <div className={'ct-fila' + (res.sin_vendedor > 0 ? ' ct-fila--sin' : '')} data-testid="cartera-sin-vendedor">
            <span className="ct-av ct-av--sin" aria-hidden>?</span>
            <div className="ct-info"><b>Sin vendedor</b><span className="ct-sub">Clientes activos que nadie atiende. Cuando escriben, se reparten solos; aquí puedes asignarlos de una vez.</span></div>
            <div className="ct-num"><b>{n(res.sin_vendedor)}</b><span>de {n(res.clientes)} clientes</span></div>
            <button type="button" className={res.sin_vendedor > 0 ? 'btn sm' : 'btn ghost sm'} disabled={res.sin_vendedor === 0} onClick={() => { setAviso(null); setPasando('sin') }} data-testid="cartera-asignar-sin">Asignarlos…</button>
          </div>
        )}
        {vend == null && !error && <div className="ct-fila" style={{ color: 'var(--ink-3)' }}>Cargando carteras…</div>}
      </div>
      {pasando && pasando !== 'sin' && (
        <Pasar titulo={`Pasar la cartera de ${pasando.nombre}`} cuantos={pasando.clientes} destinos={destinos(pasando.id)}
          explica={`Sus ${n(pasando.clientes)} clientes pasan a otro vendedor. Útil si se va, cambia de puesto o sale de vacaciones.`}
          onCerrar={() => setPasando(null)}
          onConfirmar={async (a, motivo) => {
            const { data, error: e } = await rpc('cartera_transferir', { p_de: pasando.id, p_a: a, p_motivo: motivo })
            if (e) return limpio(e.message)
            setPasando(null); setAviso(`Listo: ${n(Number((data as { clientes?: number }).clientes ?? 0))} clientes pasaron a ${(vend ?? []).find((x) => x.id === a)?.nombre ?? 'su nuevo vendedor'}.`); void cargar(); return null
          }} />
      )}
      {pasando === 'sin' && res && (
        <Pasar titulo="Asignar clientes sin vendedor" cuantos={res.sin_vendedor} destinos={destinos()} permitirReparto
          explica={`${n(res.sin_vendedor)} clientes activos no tienen vendedor. Puedes dárselos a una persona o repartirlos parejo entre los vendedores de Ventas que reciben clientes nuevos. A Dirección no le toca reparto: solo los clientes que se le asignan a mano.`}
          onCerrar={() => setPasando(null)}
          onConfirmar={async (a, motivo) => {
            const { data, error: e } = await rpc('cartera_asignar_sin_vendedor', { p_a: a, p_motivo: motivo })
            if (e) return limpio(e.message)
            setPasando(null); setAviso(`Listo: ${n(Number((data as { clientes?: number }).clientes ?? 0))} clientes ya tienen vendedor.`); void cargar(); return null
          }} />
      )}
    </div>
  )
}
