// CLIENTES (Ventas) = MISMA población comercial que Admin "Doctores" (customers). El vendedor
// consulta TODO el directorio por defecto ("Todos") y puede filtrar a "Mi cartera" (por seller_name).
// Read-only para pos (sin update/delete/reasignación). La lógica vive en CustomerDirectory (compartida).
// DEUDA TÉCNICA: "Mi cartera" usa seller_name (matching por nombre, frágil). El ownership futuro
// debería basarse en un id estable de vendedor (seller/profile id), no en comparación de nombres.
import { CustomerDirectory } from '../app/CustomerDirectory'
import { PorVerificar } from './PorVerificar'   // AVISO-VERIF · los que mandaron su verificación
import { ClasificarCartera } from './ClasificarCartera'   // HERRAMIENTAS DEL VENDEDOR · doctor/clínica y especialidad
import { useState } from 'react'
import { Prospectar } from './pos/Prospectar'   // NUEVO CLIENTE (alta completa) → y su primer WhatsApp

export function Clientes() {
  const [registrando, setRegistrando] = useState(false)
  return (
    <div className="grid" style={{ gap: 16 }}>
      {/* NUEVO PROSPECTO · 15 dic 2026 (David: «abarca toda una hilera, es innecesario»): el botón va en la fila de
          «Mi cartera · Buscar en todos», no en un recuadro propio. */}
      <Prospectar abierto={registrando} onCerrar={() => setRegistrando(false)} />
      <PorVerificar />
      <CustomerDirectory title="Clientes" scope="all" carteraToggle
        accion={<button type="button" className="btn sm" onClick={() => setRegistrando(true)} data-testid="clientes-nuevo-prospecto">＋ Nuevo cliente</button>} />
      {/* UX MODERNO · la herramienta de clasificar va después de la lista (antes estorbaba arriba) */}
      <ClasificarCartera />
    </div>
  )
}
