// @vitest-environment jsdom
// COMISIONES DEL MES (28 dic 2026, David: «¿qué de las comisiones?» → «sí hazlo»). Se descubrió que no había ninguna
// factura de comisión subida ni ningún gasto de Comisiones, con una cifra de seis dígitos ya ganada en el mes. Se prueba
// que la pantalla lo diga y que el servidor use la MISMA regla de «Metas y comisiones», no una cuenta nueva.
// Los datos de abajo son inventados para la prueba.
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const R = {
  v: {
    vendedores: [
      { email: 'vendedor1@ejemplo.test', nombre: 'Vendedor Uno', tasa: 0.02, pedidos: 10, base: 1000000, propia: 20000, jefe: 2500, calculada: 22500 },
      { email: 'vendedor2@ejemplo.test', nombre: 'Vendedor Dos', tasa: 0.015, pedidos: 5, base: 500000, propia: 7500, jefe: 0, calculada: 7500 },
      { email: 'vendedor3@ejemplo.test', nombre: 'Vendedor Tres', tasa: 0, pedidos: 2, base: 100000, propia: 0, jefe: 0, calculada: 0 },
    ],
    calculada: 30000, registrado: 0, facturas: 0, facturas_pagadas: 0, jefe: { email: 'vendedor1@ejemplo.test', tasa: 0.005 },
  },
}
vi.mock('../../data/ops/gastosFijos', async (orig) => ({
  ...(await orig<typeof import('../../data/ops/gastosFijos')>()),
  comisionesDelMes: async () => ({ ok: true, data: R.v }),
}))

import { ComisionesDelMes } from './ComisionesDelMes'
import { avisoComisiones, type ResumenComisiones } from '../../data/ops/gastosFijos'

afterEach(cleanup)
const pintar = () => render(<ComisionesDelMes desde="2026-12-01" hasta="2026-12-31" etiqueta="diciembre" />)

describe('comisiones del mes', () => {
  it('enseña lo ganado, lo registrado y lo que falta, con el desglose de cada quien', async () => {
    pintar()
    const t = (await screen.findByTestId('comisiones-del-mes')).textContent ?? ''
    expect(t).toContain('$30,000')                        // ganado en el periodo
    expect(t).toContain('ninguna factura de comisión subida')
    expect(t).toContain('la utilidad sale más alta de lo que es')
    expect(screen.getAllByTestId('comision-fila')).toHaveLength(3)
    expect(screen.getAllByTestId('comision-fila')[0].textContent).toContain('incluye $2,500 como jefe de ventas')
    expect(screen.getAllByTestId('comision-fila')[2].textContent).toContain('sin comisión')   // tasa 0
  })

  it('el aviso de arriba cambia según lo que ya esté registrado, y calla cuando está al corriente', () => {
    const r = R.v as ResumenComisiones
    expect(avisoComisiones(r, 'Este mes')).toContain('no hay ninguna registrada como gasto')
    expect(avisoComisiones({ ...r, registrado: 12000 }, 'Este mes')).toContain('faltan')
    expect(avisoComisiones({ ...r, registrado: 30000 }, 'Este mes')).toBeNull()
    expect(avisoComisiones({ ...r, calculada: 0 }, 'Este mes')).toBeNull()
    expect(avisoComisiones(null, 'Este mes')).toBeNull()
  })

  it('no inventa una cuenta nueva: el servidor repite la regla de Metas y comisiones', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270416000000_comisiones_resumen.sql'), 'utf8')
    expect(mig).toContain("o.payment_status = 'paid'")                       // solo lo cobrado
    expect(mig).toContain("not in ('cancelled', 'draft')")                   // venta = todo pedido menos cancelado/borrador
    expect(mig).toContain("at time zone 'America/Mazatlan'")                 // día del negocio
    expect(mig).toContain('oi.unit_price * oi.qty')                          // base = productos, sin envío
    expect(mig).toContain('jefe')                                            // la comisión del jefe de ventas
    expect(mig).toContain("'__default__'")                                   // tasa por omisión
    expect(mig).toContain('pedido_atribucion_correcciones')                  // pedidos que salieron sin vendedor
    expect(mig).toContain("categoria = 'Comisiones'")                        // lo registrado
    // es de solo lectura: no asienta ni paga nada
    expect(mig).not.toContain('insert into public.expenses')
    expect(mig).toContain('stable')
  })

  it('la misma regla que usa la pantalla del jefe de ventas, en el código del front', () => {
    const metrics = fs.readFileSync(path.join(__dirname, '../../data/metrics.ts'), 'utf8')
    expect(metrics).toContain("isSale(o) && o.payment_status === 'paid'")
    const com = fs.readFileSync(path.join(__dirname, '../../data/comisiones.ts'), 'utf8')
    expect(com).toContain('f.comisionPropia = round2(f.baseComision * (f.tasa ?? 0))')
  })
})
