// R4-C9 · Datos del negocio en el canal: salen del ERP (company_settings, cc_horario_semanal, entrega_config) en cada turno.
// La IA puede decir dirección, horario, teléfono, recoger y envíos CON montos de envío; cualquier otra cifra sigue exigiendo
// evidencia de precio. Sin red ni base real.
import { describe, it, expect } from 'vitest'
import * as politica from '../../../../../supabase/functions/_shared/ia/politica'
import * as validacion from '../../../../../supabase/functions/_shared/ia/validacion'
import { leerNegocio, dependenciasCanal } from '../../../../../supabase/functions/_shared/ia/responder'
import { SUCURSAL } from '../../../../../supabase/functions/_shared/ubicacion'

// Datos con la forma real del ERP (27 oct 2026)
const ERP: politica.DatosNegocio = {
  empresa: { razon_social: 'Renovacell', direccion: 'Boulevard Pedro Infante 2911 Desarrollo Urbano Tres Rios', cp: '80020', ciudad: 'Culiacan', estado: 'Sinaloa', telefono: '667 531 0910' },
  horario: [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abierto: true, abre: '10:00:00', cierra: '18:00:00' })).concat([{ dia: 7, abierto: false, abre: null as never, cierra: null as never }]),
  entrega: { recoge_lugar: 'Sucursal Renovacell, Culiacán', recoge_horario: 'Lunes a sábado de 10:00 a 18:00', cp_local_desde: '80000', cp_local_hasta: '80299', dias_chofer: [1, 2, 3, 4, 5, 6], local_mismo_dia: true, corte: '15:30:00',
    local_gratis_desde: 500, local_costo: 0, dias_paqueteria: [1, 2, 3, 4, 5], dhl_transito_min: 1, dhl_transito_max: 3, foraneo_costo: 600, foraneo_gratis_desde: 5000 },
}
const ctxVal = { evidencia: [] as string[], nombresAutorizados: [] as string[], nombresCatalogo: [] as string[], limiteClinico: false }

describe('texto del negocio desde el ERP', () => {
  const t = politica.textoNegocio(ERP)
  it('dirección, ciudad y C.P. del ERP', () => expect(t).toContain('Dirección: Boulevard Pedro Infante 2911 Desarrollo Urbano Tres Rios, C.P. 80020, Culiacan, Sinaloa.'))
  it('horario agrupado y domingo cerrado', () => expect(t).toContain('Horario de atención (hora de Culiacán): lunes a sábado de 10:00 a 18:00; domingo cerrado.'))
  it('teléfono para llamadas y mensajes por este chat', () => expect(t).toContain('Teléfono para llamadas: 667 531 0910. Por mensaje se atiende en este mismo chat.'))
  it('recoger, entrega local (mismo día, corte, gratis desde) y foránea (Estafeta y DHL al día siguiente, costo y gratis desde; sin días de tránsito)', () => {
    expect(t).toContain('Recoger pedidos: Sucursal Renovacell, Culiacán, lunes a sábado de 10:00 a 18:00.')
    expect(t).toContain('Entregas en Culiacán (C.P. 80000 a 80299): con chofer de lunes a sábado; el mismo día si el pedido se confirma antes de las 15:30; envío gratis en compras desde $500 (en compras menores se recoge en sucursal).')
    expect(t).toContain('Envíos al resto del país: por Estafeta y DHL, con garantía de entrega al día siguiente; costo de envío $600, gratis en compras desde $5,000.')
    expect(t).toContain('garantía de entrega al día siguiente por Estafeta y DHL')
    expect(t.split('\n').find((l) => l.startsWith('Envíos al resto del país'))).not.toMatch(/días hábiles|tránsito|lunes/)
  })
  it('ENT-CPX · los CP locales extra (Aguaruto) se dicen junto al rango', () => {
    const t2 = politica.textoNegocio({ ...ERP, entrega: { ...ERP.entrega, cp_local_extra: ['80301', '80308', '80316'] } })
    expect(t2).toContain('Entregas en Culiacán (C.P. 80000 a 80299, además 80301, 80308, 80316): con chofer')
  })
  it('lo que falta en el ERP no se inventa', () => {
    expect(politica.textoNegocio({})).toBe('')
    const sin = politica.textoNegocio({ empresa: { ciudad: 'Culiacan', estado: 'Sinaloa' } })
    expect(sin).toContain('Culiacan, Sinaloa'); expect(sin).not.toMatch(/Dirección|Teléfono|Horario|Envíos/)
  })
  it('montos de envío publicables', () => expect(politica.montosEnvio(ERP).sort((a, b) => a - b)).toEqual([500, 600, 5000]))
})

describe('validación: montos de envío sí, precios no', () => {
  const m = politica.montosEnvio(ERP)
  const ok = (t: string) => validacion.validarRespuesta(validacion.sinMontosDeEnvio(t, m), ctxVal).ok
  it('frases de envío con los montos del ERP pasan', () => {
    for (const t of ['El envío a otras ciudades cuesta $600 y es gratis en compras desde $5,000.', 'En Culiacán la entrega es gratis desde $500.', 'El envío es gratis desde 5 mil pesos.', 'Envío foráneo: 600 pesos.'])
      expect(ok(t), t).toBe(true)
  })
  it('un precio de producto sigue bloqueado, aunque coincida con un monto de envío', () => {
    for (const t of ['Nabota cuesta $600.', 'La pieza sale en $5,000.', 'El envío cuesta $4,000.', 'Envío gratis y el Nabota en $500.'])
      expect(ok(t), t).toBe(false)
  })
})

describe('dependencias del canal por turno', () => {
  it('el sistema lleva el bloque DATOS "negocio" y el validador devuelve el texto original', () => {
    const d = dependenciasCanal(ERP)
    const ctx = { actor: 'visitor', audiencia: 'public', puede_precio: false, puede_stock: false, puede_pedidos: false, verificado: false }
    const sys = d.politica.construirSistema({ ctx, intencion: 'UNKNOWN', limiteClinico: false, reglasConocimiento: [], evidencia: [], canal: 'whatsapp' })
    expect(sys).toContain('<<<DATOS negocio'); expect(sys).toContain('Boulevard Pedro Infante 2911')
    expect(sys).toContain('R4-C9 · NEGOCIO'); expect(sys).toContain('No cierres cada mensaje con una pregunta genérica')
    const v = d.validacion.validarRespuesta('Estamos en Culiacán. El envío foráneo cuesta $600.', ctxVal)
    expect(v).toEqual({ ok: true, texto: 'Estamos en Culiacán. El envío foráneo cuesta $600.' })
  })
  it('sin datos del ERP no se añade bloque', () => {
    const ctx = { actor: 'visitor', audiencia: 'public', puede_precio: false, puede_stock: false, puede_pedidos: false, verificado: false }
    expect(dependenciasCanal({}).politica.construirSistema({ ctx, intencion: 'UNKNOWN', limiteClinico: false, reglasConocimiento: [], evidencia: [], canal: 'whatsapp' })).not.toContain('DATOS negocio')
  })
  it('leerNegocio lee las tres fuentes del ERP y tolera fallos', async () => {
    const tablas: string[] = []
    const cadena = (tabla: string, data: unknown) => { tablas.push(tabla); const c: Record<string, unknown> = {}; for (const k of ['select', 'eq', 'order', 'lte', 'gte']) c[k] = () => c; c.maybeSingle = async () => ({ data, error: null }); c.then = (r: (x: unknown) => unknown, j: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(r, j); return c }
    const admin = { from: (t: string) => cadena(t, t === 'company_settings' ? ERP.empresa : t === 'cc_horario_semanal' ? ERP.horario : t === 'entrega_config' ? ERP.entrega : []) }
    const n = await leerNegocio(admin)
    expect(tablas.sort()).toEqual(['cc_company_knowledge', 'cc_horario_semanal', 'company_settings', 'entrega_config', 'promociones'])   // R4-C10: + manual y promociones
    expect(politica.textoNegocio(n)).toBe(politica.textoNegocio({ ...ERP, sucursal: n.sucursal }))   // SUCURSAL: la dirección es la de atención
    const roto = { from: () => { const c: Record<string, unknown> = {}; for (const k of ['select', 'eq', 'order', 'lte', 'gte']) c[k] = () => c; c.maybeSingle = async () => ({ data: null, error: { message: 'x' } }); c.then = (r: (x: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'x' } }).then(r); return c } }
    expect(politica.textoNegocio(await leerNegocio(roto))).toMatch(/^Sucursal .*Mía Plaza Perisur/)   // sin ERP: solo la sucursal (fija en código)
  })
})

// SUCURSAL (14 nov 2026) · la IA da la dirección de la sucursal (Mía Plaza Perisur), nunca la fiscal en remodelación
describe('SUCURSAL · dirección que da la IA', () => {
  it('con sucursal: solo Mía Plaza Perisur, sin Pedro Infante', () => {
    const t = politica.textoNegocio({ ...ERP, sucursal: { nombre: SUCURSAL.nombre, direccion: SUCURSAL.direccion } })
    expect(t).toContain('Mía Plaza Perisur, Nuevo Mundo 1045-17, 80197 Culiacán')
    expect(t).not.toContain('Pedro Infante')
  })
  it('el botón «Mandar ubicación» y la IA usan la misma sucursal', () => {
    expect(SUCURSAL.direccion).not.toMatch(/Pedro Infante/)
  })
})

import { sucursalDe } from '../../../../../supabase/functions/_shared/ubicacion'
describe('SUCURSAL editable desde Configuración («Dónde se recoge»)', () => {
  it('texto genérico → Mía Plaza Perisur; un domicilio con número → ese domicilio', () => {
    expect(sucursalDe('Sucursal Renovacell, Culiacán').direccion).toMatch(/Mía Plaza Perisur/)
    expect(sucursalDe(null).direccion).toMatch(/Mía Plaza Perisur/)
    expect(sucursalDe('Boulevard Pedro Infante 2911, Tres Ríos, Culiacán').direccion).toBe('Boulevard Pedro Infante 2911, Tres Ríos, Culiacán')
  })
  it('si reabren Pedro Infante y lo escriben en Configuración, la IA da esa dirección', async () => {
    const cadena = (tabla: string, data: unknown) => { const c: Record<string, unknown> = {}; for (const k of ['select', 'eq', 'order', 'lte', 'gte']) c[k] = () => c; c.maybeSingle = async () => ({ data, error: null }); c.then = (r: (x: unknown) => unknown, j: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(r, j); return c }
    const entrega = { ...ERP.entrega, recoge_lugar: 'Boulevard Pedro Infante 2911, Tres Ríos, Culiacán' }
    const admin = { from: (t: string) => cadena(t, t === 'company_settings' ? ERP.empresa : t === 'entrega_config' ? entrega : t === 'cc_horario_semanal' ? ERP.horario : []) }
    const t = politica.textoNegocio(await leerNegocio(admin))
    expect(t).toContain('Sucursal (aquí se atiende en persona y se recogen pedidos; es la ÚNICA dirección que se da a clientes): Boulevard Pedro Infante 2911, Tres Ríos, Culiacán.')
    expect(t).toContain('Recoger pedidos: en la sucursal, lunes a sábado')
    expect(t).not.toContain('Mía Plaza')
  })
})
