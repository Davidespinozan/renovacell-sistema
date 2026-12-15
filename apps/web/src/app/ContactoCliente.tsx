// CONTACTO DEL CLIENTE (7 dic 2026, Alberto: «en los datos de la persona debe salirme su número y su correo»). Almacén no
// lee la ficha del cliente; la base le da solo teléfono y correo del cliente de ESE pedido (pedido_contacto), para la guía.
import { useEffect, useState } from 'react'
import { hasSupabase, supabase } from '../lib/supabase'

export function ContactoCliente({ orderId }: { orderId: string }) {
  const [c, setC] = useState<{ telefono: string | null; correo: string | null } | null>(null)
  useEffect(() => {
    let vivo = true
    setC(null)
    if (!hasSupabase) return
    try {
      void Promise.resolve(supabase.rpc('pedido_contacto' as never, { p_order: orderId } as never))
        .then((r) => { if (vivo) setC(((r as { data?: unknown } | undefined)?.data as { telefono: string | null; correo: string | null } | null) ?? null) })
        .catch(() => {})
    } catch { /* sin contacto: no estorba */ }
    return () => { vivo = false }
  }, [orderId])
  if (!c || (!c.telefono && !c.correo)) return null
  return (
    <div data-testid={`contacto-${orderId}`}>
      <h4>Datos del cliente</h4>
      <div className="hoy-detalle-dir">{[c.telefono ? `Tel: ${c.telefono}` : null, c.correo ? `Correo: ${c.correo}` : null].filter(Boolean).join(' · ')}</div>
    </div>
  )
}
