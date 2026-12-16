// AVISO AL CLIENTE EN LA CAPTURA (30 nov 2026). Toño: «en todas las ventas que capturamos le llega un mensaje al cliente
// por cada pedido y les crea confusión». Dueño: que se vea el mensaje antes y se elija si se manda y por qué medio.
// Lo elegido viaja en el pedido (shipping_meta.aviso_cliente) y rige «Recibimos su pedido» y «Confirmamos el pago» de ESE
// pedido. «Va en camino» (con la guía) y «Entregado» no cambian. 15 dic 2026: ya no se pregunta (ver AVISO_SIEMPRE).
import React from 'react'

export type MedioAviso = 'no' | 'whatsapp' | 'correo' | 'ambos'
export const canalesDe = (m: MedioAviso): string[] => (m === 'ambos' ? ['whatsapp', 'correo'] : m === 'no' ? [] : [m])
export const avisoClienteMeta = (m: MedioAviso) => ({ aviso_cliente: { canales: canalesDe(m) } })

const pesos = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const primerNombre = (s: string) => (s || '').trim().split(/\s+/)[0] || 'Doctor(a)'

/** Los textos son los de las plantillas aprobadas por Meta (aviso_pedido_recibido / aviso_pago_confirmado). */
export function textosAviso(p: { nombre: string; total: number; pagado: boolean }): string[] {
  const n = primerNombre(p.nombre)
  const recibido = `Hola ${n}, recibimos su pedido (folio) por ${pesos(p.total)}. Le avisaremos por este medio cuando confirmemos su pago y cuando salga a entrega.`
  const pago = `Hola ${n}, confirmamos el pago de su pedido (folio). Ya lo estamos preparando y le avisaremos cuando salga a entrega.`
  return p.pagado ? [pago] : [recibido]
}

/** 15 dic 2026 (dueño: «no debería preguntar eso, siempre hay que mandarlo»): ya no se elige. Siempre sale por WhatsApp
 *  y por correo (por el que tenga registrado) y aquí solo se muestra el mensaje que le llegará. */
export const AVISO_SIEMPRE: MedioAviso = 'ambos'

export function AvisoCliente(_: {
  nombre: string; total: number; pagado: boolean; value?: MedioAviso; onChange?: (m: MedioAviso) => void; mostrador?: boolean
}) {
  // 16 dic 2026 (Toño: «que no avise nada hasta que salga la entrega con su guía»): al capturar o cobrar ya no sale
  // «Recibimos su pedido» ni «Confirmamos el pago». Aquí solo se dice cuándo le llega el primer mensaje.
  return (
    <div style={{ marginTop: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }} data-testid="aviso-cliente">
      <div style={{ fontSize: 10.5, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-3)', fontWeight: 700 }}>Aviso al cliente</div>
      <div style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.45 }} data-testid="aviso-vista">Ahora no se le manda nada. Su primer mensaje (WhatsApp y correo) le llega cuando el pedido salga a entrega, con su guía si va por paquetería.</div>
    </div>
  )
}
