// EST-1 (1 dic 2026) · Estafeta API EstafetaLabel v2.0: configuración por ambiente, token OAuth, cuerpo de la guía según el
// manual técnico (sin catálogos), lectura de la respuesta documentada y errores en palabras. Más guardas de fuente sobre la Edge.
import { describe, it, expect, beforeEach } from 'vitest'
import {
  estafetaConfig, leerServicios, buildTokenRequestEstafeta, leerTokenEstafeta, cabecerasEstafeta, olvidarTokenEstafeta, buildGuiaEstafeta,
  parseGuiaEstafeta, errorHttpEstafeta, faltantesEstafeta, faltantesPaquete, partirTipo, abreviaturaEstado, sinProhibidos, HOSTS_ESTAFETA, RUTA_GUIA_ESTAFETA,
  urlRecoleccionEstafeta, urlEstadoRecoleccionEstafeta, buildRecoleccionEstafeta, parseRecoleccionEstafeta, faltantesRecoleccionEstafeta, parteDelDia, buildEstadoRecoleccionEstafeta, parseEstadoRecoleccionEstafeta,
  urlCotizadorEstafeta, cabecerasCotizadorEstafeta, buildCotizacionEstafeta, parseCotizacionEstafeta, HOSTS_COTIZADOR_ESTAFETA,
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

// EST-2 · rastreo (WS Pull Tracking, tracking-item-status) con los ejemplos del manual.
import { estafetaRastreoConfig, buildRastreoEstafeta, HOSTS_RASTREO_ESTAFETA } from '../../../../../supabase/functions/shipping/estafeta'
import { resumenEstafeta } from '../../../../../supabase/functions/shipping/rastreo'

describe('rastreo de Estafeta', () => {
  it('usa las llaves del portal (o las propias de rastreo) y el host de pruebas del manual', () => {
    const c = estafetaRastreoConfig(env())
    expect(c).toMatchObject({ ok: true, cfg: { base: HOSTS_RASTREO_ESTAFETA.test, apiKey: 'k-123' } })
    expect(HOSTS_RASTREO_ESTAFETA.test).toBe('https://apimwstrackingitemqa.estafeta.com/v1/ws_trackingitems')
    expect(estafetaRastreoConfig(env({ ESTAFETA_TRACKING_API_KEY: 'k-tr' }))).toMatchObject({ ok: true, cfg: { apiKey: 'k-tr' } })
    expect(estafetaRastreoConfig(() => undefined)).toMatchObject({ ok: false, motivo: 'sin_configurar' })
    expect(estafetaRastreoConfig(env({ ESTAFETA_API_ENV: 'production' }))).toMatchObject({ ok: false, motivo: 'invalida' })
  })
  it('busca por guía (22) o por código de rastreo (10)', () => {
    expect(buildRastreoEstafeta('0010000000112300016901')).toEqual({ searchType: 0, inputType: 0, itemsSearch: ['0010000000112300016901'] })
    expect(buildRastreoEstafeta('0550 655 621')).toEqual({ searchType: 1, inputType: 0, itemsSearch: ['0550655621'] })
    expect(buildRastreoEstafeta('ABC')).toBeNull()
  })
  const respuesta = (status: Array<Record<string, unknown>>, current: Record<string, unknown>, recibio = 'SOE: ENTREGA A CLIENTE NUMERO UNO') => ({
    result: { success: true, code: 0, description: 'Ok' },
    items: [{ information: { waybillCode: '2015410173997631417025', trackingCode: '0550655621' }, statusCurrent: current, deliveryDetails: { receiverName: recibio }, status }],
  })
  it('entregado en sucursal: estado, fecha (hora de México) y quién recibió', () => {
    const r = resumenEstafeta(respuesta([
      { code: '2', spanishName: 'En Tránsito', eventDateTime: '2021-07-14 17:34:00', isReasonCode: false, warehouseName: 'Cuernavaca' },
      { code: '5', spanishName: 'Disponible en Oficina', eventDateTime: '2021-07-12 17:00:00', isReasonCode: false, warehouseName: 'ESTAFETA PVTA( Cuautlixco )' },
      { code: '7', spanishName: 'Entregado en sucursal Estafeta', eventDateTime: '2021-07-14 20:48:00', isReasonCode: false, warehouseName: 'Cuernavaca' },
    ], { code: '7', spanishName: 'Entregado en sucursal Estafeta', localDateTime: '2021-07-14 20:48:00', warehouseName: 'Cuernavaca' }))
    expect(r.estado).toBe('entregado')
    expect(r.entregadoAt).toBe('2021-07-15T02:48:00.000Z')
    expect(r.firmadoPor).toBe('ENTREGA A CLIENTE NUMERO UNO')
    expect(r.eventos.map((e) => e.code)).toEqual(['5', '2', '7'])   // ordenados por fecha
  })
  it('en camino y con motivo: no se marca entregado; una devolución es incidencia', () => {
    expect(resumenEstafeta(respuesta([{ code: '1', spanishName: 'Recibido por Estafeta', eventDateTime: '2023-06-16 09:48:00' }, { code: '2', spanishName: 'En Tránsito', eventDateTime: '2023-06-16 09:58:00' }], {})).estado).toBe('en_transito')
    const d = resumenEstafeta(respuesta([{ code: '9', spanishName: 'Devuelto al remitente', eventDateTime: '2023-06-18 10:00:00', isReasonCode: true, reasonCodeDescription: 'Domicilio no localizado' }], {}))
    expect(d).toMatchObject({ estado: 'incidencia', descripcion: 'Devuelto al remitente · Domicilio no localizado', entregadoAt: null })
  })
  it('guía sin información (error 1005) = sin eventos', () => {
    expect(resumenEstafeta({ result: { success: true, code: 0 }, items: [{ error: { code: '1005', description: 'The waybill does not have information' } }] }).estado).toBe('sin_eventos')
  })
  it('la Edge rastrea Estafeta (también guías manuales) y cierra la entrega con el comando de siempre', () => {
    // 4 dic 2026 · la consulta vive en consultarPaqueteria (la usan el botón y el rastreo automático)
    const b = edge.slice(edge.indexOf('async function consultarPaqueteria('), edge.indexOf('Deno.serve('))
    expect(b).toContain('estafetaRastreoConfig(Deno.env.get)')
    expect(b).toContain("admin.rpc('registrar_rastreo'")
    expect(edge).toContain("caller.rpc('confirmar_entrega'")
    expect(b).not.toMatch(/p\.(pkg|shipper|receiver)\b/)
  })
})

// EST-3 · cotizador (WS Cotizador /batch): precio sin IVA → total con IVA; nunca se inventa un precio.
describe('EST-3 · cotizador de Estafeta', () => {
  const envDe = (o: Record<string, string>) => (k: string) => o[k]
  it('URL: QA por defecto, producción sin host hasta que Estafeta lo dé, y solo dominios de Estafeta', () => {
    expect(urlCotizadorEstafeta(envDe({}), 'test')).toBe(HOSTS_COTIZADOR_ESTAFETA.test)
    expect(urlCotizadorEstafeta(envDe({}), 'production')).toBeNull()
    expect(urlCotizadorEstafeta(envDe({ ESTAFETA_QUOTE_URL: 'https://evil.com/x' }), 'test')).toBeNull()
    expect(urlCotizadorEstafeta(envDe({ ESTAFETA_QUOTE_URL: 'https://apimwscotizador.estafeta.com/Cotizacion/rest/Cotizador/' }), 'production')).toBe('https://apimwscotizador.estafeta.com/Cotizacion/rest/Cotizador')
  })
  it('cabeceras: apiKey, número de cliente y oficina', () => {
    const cfg = { apiKey: 'k', customerNumber: '1234567', salesOrganization: '112' } as unknown as ConfigEstafeta
    const h = cabecerasCotizadorEstafeta(cfg, { Authorization: 'Bearer t' }, envDe({}))
    expect(h).toMatchObject({ Authorization: 'Bearer t', apiKey: 'k', Customer: '1234567', Sales_organization: '112' })
  })
  it('cuerpo: CP origen/destino y una pieza por bulto con medidas redondeadas', () => {
    const b = buildCotizacionEstafeta('80000', '64000', { weightKg: 2.345, lengthCm: 30.2, widthCm: 20, heightCm: 10, pieces: 2 })
    expect(b.OriginZipCode).toBe('80000')
    expect(b.requestDestination[0].ZipCode).toBe('64000')
    expect(b.requestDestination[0].itemInformations).toHaveLength(2)
    expect(b.requestDestination[0].itemInformations[0].Dimension).toEqual({ Length: 31, Width: 20, Height: 10, Weight: 2.35 })
  })
  it('respuesta del manual: total con IVA por servicio y aviso cuando no garantiza', () => {
    const r = parseCotizacionEstafeta({ DestinationQuotations: [{ Result: 0, Quotation: [
      { ServiceCode: '60', ServiceName: 'Dia Sig.', ServiceCost: { TotalAmount: 173.73, VATApplied: 16, CoversWarranty: true } },
      { ServiceCode: '70', ServiceName: 'Terrestre', ServiceCost: { TotalAmount: 218.91, VATApplied: 16, CoversWarranty: false, MaxWarranty: '5 días' } },
      { ServiceCode: 'D0', ServiceName: 'Sin precio', ServiceCost: { TotalAmount: 0 } },
    ] }] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tarifas.map((t) => t.codigo)).toEqual(['60', '70'])
    expect(r.tarifas[0].total).toBe(201.53)
    expect(r.tarifas[1]).toMatchObject({ sinIva: 218.91, total: 253.94, garantiza: false, maxGarantia: '5 días' })
  })
  it('errores en palabras (cobertura, cuenta) y respuesta vacía', () => {
    const e = parseCotizacionEstafeta({ DestinationQuotations: [{ Result: 5, ResultDescription: 'x' }] })
    expect(e).toEqual({ ok: false, mensaje: 'Estafeta no tiene cobertura en ese código postal de destino.' })
    expect(parseCotizacionEstafeta({ Code: 3, MessageError: 'cliente' }).ok).toBe(false)
    expect(parseCotizacionEstafeta({}).ok).toBe(false)
  })
  it('edge: cotiza, filtra a los contratados y si falla cae a «Tarifa de su contrato»', () => {
    const i = edge.indexOf("if (action === 'rate') {\n      const sinPrecio")
    expect(i).toBeGreaterThan(0)
    const b = edge.slice(i, edge.indexOf("if (action === 'create_shipment'", i))
    expect(b).toContain('parseCotizacionEstafeta(data)')
    expect(b).toContain('contratados.has(t.codigo)')
    expect(b).toContain('sinTarifa: true')
    expect(b).toContain('amount: t.total')
  })
})

// EST-4 · recolección (PickUpRest NewPickup) y su estado (TrackingPickups pickupOrders)
describe('EST-4 · recolección de Estafeta', () => {
  const envDe = (o: Record<string, string>) => (k: string) => o[k]
  const origen = { empresa: 'Renovacell', calle: 'Av. Obregón', numero: '123', colonia: 'Centro', ciudad: 'Culiacán', estado: 'Sinaloa', cp: '80000', telefono: '667 123 4567', correo: 'almacen@ejemplo.mx' }
  const rec = { date: '2026-12-02', ready: '10:00', close: '14:00', location: 'Recepción', instructions: 'Tocar timbre' }
  it('URLs: QA por defecto, producción sin host', () => {
    expect(urlRecoleccionEstafeta(envDe({}), 'test')).toBe('https://apimwspickupqa.estafeta.com/test/v2/MiEstafetaServices/rest/PickupAPI')
    expect(urlRecoleccionEstafeta(envDe({}), 'production')).toBeNull()
    expect(urlEstadoRecoleccionEstafeta(envDe({}), 'test')).toBe('https://apimwspickupqa.estafeta.com/miestafetaservices/rest/pickuporders')
  })
  it('cuerpo según el manual: cuenta, MP, AM/PM, domicilio en mayúsculas sin acentos, guía incluida', () => {
    const b = buildRecoleccionEstafeta({ customerNumber: '1234567' }, 'Alberto', origen, rec, { weightKg: 1.234, lengthCm: 30, widthCm: 20, heightCm: 10.2, pieces: 1 }, '7015161595651R00000030')
    expect(b).toMatchObject({ AccountNumber: '1234567', RequesterName: 'Alberto', RequesterEmail: 'almacen@ejemplo.mx', PickupType: 'MP', PickupDayPart: 'AM', PickupDate: '2026-12-02' })
    expect(b.PickupAddress).toMatchObject({ Country: 'Mexico', PostalCode: '80000', State: 'SINALOA', City: 'CULIACAN', Neighborhood: 'CENTRO', ExternalNumber: '123' })
    expect(b.PickupPackageList[0]).toMatchObject({ PackageType: 'PKG', Length: 30, Height: 11, Weight: 1.23, Quantity: 1, Waybills: [{ WaybillNumber: '7015161595651R00000030' }] })
    expect(b.PickupAlert_Primary).toEqual({ Name: 'Alberto', EmailAddress: 'almacen@ejemplo.mx', PhoneNumber: '6671234567' })
    expect(parteDelDia('15:30')).toBe('PM')
  })
  it('faltan datos de la empresa ⇒ se dice cuáles', () => {
    expect(faltantesRecoleccionEstafeta({ ...origen, numero: '', correo: 'x' })).toEqual(['número exterior', 'correo'])
  })
  it('respuesta: número de orden o errores en palabras', () => {
    expect(parseRecoleccionEstafeta({ Success: true, PickupNumber: '31122014', ErrorList: [] })).toEqual({ ok: true, numero: '31122014', fecha: null })
    const e = parseRecoleccionEstafeta({ Success: false, PickupNumber: '', ErrorList: ['Invalid Account', 'Cut time expired. This pickup cannot be scheduled for today.'] })
    expect(e.ok).toBe(false)
    if (!e.ok) { expect(e.mensaje).toContain('número de cliente'); expect(e.mensaje).toContain('día siguiente') }
  })
  it('estado: toma el último movimiento del historial', () => {
    expect(JSON.parse(buildEstadoRecoleccionEstafeta('5031095', '1000051323'))).toEqual({ customerCode: '5031095', orders: [{ code: '1000051323' }] })
    const r = parseEstadoRecoleccionEstafeta({ customer: { code: '5031095' }, orders: [{ resultCode: 0, orderInfo: { code: '1000051323', scheduledDate: '2023-01-25' }, history: [
      { status: ' Enviada', wsStatusSp: 'Recibida por estafeta', dateTime: '2023-01-25 22:15:23' },
      { status: ' Recolectada', wsStatusSp: 'Recolectada', dateTime: '2023-01-25 22:23:06', pickupsItems: 5 },
      { status: ' Enrutada', wsStatusSp: 'Pendiente de recolectar', dateTime: '2023-01-25 22:16:04' },
    ] }] })
    expect(r).toMatchObject({ ok: true, estado: 'recolectada', texto: 'Recolectada', recolectados: 5, programada: '2023-01-25' })
    expect(parseEstadoRecoleccionEstafeta({ orders: [{ resultCode: 1, resultDescription: 'no asociada' }] })).toEqual({ ok: false, mensaje: 'no asociada' })
  })
  it('edge: Estafeta agenda con su servicio, cancela solo en el sistema con aviso, y consulta el estado', () => {
    expect(edge).toContain("if (s(sh.provider) === 'estafeta') {")
    expect(edge).toContain('Estafeta no permite cancelar por internet')
    expect(edge).toContain("if (action === 'pickup_status') {")
  })
})
