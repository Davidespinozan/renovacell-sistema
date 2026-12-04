// 4 dic 2026: «no me sale la evidencia de entrega ni qué le entregó, solo dice 1 producto».
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const src = readFileSync(resolve(__dirname, 'AgendaEntregas.tsx'), 'utf8')
describe('Agenda: evidencia y qué se entregó', () => {
  it('lista productos con cantidad (lo que sale de verdad, también en parciales)', () => {
    expect(src).toMatch(/cantidadQueSale\(o!, it\)/)
    expect(src).toMatch(/entregado \? 'Se entregó: ' : 'Lleva: '/)
  })
  it('entregado: quién recibió, hora y «Ver evidencia» con la foto firmada', () => {
    expect(src).toMatch(/Recibió: <b[^>]*>\{envio\.received_by\}/)
    expect(src).toMatch(/signedProofUrl\(path \?\? null\)/)
    expect(src).toMatch(/data-testid=\{`agenda-ver-prueba-\$\{p\.order_id\}`\}><Icon name="image" \/> Ver evidencia/)
  })
})

describe('Agenda: preparar desde la tarjeta (4 dic 2026, Alberto)', () => {
  it('botón Preparar para Almacén/Empaque/Dirección cuando el pedido se puede surtir; abre la misma ventana de Preparar', () => {
    expect(src).toMatch(/const puedePreparar = role === 'admin' \|\| role === 'warehouse' \|\| role === 'packing'/)
    expect(src).toMatch(/\{puedePreparar && o && isSurtible\(o, \{ liberado \}\) && \(/)
    expect(src).toMatch(/<SurtirModal order=\{preparar\}/)
  })
})
