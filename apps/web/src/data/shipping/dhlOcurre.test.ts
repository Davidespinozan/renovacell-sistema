// OCURRE DHL Y DOS PERSONAS EN LA GUÍA (28 dic 2026, Alberto) · lo que el servidor le manda a DHL y cómo lee sus sucursales.
import { describe, it, expect, vi } from 'vitest'
import { urlSucursales, parseSucursales, confirmarSucursalDhl, contactoReceptor, buildShipmentRequest } from '../../../../../supabase/functions/shipping/dhl'

const BASE = 'https://express.api.dhl.com/mydhlapi/test'
const sp = (o: Record<string, unknown> = {}) => ({
  facilityId: 'AGU004', servicePointName: 'DHL EXPRESS GALERIAS', localName: 'DHL Express Galerías Aguascalientes', svpStatus: 'A',
  address: { addressLine1: 'Av. Independencia 2351 Local 8', addressLine2: 'Galerías', city: 'Aguascalientes', zipCode: '20116', state: 'AGS', country: 'MX' },
  servicePointCapabilities: { shipmentCollection: true },
  openingHours: { openingHours: [{ dayOfWeek: 'MONDAY', openingTime: '09:00', closingTime: '19:00' }, { dayOfWeek: 'TUESDAY', openingTime: '09:00', closingTime: '19:00' }] },
  distance: '1.4 km', ...o,
})
const resp = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('sucursales DHL', () => {
  it('busca por C.P./ciudad (máx. 15) o por el ID exacto de 6 caracteres', () => {
    const u = new URL(urlSucursales(BASE, { cp: '20116', city: 'Aguascalientes', state: 'AGS' })!)
    expect(u.pathname).toBe('/mydhlapi/test/servicepoints')
    expect(u.searchParams.get('address')).toBe('20116, Aguascalientes, AGS')
    expect(u.searchParams.get('countryCode')).toBe('MX')
    expect(u.searchParams.get('servicePointResults')).toBe('15')
    const id = new URL(urlSucursales(BASE, { id: 'agu004' })!)
    expect(id.searchParams.get('servicePointID')).toBe('AGU004'); expect(id.searchParams.get('address')).toBeNull()
    expect(urlSucursales(BASE, { id: 'XX' })).toBeNull()
    expect(urlSucursales(BASE, {})).toBeNull()
  })
  it('solo cuenta sucursales activas; con horario y distancia (DHL México marca todas con shipmentCollection=false y sí sirven)', () => {
    const l = parseSucursales({ servicePoints: [sp({ servicePointCapabilities: { shipmentCollection: false } }), sp({ facilityId: 'AGU009', svpStatus: 'I' }), sp({ facilityId: 'MAL' })] })
    expect(l).toEqual([{ id: 'AGU004', nombre: 'DHL Express Galerías Aguascalientes', line1: 'Av. Independencia 2351 Local 8', colonia: 'Galerías', cp: '20116', city: 'Aguascalientes', state: 'AGS', horario: 'lun–mar 09:00–19:00', distancia: '1.4 km' }])
    expect(parseSucursales({})).toEqual([])
  })
  it('confirmar antes de la guía: existe → ok; no existe/inactiva → no_existe; error o sin red → fallo', async () => {
    expect(await confirmarSucursalDhl(vi.fn(async () => resp(200, { servicePoints: [sp()] })), BASE, 'Basic x', 'AGU004')).toMatchObject({ ok: true, sucursal: { id: 'AGU004', cp: '20116' } })
    expect(await confirmarSucursalDhl(vi.fn(async () => resp(200, { servicePoints: [sp({ svpStatus: 'I' })] })), BASE, 'Basic x', 'AGU004')).toEqual({ ok: false, motivo: 'no_existe', http: 200 })
    expect(await confirmarSucursalDhl(vi.fn(async () => resp(404, {})), BASE, 'Basic x', 'AGU004')).toEqual({ ok: false, motivo: 'no_existe', http: 404 })
    expect(await confirmarSucursalDhl(vi.fn(async () => resp(500, {})), BASE, 'Basic x', 'AGU004')).toEqual({ ok: false, motivo: 'fallo', http: 500 })
    expect(await confirmarSucursalDhl(vi.fn(async () => { throw new Error('red') }), BASE, 'Basic x', 'AGU004')).toEqual({ ok: false, motivo: 'fallo' })
  })
})

describe('contacto de la guía', () => {
  const receptor = (name: string, phone: string) => ({ name, address: { line1: 'Calle 5', cp: '20116', city: 'Aguascalientes', phone } })
  it('dos personas: «A y/o B» en la guía y cada teléfono en su campo (antes se pegaban en uno)', () => {
    expect(contactoReceptor(receptor('Ana Ruiz y/o Juan Pérez', '449 123 4567 / 449 765 4321'))).toEqual({ phone: '4491234567', mobilePhone: '4497654321', companyName: 'Ana Ruiz y/o Juan Pérez', fullName: 'Ana Ruiz y/o Juan Pérez' })
    expect(contactoReceptor(receptor('Ana Ruiz', '4491234567'))).toEqual({ phone: '4491234567', companyName: 'Ana Ruiz', fullName: 'Ana Ruiz' })
    expect(contactoReceptor(receptor('x'.repeat(150), '4491234567')).companyName).toHaveLength(100)
  })
  it('Ocurre: sin el permiso de la cuenta va a la dirección de la sucursal; con él, DHL la retiene en esa sucursal', () => {
    const shipper = { name: 'Renovacell', addressLine1: 'Blvd 1', cp: '80000', city: 'Culiacán', state: 'Sinaloa', country: 'MX', phone: '6670000000', email: 'x@y.mx' }
    const pkg = { weightKg: 1, lengthCm: 30, widthCm: 20, heightCm: 15, pieces: 1 }
    const r = { name: 'Ana Ruiz y/o Juan Pérez', address: { line1: 'Av. Independencia 2351 Local 8', cp: '20116', city: 'Aguascalientes', phone: '4491234567', refs: 'OCURRE DHL [AGU004] · Galerías' } }
    const sin = buildShipmentRequest(shipper, r, pkg, '123', 'N', 'S1', undefined, { sucursalId: 'AGU004' }) as Record<string, unknown>
    expect(sin.onDemandDelivery).toBeUndefined()
    expect(JSON.stringify(sin)).toContain('OCURRE DHL [AGU004]')
    const con = buildShipmentRequest(shipper, r, pkg, '123', 'N', 'S1', undefined, { sucursalId: 'AGU004', retenerEnSucursal: true }) as { onDemandDelivery: unknown; customerDetails: { buyerDetails: unknown; receiverDetails: unknown } }
    expect(con.onDemandDelivery).toEqual({ deliveryOption: 'servicepoint', servicePointId: 'AGU004' })
    expect(con.customerDetails.buyerDetails).toEqual(con.customerDetails.receiverDetails)
  })
})
