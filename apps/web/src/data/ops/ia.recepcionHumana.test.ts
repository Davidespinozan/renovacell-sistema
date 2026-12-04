// RECEPCIÓN HUMANA (4 dic 2026, Toño: «que la IA solo dé la bienvenida, avise que ya viene un vendedor y que si tiene
// preguntas antes de que llegue el vendedor ella le puede ayudar»). Proveedor y base FALSOS.
import { describe, it, expect } from 'vitest'
import { ejecutarTurno, type DepsOrquestador } from '../../../../../supabase/functions/_shared/ia/orquestador'
import * as politica from '../../../../../supabase/functions/_shared/ia/politica'
import * as herramientas from '../../../../../supabase/functions/_shared/ia/herramientas'
import * as validacion from '../../../../../supabase/functions/_shared/ia/validacion'
import * as conversacion from '../../../../../supabase/functions/_shared/ia/conversacion'
import { crearProveedorFalso, respuestaTexto } from '../../../../../supabase/functions/_shared/ia/proveedor'
import { REGLAS_IA } from '../../../../../supabase/functions/_shared/conocimiento'
import responderSrc from '../../../../../supabase/functions/_shared/ia/responder.ts?raw'
import migracion from '../../../../../supabase/migrations/20270408690000_ia_recepcion_humana.sql?raw'

describe('cortesía, pregunta e interrogatorio (deterministas)', () => {
  it('gracias, ok, emojis, reacciones, stickers y respuestas automáticas de otros negocios son cortesía', () => {
    for (const t of ['gracias', 'Muchas gracias doctora!!', '👍', 'ok, gracias 🙏', 'Reaccionó con ❤️', 'Envió un sticker.', 'jajaja ok', 'Perfecto, que tenga buen día',
      'Gracias por comunicarte con Clínica Bella. Haznos saber cómo podemos ayudarte.']) expect(conversacion.esCortesia(t), t).toBe(true)
    for (const t of ['Hola', 'Hola buen día', '¿cuánto cuesta?', 'gracias, ¿y el envío?', 'Ok mañana paso', 'Sí, quiero 2', 'Envió una imagen.']) expect(conversacion.esCortesia(t), t).toBe(false)
  })
  it('pideInfo: preguntas y peticiones sí; saludos y avisos sueltos no', () => {
    for (const t of ['¿tienen nabota?', 'quiero 2 cajas', 'precio del hyalux', 'manejan envíos a Tijuana', 'tengo una duda']) expect(conversacion.pideInfo(t), t).toBe(true)
    for (const t of ['Hola', 'Ok mañana paso', 'gracias', 'Buenas tardes']) expect(conversacion.pideInfo(t), t).toBe(false)
  })
  it('sinInterrogatorio quita las preguntas para juntar datos y lo que narra la IA; si no queda nada, una línea de espera', () => {
    expect(conversacion.sinInterrogatorio('¡Hola, bienvenida! Alejandra te atiende en un momento por aquí. ¿Qué producto y cuántas piezas necesitas?', 'Alejandra'))
      .toBe('¡Hola, bienvenida! Alejandra te atiende en un momento por aquí.')
    expect(conversacion.sinInterrogatorio('Sí manejamos Nabota. ¿A qué ciudad te lo enviamos?')).toBe('Sí manejamos Nabota.')
    expect(conversacion.sinInterrogatorio('Hola. ¿Eres médico o clínica?')).toBe('Hola.')
    expect(conversacion.sinInterrogatorio('No tengo información aprobada sobre eso. Te lo confirma Roberto.', 'Roberto')).toBe('Te lo confirma Roberto.')
    expect(conversacion.sinInterrogatorio('¿Cómo te llamas?', 'Roberto')).toBe('Roberto te atiende por aquí en un momento.')
    expect(conversacion.sinInterrogatorio('Claro, ¿te refieres a Nabota 100?')).toBe('Claro, ¿te refieres a Nabota 100?')   // aclarar sí
    expect(conversacion.textoReconocidoRespaldo('Alejandra')).not.toMatch(/\?/)
  })
})

describe('tarea de recepción', () => {
  it('primer mensaje: bienvenida + viene su asesor + ofrece ayuda; nunca interrogar', () => {
    const t = politica.tareaRecepcion(true)
    expect(t).toContain('MODO RECEPCIÓN'); expect(t).toMatch(/bienvenida cálida/); expect(t).toMatch(/con gusto le ayudas con cualquier duda/)
    expect(t).toMatch(/NO hagas preguntas para juntar datos/)
  })
  it('después: sin re-saludo ni repetir que viene; solo contesta lo que pregunta', () => {
    const t = politica.tareaRecepcion(false)
    expect(t).toMatch(/no vuelvas a saludar/); expect(t).not.toMatch(/bienvenida cálida/)
  })
})

const CONV = '99999999-9999-4999-8999-999999999999'
function base() {
  const llamadas: Array<{ fn: string; args: Record<string, unknown> }> = []
  const rpc: DepsOrquestador['rpc'] = async (fn, args) => {
    llamadas.push({ fn, args })
    switch (fn) {
      case 'cc_ia_contexto_actor': return { data: { actor: 'visitor', audiencia: 'public', puede_precio: false, puede_stock: false, puede_pedidos: false, verificado: false }, error: null }
      case 'cc_ia_turno_reclamar': return { data: { estado: 'reclamado', turn_id: 't1' }, error: null }
      case 'cc_ia_estado_handoff': return { data: { horario_configurado: true, en_horario: true, modo: 'ai_active', asesor_nombre: 'Alejandra' }, error: null }
      case 'cc_catalogo_para_ia': return { data: [], error: null }
      case 'cc_ia_herramienta_registrar': return { data: 'tc', error: null }
      case 'cc_ia_turno_responder': return { data: { persistido: true }, error: null }
    }
    return { data: null, error: null }
  }
  return { rpc, llamadas }
}
describe('orquestador en recepción (WhatsApp)', () => {
  const correr = async (bienvenida: boolean, texto: string) => {
    const db = base()
    const d = { rpc: db.rpc, leerMensajes: async () => [{ actor: 'visitor', content: 'Hola buenas tardes' }], proveedor: crearProveedorFalso([respuestaTexto(texto)]),
      config: { maxTokens: 300, timeoutMs: 20_000, maxRondas: 3, historial: 12 }, politica, herramientas, validacion, reglasConocimiento: REGLAS_IA, conversacion }
    const r = await ejecutarTurno({ conv: CONV, triggerSeq: 3, actor: 'visitor', profile: null, visitorHash: 'h', textoUsuario: 'Hola buenas tardes', canal: 'whatsapp', recepcion: true, bienvenida }, d)
    const pub = db.llamadas.filter((l) => l.fn === 'cc_ia_turno_responder').map((l) => l.args.p_content)
    return { r, pub, system: d.proveedor.solicitudes[0].system as string }
  }
  it('bienvenida: la tarea es la del primer mensaje y no se publica la pregunta de datos', async () => {
    const { r, pub, system } = await correr(true, '¡Buenas tardes! Bienvenida a Renovacell. Alejandra te atiende en un momento por aquí. ¿Qué producto te interesa?')
    expect(r.estado).toBe('respondio')
    expect(system).toMatch(/ES SU PRIMER MENSAJE CONTIGO/)
    expect(pub).toEqual(['¡Buenas tardes! Bienvenida a Renovacell. Alejandra te atiende en un momento por aquí.'])
  })
  it('sin bienvenida: la tarea dice que no vuelva a saludar', async () => {
    const { system } = await correr(false, 'Sí manejamos envíos a todo México.')
    expect(system).toMatch(/YA LO RECIBISTE ANTES/); expect(system).not.toMatch(/ES SU PRIMER MENSAJE CONTIGO/)
  })
})

describe('servidor', () => {
  it('responder: compuerta antes del modelo (cortesía calla; ya recibido o con vendedor, solo si pregunta)', () => {
    expect(responderSrc).toMatch(/if \(recepcion && canal !== 'portal'\) \{\s*const g = await compuertaRecepcion/)
    expect(responderSrc).toMatch(/if \(conversacion\.esCortesia\(texto\)\) return \{ callar: true, pasar: false/)
    expect(responderSrc).toMatch(/m\.actor === 'seller'/)
    expect(responderSrc).toMatch(/conversacion\.pideInfo\(texto\) \? \{ callar: false, pasar: false, bienvenida: false \} : \{ callar: true, pasar: true/)
  })
  it('migración: solo funciones; retoma y plan B respetan la cortesía; plan B sin preguntas', () => {
    expect(migracion).not.toMatch(/alter table|create index|drop /i)
    expect(migracion).toMatch(/if public\._cc_es_cortesia\(new\.content\) then return new; end if;/)
    expect(migracion).toMatch(/continue when public\._cc_es_cortesia\(\(select m\.content from public\.cc_messages m/)
    const plan = migracion.slice(migracion.indexOf('function public._cc_ia_plan_b_texto'), migracion.indexOf('FUNCTION public._cc_retoma_tr'))
    expect(plan).not.toMatch(/\?|Para adelantar|cuántas piezas|qué producto|a qué ciudad/)
    expect(plan).toMatch(/aquí estoy para ayudarte/)
  })
})
