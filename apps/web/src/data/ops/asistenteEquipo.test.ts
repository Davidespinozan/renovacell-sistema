// ASISTENTE DEL EQUIPO · bucle con proveedor FALSO (nunca la API real): herramientas con la base del usuario, errores de
// permiso en palabras, historial seguro, prompt fijo en caché y manual que solo nombra pantallas que existen.
import { describe, it, expect, vi } from 'vitest'
import { ejecutarAsistente, historialValido, llamadaDe, errorHerramienta, SYSTEM_EQUIPO, HERRAMIENTAS_EQUIPO, contextoTurno, rangoPeriodo, rpcVarias, AREAS } from '../../../../../supabase/functions/_shared/ia/asistenteEquipo'
import { MANUAL_SISTEMA } from '../../../../../supabase/functions/_shared/ia/manualSistema'
import { crearProveedorFalso, cuerpoAnthropic, respuestaTexto, respuestaHerramientas } from '../../../../../supabase/functions/_shared/ia/proveedor'
import roles from '../../app/roles.ts?raw'
import edge from '../../../../../supabase/functions/asistente-equipo/index.ts?raw'
import { LIMITES } from '../../../../../supabase/functions/_shared/limite'

const AHORA = new Date('2026-11-06T21:03:00Z')
const base = { historial: [], quien: { nombre: 'Claudia', rol: 'admin' }, ahora: AHORA }

describe('bucle del asistente', () => {
  it('conversaciones → la base del usuario → respuesta; el contexto lleva quién pregunta y la fecha de Culiacán', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'conversaciones', input: { texto: 'Maria Jose Vea' } }]), respuestaTexto('Le tocó a **Alejandra** por reparto.')])
    const rpc = vi.fn(async () => ({ data: [{ contacto: 'Dra. Maria Jose Vea C.', atiende_ahora: 'Alejandra Cázarez' }], error: null }))
    const r = await ejecutarAsistente({ ...base, pregunta: '¿Por qué la Dra. Vea le tocó a Alejandra?' }, { proveedor: prov, rpc })
    expect(r).toMatchObject({ ok: true, texto: 'Le tocó a **Alejandra** por reparto.' })
    expect(rpc).toHaveBeenCalledWith('ia_eq_conversaciones', { p_texto: 'Maria Jose Vea', p_limite: 3 })
    expect(r.herramientas).toEqual([expect.objectContaining({ nombre: 'conversaciones', ok: true })])
    const primera = prov.solicitudes[0]
    expect(String(primera.messages[0].content)).toMatch(/<contexto>Pregunta: Claudia \(Dirección\)\. Hoy: viernes, 6 de noviembre de 2026.*14:03/)
    expect(primera.systemFijo).toBe(SYSTEM_EQUIPO.length)
    // el resultado vuelve como tool_result en UN mensaje de la persona
    const seg = prov.solicitudes[1].messages[prov.solicitudes[1].messages.length - 1].content as Array<{ type: string; content: string }>
    expect(seg[0].type).toBe('tool_result'); expect(seg[0].content).toMatch(/Alejandra Cázarez/)
  })
  it('sin permiso: el modelo recibe SIN_PERMISO (no el error crudo) y la consulta queda marcada', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'pedido', input: { folio: 'S12' } }]), respuestaTexto('Eso no lo puedes ver con tu usuario.')])
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'NO_AUTORIZADO: ese pedido no es de tu cartera' } }))
    const r = await ejecutarAsistente({ ...base, quien: { nombre: 'Ale', rol: 'pos' }, pregunta: '¿Cómo va el S12?' }, { proveedor: prov, rpc })
    const res = (prov.solicitudes[1].messages[prov.solicitudes[1].messages.length - 1].content as unknown as Array<{ content: string; is_error?: boolean }>)[0]
    expect(res).toMatchObject({ is_error: true }); expect(res.content).toMatch(/^SIN_PERMISO/)
    expect(r.herramientas[0].ok).toBe(false)
  })
  it('entrada inválida no llega a la base; herramienta desconocida tampoco', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'ficha_cliente', input: { customer_id: 'drop table' } }, { name: 'borrar_todo', input: {} }]), respuestaTexto('ok')])
    const rpc = vi.fn()
    await ejecutarAsistente({ ...base, pregunta: 'x' }, { proveedor: prov, rpc })
    expect(rpc).not.toHaveBeenCalled()
  })
  it('error del proveedor o demasiadas rondas → mensaje honesto, sin inventar', async () => {
    const err = await ejecutarAsistente({ ...base, pregunta: 'x' }, { proveedor: crearProveedorFalso([{ tipo: 'error', clase: 'provider_timeout', usage: { input: 0, output: 0 }, ambiguo: true }]), rpc: vi.fn() })
    expect(err).toMatchObject({ ok: false, error: 'provider_timeout' })
    const bucle = await ejecutarAsistente({ ...base, pregunta: 'x' }, { proveedor: crearProveedorFalso([respuestaHerramientas([{ name: 'pedido', input: { folio: 'S1' } }])]), rpc: vi.fn(async () => ({ data: {}, error: null })) })
    expect(bucle).toMatchObject({ ok: false, error: 'rondas' })
  })
})

describe('botones preparados (fase 3)', () => {
  it('preparar_boton no toca la base: devuelve el botón y valida tipo y folio', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'preparar_boton', input: { tipo: 'abrir_factura', folio: 's580724' } }, { name: 'preparar_boton', input: { tipo: 'borrar', folio: 'S1' } }]), respuestaTexto('Abajo te dejé el botón.')])
    const rpc = vi.fn()
    const r = await ejecutarAsistente({ pregunta: 'factura S580724', historial: [], quien: { nombre: 'Claudia', rol: 'admin' }, ahora: new Date() }, { proveedor: prov, rpc })
    expect(rpc).not.toHaveBeenCalled()
    expect(r.botones).toEqual([{ tipo: 'abrir_factura', folio: 'S580724' }])
    expect(r.herramientas.map((h) => h.ok)).toEqual([true, false])
  })
  it('el Edge devuelve los botones y el prompt dice que no hace la acción', () => {
    expect(edge).toMatch(/botones: r\.botones/)
    expect(SYSTEM_EQUIPO).toMatch(/Tú no haces la acción/)
  })
})

describe('piezas', () => {
  it('historial: solo texto, empieza con la persona, alterna y no deja la última pregunta colgada', () => {
    expect(historialValido([{ rol: 'asistente', texto: 'hola' }, { rol: 'persona', texto: 'a' }, { rol: 'persona', texto: 'b' }, { rol: 'asistente', texto: 'c' }, { rol: 'sistema', texto: 'x' }, { rol: 'persona', texto: 'd' }]))
      .toEqual([{ rol: 'persona', texto: 'a' }, { rol: 'asistente', texto: 'c' }])
    expect(historialValido('basura')).toEqual([])
  })
  it('llamadas: cada herramienta a su función con permisos de la base', () => {
    expect(llamadaDe('buscar_cliente', { texto: 'Vea' })).toEqual({ fn: 'buscar_clientes_pos', args: { q: 'Vea', limite: 8 } })
    expect(llamadaDe('ficha_cliente', { customer_id: '80902675-84a1-4c5e-993a-11074cfab684' })).toEqual({ fn: 'cliente_360', args: { p_customer: '80902675-84a1-4c5e-993a-11074cfab684' } })
    expect(llamadaDe('pedido', { folio: ' S1234 ' })).toEqual({ fn: 'ia_eq_pedido', args: { p_folio: 'S1234' } })
    expect(HERRAMIENTAS_EQUIPO.map((h) => h.name)).toEqual(['buscar_cliente', 'ficha_cliente', 'conversaciones', 'pedido', 'existencias', 'operacion',
      'historia_pedido', 'historia_cliente', 'historia_producto', 'area', 'cifras_negocio', 'preparar_boton'])
  })
  it('operación en vivo: existencias y pendientes por tema; lo inválido no llega a la base', () => {
    expect(llamadaDe('existencias', { producto: ' Golden ' })).toEqual({ fn: 'ia_eq_existencias', args: { p_texto: 'Golden' } })
    expect(llamadaDe('existencias', { producto: 'G' })).toBeNull()
    expect(llamadaDe('operacion', { tema: 'POR_FACTURAR' })).toEqual({ fn: 'ia_eq_operacion', args: { p_tema: 'por_facturar' } })
    for (const t of ['por_surtir', 'por_enviar', 'por_cobrar', 'por_validar']) expect(llamadaDe('operacion', { tema: t })).toEqual({ fn: 'ia_eq_operacion', args: { p_tema: t } })
    expect(llamadaDe('operacion', { tema: 'borrar' })).toBeNull()
    expect(llamadaDe('cifras_negocio', { periodo: 'año' })).toBeNull()
  })
  it('historia y áreas (fase 4): cada herramienta a su función; lo inválido no llega a la base', () => {
    expect(llamadaDe('historia_pedido', { folio: ' s580724 ' })).toEqual({ fn: 'ia_eq_historia', args: { p_folio: 's580724' } })
    expect(llamadaDe('historia_pedido', { folio: '  ' })).toBeNull()
    expect(llamadaDe('historia_pedido', {})).toBeNull()
    const id = '80902675-84a1-4c5e-993a-11074cfab684'
    expect(llamadaDe('historia_cliente', { customer_id: id })).toEqual({ fn: 'ia_eq_historia_cliente', args: { p_customer: id } })
    expect(llamadaDe('historia_cliente', { customer_id: 'Dra. Vea' })).toBeNull()
    expect(llamadaDe('historia_producto', { producto: ' Golden ' })).toEqual({ fn: 'ia_eq_historia_producto', args: { p_texto: 'Golden' } })
    expect(llamadaDe('historia_producto', { producto: 'G' })).toBeNull()
    for (const a of AREAS) expect(llamadaDe('area', { area: a })).toEqual({ fn: 'ia_eq_area', args: { p_area: a } })
    expect(llamadaDe('area', { area: ' CIERRE_CAJA ' })).toEqual({ fn: 'ia_eq_area', args: { p_area: 'cierre_caja' } })
    expect(llamadaDe('area', { area: 'ventas' })).toBeNull()
    expect(llamadaDe('area', { area: 42 })).toBeNull()
    const area = HERRAMIENTAS_EQUIPO.find((h) => h.name === 'area')!
    expect((area.input_schema.properties as { area: { enum: string[] } }).area.enum).toEqual([...AREAS])
  })
  it('prompt: historia para «¿quién/cuándo/por qué?» y pasos concretos sin ejecutar', () => {
    expect(SYSTEM_EQUIPO).toMatch(/«¿quién hizo…\?», «¿cuándo…\?» o «¿por qué está así\?», consulta primero la historia/)
    expect(SYSTEM_EQUIPO).toMatch(/da pasos concretos: qué botón, en qué pantalla y quién lo puede hacer\. Tú no lo ejecutas\./)
  })
  it('bucle: historia_pedido y area van a la base con el JWT; AREA_INVALIDA y permiso en palabras', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'historia_pedido', input: { folio: 'S580724' } }, { name: 'area', input: { area: 'gastos' } }, { name: 'area', input: { area: 'compras' } }]), respuestaTexto('ok')])
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) =>
      fn === 'ia_eq_historia' ? { data: { encontrado: true, eventos: [{ que: 'Pedido creado', quien: 'Alejandra' }] }, error: null }
        : args.p_area === 'gastos' ? { data: null, error: { message: 'NO_AUTORIZADO: tu rol no consulta esa área' } }
        : { data: null, error: { message: 'AREA_INVALIDA: usa compras…' } })
    const r = await ejecutarAsistente({ ...base, quien: { nombre: 'Alberto', rol: 'warehouse' }, pregunta: '¿Quién preparó el S580724?' }, { proveedor: prov, rpc })
    expect(rpc).toHaveBeenCalledWith('ia_eq_historia', { p_folio: 'S580724' })
    expect(rpc).toHaveBeenCalledWith('ia_eq_area', { p_area: 'gastos' })
    expect(r.herramientas.map((h) => [h.nombre, h.ok])).toEqual([['historia_pedido', true], ['area', false], ['area', false]])
    const res = prov.solicitudes[1].messages[prov.solicitudes[1].messages.length - 1].content as unknown as Array<{ content: string }>
    expect(res[0].content).toMatch(/Pedido creado/)
    expect(res[1].content).toMatch(/^SIN_PERMISO/)
    expect(res[2].content).toMatch(/^AREA_INVALIDA: usa compras, custodias, cotizaciones, cierre_caja, comisiones, promociones, gastos, choferes\./)
  })
  it('cifras_negocio: tres KPIs del servidor con el periodo en días de Culiacán', () => {
    // 10 dic 2026 04:30 UTC = 9 dic 21:30 en Culiacán (miércoles): el día del negocio todavía es el 9
    expect(llamadaDe('cifras_negocio', { periodo: 'hoy' }, new Date('2026-12-10T04:30:00Z'))).toEqual({ extra: { periodo: { desde: '2026-12-09', hasta: '2026-12-09', etiqueta: 'hoy' } }, partes: [
      { clave: 'ventas', fn: 'kpi_ventas', args: { p_desde: '2026-12-09', p_hasta: '2026-12-09' } },
      { clave: 'resultado', fn: 'kpi_resultado', args: { p_desde: '2026-12-09', p_hasta: '2026-12-09' } },
      { clave: 'por_cobrar_a_hoy', fn: 'kpi_por_cobrar', args: {} },
    ] })
  })
  it('periodos: semana = lunes a hoy, mes en curso, mes pasado (cruza el año)', () => {
    const mie = new Date('2026-12-10T04:30:00Z')
    expect(rangoPeriodo('semana', mie)).toMatchObject({ desde: '2026-12-07', hasta: '2026-12-09' })
    expect(rangoPeriodo('semana', new Date('2026-12-07T18:00:00Z'))).toMatchObject({ desde: '2026-12-07', hasta: '2026-12-07' })   // lunes
    expect(rangoPeriodo('semana', new Date('2026-12-06T18:00:00Z'))).toMatchObject({ desde: '2026-11-30', hasta: '2026-12-06' })   // domingo
    expect(rangoPeriodo('mes', mie)).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-09' })
    expect(rangoPeriodo('mes_pasado', mie)).toMatchObject({ desde: '2026-11-01', hasta: '2026-11-30' })
    expect(rangoPeriodo('mes_pasado', new Date('2027-01-15T18:00:00Z'))).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-31' })
    expect(rangoPeriodo('mes', new Date('2027-03-01T06:59:00Z'))).toMatchObject({ desde: '2027-02-01', hasta: '2027-02-28' })   // aún 28 feb en Culiacán
  })
  it('varias consultas: junta las que salen, la que falla va en palabras; si fallan todas, error', async () => {
    const c = llamadaDe('cifras_negocio', { periodo: 'mes' }, AHORA)!
    const rpc = vi.fn(async (fn: string) => fn === 'kpi_resultado' ? { data: null, error: { message: 'NO_AUTORIZADO: costo y utilidad son de Dirección' } } : { data: { fn }, error: null })
    const r = await rpcVarias(rpc, c as Parameters<typeof rpcVarias>[1])
    expect(r.error).toBeNull()
    expect(r.data).toMatchObject({ periodo: { desde: '2026-11-01', hasta: '2026-11-06' }, ventas: { fn: 'kpi_ventas' }, por_cobrar_a_hoy: { fn: 'kpi_por_cobrar' } })
    expect((r.data as { resultado: { no_disponible: string } }).resultado.no_disponible).toMatch(/^SIN_PERMISO/)
    const todas = await rpcVarias(vi.fn(async () => ({ data: null, error: { message: 'NO_AUTORIZADO' } })), c as Parameters<typeof rpcVarias>[1])
    expect(todas.error?.message).toBe('NO_AUTORIZADO')
  })
  it('bucle: cifras_negocio llama las tres KPIs con la fecha del turno; TEMA_INVALIDO en palabras', async () => {
    const prov = crearProveedorFalso([respuestaHerramientas([{ name: 'cifras_negocio', input: { periodo: 'hoy' } }, { name: 'operacion', input: { tema: 'por_surtir' } }]), respuestaTexto('ok')])
    const rpc = vi.fn(async (fn: string) => fn === 'ia_eq_operacion' ? { data: null, error: { message: 'TEMA_INVALIDO: usa…' } } : { data: { ventas: 1 }, error: null })
    const r = await ejecutarAsistente({ ...base, pregunta: '¿Cómo vamos hoy?' }, { proveedor: prov, rpc })
    expect(rpc).toHaveBeenCalledWith('kpi_ventas', { p_desde: '2026-11-06', p_hasta: '2026-11-06' })
    expect(rpc).toHaveBeenCalledWith('kpi_resultado', { p_desde: '2026-11-06', p_hasta: '2026-11-06' })
    expect(rpc).toHaveBeenCalledWith('kpi_por_cobrar', {})
    expect(r.herramientas.map((h) => [h.nombre, h.ok])).toEqual(expect.arrayContaining([['cifras_negocio', true], ['operacion', false]]))
    const res = prov.solicitudes[1].messages[prov.solicitudes[1].messages.length - 1].content as unknown as Array<{ content: string }>
    expect(res[0].content).toMatch(/"periodo":\{"desde":"2026-11-06"/)
    expect(res[1].content).toMatch(/^TEMA_INVALIDO/)
  })
  it('errores en palabras', () => {
    expect(errorHerramienta('permission denied for function x')).toMatch(/^SIN_PERMISO/)
    expect(errorHerramienta('algo raro')).toMatch(/^ERROR/)
    expect(errorHerramienta('TEMA_INVALIDO: usa por_surtir')).toMatch(/^TEMA_INVALIDO/)
    expect(errorHerramienta('AREA_INVALIDA: usa compras…')).toMatch(/^AREA_INVALIDA: usa compras, .*choferes\./)
    expect(errorHerramienta('CLIENTE_INEXISTENTE')).toMatch(/^NO_ENCONTRADO/)
  })
  it('caché: todo el system fijo en un solo bloque; el canal sigue partiéndolo', () => {
    const s = { system: SYSTEM_EQUIPO, systemFijo: SYSTEM_EQUIPO.length, messages: [], tools: HERRAMIENTAS_EQUIPO, max_tokens: 100, timeoutMs: 1 }
    expect(cuerpoAnthropic('claude-opus-5-5', s).body.system).toEqual([{ type: 'text', text: SYSTEM_EQUIPO, cache_control: { type: 'ephemeral' } }])
    expect((cuerpoAnthropic('claude-opus-5-5', { ...s, system: 'fijo|variable', systemFijo: 5 }).body.system as unknown[]).length).toBe(2)
    expect(contextoTurno({ ...base, pregunta: '' })).not.toMatch(SYSTEM_EQUIPO.slice(0, 20))   // lo variable va en el mensaje, no en el system
  })
  it('el manual solo nombra pantallas que existen en el menú (o botones del chat)', () => {
    const BOTONES = ['Iniciar', 'Vincular a un cliente', 'Verificar y dar de alta', 'Mandar acceso al portal', 'Cotizar', 'Levantar pedido', 'Registrar pago', 'Mandar recibo', 'Ver su ficha',
      'Pasar a otro vendedor', 'Mandar ubicación', 'Dejar seguimiento', 'Eliminar conversación', '/', '+', 'Parece un bot', 'Aviso para el asistente', 'Regla de entrega', 'Configuración', 'Atender conversaciones',
      'Conversaciones', 'Asesora IA', 'Forma de pago', 'Invitar', 'Indicadores del negocio']   // sección de Inicio de Dirección (1 dic)
    const nombres = [...MANUAL_SISTEMA.matchAll(/«([^»]+)»/g)].map((m) => m[1])
    expect(nombres.length).toBeGreaterThan(40)
    // 10 dic 2026 · el manual también explica botones de las pantallas: vale si el texto existe en alguna pantalla real.
    const pantallas = Object.values(import.meta.glob(['../../**/*.tsx', '!../../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>).join('\n')
    const faltan = nombres.filter((n) => !BOTONES.includes(n) && !roles.includes(`'${n}'`) && !pantallas.includes(n))
    expect(faltan).toEqual([])
  })
  it('Edge: solo personal con sesión, límites antes del modelo, bitácora y 501 sin llave', () => {
    expect(edge).toMatch(/if \(!key\) return json\(501/)
    expect(edge).toMatch(/ROLES = new Set\(\['admin', 'pos', 'warehouse', 'packing', 'driver'\]\)/)
    expect(edge.indexOf("limitarTodas(admin, [{ scope: 'ia_equipo_hora'")).toBeLessThan(edge.indexOf('ejecutarAsistente('))
    expect(edge).toMatch(/rpc: \(fn, args\) => caller\.rpc\(fn, args\)/)   // con el JWT de quien pregunta, nunca service_role
    expect(edge).toMatch(/from\('ia_eq_consultas'\)\.insert/)
    expect(LIMITES.ia_equipo_hora).toEqual({ limite: 40, ventanaSegs: 3600 })
  })
})
