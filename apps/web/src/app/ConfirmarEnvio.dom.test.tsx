// @vitest-environment jsdom
// PEDIDOS DETENIDOS (18 dic 2026, Alberto). «Confirmar envío»: agenda la salida y cierra las notas «No darle salida»
// en un solo paso; un pedido ya empacado solo se libera. En modo demostración las notas viven en memoria. Datos inventados.
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ModalConfirmarEnvio } from './ConfirmarEnvio'
import { agregarNota, leerNotas, recordatorioDetenido, textoGuardado, textoPorConfirmar, tipoDetencion, fechaTentativaDe, puedeLiberar } from '../data/ops/notasPedido'
import type { OrderWithItems } from '../data/hooks/useOrders'

afterEach(cleanup)
const pedido = (id: string, status = 'paid') => ({ id, external_ref: 'S000001', status, items: [], shipping_meta: { entrega: { tipo: 'foraneo', texto: 'Envío por Estafeta', salida: '2026-12-20' }, address: { line1: 'Calle 1 #20', cp: '80000', city: 'Culiacán', contact: 'Ana Ruiz' } } }) as unknown as OrderWithItems

describe('Confirmar envío', () => {
  it('agenda la fecha y libera el pedido (cierra «No darle salida»)', async () => {
    await agregarNota('o-ce-1', textoPorConfirmar('2026-12-22'), true)
    const programar = vi.fn(async () => ({ ok: true as const, entrega: { tipo: 'foraneo', texto: 'Envío por Estafeta', salida: '2026-12-22' } as never }))
    const onListo = vi.fn()
    render(<ModalConfirmarEnvio order={pedido('o-ce-1')} programar={programar} onClose={() => {}} onListo={onListo} />)
    expect(screen.getByTestId('confirmar-envio-datos').textContent).toContain('Ana Ruiz')
    expect((screen.getByTestId('confirmar-envio-guardar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('confirmar-envio-fecha'), { target: { value: '2026-12-22' } })
    expect((screen.getByTestId('confirmar-envio-guardar') as HTMLButtonElement).disabled).toBe(true)   // falta confirmar los datos
    fireEvent.click(screen.getByTestId('confirmar-envio-datos-ok'))
    fireEvent.click(screen.getByTestId('confirmar-envio-guardar'))
    await waitFor(() => expect(onListo).toHaveBeenCalled())
    expect(programar).toHaveBeenCalledWith('o-ce-1', '2026-12-22', null, 'Envío confirmado por el vendedor')
    const r = await leerNotas('o-ce-1')
    expect(r.ok && r.data.every((n) => n.resuelta_at)).toBe(true)
  })
  it('si el servidor rechaza la fecha, el pedido sigue detenido', async () => {
    await agregarNota('o-ce-2', textoGuardado(), true)
    const programar = vi.fn(async () => ({ ok: false as const, error: 'Lo más pronto que puede salir es el 21/12/2026.' }))
    render(<ModalConfirmarEnvio order={pedido('o-ce-2')} programar={programar} onClose={() => {}} onListo={() => {}} />)
    fireEvent.change(screen.getByTestId('confirmar-envio-fecha'), { target: { value: '2026-12-19' } })
    fireEvent.click(screen.getByTestId('confirmar-envio-datos-ok'))
    fireEvent.click(screen.getByTestId('confirmar-envio-guardar'))
    await waitFor(() => expect(screen.getByTestId('confirmar-envio-error').textContent).toContain('21/12/2026'))
    const r = await leerNotas('o-ce-2')
    expect(r.ok && r.data.some((n) => n.esperar && !n.resuelta_at)).toBe(true)
  })
  it('ya empacado: no pide fecha, solo lo libera', async () => {
    await agregarNota('o-ce-3', textoGuardado(), true)
    const programar = vi.fn()
    const onListo = vi.fn()
    render(<ModalConfirmarEnvio order={pedido('o-ce-3', 'packed')} programar={programar} onClose={() => {}} onListo={onListo} />)
    expect(screen.queryByTestId('confirmar-envio-fecha')).toBeNull()
    fireEvent.click(screen.getByTestId('confirmar-envio-datos-ok'))
    fireEvent.click(screen.getByTestId('confirmar-envio-guardar'))
    await waitFor(() => expect(onListo).toHaveBeenCalled())
    expect(programar).not.toHaveBeenCalled()
  })
})

describe('Detención y recordatorios', () => {
  it('distingue el tipo y lee la fecha tentativa', () => {
    expect(tipoDetencion(textoPorConfirmar('2026-12-22', 'x'))).toBe('por_confirmar')
    expect(fechaTentativaDe(textoPorConfirmar('2026-12-22'))).toBe('2026-12-22')
    expect(tipoDetencion(textoGuardado())).toBe('guardado')
    expect(tipoDetencion('No le den salida, va a aumentar')).toBe('otro')
  })
  it('por confirmar: avisa un día antes y marca vencido después', () => {
    expect(recordatorioDetenido({ detencion: 'por_confirmar', tentativa: '2026-12-22' }, '2026-12-18')).toBeNull()
    expect(recordatorioDetenido({ detencion: 'por_confirmar', tentativa: '2026-12-22' }, '2026-12-21')?.nivel).toBe('aviso')
    expect(recordatorioDetenido({ detencion: 'por_confirmar', tentativa: '2026-12-22' }, '2026-12-23')?.nivel).toBe('vencido')
  })
  it('guardado: recuerda cada semana y a los 30 días pasa a vencido', () => {
    expect(recordatorioDetenido({ detencion: 'guardado', desde: '2026-12-15T10:00:00Z' }, '2026-12-18')).toBeNull()
    expect(recordatorioDetenido({ detencion: 'guardado', desde: '2026-12-01T10:00:00Z' }, '2026-12-18')?.nivel).toBe('aviso')
    expect(recordatorioDetenido({ detencion: 'guardado', desde: '2026-11-01T10:00:00Z' }, '2026-12-18')?.nivel).toBe('vencido')
  })
  it('solo Ventas y Dirección liberan', () => {
    expect(puedeLiberar('pos')).toBe(true); expect(puedeLiberar('admin')).toBe(true)
    expect(puedeLiberar('warehouse')).toBe(false); expect(puedeLiberar('packing')).toBe(false)
  })
})

// 21 dic 2026 (Alejandra, S850175): «Confirmar envío» borraba los otros domicilios y «Lo llevo yo».
import conservaSql from '../../../../supabase/migrations/20270415620000_salida_conserva_extras.sql?raw'
describe('Confirmar envío conserva los otros domicilios', () => {
  it('entrega_salida_programar vuelve a poner extras, su costo y lleva_asesor', () => {
    expect(conservaSql).toMatch(/entrega_salida_programar\(uuid,date,jsonb,text\)/)
    expect(conservaSql).toMatch(/'extras', e -> 'extras', 'extras_flete', e -> 'extras_flete', 'lleva_asesor', e -> 'lleva_asesor'/)
  })
})
