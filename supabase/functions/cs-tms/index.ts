// Edge Function · CS-TOK.0 · Diagnóstico de Token Management (TMS) en la afiliación de BanBajío.
//
// Para que el cliente pueda GUARDAR su tarjeta hace falta que la afiliación tenga habilitado Token Management Service.
// Esto no está en la lista de dependencias confirmadas con BanBajío, así que se le pregunta al propio CyberSource con una
// consulta de SOLO LECTURA sobre identificadores inexistentes: no mueve dinero, no crea nada y no guarda nada.
//   · 404 (NOT_FOUND)                 → TMS responde: el servicio está habilitado.
//   · 401/403 (NOT_ENTITLED, …)       → la afiliación no tiene el servicio: no se puede guardar la tarjeta todavía.
//   · 400 (INVALID_REQUEST)           → responde el servicio (habilitado), el identificador no le gustó.
// Solo Dirección. Nunca devuelve credenciales ni cuerpos crudos: el texto del proveedor va depurado.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { resolverQuien, tieneRol } from '../_shared/quien.ts'
import { conCors } from '../_shared/cors.ts'
import { observador } from '../_shared/observa.ts'
import { csConfig, solicitarCS, depurarCS } from '../_shared/cybersource.ts'

const obs = observador('cs-tms')
const cors = { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** Rutas de TMS que se consultan (solo GET). Identificadores con forma válida pero inexistentes. */
const SONDAS = [
  { nombre: 'instrumentos de pago', ruta: '/tms/v2/paymentinstruments/00000000000000000000000000' },
  { nombre: 'clientes', ruta: '/tms/v2/customers/00000000000000000000000000' },
] as const

function lectura(status: number, texto: string): { habilitado: boolean | null; lectura: string } {
  if (status === 404) return { habilitado: true, lectura: 'TMS responde (no encontró el identificador de prueba): el servicio está habilitado.' }
  if (status === 400) return { habilitado: true, lectura: 'TMS responde y rechaza el identificador de prueba: el servicio está habilitado.' }
  if (status === 401 || status === 403) return { habilitado: false, lectura: `La afiliación no tiene habilitado TMS (${status}). BanBajío debe activarlo para poder guardar tarjetas.` }
  return { habilitado: null, lectura: `Respuesta no concluyente (${status}): ${texto.slice(0, 120)}` }
}

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const q = await resolverQuien(caller, admin)
  if (!q.ok) return json(q.status, q.body)
  if (!tieneRol(q.quien, ['admin'])) return json(403, { error: 'no_autorizado', message: 'Solo Dirección puede consultar el diagnóstico de tarjetas guardadas.' })

  const conf = csConfig(Deno.env.get)
  if (!conf.ok) return json(501, { error: 'not_configured', message: 'El pago con tarjeta no está configurado.', motivo: conf.motivo })
  const cfg = conf.cfg

  const resultados: Array<Record<string, unknown>> = []
  for (const s of SONDAS) {
    const r = await solicitarCS(cfg, { metodo: 'GET', ruta: s.ruta })
    if (r.ok) { resultados.push({ sonda: s.nombre, status: r.status, ...lectura(r.status, '') }); continue }
    if (r.clase === 'http') {
      const texto = depurarCS(typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? ''))
      resultados.push({ sonda: s.nombre, status: r.status, respuesta: texto.slice(0, 300), ...lectura(r.status, texto) })
    } else {
      obs('diagnostico', 'unknown', { code: r.clase, mensaje: r.mensaje })
      resultados.push({ sonda: s.nombre, status: null, habilitado: null, lectura: `No se pudo consultar (${r.clase}): ${depurarCS(r.mensaje, 120)}` })
    }
  }
  const sies = resultados.filter((x) => x.habilitado === true).length
  const noes = resultados.filter((x) => x.habilitado === false).length
  const veredicto = sies > 0 ? 'habilitado' : noes > 0 ? 'no_habilitado' : 'no_concluyente'
  return json(200, { ambiente: cfg.ambiente, veredicto, resultados })
}))
