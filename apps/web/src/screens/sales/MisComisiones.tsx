// MIS COMISIONES (15 dic 2026, David: «no creo que esté bien que salga en su Inicio; mejor una sección Comisiones en su
// menú, porque les estorba lo importante de la operación diaria»). La factura de la comisión y el historial de meses,
// que antes iban en el Inicio del vendedor, viven aquí. El Inicio solo conserva la cifra del mes en la franja verde.
import React from 'react'
import { useRole } from '../../auth/RoleContext'
import { currentUserId } from '../../lib/supabase'
import { MiFacturaComision } from '../../app/FacturasComision'
import { MiHistorialComisiones } from '../../app/HistorialComisiones'

export function MisComisiones() {
  const { user } = useRole()
  const id = currentUserId()
  if (!user || !id) return null
  return (
    <div className="grid" style={{ gap: 16 }} data-testid="mis-comisiones">
      <MiFacturaComision vendedorId={id} nombre={user.name} siempre />
      <MiHistorialComisiones vendedorId={id} nombre={user.name} />
    </div>
  )
}
