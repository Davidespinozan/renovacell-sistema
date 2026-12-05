// @vitest-environment jsdom
// AUTOBÚS CON HORARIO (4 dic 2026, Roberto): ETN / Unidos de Sinaloa / Norte de Sinaloa los lleva el chofer a la central:
// al elegirlas se elige un horario del chofer (mismo selector que la entrega local) y sin él no se puede continuar.
// El chofer marca «Lo dejé en la central» (con la guía si se la dieron); Almacén captura la guía después.
import React, { useState } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SelectorEntrega, eleccionCompleta } from './SelectorEntrega'
import { DejarEnCentral, GuiaCentral } from '../screens/driver/DejarEnCentral'
import type { EleccionEntregaServidor, HorariosDisponibles, OpcionesEntrega } from '../data/ops/entrega'

vi.mock('../lib/supabase', () => ({ hasSupabase: true, supabase: { rpc: vi.fn() } }))
beforeEach(cleanup)

const base = { permitido: true, motivo: null, disponible: true, salida: '2026-12-04', antes_de_corte: true }
const OPS: OpcionesEntrega = {
  actor: 'staff', subtotal: 6000, cp: null, local: false,
  corte: { hora: '15:30', zona: 'America/Mazatlan', antes_de_corte: true, hoy: '2026-12-04' },
  regla: { foraneo_gratis_desde: 5000, foraneo_flete: 600, local_gratis_desde: 500 },
  recoge: { lugar: 'Sucursal Renovacell, Culiacán', horario: 'L–S 10:00–18:00' },
  sugerida: 'foraneo_tns',
  opciones: [
    { ...base, id: 'recoge', tipo: 'recoge', paqueteria: null, flete: 0, llega_desde: '2026-12-04', llega_hasta: '2026-12-04', texto: 'Recoger en sucursal' },
    { ...base, id: 'foraneo_dhl', tipo: 'foraneo', paqueteria: 'dhl', flete: 0, llega_desde: '2026-12-05', llega_hasta: '2026-12-08', texto: 'Envío por DHL' },
    { ...base, id: 'foraneo_tns', tipo: 'foraneo', paqueteria: 'tns', flete: 0, llega_desde: '2026-12-05', llega_hasta: '2026-12-07', texto: 'Paquetería de autobús Norte de Sinaloa' },
  ],
}
const DISP: HorariosDisponibles = {
  zona: 'America/Mazatlan', hoy: '2026-12-04', ahora: '09:00', salida: '2026-12-04', antes_de_corte: true, corte: '15:30', cupo: 1, intervalo_min: 30, margen_min: 60,
  franjas: [{ desde: '10:30', hasta: '13:30' }],
  dias: [{ fecha: '2026-12-04', dia_semana: 5, disponibles: 1, slots: [
    { inicio: '10:30', fin: '11:00', ocupados: 0, cupo: 1, disponible: true, motivo: null },
    { inicio: '11:00', fin: '11:30', ocupados: 1, cupo: 1, disponible: false, motivo: 'OCUPADO' },   // un local ya lo apartó: mismo cupo
  ] }],
}

function Arnes() {
  const [v, setV] = useState<EleccionEntregaServidor | null>(null)
  const [ops, setOps] = useState<OpcionesEntrega | null>(null)
  return (
    <div>
      <SelectorEntrega subtotal={6000} cp={null} value={v} onChange={(e, o) => { setV(e); setOps(o) }} cargar={async () => ({ ok: true, data: OPS })} cargarHorarios={async () => ({ ok: true, data: DISP })} />
      <pre data-testid="valor">{JSON.stringify(v)}</pre>
      <span data-testid="completa">{String(eleccionCompleta(v, ops))}</span>
    </div>
  )
}

describe('AUTOBÚS CON HORARIO · venta', () => {
  it('con autobús aparece el horario del chofer, es obligatorio y viaja con la opción', async () => {
    render(<Arnes />)
    await waitFor(() => expect(screen.getByTestId('entrega-foraneo_tns').querySelector('input')).toBeChecked())
    expect(screen.getByTestId('entrega-horario')).toHaveTextContent(/Horario del chofer a la central de autobuses/)
    expect(screen.getByTestId('completa')).toHaveTextContent('false')   // sin horario no se continúa
    await waitFor(() => expect(screen.getByTestId('horario-2026-12-04-10:30')).toBeInTheDocument())
    expect(screen.getByTestId('horario-2026-12-04-11:00')).toBeDisabled()   // el horario que ocupó un local tampoco se ofrece
    fireEvent.click(screen.getByTestId('horario-2026-12-04-10:30'))
    expect(screen.getByTestId('valor')).toHaveTextContent('{"opcion":"foraneo_tns","horario":{"fecha":"2026-12-04","inicio":"10:30"}}')
    expect(screen.getByTestId('completa')).toHaveTextContent('true')
    expect(screen.getByTestId('entrega-foraneo_tns')).toHaveTextContent(/El chofer lo lleva a la central hoy a las 10:30/)
  })

  it('DHL y recoger siguen sin horario', async () => {
    render(<Arnes />)
    await waitFor(() => expect(screen.getByTestId('entrega-foraneo_tns').querySelector('input')).toBeChecked())
    fireEvent.click(screen.getByTestId('entrega-foraneo_dhl'))
    expect(screen.queryByTestId('entrega-horario')).toBeNull()
    expect(screen.getByTestId('completa')).toHaveTextContent('true')
    fireEvent.click(screen.getByTestId('entrega-recoge'))
    expect(screen.queryByTestId('entrega-horario')).toBeNull()
  })
})

describe('AUTOBÚS CON HORARIO · chofer y Almacén', () => {
  it('el chofer lo deja en la central con la guía (opcional)', async () => {
    const dejar = vi.fn(async () => ({ ok: true as const, guia: 'TNS-123' }))
    const onListo = vi.fn()
    render(<DejarEnCentral shipmentId="sh-1" folio="S900" onListo={onListo} dejar={dejar} />)
    fireEvent.change(screen.getByTestId('dejar-central-guia'), { target: { value: ' tns-123 ' } })
    fireEvent.click(screen.getByTestId('dejar-central-ok'))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith(true, 'S900 quedó en la central · guía TNS-123.'))
    expect(dejar).toHaveBeenCalledWith('sh-1', 'tns-123')
  })

  it('si el servidor lo rechaza, se dice y no se da por hecho', async () => {
    const onListo = vi.fn()
    render(<DejarEnCentral shipmentId="sh-1" folio="S900" onListo={onListo} dejar={async () => ({ ok: false, error: 'Confirma tu carga antes de dejarla en la central.' })} />)
    fireEvent.click(screen.getByTestId('dejar-central-ok'))
    await waitFor(() => expect(screen.getByTestId('dejar-central-error')).toHaveTextContent(/Confirma tu carga/))
    expect(onListo).toHaveBeenCalledWith(false, expect.stringMatching(/NO quedó/))
  })

  it('Almacén captura la guía de un paquete que ya está en la central (obligatoria)', async () => {
    const dejar = vi.fn(async () => ({ ok: true as const, guia: 'ETN9988' }))
    const onListo = vi.fn()
    render(<GuiaCentral shipmentId="sh-2" status="in_transit" guiaActual={null} folio="S901" onListo={onListo} dejar={dejar} />)
    fireEvent.click(screen.getByTestId('guia-central-abrir'))
    expect(screen.getByTestId('guia-central-guardar')).toBeDisabled()
    fireEvent.change(screen.getByTestId('guia-central-input'), { target: { value: 'ETN9988' } })
    fireEvent.click(screen.getByTestId('guia-central-guardar'))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith('S901: guía ETN9988 guardada.'))
    expect(dejar).toHaveBeenCalledWith('sh-2', 'ETN9988')
  })
})
