// @vitest-environment jsdom
// INSUMOS DE EMPAQUE (28 dic 2026, David): lo que cuesta mandar un pedido además de la guía. Se prueba que cada rol vea
// lo suyo, que lo que va por pieza se cuente y lo que no se pueda medir vaya como gasto del mes, y que la pantalla diga
// cuándo el costo sale corto (insumos sin costo, gasto del mes sin capturar, existencia bajo el mínimo).
import React from 'react'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const rol = { v: 'admin' as string }
vi.mock('../../auth/RoleContext', () => ({ useRoleOpcional: () => ({ role: rol.v }) }))

const h = {
  movimiento: vi.fn(async (_p?: Record<string, unknown>) => ({ ok: true as const, data: { insumo: 'Cartón 23×17×15', existencia: 540, costo_unitario: 8.33 } })),
  guardar: vi.fn(async (_p?: Record<string, unknown>) => ({ ok: true as const, data: { id: 'x' } })),
  gasto: vi.fn(async (_p?: Record<string, unknown>) => ({ ok: true as const, gasto: {} as never })),
}
const INSUMOS = [
  { id: 'c1', nombre: 'Cartón 23×17×15', categoria: 'caja', unidad: 'pieza', control: 'pieza', costo_unitario: 8.33, existencia: 540, minimo: 50, nota: null, activo: true, orden: 10, bajo: false },
  { id: 'g1', nombre: 'Gel refrigerante 400 gramos', categoria: 'gel', unidad: 'pieza', control: 'pieza', costo_unitario: null, existencia: 12, minimo: 20, nota: null, activo: true, orden: 32, bajo: true },
  { id: 'm1', nombre: 'Cinta', categoria: 'proteccion', unidad: 'rollo', control: 'mensual', costo_unitario: null, existencia: 0, minimo: null, nota: null, activo: true, orden: 1, bajo: false },
  { id: 'm2', nombre: 'Emplaye', categoria: 'proteccion', unidad: 'rollo', control: 'mensual', costo_unitario: null, existencia: 0, minimo: null, nota: null, activo: true, orden: 2, bajo: false },
]
const BASE = {
  consumo: 500, entradas: 5000, mensual: 1200, total: 1700, pedidos: 440, por_pedido: 3.86,
  valor_existencia: 4499.98, bajos: [{ nombre: 'Gel refrigerante 400 gramos', existencia: 12, minimo: 20 }],
  sin_costo: 1, mensual_sin_captura: ['Emplaye'], mensual_detalle: { m1: 1200 },
  merma: 0, merma_piezas: 0, merma_detalle: [] as Array<{ nombre: string; piezas: number }>, pedidos_con_consumo: 430,
}
let RESUMEN = { ...BASE }
vi.mock('../../data/ops/insumos', async (orig) => ({
  ...(await orig<typeof import('../../data/ops/insumos')>()),
  listarInsumos: async () => ({ ok: true, data: INSUMOS }),
  resumenInsumos: async () => ({ ok: true, data: RESUMEN }),
  movimientoInsumo: (p: never) => h.movimiento(p),
  guardarInsumo: (p: never) => h.guardar(p),
  conteoContexto: async () => ({ insumo: 'Cartón 23×17×15', existencia: 540, minimo: 50, ultimo_conteo: '2026-12-01', entradas: 500, pedidos: 240, aparte: 20, cuantos_pedidos: 118, salio: 260 }),
}))
vi.mock('../../data/store/gastosStore', () => ({ addGasto: (p: never) => h.gasto(p) }))

import { InsumosEmpaque } from './InsumosEmpaque'

const pintar = () => render(<InsumosEmpaque desde="2026-12-01" hasta="2026-12-31" />)
beforeEach(() => { h.movimiento.mockClear(); h.guardar.mockClear(); h.gasto.mockClear(); RESUMEN = { ...BASE } })
afterEach(cleanup)

describe('insumos de empaque', () => {
  it('Dirección ve el costo del periodo, lo que cuesta por pedido y cada insumo', async () => {
    rol.v = 'admin'
    pintar()
    expect(await screen.findByTestId('insumo-nuevo')).toBeTruthy()
    const t = (await screen.findByTestId('insumos-empaque')).textContent ?? ''
    expect(t).toContain('$1,700')        // 500 de piezas + 1,200 de gasto del mes
    expect(t).toContain('$3.86')         // por pedido
    expect(t).toContain('Cartón 23×17×15')
    expect(t).toContain('Cinta')
    expect(screen.getAllByTestId('insumo-fila')).toHaveLength(4)
  })

  it('dice cuándo el costo sale corto: sin costo, gasto del mes sin capturar y existencia baja', async () => {
    rol.v = 'admin'
    pintar()
    expect((await screen.findByTestId('insumos-sin-costo')).textContent).toContain('1 insumo sin costo')
    expect((await screen.findByTestId('insumos-falta-gasto')).textContent).toContain('Emplaye')
    expect((await screen.findByTestId('insumos-bajos')).textContent).toContain('Gel refrigerante 400 gramos')
  })

  it('lo que llegó se registra con lo que se pagó (ahí sale el costo por pieza)', async () => {
    rol.v = 'admin'
    pintar()
    fireEvent.click((await screen.findAllByTestId('insumo-llego'))[0])
    fireEvent.change(screen.getByTestId('insumo-mov-cantidad'), { target: { value: '500' } })
    fireEvent.change(screen.getByTestId('insumo-mov-costo'), { target: { value: '4000' } })
    fireEvent.click(screen.getByTestId('insumo-mov-guardar'))
    await waitFor(() => expect(h.movimiento).toHaveBeenCalled())
    expect(h.movimiento.mock.calls[0][0]).toMatchObject({ insumo_id: 'c1', tipo: 'entrada', cantidad: 500, costo_total: 4000 })
    expect((await screen.findAllByRole('status')).map((n) => n.textContent).join(' ')).toContain('quedan 540')
  })

  it('el conteo dice lo que el sistema cree que hay, para cuadrarlo', async () => {
    rol.v = 'warehouse'
    pintar()
    fireEvent.click((await screen.findAllByTestId('insumo-conteo'))[0])
    expect(screen.getByTestId('insumo-movimiento').textContent).toContain('el sistema dice 540')
    fireEvent.change(screen.getByTestId('insumo-mov-cantidad'), { target: { value: '538' } })
    fireEvent.click(screen.getByTestId('insumo-mov-guardar'))
    await waitFor(() => expect(h.movimiento).toHaveBeenCalled())
    expect(h.movimiento.mock.calls[0][0]).toMatchObject({ tipo: 'conteo', cantidad: 538 })
  })

  it('la cinta y el emplaye no se cuentan: va su gasto del mes, y entra a Finanzas como Insumos', async () => {
    rol.v = 'admin'
    pintar()
    const filas = await screen.findAllByTestId('insumo-fila')
    expect(filas[2].textContent).toContain('no se cuenta')
    expect(filas[2].textContent).toContain('$1,200')          // la cinta ya capturada este mes
    expect(filas[3].textContent).toContain('sin capturar')     // el emplaye no
    fireEvent.click(screen.getAllByTestId('insumo-gasto-mes')[1])
    fireEvent.change(screen.getByTestId('insumo-gasto-monto'), { target: { value: '900' } })
    fireEvent.click(screen.getByTestId('insumo-gasto-guardar'))
    await waitFor(() => expect(h.gasto).toHaveBeenCalled())
    expect(h.gasto.mock.calls[0][0]).toMatchObject({ categoria: 'Insumos', monto: 900, insumo_id: 'm2' })
  })

  it('Almacén cuenta, registra lo que llegó Y da de alta insumos; los gastos no', async () => {
    rol.v = 'warehouse'
    pintar()
    expect((await screen.findAllByTestId('insumo-llego')).length).toBe(2)
    expect(screen.getByTestId('insumo-nuevo')).toBeTruthy()          // 28 dic: Alberto también da de alta
    expect(screen.queryByTestId('insumo-gasto-mes')).toBeNull()      // el gasto del mes lo captura Dirección
    fireEvent.click(screen.getByTestId('insumo-nuevo'))
    expect(screen.getByTestId('insumo-control-nota').textContent).toContain('se lleva cuántos hay')
    fireEvent.change(screen.getByTestId('insumo-nombre'), { target: { value: 'Caja nueva' } })
    fireEvent.click(screen.getByTestId('insumo-guardar'))
    await waitFor(() => expect(h.guardar).toHaveBeenCalled())
    expect(h.guardar.mock.calls[0][0]).toMatchObject({ nombre: 'Caja nueva', control: 'pieza' })
  })

  it('no se elige «cómo se controla»: se contesta si el insumo se puede contar, y lo demás es consecuencia', async () => {
    rol.v = 'admin'
    pintar()
    fireEvent.click(await screen.findByTestId('insumo-nuevo'))
    expect(screen.getByTestId('insumo-editar').textContent).toContain('¿Se puede contar por pieza?')
    expect(screen.getByTestId('insumo-control-nota').textContent).toContain('cuántos hay y cuánto costó')
    fireEvent.click(screen.getByTestId('insumo-control-mensual'))
    const nota = screen.getByTestId('insumo-control-nota').textContent ?? ''
    expect(nota).toContain('no se sabe cuánto se le fue a cada pedido')
    expect(nota).toContain('lo que se gastó en el mes')
    // al elegir "no se pueden contar" deja de pedir costo por pieza y mínimo: no aplican
    expect(screen.getByTestId('insumo-editar').textContent).not.toContain('Costo por pieza')
  })

  it('Ventas no administra el catálogo (lo cierra el servidor)', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415940000_insumos_alta_almacen.sql'), 'utf8')
    expect(mig).toContain("not in (''admin'', ''warehouse'')")
    expect(mig.replace(/\n--\s*/g, ' ')).toContain('los gastos los captura Dirección')
  })

  it('el servidor manda: catálogo solo Dirección, movimientos Dirección o Almacén, y la bitácora no se edita', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415900000_insumos_empaque.sql'), 'utf8')
    expect(mig).toContain("public.auth_role() <> 'admin'")                              // insumo_guardar
    expect(mig).toContain("v_rol not in ('admin', 'warehouse')")                        // insumo_movimiento
    expect(mig).toContain('insumo_movimientos_append_only')
    expect(mig).toContain('INSUMO_MENSUAL')                                             // la cinta no se cuenta por pieza
    expect(mig).toContain('NO_ALCANZA')
    // los 9 que dictó David
    for (const n of ['Cinta', 'Emplaye', 'Burbuja', 'Cartón 23×17×15', 'Cartón 24.5×22×22', 'Hielera', 'Gel refrigerante 100 gramos', 'Gel refrigerante 200 gramos', 'Gel refrigerante 400 gramos']) {
      expect(mig).toContain(`'${n}'`)
    }
  })

  it('las hieleras son las 5 que ya estaban cargadas, no una por renglón del catálogo', () => {
    const mig = fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415920000_hieleras_por_tipo.sql'), 'utf8')
    // la chica #4 sale 3 veces en el catálogo (sola y dentro de la caja grande): es UNA sola hielera
    expect(mig).toContain("'Hielera chica #4', 'Hielera chica #4 en caja grande (Estafeta)', 'Hielera chica #4 en caja grande, con riff arriba'")
    for (const n of ['Hielera miniatura', 'Hielera grande #6', 'Hielera grande #7', 'Hielera más grande #3']) expect(mig).toContain(`'${n}'`)
    expect(mig).toContain('deben ser 5')
    expect(mig).toContain('sin insumo')        // no se queda ningún renglón de hielera sin ligar
    expect(mig).toContain('ya tiene movimientos')   // no se renombra el genérico si alguien ya contó con él
  })
})

// CONSUMO AL EMPACAR Y COMPRA A FINANZAS (28 dic 2026, David dijo que sí a las dos).
describe('el consumo se descuenta solo y la compra llega a Finanzas', () => {
  const mig = () => fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270415960000_insumos_consumo_y_gasto.sql'), 'utf8')

  it('una entrada con costo asienta el gasto en Finanzas, ligado al insumo', () => {
    const m = mig()
    expect(m).toContain('insert into public.expenses')
    expect(m).toContain("'Insumos'")
    expect(m).toContain('insumo_id')
    // un conteo o una salida NO generan gasto
    expect(m).toContain("if v_tipo = 'entrada' and v_costo is not null and v_costo > 0 then")
  })

  it('el consumo de un pedido no se duplica ni detiene el empaque', () => {
    const m = mig()
    expect(m).toContain('uq_insumo_consumo_pedido')           // un pedido descuenta cada insumo una sola vez
    expect(m).toContain('when unique_violation then')
    expect(m).toContain('queda en negativo')                   // no bloquea: la existencia puede quedar negativa
    expect(m).toContain("v_rol not in ('admin', 'warehouse', 'packing')")   // lo llama quien empaca
    expect(m).not.toContain('NO_ALCANZA: hay % y quieres sacar %, pedido')  // el tope no aplica al consumo
  })

  it('la salida a mano es solo para lo que no fue de un pedido, para no contar doble', async () => {
    rol.v = 'warehouse'
    pintar()
    fireEvent.click((await screen.findAllByTestId('insumo-salida-aparte'))[0])
    const hoja = await screen.findByTestId('insumo-movimiento')
    expect(hoja.textContent).toContain('no lo registres aquí o se contaría doble')
  })

  it('la pantalla de Empaque pregunta los geles y descuenta al quedar la guía', () => {
    const cola = fs.readFileSync(path.join(__dirname, '../packing/Cola.tsx'), 'utf8')
    expect(cola).toContain('¿Cuántos geles le pusiste?')
    expect(cola).toContain('empaque-geles')
    expect(cola).toContain('consumoDelPedido')
    expect(cola.match(/void descontarEmpaque\(\)/g)?.length).toBe(2)   // guía con API y guía a mano
  })

  it('una existencia negativa se explica en vez de mostrarse pelona', async () => {
    rol.v = 'admin'
    const ANTES = INSUMOS[1].existencia
    INSUMOS[1].existencia = -3
    pintar()
    expect((await screen.findByTestId('insumo-negativo')).textContent).toContain('se usaron 3 sin haberlos cargado')
    INSUMOS[1].existencia = ANTES
  })
})

// RECETA DEL EMPAQUE (28 dic 2026, David: «¿pues tú qué recomiendas más pro?»). Lo pro no es pedir más datos: se dice
// una vez qué lleva adentro cada hielera, se descuenta solo y el conteo corrige. Quien empaca solo corrige excepciones.
describe('el conteo como control, no como corrección', () => {
  it('antes de teclear dice qué pasó desde el último conteo', async () => {
    rol.v = 'warehouse'
    pintar()
    fireEvent.click((await screen.findAllByTestId('insumo-conteo'))[0])
    const t = (await screen.findByTestId('insumo-conteo-contexto')).textContent ?? ''
    expect(t).toContain('llegaron 500')
    expect(t).toContain('salieron 240 en 118 pedidos')
    expect(t).toContain('20 aparte')
  })

  it('al guardar dice cuánto faltó y qué tanto es de lo que salió', async () => {
    rol.v = 'warehouse'
    h.movimiento.mockResolvedValueOnce({ ok: true as const, data: { insumo: 'Cartón 23×17×15', existencia: 475, costo_unitario: 8.33, diferencia: -65 } })
    pintar()
    fireEvent.click((await screen.findAllByTestId('insumo-conteo'))[0])
    await screen.findByTestId('insumo-conteo-contexto')   // el cuadre se dice con lo que salió desde el último conteo
    fireEvent.change(screen.getByTestId('insumo-mov-cantidad'), { target: { value: '475' } })
    fireEvent.click(screen.getByTestId('insumo-mov-guardar'))
    const aviso = await screen.findByText(/Faltaron 65/)
    expect(aviso.textContent).toContain('25% de lo que salió')      // 65 de 260 que salieron
    expect(aviso.textContent).toContain('se fueron sin registrar')
  })

  it('la merma del periodo se nombra y no se confunde con el consumo', async () => {
    rol.v = 'admin'
    RESUMEN = { ...BASE, merma: 541.45, merma_piezas: 65, merma_detalle: [{ nombre: 'Cartón 23×17×15', piezas: 65 }] }
    pintar()
    const t = (await screen.findByTestId('insumos-merma')).textContent ?? ''
    expect(t).toContain('65 piezas menos')
    expect(t).toContain('Cartón 23×17×15 (65)')
  })

  it('avisa cuando se está empacando sin capturar (el costo bajo no es ahorro)', async () => {
    rol.v = 'admin'
    RESUMEN = { ...BASE, pedidos: 440, pedidos_con_consumo: 3 }
    pintar()
    const t = (await screen.findByTestId('insumos-sin-captura')).textContent ?? ''
    expect(t).toContain('De 440 pedidos del periodo, solo 3 descontaron empaque')
    expect(t).toContain('no es lo que de verdad se gastó')
  })

  it('con captura normal no sale ese aviso', async () => {
    rol.v = 'admin'
    pintar()
    await screen.findByTestId('insumos-empaque')
    expect(screen.queryByTestId('insumos-sin-captura')).toBeNull()
  })
})

describe('la receta del empaque', () => {
  const mig = () => fs.readFileSync(path.join(__dirname, '../../../../../supabase/migrations/20270416020000_empaque_receta.sql'), 'utf8')

  it('si quien empaca no captura geles, se aplica la receta; si captura, gana lo capturado', () => {
    const m = mig()
    expect(m).toContain('empaque_receta')
    expect(m).toContain("when p_geles is not null and jsonb_typeof(p_geles) = 'object' and p_geles <> '{}'::jsonb then p_geles")
    expect(m).toContain('from public.empaque_receta r where r.empaque_id = p_empaque')
  })

  it('en la receta solo entran insumos que se cuentan por pieza (la cinta no)', () => {
    expect(mig()).toContain('INSUMO_NO_SE_CUENTA')
  })

  it('la lista de empaques entrega la receta, para prellenar al elegir', () => {
    expect(mig()).toContain("'receta', coalesce((select jsonb_object_agg(r.insumo_id::text, r.cantidad)")
    const cola = fs.readFileSync(path.join(__dirname, '../packing/Cola.tsx'), 'utf8')
    expect(cola).toContain("setPuestos(Object.fromEntries(Object.entries(e?.receta ?? {}).map(([k, v]) => [k, String(v)])))")
    expect(cola).toContain('Vienen puestos los que normalmente lleva esta hielera')
  })

  it('la receta se define en el catálogo de empaques, no pedido por pedido', () => {
    const ed = fs.readFileSync(path.join(__dirname, '../admin/EmpaquesEditor.tsx'), 'utf8')
    expect(ed).toContain('¿Qué lleva adentro')
    expect(ed).toContain('guardarReceta')
    expect(ed).toContain('receta-guardar')
  })
})
