// ENVÍOS POR DEFINIR en el Inicio de Ventas (16 dic 2026, Toño: «que les aparezcan en el Inicio esos pendientes por
// definir entregas»). Sin pendientes, la sección no ocupa lugar.
// DETENIDOS (18 dic 2026, Alberto): aquí vive el recordatorio del vendedor (Almacén ya no ve estos pedidos). Cada renglón
// dice por qué está detenido, su fecha tentativa o desde cuándo está guardado, y tiene «Confirmar envío» para liberarlo.
import React from 'react'
import { capitalizarNombre } from '../../lib/nombres'
import { fmtDate } from '../../lib/format'
import { useEnviosPorDefinir } from '../../data/ops/enviosPorDefinir'
import { recordatorioDetenido, useNotasAbiertas } from '../../data/ops/notasPedido'
import { fechaCorta } from '../../data/ops/entrega'
import { hoyNegocio } from '../../data/periodo'
import { useAllOrders } from '../../data/hooks/useOrders'
import { BotonConfirmarEnvio } from '../../app/ConfirmarEnvio'
import { ListaInicio, Seccion } from './primitives'

export function EnviosPorDefinir({ equipo = false, onAbrir }: { equipo?: boolean; onAbrir?: () => void }) {
  const { lista, recargar } = useEnviosPorDefinir(equipo)
  const notas = useNotasAbiertas()
  const { data: orders } = useAllOrders()
  if (!lista.length) return null
  const hoy = hoyNegocio()
  return (
    <Seccion titulo={equipo ? 'Envíos detenidos del equipo' : 'Tus envíos detenidos'} nivel="atencion" conteo={lista.length} id="envios-por-definir">
      <div className="ms" style={{ marginBottom: 8 }}>Ya están vendidos y apartados, pero Almacén no los ve. Cuando el cliente confirme, presiona «Confirmar envío» con la fecha en que sale.</div>
      <ListaInicio testid="envios-por-definir">
        {lista.map((e) => {
          const r = notas[e.order_id]
          const rec = r ? recordatorioDetenido(r, hoy) : null
          const guardado = r?.detencion === 'guardado'
          const o = orders.find((x) => x.id === e.order_id)
          return (
            <div key={e.order_id} className="taskrow" data-testid="envio-por-definir" style={{ flexWrap: 'wrap', rowGap: 8 }}>
              <button type="button" className="taskrow-tx" onClick={onAbrir} style={{ flex: '1 1 220px', background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                <span className="taskrow-t">{capitalizarNombre(e.cliente ?? '') || 'Cliente'}</span>
                <span className="taskrow-d">
                  <span className="mono">{e.folio}</span>{e.entrega ? ` · ${e.entrega}` : ''}
                  {equipo && e.vendedor ? ` · ${capitalizarNombre(e.vendedor)}` : ''}
                </span>
                <span className="taskrow-d">
                  {guardado ? `Guardado desde ${e.desde ? fmtDate(e.desde) : 'hace poco'}` : r?.tentativa ? `Fecha tentativa: ${fechaCorta(r.tentativa)}` : e.desde ? `Detenido desde ${fmtDate(e.desde)}` : 'Detenido'}
                  {e.esperando_mercancia ? ' · esperando mercancía' : ''}
                </span>
                {rec && <span className="taskrow-d" style={{ fontWeight: 600, color: rec.nivel === 'vencido' ? 'var(--danger)' : 'var(--warn)' }} data-testid="envio-por-definir-recordatorio">{rec.texto}</span>}
              </button>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span className={'pill ' + (rec?.nivel === 'vencido' ? 'p-dang' : 'p-warn')}>{rec?.nivel === 'vencido' ? 'Vencido' : guardado ? 'Guardado' : 'Por confirmar'}</span>
                {o && <BotonConfirmarEnvio order={o} onListo={() => void recargar()} />}
              </span>
            </div>
          )
        })}
      </ListaInicio>
    </Seccion>
  )
}
