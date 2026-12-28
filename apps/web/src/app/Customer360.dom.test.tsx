// @vitest-environment jsdom
// C360-F3 · Ficha Customer 360 de página completa: pestañas según lo que el SERVIDOR manda por rol, edición
// solo por comandos cliente_* y autoservicio del doctor. El RPC se inyecta (sin Supabase, sin red).
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { Customer360Page } from './Customer360'
import { AutoservicioCliente } from './AutoservicioCliente'
import { PerfilesFiscalesEditor } from './Cliente360Editores'
import { ClienteC360, type Cliente360 } from '../data/ops/customer360'
import { ClienteAtencion } from '../data/ops/atencion'

// VER LA FACTURA DESDE LA FICHA (28 dic 2026, David: «en clientes no me permite descargar la factura y dentro de
// facturación sí»): el PDF se abre en el visor, como en Facturación, y desde ahí se descarga.
const cfdi = {
  ver: vi.fn(async (_o?: string, _d?: string) => new Blob(['%PDF'], { type: 'application/pdf' }) as Blob | null),
  bajar: vi.fn(async (_o?: string, _f?: string, _d?: string) => true),
}
// La ventana completa es la MISMA de Facturación: aquí se finge para comprobar que se monta con el pedido correcto.
const pedidos: Array<{ id: string; external_ref: string }> = []
vi.mock('../data/hooks/useOrders', () => ({ useAllOrders: () => ({ data: pedidos, loading: false }) }))
vi.mock('../screens/admin/FacturarDesdeVenta', () => ({
  VentanaFactura: ({ order, onClose }: { order: { external_ref: string }; onClose: () => void }) =>
    <div data-testid="c360-ventana-factura">{order.external_ref}<button type="button" onClick={onClose}>cerrar</button></div>,
}))
vi.mock('../data/ops/cfdiDownload', () => ({
  obtenerCfdiPdf: (o?: string, d?: string) => cfdi.ver(o, d),
  downloadCfdi: (o?: string, f?: string, d?: string) => cfdi.bajar(o, f, d),
}))

afterEach(cleanup)

const ficha = (x: Partial<Cliente360> = {}): Cliente360 => ({
  customer_id: 'C1', rol: 'direccion',
  permisos: { contacto: ['full_name', 'email', 'city', 'country'], telefonos: true, domicilios: true, fiscal: true, notas: true, cartera: false, adoptar_alta: true },
  resumen: { nombre: 'Dra. Ruiz', activo: true, creado_at: null, origen: 'portal', portal: { tiene: true, verificado: true, activo: true }, vendedor: null, vendedor_historico: null },
  contacto: { email: 'r@x.mx', ciudad: 'Mazatlán', pais: 'México', telefonos: [{ id: 't1', numero: '669 111 2222', etiqueta: 'whatsapp', es_principal: true, origen: 'manual' }], alta: null, notas: [] },
  domicilios: { lista: [], archivados: 0, alta: null },
  facturacion: [{ id: 'f1', alias: 'Clínica', rfc: 'AAA010101AA1', es_predeterminado: true }],
  comercial: { historial: [], atribucion: { origen: null, referido: null, prospecto: null }, conversacion: null, carrito: null },
  pedidos: [], resumen_pedidos: { n: 0, total: 0, ultimo: null }, pagos: [], facturas: [], actividad: [],
  profesional: { cedula: '123', organizacion: null, especialidad: null, verificado: true, verification: null, sep: null, identidad: null, ultimo_acceso: null },
  ...x,
} as Cliente360)

function falso(datos: Cliente360) {
  const llamadas: Array<{ fn: string; args?: Record<string, unknown> }> = []
  const c = new ClienteC360(async (fn, args) => { llamadas.push({ fn, args }); return { data: fn === 'cliente_360' ? datos : { id: 'nuevo' }, error: null } })
  return { c, llamadas }
}
const atencionMuda = new ClienteAtencion(async () => ({ data: [], error: null }) as never)

describe('Customer360Page', () => {
  it('Dirección ve todas las pestañas y el encabezado del servidor', async () => {
    const { c } = falso(ficha())
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    for (const t of ['historial', 'pedidos', 'dinero', 'conversacion', 'datos']) expect(screen.getByTestId(`tab-${t}`)).toBeTruthy()
  })
  it('vendedor: sin pestaña de pagos cuando el servidor no los manda', async () => {
    const { c } = falso(ficha({ rol: 'vendedor', pagos: undefined, profesional: undefined }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    expect(screen.queryByTestId('tab-dinero')).toBeNull()
  })
  it('agregar teléfono llama SOLO al comando cliente_telefono_guardar y recarga', async () => {
    const { c, llamadas } = falso(ficha())
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    fireEvent.click(screen.getByTestId('telefono-agregar'))
    fireEvent.change(screen.getByLabelText('Número'), { target: { value: '669 333 4444' } })
    fireEvent.click(screen.getByTestId('telefono-guardar'))
    await waitFor(() => expect(llamadas.filter((l) => l.fn === 'cliente_360').length).toBe(2))
    const g = llamadas.find((l) => l.fn === 'cliente_telefono_guardar')!
    expect(g.args).toMatchObject({ p_customer: 'C1', p_numero: '669 333 4444' })
    expect(llamadas.some((l) => /^(rpc_)?update|insert/.test(l.fn))).toBe(false)
  })
  it('editar contacto abre el formulario en el cuerpo y se puede escribir el correo (2 dic 2026)', async () => {
    const { c, llamadas } = falso(ficha({ contacto: { email: null, ciudad: 'Culiacán', pais: 'México', telefonos: [], alta: null, notas: [] } as never }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    fireEvent.click(screen.getByTestId('contacto-editar'))
    expect(screen.queryByTestId('contacto-editar')).toBeNull()          // el botón se va; el formulario queda abajo
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'aaron@correo.mx' } })
    fireEvent.click(screen.getByTestId('contacto-guardar'))
    await waitFor(() => expect(llamadas.find((l) => l.fn === 'cliente_contacto_guardar')?.args).toMatchObject({ p_customer: 'C1', p_patch: { email: 'aaron@correo.mx' } }))
    await waitFor(() => expect(screen.queryByTestId('contacto-form')).toBeNull())
  })
  it('domicilio sin calle ni CP (traído de Odoo): se marca incompleto; uno completo no', async () => {
    const base = { doctor_id: null, customer_id: 'C1', exterior_number: null, interior_number: null, neighborhood: null, municipio: null, country: 'México', reference_notes: null, contact_name: null, contact_phone: null, is_default: false, active: true, created_at: '', updated_at: '' }
    const { c } = falso(ficha({ domicilios: { lista: [
      { ...base, id: 'd1', name: 'Ocurre DHL Nueva España', tipo: 'OTRO', line1: '', postal_code: '', city: 'Chihuahua', state: '' },
      { ...base, id: 'd2', name: 'Consultorio', tipo: 'CONSULTORIO', line1: 'Av. Obregón 123', postal_code: '80000', city: 'Culiacán', state: 'Sinaloa' },
    ], archivados: 0, alta: null } as never }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    const marcas = await screen.findAllByTestId('domicilio-incompleto')
    expect(marcas).toHaveLength(1)
    expect(marcas[0]).toHaveTextContent('Falta calle, CP, estado')
    expect(screen.getAllByTestId('domicilio')).toHaveLength(2)
  })
  it('domicilios: botones con texto; editar abre el formulario DEBAJO de ese domicilio; quitar pide confirmación', async () => {
    const base = { doctor_id: null, customer_id: 'C1', exterior_number: null, interior_number: null, neighborhood: null, municipio: null, country: 'México', reference_notes: null, contact_name: null, contact_phone: null, is_default: false, active: true, created_at: '', updated_at: '' }
    const { c, llamadas } = falso(ficha({ domicilios: { lista: [
      { ...base, id: 'd1', name: 'Ocurre DHL Nueva España', tipo: 'OTRO', line1: '', postal_code: '', city: 'Chihuahua', state: '' },
      { ...base, id: 'd2', name: 'Consultorio', tipo: 'CONSULTORIO', line1: 'Av. Obregón 123', postal_code: '80000', city: 'Culiacán', state: 'Sinaloa' },
    ], archivados: 6, alta: null } as never }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    const filas = await screen.findAllByTestId('domicilio')
    expect(filas[0]).toHaveTextContent('Completar'); expect(filas[0]).toHaveTextContent('Quitar'); expect(filas[0]).not.toHaveTextContent('Hacer principal')
    expect(filas[1]).toHaveTextContent('Editar'); expect(filas[1]).toHaveTextContent('Hacer principal')
    expect(screen.getByText(/6 domicilios quitados: ya no se muestran/)).toBeTruthy()
    // editar: el formulario queda dentro de la fila editada, no al final de la lista
    fireEvent.click(screen.getAllByTestId('domicilio-editar')[0])
    expect(filas[0].querySelector('[data-testid="domicilio-form"]')).not.toBeNull()
    expect(screen.queryByTestId('domicilio-agregar')).toBeNull()
    fireEvent.click(screen.getByText('Cancelar'))
    // quitar: primero confirma; cancelar no llama al servidor
    fireEvent.click(screen.getAllByTestId('domicilio-archivar')[0])
    expect(screen.getByText('¿Quitar «Ocurre DHL Nueva España»?')).toBeTruthy()
    expect(llamadas.some((l) => l.fn === 'cliente_ubicacion_archivar')).toBe(false)
    fireEvent.click(screen.getByText('Sí, quitar'))
    await waitFor(() => expect(llamadas.find((l) => l.fn === 'cliente_ubicacion_archivar')?.args).toEqual({ p_ubicacion: 'd1' }))
  })
  it('sin permisos de edición no hay botones de alta', async () => {
    const { c } = falso(ficha({ rol: 'facturacion', permisos: { contacto: [], telefonos: false, domicilios: false, fiscal: true, notas: false, cartera: false, adoptar_alta: false } }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    expect(screen.queryByTestId('telefono-agregar')).toBeNull()
  })
  it('error del servidor → aviso claro y encabezado provisional del directorio', async () => {
    const c = new ClienteC360(async () => ({ data: null, error: { message: 'NO_AUTORIZADO: no puedes ver este cliente' } }))
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} inicial={{ nombre: 'Dr. Beto', portal: false }} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('Dr. Beto')).toBeTruthy()
    expect(screen.getByText(/Sin acceso al portal/)).toBeTruthy()
  })
})

// CÉDULA EN LA FICHA (3 dic 2026) · el personal la captura en «Datos del cliente» → Profesional, con el comando de cada caso.
describe('Customer360Page · cédula', () => {
  const sinPortal = (x: Partial<Cliente360> = {}) => ficha({
    resumen: { nombre: 'Dra. Ruiz', activo: true, creado_at: null, origen: 'pos', portal: { tiene: false, verificado: false, activo: false }, vendedor: null, vendedor_historico: null, cedula: null },
    profesional: undefined, ...x,
  })
  const abrir = async () => {
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('c360-editar-profesional'))   // el «Editar» de la ficha rápida lleva a la sección
    fireEvent.click(await screen.findByTestId('cedula-editar'))
  }
  it('cliente sin portal y sin cédula: se agrega con cliente_cedula_guardar (solo dígitos) y se recarga la ficha', async () => {
    const { c, llamadas } = falso(sinPortal())
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await abrir()
    fireEvent.change(screen.getByLabelText('Cédula profesional'), { target: { value: '12 345 678' } })
    fireEvent.click(screen.getByTestId('cedula-guardar'))
    await waitFor(() => expect(llamadas.find((l) => l.fn === 'cliente_cedula_guardar')?.args).toEqual({ p_customer: 'C1', p_cedula: '12345678' }))
    await waitFor(() => expect(llamadas.filter((l) => l.fn === 'cliente_360').length).toBe(2))
    await waitFor(() => expect(screen.queryByTestId('cedula-form')).toBeNull())
  })
  it('cédula inválida: aviso en palabras simples y no llama al servidor', async () => {
    const { c, llamadas } = falso(sinPortal())
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await abrir()
    fireEvent.change(screen.getByLabelText('Cédula profesional'), { target: { value: '12a' } })
    fireEvent.click(screen.getByTestId('cedula-guardar'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/de 5 a 8 dígitos/)
    expect(llamadas.some((l) => l.fn === 'cliente_cedula_guardar')).toBe(false)
  })
  it('el servidor la rechaza (duplicada): se muestra el motivo en español', async () => {
    const c = new ClienteC360(async (fn) => fn === 'cliente_360' ? { data: sinPortal(), error: null } : { data: null, error: { message: 'CEDULA_DUPLICADA: en el cliente Dr. Beto' } })
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await abrir()
    fireEvent.change(screen.getByLabelText('Cédula profesional'), { target: { value: '1234567' } })
    fireEvent.click(screen.getByTestId('cedula-guardar'))
    expect((await screen.findByRole('alert')).textContent).toBe('Esa cédula ya está registrada: en el cliente Dr. Beto.')
    expect(screen.getByTestId('cedula-form')).toBeTruthy()
  })
  it('con cuenta del portal aún sin verificar: usa doctor_capturar_cedula con su perfil', async () => {
    const { c, llamadas } = falso(ficha({
      resumen: { nombre: 'Dra. Ruiz', activo: true, creado_at: null, origen: 'portal', portal: { tiene: true, verificado: false, activo: true, profile_id: 'P9' }, vendedor: null, vendedor_historico: null, cedula: null },
      profesional: { cedula: null, organizacion: null, especialidad: null, verificado: false, verification: { status: 'pending' }, sep: null, identidad: null, ultimo_acceso: null },
    }))
    const capturas: Array<[string, string]> = []
    const capturar = async (p: string, ced: string) => { capturas.push([p, ced]); return { ok: true as const } }
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} capturarCedula={capturar} />)
    await abrir()
    fireEvent.change(screen.getByLabelText('Cédula profesional'), { target: { value: '7654321' } })
    fireEvent.click(screen.getByTestId('cedula-guardar'))
    await waitFor(() => expect(capturas).toEqual([['P9', '7654321']]))
    expect(llamadas.some((l) => l.fn === 'cliente_cedula_guardar')).toBe(false)
    await waitFor(() => expect(llamadas.filter((l) => l.fn === 'cliente_360').length).toBe(2))
  })
  it('doctor ya verificado: la cédula se ve pero no se cambia, con una nota', async () => {
    const { c } = falso(ficha())
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-datos'))
    expect(screen.getByTestId('cedula-actual').textContent).toBe('123')
    expect(screen.queryByTestId('cedula-editar')).toBeNull()
    expect(screen.getByTestId('cedula-nota').textContent).toMatch(/ya está verificado/)
  })
})

describe('AutoservicioCliente (Mi perfil del doctor)', () => {
  it('lee su propia ficha (p_customer null) y muestra teléfonos y perfiles fiscales', async () => {
    const { c, llamadas } = falso(ficha({ rol: 'dueno', comercial: undefined, actividad: undefined, profesional: undefined }))
    render(<AutoservicioCliente cliente={c} />)
    await screen.findByTestId('autoservicio-telefonos')
    expect(screen.getByTestId('autoservicio-fiscal')).toBeTruthy()
    expect(llamadas[0]).toEqual({ fn: 'cliente_360', args: { p_customer: null } })
    expect(screen.getAllByTestId('perfil-fiscal').length).toBe(1)
  })
  it('sin expediente de cliente → mensaje, sin editores', async () => {
    const c = new ClienteC360(async () => ({ data: null, error: { message: 'CLIENTE_NO_ENCONTRADO' } }))
    render(<AutoservicioCliente cliente={c} />)
    expect(await screen.findByText(/expediente de cliente/)).toBeTruthy()
    expect(screen.queryByTestId('autoservicio-telefonos')).toBeNull()
  })
})

describe('selector de perfil fiscal en checkout', () => {
  it('elegir un perfil solo informa su id; no edita ni archiva', () => {
    const { c, llamadas } = falso(ficha())
    const elegidos: string[] = []
    const perfiles = [{ id: 'f1', alias: 'Clínica', rfc: 'AAA010101AA1', es_predeterminado: true }, { id: 'f2', alias: 'Persona física', rfc: 'BBB010101BB2', es_predeterminado: false }]
    render(<PerfilesFiscalesEditor customerId={null} perfiles={perfiles as never} editable cliente={c} onCambio={() => {}} seleccion={{ valor: 'f1', onElegir: (id) => elegidos.push(id) }} />)
    expect((screen.getByLabelText('Clínica') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Persona física'))
    expect(elegidos).toEqual(['f2'])
    expect(screen.queryByTestId('fiscal-archivar')).toBeNull()
    expect(llamadas).toEqual([])
  })
})


describe('la factura desde la ficha del cliente', () => {
  const conFactura = () => ficha({
    facturas: [{ order_id: 'O1', doc_id: 'D1', pedido: 'S770586', tipo: 'ingreso', estado: 'timbrado', uuid: 'U-1', serie: 'REN', folio: '278', total: 9000, fecha: '2026-12-28T19:55:12Z' }],
  })
  const abrirDinero = async (datos = conFactura()) => {
    const { c } = falso(datos)
    render(<Customer360Page customerId="C1" onBack={() => {}} cliente={c} atencion={atencionMuda} />)
    await screen.findByText('Dra. Ruiz')
    fireEvent.click(screen.getByTestId('tab-dinero'))
  }

  it('«Ver factura» abre la misma ventana de Facturación, con ese pedido', async () => {
    pedidos.length = 0; pedidos.push({ id: 'O1', external_ref: 'S770586' })
    await abrirDinero()
    fireEvent.click(await screen.findByTestId('c360-factura-abrir'))
    expect((await screen.findByTestId('c360-ventana-factura')).textContent).toContain('S770586')
  })

  it('si ese pedido no está a la mano, cae al visor del PDF en vez de dejar al usuario sin nada', async () => {
    pedidos.length = 0
    cfdi.ver.mockClear()
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:f'), configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
    await abrirDinero()
    fireEvent.click(await screen.findByTestId('c360-factura-abrir'))
    await screen.findByTestId('c360-visor')
    expect(cfdi.ver).toHaveBeenCalledWith('O1', 'D1')
  })

  it('«Ver PDF» abre la factura en el visor, con su doc, y desde ahí se descarga', async () => {
    cfdi.ver.mockClear(); cfdi.bajar.mockClear()
    const url = vi.fn(() => 'blob:factura')
    Object.defineProperty(URL, 'createObjectURL', { value: url, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
    await abrirDinero()
    fireEvent.click(await screen.findByTestId('c360-factura-pdf'))
    await screen.findByTestId('c360-visor')
    expect(cfdi.ver.mock.calls[0]).toEqual(['O1', 'D1'])          // la factura de ESE pedido y ESE documento
    fireEvent.click(screen.getByTestId('c360-visor-bajar'))
    await waitFor(() => expect(cfdi.bajar).toHaveBeenCalledWith('O1', 'pdf', 'D1'))
  })

  it('si el servidor no la entrega, lo dice en la pantalla en vez de no hacer nada', async () => {
    cfdi.ver.mockClear(); cfdi.ver.mockResolvedValueOnce(null)
    await abrirDinero()
    fireEvent.click(await screen.findByTestId('c360-factura-pdf'))
    expect((await screen.findByTestId('c360-factura-error')).textContent).toContain('No se pudo abrir la factura')
  })

  it('una factura que no se timbró no ofrece documento', async () => {
    await abrirDinero(ficha({ facturas: [{ order_id: 'O1', doc_id: 'D2', pedido: 'S770586', tipo: 'ingreso', estado: 'fallido', uuid: null, serie: null, folio: null, total: 9000, fecha: '2026-12-28T19:52:21Z' }] }))
    await screen.findByText('Sin facturas.', { exact: false }).catch(() => null)
    expect(screen.queryByTestId('c360-factura-pdf')).toBeNull()
  })
})
