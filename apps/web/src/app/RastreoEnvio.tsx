// PAQ-A · Bloque de rastreo de paquetería, el MISMO para Empaque, Seguimiento y el portal del doctor: estado actual,
// quién recibió, última actualización e historial de eventos. `vista="cliente"` usa lenguaje para el cliente y no
// ofrece forzar la consulta. Sin rastreo disponible no pinta nada.
import React, { useState } from 'react'
import { Icon } from './icons'
import { fmtDate } from '../lib/format'
import { ETIQUETA_RASTREO, type Rastreo } from '../data/shipping/rastreo'

const hora = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${fmtDate(iso)} · ${d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` }

export function RastreoEnvio({ rastreo, cargando, onActualizar, vista = 'staff', compacto = false, acciones, enLinea = false }: {
  rastreo: Rastreo | null; cargando: boolean; onActualizar?: () => void; vista?: 'staff' | 'cliente'
  /** 15 dic 2026 (David: «roba mucho espacio»): una sola línea sin caja; la explicación larga queda al pasar el mouse. */
  compacto?: boolean
  /** Botones extra a la derecha de la línea compacta (p. ej. cerrar la entrega). */
  acciones?: React.ReactNode
  /** Solo el estado, como piezas sueltas dentro del renglón de quien lo usa (sin caja ni botones). */
  enLinea?: boolean
}) {
  const [abierto, setAbierto] = useState(false)
  // EN LÍNEA (15 dic 2026, David: «se siente demasiado alargado»): solo el estado, dentro del renglón de quien lo usa; los
  // botones los pone él. El historial y los avisos bajan a su propio renglón (flex-basis 100%).
  if (enLinea && vista === 'staff') {
    if (!rastreo) return cargando ? <span className="rastreo-act" data-testid="rastreo-cargando">Consultando a la paquetería…</span> : null
    const ec = ETIQUETA_RASTREO[rastreo.estado]
    const explica = rastreo.estado === 'sin_eventos' ? 'La paquetería aún no registra movimientos: el paquete sigue en el local hasta entregarlo en sucursal o que pasen a recogerlo.' : undefined
    return (
      <>
        <span className={'pill ' + ec.pill} data-testid="rastreo-estado" title={explica}>{ec.label}</span>
        {rastreo.retraso ? <span className="rastreo-retraso" data-testid="rastreo-retraso">Retraso: {rastreo.retraso}</span>
          : rastreo.descripcion && rastreo.estado !== 'entregado' ? <span className="rastreo-desc">{rastreo.descripcion}</span> : null}
        {rastreo.estado === 'entregado' && rastreo.firmadoPor && <span className="rastreo-act">Recibió: {rastreo.firmadoPor}</span>}
        {rastreo.actualizadoAt && <span className="rastreo-act" title="Última consulta a la paquetería">act. {hora(rastreo.actualizadoAt)}</span>}
        {rastreo.eventos.length > 0 && <button type="button" className="rc-link" onClick={() => setAbierto((v) => !v)} data-testid="rastreo-ver-historial">{abierto ? 'ocultar historial' : `historial (${rastreo.eventos.length})`}</button>}
        {rastreo.aviso && <span className="rastreo-aviso rastreo-full" data-testid="rastreo-aviso">{rastreo.aviso}</span>}
        {rastreo.cierre === 'pendiente' && <span className="rastreo-aviso rastreo-full">La paquetería ya lo reporta entregado; el pedido se cerrará cuando Almacén o Dirección actualicen el rastreo.</span>}
        {abierto && (
          <ol className="rastreo-hist rastreo-full" data-testid="rastreo-historial">
            {rastreo.eventos.map((ev, i) => <li key={ev.at + ev.codigo + i}><span>{hora(ev.at)}</span><span>{ev.descripcion || ev.codigo || 'Movimiento'}{ev.lugar ? <span style={{ color: 'var(--ink-3)' }}> · {ev.lugar}</span> : null}</span></li>)}
          </ol>
        )}
      </>
    )
  }
  if (compacto && vista === 'staff') {
    if (!rastreo) return cargando ? <div className="rastreo-linea" data-testid="rastreo-cargando"><span className="rastreo-act">Consultando a la paquetería…</span>{acciones && <span className="rastreo-acc">{acciones}</span>}</div> : acciones ? <div className="rastreo-linea"><span className="rastreo-acc">{acciones}</span></div> : null
    const ec = ETIQUETA_RASTREO[rastreo.estado]
    const explica = rastreo.estado === 'sin_eventos' ? 'La paquetería aún no registra movimientos: el paquete sigue en el local hasta entregarlo en sucursal o que pasen a recogerlo.' : undefined
    return (
      <div data-testid="rastreo-envio">
        <div className="rastreo-linea">
          <span className={'pill ' + ec.pill} data-testid="rastreo-estado" title={explica}>{ec.label}</span>
          {rastreo.retraso ? <span className="rastreo-retraso" data-testid="rastreo-retraso">Retraso: {rastreo.retraso}</span>
            : rastreo.descripcion && rastreo.estado !== 'entregado' ? <span className="rastreo-desc">{rastreo.descripcion}</span> : null}
          {rastreo.estado === 'entregado' && rastreo.firmadoPor && <span className="rastreo-act">Recibió: {rastreo.firmadoPor}</span>}
          {rastreo.actualizadoAt && <span className="rastreo-act">act. {hora(rastreo.actualizadoAt)}</span>}
          {rastreo.eventos.length > 0 && <button type="button" className="rc-link" onClick={() => setAbierto((v) => !v)} data-testid="rastreo-ver-historial">{abierto ? 'ocultar historial' : `historial (${rastreo.eventos.length})`}</button>}
          <span className="rastreo-acc">
            {onActualizar && rastreo.estado !== 'entregado' && <button className="btn ghost sm" type="button" onClick={onActualizar} disabled={cargando} data-testid="rastreo-actualizar"><Icon name="clock" style={{ width: 13, height: 13 }} /> {cargando ? 'Consultando…' : 'Actualizar rastreo'}</button>}
            {acciones}
          </span>
        </div>
        {rastreo.aviso && <div className="rastreo-aviso" data-testid="rastreo-aviso">{rastreo.aviso}</div>}
        {rastreo.cierre === 'pendiente' && <div className="rastreo-aviso">La paquetería ya lo reporta entregado; el pedido se cerrará cuando Almacén o Dirección actualicen el rastreo.</div>}
        {abierto && (
          <ol className="rastreo-hist" data-testid="rastreo-historial">
            {rastreo.eventos.map((ev, i) => <li key={ev.at + ev.codigo + i}><span>{hora(ev.at)}</span><span>{ev.descripcion || ev.codigo || 'Movimiento'}{ev.lugar ? <span style={{ color: 'var(--ink-3)' }}> · {ev.lugar}</span> : null}</span></li>)}
          </ol>
        )}
      </div>
    )
  }
  if (!rastreo) return cargando ? <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }} data-testid="rastreo-cargando">Consultando a la paquetería…</div> : null
  const e = ETIQUETA_RASTREO[rastreo.estado]
  return (
    <div style={{ marginTop: 10, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--cp-surface, #fff)' }} data-testid="rastreo-envio">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className={'pill ' + e.pill} data-testid="rastreo-estado">{vista === 'cliente' ? e.cliente : e.label}</span>
        {rastreo.estado === 'entregado' && rastreo.firmadoPor && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Recibió: {rastreo.firmadoPor}</span>}
        {rastreo.estado === 'entregado' && rastreo.entregadoAt && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{hora(rastreo.entregadoAt)}</span>}
        {vista === 'staff' && onActualizar && rastreo.estado !== 'entregado' && (
          <button className="btn ghost sm" type="button" style={{ marginLeft: 'auto' }} onClick={onActualizar} disabled={cargando} data-testid="rastreo-actualizar">
            <Icon name="clock" style={{ width: 13, height: 13 }} /> {cargando ? 'Consultando…' : 'Actualizar rastreo'}
          </button>
        )}
      </div>
      {rastreo.descripcion && rastreo.estado !== 'entregado' && <div style={{ fontSize: 12.5, marginTop: 6 }}>{rastreo.descripcion}</div>}
      {vista === 'staff' && rastreo.retraso && <div style={{ fontSize: 12.5, marginTop: 6, color: 'var(--danger, #b91c1c)', fontWeight: 600 }} data-testid="rastreo-retraso">Retraso: {rastreo.retraso}</div>}
      {rastreo.estado === 'sin_eventos' && vista === 'staff' && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>La paquetería aún no registra movimientos: el paquete sigue en el local hasta entregarlo en sucursal o que pasen a recogerlo.</div>}
      {rastreo.aviso && <div style={{ fontSize: 12, color: 'var(--warn, #b45309)', marginTop: 6 }} data-testid="rastreo-aviso">{rastreo.aviso}</div>}
      {vista === 'staff' && rastreo.cierre === 'pendiente' && <div style={{ fontSize: 12, color: 'var(--warn, #b45309)', marginTop: 6 }}>La paquetería ya lo reporta entregado; el pedido se cerrará cuando Almacén o Dirección actualicen el rastreo.</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, fontSize: 11.5, color: 'var(--ink-3)' }}>
        {rastreo.actualizadoAt && <span>Actualizado: {hora(rastreo.actualizadoAt)}</span>}
        {rastreo.eventos.length > 0 && (
          <button type="button" onClick={() => setAbierto((v) => !v)} style={{ border: 0, background: 'none', padding: 0, color: 'var(--green-deep)', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5 }} data-testid="rastreo-ver-historial">
            {abierto ? 'Ocultar historial' : `Ver historial (${rastreo.eventos.length})`}
          </button>
        )}
      </div>
      {abierto && (
        <ol style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 6 }} data-testid="rastreo-historial">
          {rastreo.eventos.map((ev, i) => (
            <li key={ev.at + ev.codigo + i} style={{ fontSize: 12, display: 'grid', gridTemplateColumns: '150px 1fr', gap: 8 }}>
              <span style={{ color: 'var(--ink-3)' }}>{hora(ev.at)}</span>
              <span>{ev.descripcion || ev.codigo || 'Movimiento'}{ev.lugar ? <span style={{ color: 'var(--ink-3)' }}> · {ev.lugar}</span> : null}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
