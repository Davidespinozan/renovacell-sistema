// Edge Function: EXAMEN DEL ROBOTSITO (10 dic 2026). Solo Dirección. Corre UNA pregunta del examen (por índice) con el asistente de
// siempre —con el rol de la pregunta en el contexto y las consultas con el permiso de quien corre el examen— y la califica un juez
// contra su criterio. No escribe en la base salvo el contador de tokens del día. Sin ANTHROPIC_API_KEY responde 501.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { conCors } from '../_shared/cors.ts'
import { resolverQuien, esSesionDeUsuario } from '../_shared/quien.ts'
import { limitarTodas, limitar } from '../_shared/limite.ts'
import { crearProveedorAnthropic } from '../_shared/ia/proveedor.ts'
import { ejecutarAsistente } from '../_shared/ia/asistenteEquipo.ts'
import { EXAMEN_EQUIPO, calificar } from '../_shared/ia/examenEquipo.ts'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método no permitido' })
  const key = Deno.env.get('ANTHROPIC_API_KEY')?.trim()
  if (!key) return json(501, { error: 'no_configurado', message: 'El asistente no está configurado.' })
  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const authHeader = req.headers.get('Authorization') ?? ''
  if (!esSesionDeUsuario(authHeader)) return json(401, { error: 'sin_sesion', message: 'Inicia sesión.' })
  const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } })
  const q = await resolverQuien(caller, admin)
  if (!q.ok) return json(q.status, q.body)
  if (q.quien.role !== 'admin') return json(403, { error: 'solo_direccion', message: 'El examen del robot es solo para Dirección.' })

  // deno-lint-ignore no-explicit-any
  let p: any
  try { p = await req.json() } catch { return json(400, { error: 'JSON inválido.' }) }
  if (p?.lista === true) return json(200, { ok: true, total: EXAMEN_EQUIPO.length, preguntas: EXAMEN_EQUIPO.map(({ id, rol, pregunta }) => ({ id, rol, pregunta })) })
  const i = Number(p?.indice)
  const item = Number.isInteger(i) ? EXAMEN_EQUIPO[i] : undefined
  if (!item) return json(400, { error: 'indice', message: 'Pregunta inexistente.' })

  const v = await limitarTodas(admin, [{ scope: 'ia_equipo_tokens_dia', sujeto: 'global', costo: 10000 }])
  if (!v.permitido) return json(429, { error: 'limite', message: 'Se acabó el presupuesto de hoy del asistente. Intenta mañana.' })

  const model = (Deno.env.get('ASISTENTE_EQUIPO_MODEL') ?? 'claude-opus-5-5').trim() || 'claude-opus-5-5'
  const proveedor = crearProveedorAnthropic({ key, model, fetch: globalThis.fetch.bind(globalThis), opciones: { effort: 'low' } })
  const r = await ejecutarAsistente(
    { pregunta: item.pregunta, historial: [], quien: { nombre: 'Prueba', rol: item.rol }, pantalla: null, ahora: new Date() },
    { proveedor, rpc: (fn, args) => caller.rpc(fn, args) },
  )
  const herramientas = r.herramientas.map((h) => h.nombre)
  const juez = await calificar(item, r.texto, herramientas, proveedor)
  const usados = r.usage.input + r.usage.output + juez.usage.input + juez.usage.output
  if (usados > 10000) await limitar(admin, 'ia_equipo_tokens_dia', 'global', { costo: usados - 10000 }).catch(() => {})
  return json(200, { ok: true, id: item.id, rol: item.rol, pregunta: item.pregunta, criterio: item.criterio, respuesta: r.texto, herramientas, aprobado: juez.aprobado, motivo: juez.motivo })
}))
