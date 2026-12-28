// @vitest-environment jsdom
// CAMBIAR ENTREGA / FECHA / HORARIO de un pedido ya levantado (3 dic 2026, Toño): «el dr pone horario pero de repente dice
// que anda cerca y pasa a oficina» → recoger en sucursal; o pasarlo a paquetería; y desde «Modificar pedido» también.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

vi.mock('../data/store/ordersStore', () => ({ reloadOrders: vi.fn() }))
const notas = vi.hoisted(() => ({ v: [] as unknown[][] }))
vi.mock('../data/ops/notasPedido', async (orig) => ({ ...(await orig<typeof import('../data/ops/notasPedido')>()), TEXTO_POR_DEFINIR: 'Envío por definir: prueba', agregarNota: async (...a: unknown[]) => { notas.v.push(a); return { ok: true, data: {} } } }))
import { BotonCambiarEntrega } from './CambiarEntrega'
import { entregaCambiable, cambiarEntregaPedido } from '../data/ops/cambiarEntrega'

const pedido = (x: Record<string, unknown> = {}) => ({ id: 'o1', external_ref: 'S212218', status: 'paid', payment_status: 'paid', total: 2400, shipping_cost: 0,
  customer_id: 'c1', doctor_id: null, shipping_meta: { address: { line1: 'Av. Obregón 100', cp: '80189', city: 'Culiacán', state: 'Sinaloa' },
    entrega: { opcion: 'local_chofer', tipo: 'local', paqueteria: 'chofer', texto: 'Entrega local (chofer de Renovacell)', flete: 0, salida: '2026-12-04', llega_desde: '2026-12-04', llega_hasta: '2026-12-04', horario: { fecha: '2026-12-04', inicio: '11:00', fin: '11:30' } } },
  items: [{ id: 'i1', product_id: 'p1', qty: 1, unit_price: 2400, lot_id: null }], ...x }) as never

const OPS = { opciones: [
  { id: 'local_chofer', tipo: 'local', paqueteria: 'chofer', flete: 0, permitido: true, disponible: true, texto: 'Entrega local' },
  { id: 'recoge', tipo: 'recoge', paqueteria: null, flete: 0, permitido: true, disponible: true, texto: 'Recoger en sucursal' },
  { id: 'foraneo_estafeta', tipo: 'foraneo', paqueteria: 'estafeta', flete: 600, permitido: true, disponible: true, texto: 'Envío por Estafeta' },
] }
const Selector = ((p: { value: { opcion: string } | null; onChange: (e: unknown, o: unknown) => void; subtotal: number; cp: string | null }) => (
  <div data-testid="sel-stub" data-subtotal={p.subtotal} data-cp={p.cp} data-inicial={p.value?.opcion ?? ''}>
    <button type="button" onClick={() => p.onChange({ opcion: 'recoge' }, OPS)} data-testid="sel-recoge">Recoge</button>
    <button type="button" onClick={() => p.onChange({ opcion: 'foraneo_estafeta' }, OPS)} data-testid="sel-estafeta">Estafeta</button>
  </div>
)) as never
beforeEach(cleanup)

describe('cuándo se ofrece', () => {
  it('pedido vivo que no ha salido de Almacén, y no en ventas de mostrador', () => {
    for (const st of ['pending_payment', 'paid', 'picking', 'packed']) expect(entregaCambiable(pedido({ status: st }))).toBe(true)
    for (const st of ['shipped', 'delivered', 'fulfilled', 'cancelled']) expect(entregaCambiable(pedido({ status: st }))).toBe(false)
    expect(entregaCambiable(pedido({ shipping_meta: { channel: 'pos' } }))).toBe(false)
  })
})

describe('cambiar a recoger en sucursal', () => {
  it('parte de la entrega actual, pide motivo y manda la elección al servidor', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { folio: 'S212218', entrega: { texto: 'Recoger en Sucursal Renovacell, Culiacán', tipo: 'recoge', salida: '2026-12-04', llega_desde: '2026-12-04', llega_hasta: '2026-12-04' } as never, envio_antes: 0, envio: 0, total_antes: 2400, total: 2400, estado_pago: 'paid' } }))
    render(<BotonCambiarEntrega order={pedido()} cambiar={cambiar} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    expect(screen.getByTestId('cambiar-entrega-actual').textContent).toContain('Entrega local')
    expect(screen.getByTestId('sel-stub').getAttribute('data-inicial')).toBe('local_chofer')
    expect(screen.getByTestId('sel-stub').getAttribute('data-subtotal')).toBe('2400')
    expect(screen.getByTestId('sel-stub').getAttribute('data-cp')).toBe('80189')
    fireEvent.click(screen.getByTestId('sel-recoge'))
    expect((screen.getByTestId('cambiar-entrega-guardar') as HTMLButtonElement).disabled).toBe(true)   // falta el motivo
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'anda cerca y pasa a la oficina' } })
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'recoge' }, 'anda cerca y pasa a la oficina'))
    await waitFor(() => expect(screen.getByTestId('cambiar-entrega-hecho').textContent).toContain('Recoger en Sucursal'))
  })

  it('a paquetería: avisa que el envío cambia el total y muestra el error del servidor', async () => {
    const cambiar = vi.fn(async () => ({ ok: false as const, error: 'El pedido ya tiene guía o salida registrada; anúlala primero en Guías.' }))
    render(<BotonCambiarEntrega order={pedido()} cambiar={cambiar} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    expect(screen.getByTestId('cambiar-entrega-flete').textContent).toContain('600')
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'mejor por paquetería' } })
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(screen.getByTestId('cambiar-entrega-error').textContent).toContain('guía'))
  })
})

// 10 dic 2026 (Alberto): el complemento «-2» ya trae su envío incluido; cambiar cómo sale no le cobra flete.
describe('complemento', () => {
  it('no ofrece cobrar envío: dice que ya va incluido', () => {
    const base = pedido() as unknown as { shipping_meta: Record<string, unknown> }
    render(<BotonCambiarEntrega order={pedido({ external_ref: 'S110352-2', total: 0, shipping_meta: { ...base.shipping_meta, complemento_de: 'o0' } })} cambiar={vi.fn()} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    expect(screen.queryByTestId('cambiar-entrega-flete')).toBeNull()
    expect(screen.getByTestId('cambiar-entrega-complemento').textContent).toMatch(/S110352.*ya va incluido/)
  })
})

describe('servidor', () => {
  it('llama pedido_cambiar_entrega y traduce los códigos', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'HORARIO_OCUPADO: ese horario de entrega ya está ocupado; elige otro' } }))
    const r = await cambiarEntregaPedido('o1', { opcion: 'local_chofer', horario: { fecha: '2026-12-05', inicio: '10:00' } }, 'cliente pidió otro día', rpc)
    expect(rpc).toHaveBeenCalledWith('pedido_cambiar_entrega', { p_order: 'o1', p_entrega: { opcion: 'local_chofer', horario: { fecha: '2026-12-05', inicio: '10:00' } }, p_motivo: 'cliente pidió otro día' })
    expect(r).toEqual({ ok: false, error: 'Ese horario ya está ocupado; elige otro.' })
  })
  // DETENIDOS (18 dic 2026, Alberto): al detenerlo se elige «falta confirmar» (con fecha tentativa) o «guardar por ahora».
  it('Detener envío: no cambia la entrega y deja la nota «No darle salida» del tipo elegido (16 y 18 dic)', async () => {
    notas.v = []
    const cambiar = vi.fn()
    render(<BotonCambiarEntrega order={pedido()} cambiar={cambiar} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    expect((screen.getByTestId('cambiar-entrega-por-definir-btn') as HTMLButtonElement).disabled).toBe(true)   // falta elegir
    fireEvent.click(screen.getByTestId('detener-por-confirmar'))
    expect((screen.getByTestId('cambiar-entrega-por-definir-btn') as HTMLButtonElement).disabled).toBe(true)   // falta la fecha
    fireEvent.click(screen.getByTestId('detener-guardado'))
    fireEvent.click(screen.getByTestId('cambiar-entrega-por-definir-btn'))
    await waitFor(() => expect(screen.getByTestId('cambiar-entrega-por-definir-hecho')).toBeTruthy())
    expect(cambiar).not.toHaveBeenCalled()
    expect(notas.v).toHaveLength(1); expect(String(notas.v[0][1])).toMatch(/^Guardado por ahora/); expect(notas.v[0][2]).toBe(true)
  })
})

// OTROS DOMICILIOS (21 dic 2026, Alejandra, S850175: «cuando lo ingresé no sabía direcciones, pero son 2»).
import extrasSql from '../../../../supabase/migrations/20270415600000_cambiar_entrega_con_extras.sql?raw'
import { borradoresDe } from '../data/ops/enviosExtra'
describe('Cambiar entrega · otros domicilios', () => {
  const foraneo = (extras: unknown[] = []) => pedido({ status: 'pending_payment', payment_status: 'pending', total: 40000, shipping_cost: extras.length * 600,
    shipping_meta: { address: { line1: 'Av. Nueva España 2300', cp: '31063', city: 'Chihuahua', state: 'Chihuahua' }, customer: { id: 'c1', name: 'Beatriz', phone: '6481051682' },
      entrega: { opcion: 'foraneo_estafeta', tipo: 'foraneo', paqueteria: 'estafeta', texto: 'Envío por Estafeta', flete: 0, extras, extras_flete: extras.length * 600 } },
    items: [{ id: 'i1', product_id: 'p1', qty: 50, unit_price: 800, lot_id: null }] })
  const extra = { paquete: 1, address: { line1: 'Calle 1', cp: '64000', city: 'Monterrey', state: 'Nuevo León' }, contacto: 'Ana', lineas: [{ product_id: 'p1', qty: 20 }], flete: 600, paqueteria: 'dhl' }
  it('con paquetería se puede agregar otro domicilio; con chofer o recoger no sale', () => {
    render(<BotonCambiarEntrega order={foraneo()} cambiar={vi.fn()} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    expect(screen.getByTestId('cambiar-entrega-extras')).toHaveTextContent('¿Va a más de un domicilio?')
    expect(screen.getByTestId('envio-extra-agregar')).toBeTruthy()
    fireEvent.click(screen.getByTestId('sel-recoge'))
    expect(screen.queryByTestId('cambiar-entrega-extras')).toBeNull()
  })
  it('los que ya tiene vienen cargados; quitar uno manda la lista vacía al servidor', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { folio: 'S850175', entrega: { texto: 'Envío por Estafeta' }, envio_antes: 600, envio: 0, total_antes: 40600, total: 40000, estado_pago: 'pending' } }))
    render(<BotonCambiarEntrega order={foraneo([extra])} cambiar={cambiar as never} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    expect(screen.getByTestId('envio-extra-1')).toBeTruthy()
    fireEvent.click(screen.getByTestId('envio-extra-quitar-1'))
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'ya no va a Monterrey' } })
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'foraneo_estafeta', extras: [] }, 'ya no va a Monterrey'))
  })
  it('sin tocarlos no se mandan (el servidor los conserva); el borrador sale de lo guardado', async () => {
    expect(borradoresDe(foraneo([extra]) as never)).toEqual([{ address: extra.address, fijo: true, lineas: { p1: 20 }, paqueteria: 'dhl' }])
    const cambiar = vi.fn(async () => ({ ok: false as const, error: 'x' }))
    render(<BotonCambiarEntrega order={foraneo([extra])} cambiar={cambiar as never} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'otra fecha' } })
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'foraneo_estafeta' }, 'otra fecha'))
  })
  it('servidor: mismas reglas que al levantar (_entrega_extras) y solo paquetería', () => {
    expect(extrasSql).toMatch(/pedido_cambiar_entrega\(uuid,jsonb,text\)/)
    expect(extrasSql).toMatch(/public\._entrega_extras\('staff'/)
    expect(extrasSql).toMatch(/ENVIO_EXTRA_SOLO_FORANEO/)
    expect(extrasSql).toMatch(/elsif v_ant \? 'extras'/)
  })
})

// DOMICILIO AL CAMBIAR LA ENTREGA (21 dic 2026, Alejandra, S303405: mostrador sin domicilio → Estafeta a Mexicali).
import domSql from '../../../../supabase/migrations/20270415610000_cambiar_entrega_domicilio.sql?raw'
vi.mock('./DomicilioClientePicker', () => ({ DomicilioClientePicker: (p: { customerId: string; onChange: (d: unknown) => void }) => (
  <button type="button" data-testid="dom-stub" data-cliente={p.customerId} onClick={() => p.onChange({ address: { line1: 'Blvd. Lázaro Cárdenas', cp: '21330', city: 'Mexicali', state: 'Baja California' }, locationId: 'l1' })}>Ocurre Estafeta</button>
) }))
describe('Cambiar entrega · domicilio', () => {
  const mostrador = () => pedido({ external_ref: 'S303405', total: 6000, shipping_meta: { customer: { id: 'c1', name: 'Daniela', phone: '6862256290' },
    entrega: { opcion: 'mostrador', tipo: 'mostrador', texto: 'Entrega en mostrador', flete: 0 } } })
  it('sin domicilio en el pedido: abre los domicilios del cliente, no deja guardar sin uno y lo manda con la entrega', async () => {
    const cambiar = vi.fn(async () => ({ ok: true as const, data: { folio: 'S303405', entrega: { texto: 'Envío por Estafeta' }, envio_antes: 0, envio: 0, total_antes: 6000, total: 6000, estado_pago: 'paid' } }))
    render(<BotonCambiarEntrega order={mostrador()} cambiar={cambiar as never} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    expect(screen.getByTestId('dom-stub').getAttribute('data-cliente')).toBe('c1')
    fireEvent.click(screen.getByTestId('sel-estafeta'))
    fireEvent.change(screen.getByTestId('cambiar-entrega-motivo'), { target: { value: 'ya tengo su domicilio' } })
    expect(screen.getByTestId('cambiar-entrega-falta')).toHaveTextContent('Falta el domicilio de entrega')
    fireEvent.click(screen.getByTestId('dom-stub'))
    expect(screen.getByTestId('sel-stub').getAttribute('data-cp')).toBe('21330')
    fireEvent.click(screen.getByTestId('cambiar-entrega-guardar'))
    await waitFor(() => expect(cambiar).toHaveBeenCalledWith('o1', { opcion: 'foraneo_estafeta', address: { line1: 'Blvd. Lázaro Cárdenas', cp: '21330', city: 'Mexicali', state: 'Baja California' } }, 'ya tengo su domicilio'))
  })
  it('con domicilio: se ve y no se manda salvo que se toque «Cambiar domicilio»', async () => {
    render(<BotonCambiarEntrega order={pedido()} cambiar={vi.fn()} selector={Selector} />)
    fireEvent.click(screen.getByTestId('cambiar-entrega-abrir'))
    expect(screen.getByTestId('cambiar-entrega-domicilio-actual')).toHaveTextContent('Av. Obregón 100')
    expect(screen.queryByTestId('dom-stub')).toBeNull()
    fireEvent.click(screen.getByTestId('cambiar-entrega-domicilio-cambiar'))
    expect(screen.getByTestId('dom-stub')).toBeTruthy()
  })
  it('servidor: valida el domicilio como al pasar a envío y lo deja en el pedido', () => {
    expect(domSql).toMatch(/_cc_chk_direccion_snapshot\(p_entrega -> 'address'\)/)
    expect(domSql).toMatch(/ENTREGA_SIN_DIRECCION/)
    expect(domSql).toMatch(/or v_dir is not null then/)
  })
})

// CONSERVA EL HORARIO (28 dic 2026, Roberto, S903657): la ventana arranca con el horario que ya tenía el pedido.
import { eleccionInicial } from './CambiarEntrega'
describe('CONSERVA EL HORARIO · eleccionInicial', () => {
  const base = { opcion: 'local_chofer' } as unknown as Parameters<typeof eleccionInicial>[0]
  it('trae el horario vigente', () => {
    expect(eleccionInicial({ ...base!, horario: { fecha: '2026-12-28', inicio: '16:30', fin: '17:00' } }, '2026-12-28')).toEqual({ opcion: 'local_chofer', horario: { fecha: '2026-12-28', inicio: '16:30' } })
  })
  it('un horario que ya pasó no se trae', () => {
    expect(eleccionInicial({ ...base!, horario: { fecha: '2026-12-27', inicio: '16:30', fin: '17:00' } }, '2026-12-28')).toEqual({ opcion: 'local_chofer' })
  })
  it('«lo lleva un asesor» se conserva', () => {
    expect(eleccionInicial({ ...base!, lleva_asesor: { id: null, nombre: 'Roberto', hora: '13:00' } }, '2026-12-28')).toEqual({ opcion: 'local_chofer', lleva_asesor: true, lleva_asesor_hora: '13:00' })
  })
})
