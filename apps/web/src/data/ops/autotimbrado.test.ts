// EL CLIENTE SE TIMBRA SU FACTURA (16 dic 2026, David: «no nomás pedir factura, se tiene que poder autofacturar»).
// Mismo camino seguro del personal: se arma todo antes de reclamar folio, lo dudoso no se reintenta y lo que no se puede
// timbrar solo se queda pedido para el equipo.
import { describe, it, expect, vi } from 'vitest'
import { autotimbrar, barrer, esTarjeta, mensajeAuto, type Auto, type DepsAuto } from '../../../../../supabase/functions/_shared/autotimbrado'
import type { Preparado } from '../../../../../supabase/functions/_shared/cfdiConceptos'
import edge from '../../../../../supabase/functions/autofactura/index.ts?raw'
import modulo from '../../../../../supabase/functions/_shared/autotimbrado.ts?raw'
import cfdiEdge from '../../../../../supabase/functions/cfdi/index.ts?raw'
import mig from '../../../../../supabase/migrations/20270415360000_autofactura_barrido.sql?raw'
import { LIMITES } from '../../../../../supabase/functions/_shared/limite'

const f16 = { clave_prod_serv: '51182001', clave_unidad: 'H87', objeto_imp: '02', tratamiento_iva: 'gravado', iva_tasa: 0.16, descripcion_fiscal: 'TOXINA BOTULINICA', validado: true }
const prep = (over: Partial<Preparado> = {}): Preparado => ({
  doc_id: 'd1', status: 'pendiente',
  receiver: { rfc: 'CPR010101AB1', razon_social: 'CLINICA PRUEBA', regimen: '601', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'f@p.mx' },
  order: { id: 'o1', folio: 'S1', status: 'paid', payment_status: 'paid', total: 2320, shipping_cost: 0, currency: 'MXN' },
  lineas: [{ product_id: 'p1', sku: 'BTX100', nombre: 'Botox 100', qty: 2, unit_price: 1160, ...f16 }],
  envio: null, cobros: [{ method: 'transferencia', amount: 2320 }],
  emisor: { rfc: 'REN160406PSA', razon_social: 'RENOVACELL', regimen_fiscal: '601', cp: '80020' }, faltantes: [], listo: true, ...over,
} as Preparado)

const UUID_SAT = '11111111-2222-4333-8444-555555555555'
/** Base y Facturama de mentira: anotan cada llamada, en orden. */
function mundo(opts: { prep?: Preparado; pac?: { status: number; body: unknown } | 'red'; reclamo?: string; registro?: string; permitir?: boolean; sinPac?: boolean; correo?: boolean } = {}) {
  const pasos: string[] = []
  const args: Record<string, Record<string, unknown>> = {}
  const cuerpos: unknown[] = []
  const rpc = vi.fn(async (fn: string, a: Record<string, unknown>) => {
    pasos.push(fn); args[fn] = a
    if (fn === 'cfdi_preparar') return { data: opts.prep ?? prep(), error: null }
    if (fn === 'reclamar_cfdi') return opts.reclamo ? { data: null, error: { message: opts.reclamo } } : { data: { serie: 'REN', folio: '321', provider_date_sent: '2026-12-16T10:00:00', order_number: 'd1', claim_id: 'c1' }, error: null }
    if (fn === 'registrar_resultado_cfdi') return opts.registro ? { data: null, error: { message: opts.registro } } : { data: { status: 'applied' }, error: null }
    return { data: null, error: null }
  })
  const fetchFalso = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('/3/cfdis')) {
      pasos.push('facturama:timbrar'); cuerpos.push(JSON.parse(String(init?.body)))
      if (opts.pac === 'red') throw new Error('sin red')
      const r = opts.pac ?? { status: 201, body: { Id: 'fac-1', Complement: { TaxStamp: { Uuid: UUID_SAT } } } }
      return new Response(JSON.stringify(r.body), { status: r.status })
    }
    pasos.push('facturama:correo')
    return new Response(JSON.stringify({ success: opts.correo !== false }), { status: 200 })
  })
  const d: DepsAuto = {
    rpc, unidades: async () => new Map([['p1', 'Pieza']]),
    pac: opts.sinPac ? null : { fetch: fetchFalso as unknown as typeof fetch, base: 'https://pac.prueba', auth: 'Basic x' },
    entorno: opts.sinPac ? null : 'produccion',
    permitir: async () => { pasos.push('limite'); return opts.permitir !== false },
    uuid: () => '00000000-0000-4000-8000-000000000000', ahora: () => '2026-12-16T17:00:00.000Z',
  }
  return { d, pasos, args, cuerpos, rpc }
}

describe('el cliente se timbra su factura', () => {
  it('pagada y completa: reclama folio, timbra, registra, manda el correo y deja rastro — en ese orden', async () => {
    const m = mundo()
    const r = await autotimbrar(m.d, 'd1')
    expect(r).toEqual({ clase: 'timbrado', serie: 'REN', folio: '321', uuid: UUID_SAT, correo: true })
    expect(m.pasos).toEqual(['cfdi_preparar', 'limite', 'reclamar_cfdi', 'facturama:timbrar', 'registrar_resultado_cfdi', 'facturama:correo', 'log_audit', 'log_audit'])
    expect(m.args.reclamar_cfdi).toMatchObject({ p_doc_id: 'd1', p_provider_env: 'produccion' })
    expect(m.args.registrar_resultado_cfdi).toMatchObject({ p_doc_id: 'd1', p_claim_id: 'c1', p_resultado: 'timbrado', p_uuid: UUID_SAT, p_error_code: null })
    // El comprobante: los datos del cliente, de contado, con la forma de pago que sale del cobro (transferencia = 03).
    expect(m.cuerpos[0]).toMatchObject({ PaymentForm: '03', PaymentMethod: 'PUE', Serie: 'REN', Folio: '321' })
    expect(JSON.stringify(m.cuerpos[0])).toContain('CPR010101AB1')
  })
  it('sin pago: no reclama folio ni sale a Facturama; queda pedida y se timbra al pagarse', async () => {
    const m = mundo({ prep: prep({ order: { ...prep().order, payment_status: 'pending' }, faltantes: ['El pedido debe estar pagado.'], listo: false }) })
    expect(await autotimbrar(m.d, 'd1')).toEqual({ clase: 'espera_pago' })
    expect(m.pasos).toEqual(['cfdi_preparar'])
  })
  it('si falta algo que solo el equipo arregla (una clave del SAT sin validar), queda pedida y no sale a Facturama', async () => {
    const m = mundo({ prep: prep({ faltantes: ['Botox 100: falta clave de unidad'], listo: false }) })
    const r = await autotimbrar(m.d, 'd1')
    expect(r.clase).toBe('equipo')
    expect(m.pasos).toEqual(['cfdi_preparar'])
  })
  it('una factura en partes o que ya no está pendiente no la toca', async () => {
    expect((await autotimbrar(mundo({ prep: prep({ parte: { n: 1, total: 100, envio: 0, forma_pago: null } }) }).d, 'd1')).clase).toBe('equipo')
    const m = mundo({ prep: prep({ status: 'en_proceso', faltantes: ['La solicitud está en estado en_proceso.'] }) })
    expect(await autotimbrar(m.d, 'd1')).toEqual({ clase: 'ocupado' })
    expect(m.pasos).toEqual(['cfdi_preparar'])
  })
  it('cobro con tarjeta sin tipo: pregunta; el cliente solo dice crédito (04) o débito (28)', async () => {
    const conTarjeta = prep({ cobros: [{ method: 'tarjeta', amount: 2320 }] })
    const sin = mundo({ prep: conTarjeta })
    expect(await autotimbrar(sin.d, 'd1')).toEqual({ clase: 'requiere_tarjeta' })
    expect(sin.pasos).toEqual(['cfdi_preparar'])
    const cred = mundo({ prep: conTarjeta }); expect((await autotimbrar(cred.d, 'd1', 'credito')).clase).toBe('timbrado')
    expect(cred.cuerpos[0]).toMatchObject({ PaymentForm: '04' })
    const deb = mundo({ prep: conTarjeta }); await autotimbrar(deb.d, 'd1', 'debito')
    expect(deb.cuerpos[0]).toMatchObject({ PaymentForm: '28' })
  })
  it('lo que diga el cliente de su tarjeta NO cambia la forma de pago de una compra que se pagó de otra manera', async () => {
    const m = mundo()   // pagada por transferencia
    await autotimbrar(m.d, 'd1', 'credito')
    expect(m.cuerpos[0]).toMatchObject({ PaymentForm: '03' })
    // Ya anotado al cobrar (terminal): manda lo anotado, no lo que diga después.
    const anotado = mundo({ prep: prep({ cobros: [{ method: 'tarjeta', amount: 2320, tarjeta: 'debito' }] }) })
    await autotimbrar(anotado.d, 'd1', 'credito')
    expect(anotado.cuerpos[0]).toMatchObject({ PaymentForm: '28' })
    expect(esTarjeta('credito') && esTarjeta('debito')).toBe(true)
    expect(esTarjeta('04') || esTarjeta('efectivo') || esTarjeta(null)).toBe(false)
  })
  it('el SAT rechaza los datos: queda registrado como fallido y se le devuelve el motivo para que corrija', async () => {
    const m = mundo({ pac: { status: 400, body: { Message: 'El RFC del receptor no se encuentra en la lista de RFC inscritos no cancelados del SAT.' } } })
    const r = await autotimbrar(m.d, 'd1')
    expect(r.clase).toBe('fallido')
    expect(r.clase === 'fallido' && r.motivo).toContain('RFC del receptor')
    expect(m.args.registrar_resultado_cfdi).toMatchObject({ p_resultado: 'fallido', p_uuid: null })
    expect(m.pasos).not.toContain('facturama:correo')
  })
  it('sin respuesta clara de Facturama: queda incierto, se registra así y NO se reintenta', async () => {
    const red = mundo({ pac: 'red' })
    expect(await autotimbrar(red.d, 'd1')).toEqual({ clase: 'incierto' })
    expect(red.args.registrar_resultado_cfdi).toMatchObject({ p_resultado: 'incierto' })
    expect(red.pasos.filter((p) => p === 'facturama:timbrar')).toHaveLength(1)
    const caido = mundo({ pac: { status: 503, body: {} } })
    expect(await autotimbrar(caido.d, 'd1')).toEqual({ clase: 'incierto' })
    // Facturama timbró pero no se pudo guardar: tampoco se dice «lista»; la concilia el equipo.
    const sinGuardar = mundo({ registro: 'conexión perdida' })
    expect(await autotimbrar(sinGuardar.d, 'd1')).toEqual({ clase: 'incierto' })
  })
  it('si otro intento ya tomó la solicitud, no se timbra dos veces', async () => {
    const m = mundo({ reclamo: 'CFDI_EN_PROCESO: ya hay un timbrado en curso para este pedido' })
    expect(await autotimbrar(m.d, 'd1')).toEqual({ clase: 'ocupado' })
    expect(m.pasos).not.toContain('facturama:timbrar')
  })
  it('el límite de intentos se cuenta justo antes de reclamar folio, y sin Facturama configurado nunca se sale', async () => {
    const tope = mundo({ permitir: false })
    expect(await autotimbrar(tope.d, 'd1')).toEqual({ clase: 'limite' })
    expect(tope.pasos).toEqual(['cfdi_preparar', 'limite'])
    const sin = mundo({ sinPac: true })
    expect((await autotimbrar(sin.d, 'd1')).clase).toBe('equipo')
    expect(sin.pasos).toEqual(['cfdi_preparar'])
  })
  it('timbrada pero el correo no salió: la factura existe igual y se dice sin prometer el correo', async () => {
    const m = mundo({ correo: false })
    const r = await autotimbrar(m.d, 'd1')
    expect(r).toMatchObject({ clase: 'timbrado', correo: false })
    expect(mensajeAuto(r)).not.toContain('enviamos')
    expect(mensajeAuto({ clase: 'timbrado', serie: 'REN', folio: '1', uuid: null, correo: true })).toContain('te la enviamos a tu correo')
  })
  it('los mensajes al cliente no llevan texto interno', () => {
    const casos: Auto[] = [{ clase: 'equipo', faltantes: ['relation "x" does not exist'] }, { clase: 'fallido', motivo: 'CFDI40147' }, { clase: 'espera_pago' }, { clase: 'requiere_tarjeta' }, { clase: 'incierto' }, { clase: 'ocupado' }, { clase: 'limite' }]
    for (const a of casos) expect(mensajeAuto(a)).not.toMatch(/relation|CFDI40147|undefined/)
    expect(mensajeAuto({ clase: 'espera_pago' })).toContain('se genera sola')
  })
})

describe('barrido: lo que el cliente dejó pedido se timbra solo al quedar pagado', () => {
  it('timbra cada solicitud una vez y respeta el tope por corrida', async () => {
    const m = mundo()
    const r = await barrer(m.d, ['a', 'b', 'c'], 2)
    expect(r).toEqual({ revisadas: 2, timbradas: 2, rechazadas: 0, en_espera: 0, detenido: false })
    expect(m.pasos.filter((p) => p === 'facturama:timbrar')).toHaveLength(2)
  })
  it('a la primera duda se detiene: si Facturama anda mal no se insiste con las demás', async () => {
    const m = mundo({ pac: 'red' })
    const r = await barrer(m.d, ['a', 'b', 'c'])
    expect(r).toMatchObject({ revisadas: 1, detenido: true })
    expect(m.pasos.filter((p) => p === 'facturama:timbrar')).toHaveLength(1)
  })
  it('lo que espera algo (tipo de tarjeta) no sale a Facturama y no frena a las demás', async () => {
    const m = mundo({ prep: prep({ cobros: [{ method: 'tarjeta', amount: 2320 }] }) })
    expect(await barrer(m.d, ['a', 'b'])).toEqual({ revisadas: 2, timbradas: 0, rechazadas: 0, en_espera: 2, detenido: false })
    expect(m.pasos).not.toContain('facturama:timbrar')
  })
})

describe('candados de la función y de la base', () => {
  it('la Edge timbra SOLO por el camino seguro compartido, después de validar la llave de la compra', () => {
    // No arma comprobantes ni habla con el timbrado por su cuenta: todo pasa por `autotimbrar`.
    expect(edge).not.toMatch(/timbrarEnPAC|\/3\/cfdis|reclamar_cfdi|registrar_resultado_cfdi|adoptar_cfdi/)
    const llave = edge.indexOf('llaveValida(pedido')
    const usos = [...edge.matchAll(/await autotimbrar\(/g)].map((x) => x.index!)
    expect(usos).toHaveLength(2)                                   // «solicitar» y «timbrar»
    expect(usos.every((i) => i > llave)).toBe(true)
    // El módulo compartido arma todo ANTES de reclamar folio y cuenta el límite justo antes.
    const orden = ["d.rpc('cfdi_preparar'", 'armarConceptos(prep, null)', 'd.permitir', "d.rpc('reclamar_cfdi'", 'timbrarEnPAC(d.pac', "d.rpc('registrar_resultado_cfdi'"].map((t) => modulo.indexOf(t))
    expect(orden.every((n) => n >= 0)).toBe(true)
    expect([...orden].sort((a, b) => a - b)).toEqual(orden)
  })
  it('cada compra sale a Facturama pocas veces al día, con techo global; y se puede apagar sin desplegar', () => {
    expect(edge).toContain("scope: 'autofactura_timbrar_pedido', sujeto: `pedido:${pedido}`")
    expect(LIMITES.autofactura_timbrar_pedido).toEqual({ limite: 5, ventanaSegs: 86400 })
    expect(LIMITES.autofactura_timbrar_global.limite).toBeLessThanOrEqual(200)
    expect(edge).toMatch(/AUTOFACTURA_TIMBRAR'\) \?\? 'on'\)\.trim\(\)\.toLowerCase\(\) !== 'off'/)
    expect(edge).toContain("if (antes.estado !== 'solicitada' || !TIMBRA) return json(200, antes)")
    expect(edge).toContain('const doc = TIMBRA ? await pendienteDe() : null')
  })
  it('el barrido solo lo dispara el cron con su secreto, y solo toma lo que pidió el CLIENTE con el pedido ya pagado', () => {
    const cron = edge.slice(edge.indexOf("const cron = req.headers.get('x-cron-secret')"), edge.indexOf('const b = await req.json()'))
    expect(cron).toContain("secretoCron.length >= 32 && await iguales(cron, secretoCron)")
    expect(cron.indexOf('return json(401')).toBeLessThan(cron.indexOf("from('fiscal_documents')"))
    expect(cron).toContain(".eq('status', 'pendiente')"); expect(cron).toContain(".is('parte', null)"); expect(cron).toContain(".eq('actor_role', 'cliente_qr')")
    expect(cron).toContain(".eq('payment_status', 'paid').neq('status', 'cancelled')")
    expect(mig).toContain("select cron.schedule('renovacell-autofactura', '*/10 * * * *', 'select public._autofactura_despachar()');")
    expect(mig).toContain("d.actor_role = 'cliente_qr'"); expect(mig).toContain("o.payment_status = 'paid'")
    expect(mig).toContain('revoke all on function public._autofactura_despachar() from public, anon, authenticated;')
    // No toca ninguna orden fiscal: solo agenda el disparo.
    expect(mig).not.toMatch(/create or replace function public\.(solicitar_cfdi|reclamar_cfdi|registrar_resultado_cfdi|cfdi_preparar)/)
  })
  it('el timbrado del personal no cambió: sigue pidiendo sesión y rol', () => {
    expect(cfdiEdge).toMatch(/tieneRol\(q\.quien, \['admin', 'billing', 'pos'\]\)/)
    expect(cfdiEdge).not.toContain('autotimbrar')
  })
})
