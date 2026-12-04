// HORARIOS (4 dic 2026, Alberto): lo que se entrega en sucursal suelta su horario de chofer y sale de la agenda.
import { describe, it, expect } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408760000_horario_libre_si_recoge.sql?raw'

describe('horario libre si se entrega en sucursal', () => {
  it('al marcarlo para recoger (method recoge) o cambiar la entrega a recoger, se libera su horario', () => {
    expect(mig).not.toMatch(/alter table|create index|drop /i)
    expect(mig).toMatch(/coalesce\(new\.shipping_meta ->> 'method', ''\) = 'recoge'/)
    expect(mig).toMatch(/new\.shipping_meta -> 'entrega' ->> 'tipo', ''\) in \('recoge', 'mostrador'\)/)
    expect(mig).toMatch(/motivo_liberacion = 'Se entrega en sucursal'/)
    expect(mig).toMatch(/motivo_liberacion = 'Pedido cancelado'/)   // lo de antes sigue
  })
})
