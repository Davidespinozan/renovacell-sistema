// ENVÍOS ATORADOS en el Inicio de Ventas (16 dic 2026, Toño: «en el Inicio de Roberto todos los envíos atorados para
// darles seguimiento; a Alejandra solo los de sus clientes»). Sin atorados, la sección no ocupa lugar.
import React from 'react'
import { capitalizarNombre } from '../../lib/nombres'
import { fmtDate } from '../../lib/format'
import { RastreoEnvio } from '../../app/RastreoEnvio'
import { leerRastreo } from '../../data/shipping/rastreo'
import { ETIQUETA_ATORADO, useEnviosAtorados } from '../../data/ops/enviosAtorados'
import { ListaInicio, Seccion } from './primitives'

export function EnviosAtorados({ equipo = false }: { equipo?: boolean }) {
  const { lista } = useEnviosAtorados()
  if (!lista.length) return null
  return (
    <Seccion titulo={equipo ? 'Envíos atorados del equipo' : 'Tus envíos atorados'} nivel="atencion" conteo={lista.length} id="envios-atorados">
      <ListaInicio testid="envios-atorados">
        {lista.map((e, i) => {
          const rastreo = leerRastreo(e.seguimiento)   // 16 dic 2026 (Toño): el estado de la paquetería aquí mismo
          return (
            <div key={`${e.order_id}-${e.guia ?? i}`} className="taskrow" data-testid="envio-atorado">
              <span className="taskrow-tx">
                <span className="taskrow-t">{capitalizarNombre(e.cliente ?? '') || 'Cliente'}</span>
                <span className="taskrow-d">
                  <span className="mono">{e.folio}</span>
                  {e.paqueteria ? ` · ${e.paqueteria}` : ''}{e.guia ? ` · guía ${e.guia}` : ''}
                  {equipo && e.vendedor ? ` · ${capitalizarNombre(e.vendedor)}` : ''}
                </span>
                <span className="taskrow-d">{e.motivo}{e.desde && e.tipo !== 'vencido' ? ` · desde ${fmtDate(e.desde)}` : ''}</span>
                {rastreo
                  ? <span className="rastreo-linea" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4 }} data-testid="envio-atorado-rastreo"><RastreoEnvio rastreo={rastreo} cargando={false} enLinea /></span>
                  : e.guia ? <span className="taskrow-d" data-testid="envio-atorado-sin-rastreo">La paquetería aún no reporta movimientos de esta guía.</span> : null}
              </span>
              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                <span className="pill p-warn">{ETIQUETA_ATORADO[e.tipo]}</span>
              </span>
            </div>
          )
        })}
      </ListaInicio>
    </Seccion>
  )
}
