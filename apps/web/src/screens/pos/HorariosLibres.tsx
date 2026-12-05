// HORARIOS LIBRES (4 dic 2026, Roberto: «para ver los horarios disponibles de entrega, ¿a dónde me meto?»; luego «lo mismo
// con Dirección»). Consulta de solo lectura de los horarios de entrega local: libre u ocupado, SIN datos del cliente (la
// agenda completa con dirección y teléfono sigue siendo de Dirección, Almacén y Chofer). Para apartar uno se elige al
// hacer la venta (Punto de venta → Chofer local) o con «Cambiar entrega» en el pedido.
import React from 'react'
import { HorarioEntregaPicker } from '../../app/HorarioEntregaPicker'
// AUTOBÚS CON HORARIO (4 dic 2026) · ETN / Unidos / Norte de Sinaloa usan los MISMOS horarios (el chofer los lleva a la central).

export function HorariosLibres({ cargar }: { cargar?: React.ComponentProps<typeof HorarioEntregaPicker>['cargar'] }) {
  return (
    <div className="card" style={{ padding: 16, display: 'grid', gap: 12 }} data-testid="horarios-libres">
      <div>
        <div style={{ fontWeight: 600, fontSize: 15 }}>Horarios de entrega local</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>
          Aquí ves qué horarios del chofer siguen libres cada día (también los usan los envíos por autobús: el chofer los lleva a la central). Solo es para consultar: el horario se aparta al hacer la venta
          (Punto de venta → «Chofer local») o con «Cambiar entrega» en un pedido.
        </div>
      </div>
      <HorarioEntregaPicker value={null} onChange={() => {}} soloVer {...(cargar ? { cargar } : {})} />
    </div>
  )
}
