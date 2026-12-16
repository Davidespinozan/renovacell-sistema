// ENVÍOS POR DEFINIR en el Inicio de Ventas (16 dic 2026, Toño: «que les aparezcan en el Inicio esos pendientes por
// definir entregas»). Sin pendientes, la sección no ocupa lugar.
import React from 'react'
import { capitalizarNombre } from '../../lib/nombres'
import { fmtDate } from '../../lib/format'
import { useEnviosPorDefinir } from '../../data/ops/enviosPorDefinir'
import { ListaInicio, Seccion } from './primitives'

export function EnviosPorDefinir({ equipo = false, onAbrir }: { equipo?: boolean; onAbrir?: () => void }) {
  const { lista } = useEnviosPorDefinir()
  if (!lista.length) return null
  return (
    <Seccion titulo={equipo ? 'Envíos por definir del equipo' : 'Tus envíos por definir'} nivel="atencion" conteo={lista.length} id="envios-por-definir">
      <div className="ms" style={{ marginBottom: 8 }}>Ya están vendidos y apartados, pero Almacén no los manda hasta que confirmes con el cliente. Ajusta la entrega con «Cambiar entrega u horario» y en Notas del pedido presiona «Ya se puede dar salida».</div>
      <ListaInicio testid="envios-por-definir">
        {lista.map((e) => (
          <button key={e.order_id} type="button" className="taskrow" onClick={onAbrir} data-testid="envio-por-definir">
            <span className="taskrow-tx">
              <span className="taskrow-t">{capitalizarNombre(e.cliente ?? '') || 'Cliente'}</span>
              <span className="taskrow-d">
                <span className="mono">{e.folio}</span>{e.entrega ? ` · ${e.entrega}` : ''}
                {equipo && e.vendedor ? ` · ${capitalizarNombre(e.vendedor)}` : ''}
              </span>
              <span className="taskrow-d">{e.desde ? `Por definir desde ${fmtDate(e.desde)}` : 'Por definir'}{e.esperando_mercancia ? ' · esperando mercancía' : ''}</span>
            </span>
            <span className="pill p-warn">Por definir</span>
          </button>
        ))}
      </ListaInicio>
    </Seccion>
  )
}
