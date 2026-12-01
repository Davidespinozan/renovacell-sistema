// EST-1 (1 dic 2026) · Estafeta API EstafetaLabel v2.0: configuración por ambiente, token OAuth, cuerpo de la guía según el
// manual técnico (sin catálogos), lectura de la respuesta documentada y errores en palabras. Más guardas de fuente sobre la Edge.
import { describe, it, expect, beforeEach } from 'vitest'
import {
  estafetaConfig, leerServicios, buildTokenRequestEstafeta, leerTokenEstafeta, cabecerasEstafeta, olvidarTokenEstafeta, buildGuiaEstafeta,
  parseGuiaEstafeta, errorHttpEstafeta, faltantesEstafeta, faltantesPaquete, partirTipo, abreviaturaEstado, sinProhibidos, HOSTS_ESTAFETA, RUTA_GUIA_ESTAFETA,
  type DireccionEstafeta, type ConfigEstafeta,
} from '../../../../../supabase/functions/shipping/estafeta'
import edge from '../../../../../supabase/functions/shipping/index.ts?raw'

const ENV: Record<string, string> = {
  ESTAFETA_API_ENV: 'test', ESTAFETA_API_KEY: 'k-123', ESTAFETA_CLIENT_ID: 'cid', ESTAFETA_CLIENT_SECRET: 'sec',
  ESTAFETA_SUSCRIBER_ID: '28', ESTAFETA_CUSTOMER_NUMBER: '12345', ESTAFETA_SALES_ORG: '112', ESTAFETA_SERVICIOS: '70:Terrestre:4, 60:Día siguiente:1',
}
const env = (over: Record<string, string | undefined> = {}) => (k: string) => ({ ...ENV, ...over } as Record<string, string | undefined>)[k]
const cfg = () => { const c = estafetaConfig(env()); if (!c.ok) throw new Error(c.detalle); return c.cfg as ConfigEstafeta }

const ORIGEN: DireccionEstafeta = { contacto: { razonSocial: 'Renovacell SA de CV', nombre: 'Alberto Almacén', telefono: '6671112233', correo: 'almacen@ejemplo.mx' }, calle: 'Blvd. Francisco I. Madero', numero: '123', interior: 'Local 4', colonia: 'Col. Centro', municipio: 'Culiacán', estado: 'Sinaloa', cp: '80000', referencias: 'Frente al parque' }
const DESTINO: DireccionEstafeta = { contacto: { razonSocial: '', nombre: 'Dra. Ana Pérez', telefono: '3312345678', correo: '' }, calle: 'Av. Vallarta', numero: '3000', interior: '', colonia: 'Fraccionamiento Vallarta Poniente', municipio: 'Guadalajara', estado: 'Jalisco', cp: '44110', referencias: '' }
const PKG = { weightKg: 2.345, lengthCm: 30, widthCm: 20.2, heightCm: 15, pieces: 1 }

describe('configuración', () => {
  it('lee el ambiente de pruebas con el host del manual y los servicios contratados', () => {
    const c = cfg()
    expect(c.base).toBe(HOSTS_ESTAFETA.test)
    expect(c.base).toBe('https://apimlabelqa.estafeta.com/labelrest')
    expect(c.customerNumber).toBe('0012345')
    expect(c.servicios).toEqual([{ id: '70', nombre: 'Terrestre', dias: 4 }, { id: '60', nombre: 'Día siguiente', dias: 1 }])
  })
  it('sin llaves = sin configurar (Almacén sigue a mano); faltan datos de la cuenta = inválida', () => {
    expect(estafetaConfig(() => undefined)).toMatchObject({ ok: false, motivo: 'sin_configurar' })
    expect(estafetaConfig(env({ ESTAFETA_API_KEY: '' }))).toMatchObject({ ok: false, motivo: 'sin_configurar' })
    expect(estafetaConfig(env({ ESTAFETA_SALES_ORG: '' }))).toMatchObject({ ok: false, motivo: 'invalida' })
    expect(estafetaConfig(env({ ESTAFETA_SERVICIOS: 'nada' }))).toMatchObject({ ok: false, motivo: 'invalida' })
  })
  it('producción no opera sin la URL que dé Estafeta, y solo acepta hosts de estafeta.com', () => {
    expect(estafetaConfig(env({ ESTAFETA_API_ENV: 'production' }))).toMatchObject({ ok: false, motivo: 'invalida' })
    expect(estafetaConfig(env({ ESTAFETA_API_ENV: 'production', ESTAFETA_LABEL_URL: 'https://labelrest.estafeta.com/labelrest' }))).toMatchObject({ ok: true })
    expect(estafetaConfig(env({ ESTAFETA_LABEL_URL: 'https://evil.example.com' }))).toMatchObject({ ok: false })
  })
  it('servicios: clave de 2 caracteres, nombre y días opcionales', () => {
    expect(leerServicios('70:Terrestre,D1,6P:Pharma:2')).toEqual([{ id: '70', nombre: 'Terrestre', dias: null }, { id: 'D1', nombre: 'Servicio D1', dias: null }, { id: '6P', nombre: 'Pharma', dias: 2 }])
  })
})

describe('token OAuth', () => {
  beforeEach(() => olvidarTokenEstafeta({ clientId: 'cid' }))
  it('client_credentials contra el tenant de Estafeta con el scope del manual', () => {
    const r = buildTokenRequestEstafeta({ clientId: 'cid', clientSecret: 'sec' })
    expect(r.url).toContain('login.microsoftonline.com/2a3f6c70-006d-4bba-9bd9-2c200073ca62/oauth2/v2.0/token')
    expect(r.init.body).toContain('grant_type=client_credentials')
    expect(decodeURIComponent(r.init.body)).toContain('scope=https://graph.microsoft.com/.default')
  })
  it('cabeceras apikey + Bearer; el token se reutiliza mientras vive', async () => {
    let llamadas = 0
    const f = (async () => { llamadas++; return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3599 }), { status: 200 }) }) as unknown as typeof fetch
    const a = await cabecerasEstafeta(cfg(), f)
    const b = await cabecerasEstafeta(cfg(), f)
    expect(a).toEqual({ ok: true, headers: { apikey: 'k-123', Authorization: 'Bearer tok', 'Content-Type': 'application/json' } })
    expect(b.ok).toBe(true)
    expect(llamadas).toBe(1)
  })
  it('credenciales rechazadas en palabras', () => {
    expect(leerTokenEstafeta(401, { error: 'invalid_client' })).toEqual({ ok: false, mensaje: 'Estafeta rechazó el Client ID o el Secret.' })
  })
})

describe('guía (request del manual, sin catálogos)', () => {
  it('arma identificación, servicio, paquete y domicilios', () => {
    const b = buildGuiaEstafeta(cfg(), '70', 'S123456', ORIGEN, DESTINO, PKG)
    expect(b.identification).toEqual({ suscriberId: '28', customerNumber: '0012345' })
    expect(b.labelDefinition.itemDescription).toEqual({ parcelId: 4, weight: 2.35, height: 15, length: 30, width: 21 })
    expect(b.labelDefinition.serviceConfiguration).toMatchObject({ serviceTypeId: '70', salesOrganization: '112', originZipCodeForRouting: '80000', quantityOfLabels: 1, isInsurance: false, isReturnDocument: false })
    const o = b.labelDefinition.location.origin.address
    expect(o).toMatchObject({ bUsedCode: false, roadTypeAbbName: 'Blv', roadName: 'Francisco I. Madero', settlementTypeAbbName: 'Col', settlementName: 'Centro', stateAbbName: 'SIN', zipCode: '80000', countryName: 'MEX', externalNum: '123', indoorInformation: 'Local 4' })
    const d = b.labelDefinition.location.destination.homeAddress.address
    expect(d).toMatchObject({ roadTypeAbbName: 'Av', roadName: 'Vallarta', settlementTypeAbbName: 'Fracc', settlementName: 'Vallarta Poniente', stateAbbName: 'JAL' })
    expect(b.labelDefinition.location.destination.homeAddress.contact).toMatchObject({ corporateName: 'Dra. Ana Pérez', contactName: 'Dra. Ana Pérez', cellPhone: '3312345678' })
  })
  it('respeta caracteres prohibidos y longitudes', () => {
    expect(sinProhibidos('Calle $uno ^dos| ~tres')).toBe('Calle uno dos tres')
    expect(partirTipo('Calle Morelos', [], 'C')).toEqual({ tipo: 'C', nombre: 'Calle Morelos' })
    expect(abreviaturaEstado('Ciudad de México')).toBe('CDMX')
    expect(abreviaturaEstado('nuevo león')).toBe('NL')
  })
  it('lo que falta se dice, sin inventar', () => {
    expect(faltantesEstafeta({ ...ORIGEN, colonia: '' }, { ...DESTINO, cp: '44', contacto: { ...DESTINO.contacto, telefono: '123' } }))
      .toEqual(['origen: colonia', 'destino: código postal (5 dígitos)', 'destino: teléfono (10 dígitos)'])
    expect(faltantesPaquete({ weightKg: 80, lengthCm: 200, widthCm: 10, heightCm: 10, pieces: 1 })).toEqual(['peso entre 0.1 y 70.99 kg', 'largo de 1 a 150 cm'])
  })
  it('la ruta pide PDF tamaño carta, todo junto y respuesta inmediata', () => {
    expect(RUTA_GUIA_ESTAFETA).toBe('/v1/wayBills?outputType=FILE_PDF&outputGroup=REQUEST&responseMode=SYNC_INLINE')
  })
})

describe('respuesta', () => {
  it('lee guía, rastreo y PDF del ejemplo del manual', () => {
    const pdf = 'JVBERi0x'.padEnd(200, 'A')
    const r = parseGuiaEstafeta({ data: pdf, labelPetitionResult: { elementsCount: 1, elements: [{ wayBill: '1010000000112600020679', trackingCode: '2305221591' }], result: { code: 0, description: '1010000000112600020679' } } })
    expect(r).toEqual({ ok: true, guia: { waybill: '1010000000112600020679', tracking: '2305221591', pdfBase64: pdf } })
  })
  it('códigos de error del manual en palabras', () => {
    expect(parseGuiaEstafeta({ labelPetitionResult: { result: { code: 101, description: 'x' } } })).toMatchObject({ ok: false, motivo: 'rechazada', codigo: 101, mensaje: 'Estafeta no tiene cobertura en ese código postal para el servicio elegido.' })
    expect(parseGuiaEstafeta({ algo: 1 })).toMatchObject({ ok: false, motivo: 'sin_guia' })
    expect(errorHttpEstafeta(401, {})).toBe('Estafeta rechazó la llave de acceso (API Key o token).')
  })
})

describe('Edge shipping · bloque de Estafeta', () => {
  const b = edge.slice(edge.indexOf('EST-1 · ESTAFETA (API'), edge.indexOf('DHL D1 · RECONCILIACIÓN DE UN INTENTO'))
  it('sin llaves responde 501 (cae a la guía manual) y nunca cotiza precio inventado', () => {
    expect(b).toContain("return json(501, { error: 'not_configured'")
    expect(b).toContain('amount: 0')
    expect(b).toContain('sinTarifa: true')
  })
  it('claim anti-doble-guía, desconocido sin reintento, PDF al bucket y finalize atómico', () => {
    expect(b).toContain("provider: 'estafeta', idempotency_key")
    expect(b).toContain('markUnknown(admin, attemptId')
    expect(b).toContain('storage.from(LABELS_BUCKET).upload')
    expect(b).toContain("admin.rpc('finalize_shipment'")
    expect(b).not.toContain('pdfBase64 }')   // el PDF nunca va a provider_meta
  })
  it('solo Almacén/Dirección crean guías (regla general antes del bloque)', () => {
    expect(edge.indexOf("['create_shipment', 'label', 'schedule_pickup', 'cancel_pickup', 'reconciliar_guia'].includes(action)")).toBeLessThan(edge.indexOf('EST-1 · ESTAFETA (API'))
  })
})
