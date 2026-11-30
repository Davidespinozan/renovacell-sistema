// AVISO AL CLIENTE EN LA CAPTURA (30 nov 2026). Toño: «en todas las ventas que capturamos le llega un mensaje al cliente
// por cada pedido y les crea confusión». Dueño: que se vea el mensaje antes y se elija si se manda y por qué medio.
// Lo elegido viaja en el pedido (shipping_meta.aviso_cliente) y rige «Recibimos su pedido» y «Confirmamos el pago» de ESE
// pedido. «Va en camino» (con la guía) y «Entregado» no cambian.
import React from 'react'

export type MedioAviso = 'no' | 'whatsapp' | 'correo' | 'ambos'
export const canalesDe = (m: MedioAviso): string[] => (m === 'ambos' ? ['whatsapp', 'correo'] : m === 'no' ? [] : [m])
export const avisoClienteMeta = (m: MedioAviso) => ({ aviso_cliente: { canales: canalesDe(m) } })

const OPCIONES: Array<{ k: MedioAviso; t: string }> = [
  { k: 'no', t: 'No enviar' }, { k: 'whatsapp', t: 'WhatsApp' }, { k: 'correo', t: 'Correo' }, { k: 'ambos', t: 'Los dos' },
]
const pesos = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const primerNombre = (s: string) => (s || '').trim().split(/\s+/)[0] || 'Doctor(a)'

/** Los textos son los de las plantillas aprobadas por Meta (aviso_pedido_recibido / aviso_pago_confirmado). */
export function textosAviso(p: { nombre: string; total: number; pagado: boolean }): string[] {
  const n = primerNombre(p.nombre)
  const recibido = `Hola ${n}, recibimos su pedido (folio) por ${pesos(p.total)}. Le avisaremos por este medio cuando confirmemos su pago y cuando salga a entrega.`
  const pago = `Hola ${n}, confirmamos el pago de su pedido (folio). Ya lo estamos preparando y le avisaremos cuando salga a entrega.`
  return p.pagado ? [pago] : [recibido]
}

export function AvisoCliente({ nombre, total, pagado, value, onChange, mostrador = false }: {
  nombre: string; total: number; pagado: boolean; value: MedioAviso; onChange: (m: MedioAviso) => void; mostrador?: boolean
}) {
  const textos = textosAviso({ nombre, total, pagado })
  return (
    <div style={{ marginTop: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }} data-testid="aviso-cliente">
      <div style={{ fontSize: 10.5, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-3)', fontWeight: 700 }}>Aviso al cliente</div>
      <div className="seg" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        {OPCIONES.map((o) => <button key={o.k} type="button" className={value === o.k ? 'active' : undefined} onClick={() => onChange(o.k)} data-testid={`aviso-${o.k}`}>{o.t}</button>)}
      </div>
      {value === 'no'
        ? <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }}>No se le manda confirmación{mostrador ? ' de esta venta' : ' de este pedido'}. {mostrador ? '' : 'Cuando salga con su guía sí le llega «Va en camino».'}</div>
        : <>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }}>Le llegará {value === 'ambos' ? 'por WhatsApp y por correo' : value === 'whatsapp' ? 'por WhatsApp' : 'por correo'}:</div>
            {textos.map((t) => <div key={t} style={{ marginTop: 6, padding: '8px 10px', background: 'var(--ok-bg, #EAF4EC)', borderRadius: 10, fontSize: 12.5, lineHeight: 1.45 }} data-testid="aviso-vista">{t}</div>)}
            {!pagado && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>Y cuando se registre su pago, «Confirmamos el pago de su pedido» por el mismo medio.</div>}
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>Si no tiene WhatsApp o correo registrado, por ese medio no sale.</div>
          </>}
    </div>
  )
}
